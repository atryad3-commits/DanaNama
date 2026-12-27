import {
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {auth, db, handleFirestoreError, OperationType} from '../db/firebase';
import {
  BookmarkRecord,
  CURRENT_SCHEMA_VERSION,
  DifficultyLevel,
  KnowledgeQuestion,
  LearningSyncBundle,
  QuestionCategory,
  QuestionNoteRecord,
  QuestionOrigin,
  ReviewStateRecord,
  StudyCollectionRecord,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {sanitizeQuestionMedia} from '../utils/media';
import {computeBackupChecksum, formatQuestionCode, parseQuestionCodeNumber} from '../utils/questionCode';

export interface CloudSyncStatsSummary {
  totalQuestions: number;
  activeQuestions: number;
  nextQuestionNumber: number;
  totalScore: number;
  totalAnswered: number;
  totalCorrect: number;
  categoryCount: number;
}

export interface CloudUploadReport {
  uploadedQuestions: number;
  updatedMeta: boolean;
  updatedCategories: number;
  manifestCreated: boolean;
  durationMs: number;
}

export interface CloudPullReport {
  questions: KnowledgeQuestion[];
  pagesFetched: number;
  durationMs: number;
}

const MAX_BATCH_OPS = 400; // Stay safely under Firestore's 500-write batch limit
const PULL_PAGE_SIZE = 250;

function sanitizeDocId(raw: string, fallbackPrefix = 'q'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function getCategoryStatDocId(category: string): string {
  // Deterministic ASCII key safe for isValidId() regex
  let hash = 2166136261;
  for (let i = 0; i < category.length; i += 1) {
    hash ^= category.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `cat_${hash.toString(16).padStart(8, '0')}`;
}

function serializeQuestionForCloud(
  uid: string,
  q: KnowledgeQuestion,
  existingCreatedAt?: unknown
): Record<string, unknown> {
  const codeStr = q.code && /^DN-\d{4,7}$/.test(q.code) ? q.code : formatQuestionCode(1);
  const codeNum = parseQuestionCodeNumber(codeStr) ?? 1;
  const legacyCodes = Array.isArray(q.legacyCodes)
    ? q.legacyCodes
        .filter((c): c is string => typeof c === 'string' && c.length <= 24)
        .slice(0, 20)
    : [];

  let correctCount = 0;
  let wrongCount = 0;
  for (let i = 0; i < q.answerHistory.length; i += 1) {
    if (q.answerHistory[i].isCorrect) correctCount += 1;
    else wrongCount += 1;
  }

  const imageUrl =
    q.media?.imageUrl &&
    !q.media.imageUrl.toLowerCase().startsWith('data:') &&
    q.media.imageUrl.length <= 1500
      ? q.media.imageUrl
      : undefined;

  let chartJson: string | undefined;
  if (q.media?.chart) {
    try {
      const serialized = JSON.stringify(q.media.chart);
      if (serialized.length <= 4000) {
        chartJson = serialized;
      }
    } catch {
      chartJson = undefined;
    }
  }

  const docData: Record<string, unknown> = {
    ownerId: uid,
    code: codeStr,
    codeNumber: codeNum,
    legacyCodes,
    hash: (q.hash || q.questionText).slice(0, 2000),
    category: q.category.slice(0, 80),
    questionText: q.questionText.slice(0, 2000),
    options: [
      (q.options[0] || '-').slice(0, 500),
      (q.options[1] || '-').slice(0, 500),
      (q.options[2] || '-').slice(0, 500),
      (q.options[3] || '-').slice(0, 500),
    ],
    correctIndex: Math.min(3, Math.max(0, Math.trunc(q.correctIndex))),
    explanation: (q.explanation || '').slice(0, 4000),
    sourceName: (q.sourceName || 'بانک دانش').slice(0, 240),
    difficulty: q.difficulty,
    origin: q.origin || QuestionOrigin.Manual,
    shownCount: Math.max(0, Math.trunc(q.shownCount || 0)),
    answerCount: q.answerHistory.length,
    correctCount,
    wrongCount,
    hasMedia: Boolean(q.media?.formulaLatex || imageUrl || chartJson),
    revision: Math.max(1, Math.trunc(q.revision || 1)),
    originDeviceId: sanitizeDocId(q.originDeviceId || 'local-node', 'dev'),
    // Preserve immutable createdAt on updates so Firestore rules always accept repeat syncs
    createdAt: existingCreatedAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (q.sourceUrl && q.sourceUrl.length <= 1000) docData.sourceUrl = q.sourceUrl;
  if (q.curatedBy && q.curatedBy.length <= 160) docData.curatedBy = q.curatedBy;
  if (q.lastShownAt) docData.lastShownAt = q.lastShownAt.slice(0, 64);
  if (q.media?.formulaLatex && q.media.formulaLatex.length <= 1500) {
    docData.formulaLatex = q.media.formulaLatex;
  }
  if (imageUrl) docData.imageUrl = imageUrl;
  if (q.media?.imageCaption && q.media.imageCaption.length <= 500) {
    docData.imageCaption = q.media.imageCaption;
  }
  if (chartJson) docData.chartJson = chartJson;
  if (q.deletedAt) docData.deletedAt = q.deletedAt.slice(0, 64);

  return docData;
}

export async function ensureCloudUserWorkspace(
  meta: UserKnowledgeMeta
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ابتدا وارد حساب کاربری گوگل شوید.');

  const uid = user.uid;
  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'profile');
  const metaRef = doc(db, 'users', uid, 'meta', 'state');

  try {
    const existingUser = await getDoc(userRef);
    if (!existingUser.exists()) {
      await setDoc(userRef, {
        ownerId: uid,
        displayName: (user.displayName || 'کاربر دانانما').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  try {
    if (user.email) {
      const existingPriv = await getDoc(privateRef);
      if (!existingPriv.exists()) {
        await setDoc(privateRef, {
          ownerId: uid,
          email: user.email.slice(0, 254),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/profile`);
  }

  try {
    const existingMeta = await getDoc(metaRef);
    if (!existingMeta.exists()) {
      await setDoc(metaRef, {
        ownerId: uid,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        nextQuestionNumber: Math.max(1, Math.trunc(meta.nextQuestionNumber || 1)),
        totalQuestions: 0,
        activeQuestions: 0,
        totalScore: Math.max(0, Math.trunc(meta.totalScore || 0)),
        currentStreak: Math.max(0, Math.trunc(meta.currentStreak || 0)),
        bestStreak: Math.max(0, Math.trunc(meta.bestStreak || 0)),
        totalAnswered: Math.max(0, Math.trunc(meta.totalAnswered || 0)),
        totalCorrect: Math.max(0, Math.trunc(meta.totalCorrect || 0)),
        dailyGoal: Math.min(500, Math.max(1, Math.trunc(meta.dailyGoal || 10))),
        preferredMode: meta.preferredMode,
        autoCurateEnabled: Boolean(meta.autoCurateEnabled),
        autoCurateIntervalHours: Math.min(168, Math.max(1, Math.trunc(meta.autoCurateIntervalHours || 24))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/meta/state`);
  }
}

export async function fetchCloudWorkspaceSummary(): Promise<CloudSyncStatsSummary | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const uid = user.uid;

  try {
    const metaSnap = await getDoc(doc(db, 'users', uid, 'meta', 'state'));
    const qCol = collection(db, 'users', uid, 'questions');
    const cCol = collection(db, 'users', uid, 'categoryStats');

    const [qCountSnap, cCountSnap] = await Promise.all([
      getCountFromServer(query(qCol, where('ownerId', '==', uid))),
      getCountFromServer(query(cCol, where('ownerId', '==', uid))),
    ]);

    const m = metaSnap.exists() ? metaSnap.data() : {};
    return {
      totalQuestions: qCountSnap.data().count,
      activeQuestions:
        typeof m.activeQuestions === 'number' ? m.activeQuestions : qCountSnap.data().count,
      nextQuestionNumber:
        typeof m.nextQuestionNumber === 'number' ? m.nextQuestionNumber : 1,
      totalScore: typeof m.totalScore === 'number' ? m.totalScore : 0,
      totalAnswered: typeof m.totalAnswered === 'number' ? m.totalAnswered : 0,
      totalCorrect: typeof m.totalCorrect === 'number' ? m.totalCorrect : 0,
      categoryCount: cCountSnap.data().count,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}/meta/state`);
  }
}

/**
 * Uploads normalized question documents, pre-aggregated category KPI docs, workspace meta,
 * and a lightweight integrity manifest using chunked atomic writeBatches.
 */
export async function syncLocalBankToFirestore(
  questions: KnowledgeQuestion[],
  meta: UserKnowledgeMeta,
  onProgress?: (done: number, total: number, label: string) => void
): Promise<CloudUploadReport> {
  const startedAt = performance.now();
  const user = auth.currentUser;
  if (!user) throw new Error('ابتدا با حساب گوگل وارد شوید.');
  if (!user.emailVerified) {
    throw new Error('ایمیل حساب کاربری شما تأیید نشده است.');
  }

  const uid = user.uid;
  await ensureCloudUserWorkspace(meta);

  const qColPath = `users/${uid}/questions`;
  let uploadedQuestions = 0;

  // 0. Preload existing createdAt timestamps (paginated) so repeat upserts preserve immutable createdAt
  const existingCreatedAt = new Map<string, unknown>();
  let cursorDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  while (true) {
    const qPage: Query<DocumentData> = cursorDoc
      ? query(
          collection(db, qColPath),
          where('ownerId', '==', uid),
          orderBy(documentId(), 'asc'),
          startAfter(cursorDoc),
          limit(PULL_PAGE_SIZE)
        )
      : query(
          collection(db, qColPath),
          where('ownerId', '==', uid),
          orderBy(documentId(), 'asc'),
          limit(PULL_PAGE_SIZE)
        );
    const snap: QuerySnapshot<DocumentData> = await getDocs(qPage);
    if (snap.empty) break;
    for (const d of snap.docs) {
      const data = d.data();
      if (data.createdAt !== undefined) {
        existingCreatedAt.set(d.id, data.createdAt);
      }
    }
    if (snap.docs.length < PULL_PAGE_SIZE) break;
    cursorDoc = snap.docs[snap.docs.length - 1];
  }

  // 1. Chunked batched upsert of compact normalized question documents
  for (let i = 0; i < questions.length; i += MAX_BATCH_OPS) {
    const slice = questions.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (let j = 0; j < slice.length; j += 1) {
      const q = slice[j];
      const docId = sanitizeDocId(q.id, 'q');
      const ref = doc(db, qColPath, docId);
      batch.set(ref, serializeQuestionForCloud(uid, q, existingCreatedAt.get(docId)));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, qColPath);
    }
    uploadedQuestions += slice.length;
    onProgress?.(uploadedQuestions, questions.length, 'ارسال سوالات نرمال‌شده به ابر');
  }

  // 2. Single O(N) pass to compute pre-aggregated CategoryStats KPI docs
  const catMap = new Map<
    string,
    {total: number; active: number; answered: number; correct: number}
  >();
  let activeCount = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const isActive = !q.deletedAt;
    if (isActive) activeCount += 1;

    let entry = catMap.get(q.category);
    if (!entry) {
      entry = {total: 0, active: 0, answered: 0, correct: 0};
      catMap.set(q.category, entry);
    }
    entry.total += 1;
    if (isActive) entry.active += 1;
    entry.answered += q.answerHistory.length;
    for (let a = 0; a < q.answerHistory.length; a += 1) {
      if (q.answerHistory[a].isCorrect) entry.correct += 1;
    }
  }

  const catBatch = writeBatch(db);
  for (const [category, stats] of catMap.entries()) {
    const statId = getCategoryStatDocId(category);
    catBatch.set(doc(db, 'users', uid, 'categoryStats', statId), {
      ownerId: uid,
      category: category.slice(0, 80),
      totalQuestions: stats.total,
      activeQuestions: stats.active,
      answeredCount: stats.answered,
      correctCount: stats.correct,
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Update workspace meta & write lightweight snapshot manifest
  const metaRef = doc(db, 'users', uid, 'meta', 'state');
  const existingMetaSnap = await getDoc(metaRef);
  catBatch.set(metaRef, {
    ownerId: uid,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    nextQuestionNumber: Math.max(1, Math.trunc(meta.nextQuestionNumber || 1)),
    totalQuestions: questions.length,
    activeQuestions: activeCount,
    totalScore: Math.max(0, Math.trunc(meta.totalScore || 0)),
    currentStreak: Math.max(0, Math.trunc(meta.currentStreak || 0)),
    bestStreak: Math.max(0, Math.trunc(meta.bestStreak || 0)),
    totalAnswered: Math.max(0, Math.trunc(meta.totalAnswered || 0)),
    totalCorrect: Math.max(0, Math.trunc(meta.totalCorrect || 0)),
    dailyGoal: Math.min(500, Math.max(1, Math.trunc(meta.dailyGoal || 10))),
    preferredMode: meta.preferredMode,
    autoCurateEnabled: Boolean(meta.autoCurateEnabled),
    autoCurateIntervalHours: Math.min(168, Math.max(1, Math.trunc(meta.autoCurateIntervalHours || 24))),
    createdAt: existingMetaSnap.exists()
      ? existingMetaSnap.data().createdAt ?? serverTimestamp()
      : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const manifestId = `snap_${Date.now()}`;
  const checksum = computeBackupChecksum(questions, CURRENT_SCHEMA_VERSION);
  catBatch.set(doc(db, 'users', uid, 'snapshots', manifestId), {
    ownerId: uid,
    label: `همگام‌سازی ابری (${activeCount} سوال فعال)`.slice(0, 120),
    reason: 'manual',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    totalQuestions: questions.length,
    activeQuestions: activeCount,
    nextQuestionNumber: Math.max(1, Math.trunc(meta.nextQuestionNumber || 1)),
    checksum,
    createdAt: serverTimestamp(),
  });

  try {
    await catBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/categoryStats`);
  }

  return {
    uploadedQuestions,
    updatedMeta: true,
    updatedCategories: catMap.size,
    manifestCreated: true,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

/**
 * Pulls all normalized question documents from Firestore using deterministic cursor pagination
 * (`orderBy('codeNumber')`, `orderBy(documentId())`, `startAfter(...)`) bounded per page.
 */
export async function pullCloudBankPaginated(
  onProgress?: (fetched: number) => void
): Promise<CloudPullReport> {
  const startedAt = performance.now();
  const user = auth.currentUser;
  if (!user) throw new Error('ابتدا با حساب گوگل وارد شوید.');
  const uid = user.uid;
  const qColPath = `users/${uid}/questions`;

  const collected: KnowledgeQuestion[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  let pagesFetched = 0;

  while (true) {
    const pageQuery: Query<DocumentData> = lastDoc
      ? query(
          collection(db, qColPath),
          where('ownerId', '==', uid),
          orderBy('codeNumber', 'asc'),
          orderBy(documentId(), 'asc'),
          startAfter(lastDoc),
          limit(PULL_PAGE_SIZE)
        )
      : query(
          collection(db, qColPath),
          where('ownerId', '==', uid),
          orderBy('codeNumber', 'asc'),
          orderBy(documentId(), 'asc'),
          limit(PULL_PAGE_SIZE)
        );

    let snap: QuerySnapshot<DocumentData>;
    try {
      snap = await getDocs(pageQuery);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, qColPath);
    }

    if (snap.empty) break;
    pagesFetched += 1;

    for (const d of snap.docs) {
      const data: DocumentData = d.data();
      const opts = Array.isArray(data.options) && data.options.length === 4
        ? ([
            String(data.options[0]),
            String(data.options[1]),
            String(data.options[2]),
            String(data.options[3]),
          ] as [string, string, string, string])
        : (['-', '-', '-', '-'] as [string, string, string, string]);

      const createdIso =
        data.createdAt && typeof data.createdAt.toDate === 'function'
          ? data.createdAt.toDate().toISOString()
          : new Date().toISOString();
      const updatedIso =
        data.updatedAt && typeof data.updatedAt.toDate === 'function'
          ? data.updatedAt.toDate().toISOString()
          : createdIso;

      collected.push({
        id: d.id,
        code: typeof data.code === 'string' ? data.code : formatQuestionCode(1),
        legacyCodes: Array.isArray(data.legacyCodes) && data.legacyCodes.length > 0
          ? data.legacyCodes.filter((c: unknown): c is string => typeof c === 'string')
          : undefined,
        hash: typeof data.hash === 'string' ? data.hash : '',
        category: data.category as QuestionCategory,
        questionText: typeof data.questionText === 'string' ? data.questionText : '',
        options: opts,
        correctIndex: typeof data.correctIndex === 'number' ? data.correctIndex : 0,
        explanation: typeof data.explanation === 'string' ? data.explanation : '',
        sourceName: typeof data.sourceName === 'string' ? data.sourceName : 'ابر دانانما',
        sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
        curatedBy: typeof data.curatedBy === 'string' ? data.curatedBy : undefined,
        difficulty: data.difficulty as DifficultyLevel,
        origin: (data.origin as QuestionOrigin) || QuestionOrigin.Manual,
        media: (() => {
          let parsedChart: unknown;
          if (typeof data.chartJson === 'string' && data.chartJson.trim()) {
            try {
              parsedChart = JSON.parse(data.chartJson);
            } catch {
              parsedChart = undefined;
            }
          }
          if (!data.formulaLatex && !data.imageUrl && !data.imageCaption && !parsedChart) {
            return undefined;
          }
          return sanitizeQuestionMedia({
            formulaLatex: data.formulaLatex || undefined,
            imageUrl: data.imageUrl || undefined,
            imageCaption: data.imageCaption || undefined,
            chart: parsedChart as KnowledgeQuestion['media'] extends {chart?: infer C} ? C : never,
          });
        })(),
        shownCount: typeof data.shownCount === 'number' ? data.shownCount : 0,
        lastShownAt: typeof data.lastShownAt === 'string' ? data.lastShownAt : null,
        answerHistory: [],
        createdAt: createdIso,
        updatedAt: updatedIso,
        revision: typeof data.revision === 'number' ? data.revision : 1,
        originDeviceId: typeof data.originDeviceId === 'string' ? data.originDeviceId : 'cloud',
        deletedAt: typeof data.deletedAt === 'string' ? data.deletedAt : null,
      });
    }

    onProgress?.(collected.length);
    if (snap.docs.length < PULL_PAGE_SIZE) break;
    lastDoc = snap.docs[snap.docs.length - 1];
  }

  return {
    questions: collected,
    pagesFetched,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

// ---------------------------------------------------------------------------
// Phase 2: Cloud Sync for Leitner States, Collections, Bookmarks & Notes
// ---------------------------------------------------------------------------

export async function uploadLearningBundleToCloud(
  bundle: LearningSyncBundle
): Promise<{uploaded: number}> {
  const user = auth.currentUser;
  if (!user) throw new Error('ابتدا وارد حساب ابری شوید.');
  const uid = user.uid;

  const ops: Array<{ref: ReturnType<typeof doc>; payload: Record<string, unknown>}> = [];

  for (const r of bundle.reviewStates) {
    const docId = sanitizeDocId(r.id, 'rs');
    const payload: Record<string, unknown> = {
      ownerId: uid,
      profileId: r.profileId.slice(0, 128),
      questionId: r.questionId.slice(0, 128),
      box: Math.min(5, Math.max(1, Math.trunc(r.box))),
      easeFactor: Math.min(4.0, Math.max(1.3, Number(r.easeFactor) || 2.5)),
      intervalDays: Math.min(3650, Math.max(0, Number(r.intervalDays) || 0)),
      repetitions: Math.min(100000, Math.max(0, Math.trunc(r.repetitions || 0))),
      lapses: Math.min(100000, Math.max(0, Math.trunc(r.lapses || 0))),
      nextReviewAt: (r.nextReviewAt || r.updatedAt).slice(0, 64),
      revision: Math.max(1, Math.trunc(r.revision || 1)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (r.lastQuality !== null) payload.lastQuality = r.lastQuality;
    if (r.lastReviewedAt) payload.lastReviewedAt = r.lastReviewedAt.slice(0, 64);
    if (r.deletedAt) payload.deletedAt = r.deletedAt.slice(0, 64);
    ops.push({ref: doc(db, 'users', uid, 'reviewStates', docId), payload});
  }

  for (const c of bundle.studyCollections) {
    if (c.name.trim().length < 2) continue;
    const docId = sanitizeDocId(c.id, 'col');
    const payload: Record<string, unknown> = {
      ownerId: uid,
      profileId: c.profileId.slice(0, 128),
      name: c.name.trim().slice(0, 60),
      description: (c.description || '').slice(0, 240),
      color: (c.color || '#0B63A6').slice(0, 20),
      revision: Math.max(1, Math.trunc(c.revision || 1)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (c.deletedAt) payload.deletedAt = c.deletedAt.slice(0, 64);
    ops.push({ref: doc(db, 'users', uid, 'studyCollections', docId), payload});
  }

  for (const b of bundle.bookmarks) {
    const docId = sanitizeDocId(b.id, 'bm');
    const payload: Record<string, unknown> = {
      ownerId: uid,
      profileId: b.profileId.slice(0, 128),
      questionId: b.questionId.slice(0, 128),
      collectionIds: Array.from(new Set(b.collectionIds)).slice(0, 30),
      revision: Math.max(1, Math.trunc(b.revision || 1)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (b.deletedAt) payload.deletedAt = b.deletedAt.slice(0, 64);
    ops.push({ref: doc(db, 'users', uid, 'bookmarks', docId), payload});
  }

  for (const n of bundle.questionNotes) {
    const docId = sanitizeDocId(n.id, 'note');
    const payload: Record<string, unknown> = {
      ownerId: uid,
      profileId: n.profileId.slice(0, 128),
      questionId: n.questionId.slice(0, 128),
      content: (n.content || '').slice(0, 2000),
      revision: Math.max(1, Math.trunc(n.revision || 1)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (n.deletedAt) payload.deletedAt = n.deletedAt.slice(0, 64);
    ops.push({ref: doc(db, 'users', uid, 'questionNotes', docId), payload});
  }

  let uploaded = 0;
  try {
    for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
      const slice = ops.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(db);
      for (const op of slice) {
        const snap = await getDoc(op.ref);
        if (snap.exists()) {
          const existingCreated = snap.data().createdAt;
          const {createdAt: _c, ownerId: _o, profileId: _p, questionId: _q, ...rest} = op.payload;
          void _c;
          void _o;
          void _p;
          void _q;
          batch.update(op.ref, {
            ...rest,
            ...(existingCreated ? {} : {}),
          });
        } else {
          batch.set(op.ref, op.payload);
        }
        uploaded += 1;
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/learning`);
  }

  return {uploaded};
}

export async function pullLearningBundleFromCloud(): Promise<LearningSyncBundle> {
  const user = auth.currentUser;
  if (!user) throw new Error('ابتدا وارد حساب ابری شوید.');
  const uid = user.uid;

  const toIso = (val: unknown): string => {
    if (val && typeof val === 'object' && 'toDate' in val && typeof (val as {toDate: () => Date}).toDate === 'function') {
      return (val as {toDate: () => Date}).toDate().toISOString();
    }
    return typeof val === 'string' ? val : new Date().toISOString();
  };

  try {
    const [rsSnap, colSnap, bmSnap, noteSnap] = await Promise.all([
      getDocs(query(collection(db, 'users', uid, 'reviewStates'), where('ownerId', '==', uid), limit(1000))),
      getDocs(query(collection(db, 'users', uid, 'studyCollections'), where('ownerId', '==', uid), limit(300))),
      getDocs(query(collection(db, 'users', uid, 'bookmarks'), where('ownerId', '==', uid), limit(1000))),
      getDocs(query(collection(db, 'users', uid, 'questionNotes'), where('ownerId', '==', uid), limit(1000))),
    ]);

    const reviewStates: ReviewStateRecord[] = rsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        profileId: String(data.profileId || ''),
        questionId: String(data.questionId || ''),
        box: (Math.min(5, Math.max(1, Number(data.box) || 1)) as ReviewStateRecord['box']),
        easeFactor: Number(data.easeFactor) || 2.5,
        intervalDays: Number(data.intervalDays) || 0,
        repetitions: Number(data.repetitions) || 0,
        lapses: Number(data.lapses) || 0,
        lastQuality:
          typeof data.lastQuality === 'number'
            ? (data.lastQuality as ReviewStateRecord['lastQuality'])
            : null,
        lastReviewedAt: typeof data.lastReviewedAt === 'string' ? data.lastReviewedAt : null,
        nextReviewAt: typeof data.nextReviewAt === 'string' ? data.nextReviewAt : toIso(data.updatedAt),
        updatedAt: toIso(data.updatedAt),
        revision: Number(data.revision) || 1,
        deletedAt: typeof data.deletedAt === 'string' ? data.deletedAt : null,
      };
    });

    const studyCollections: StudyCollectionRecord[] = colSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        profileId: String(data.profileId || ''),
        name: String(data.name || ''),
        description: String(data.description || ''),
        color: String(data.color || '#0B63A6'),
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
        revision: Number(data.revision) || 1,
        deletedAt: typeof data.deletedAt === 'string' ? data.deletedAt : null,
      };
    });

    const bookmarks: BookmarkRecord[] = bmSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        profileId: String(data.profileId || ''),
        questionId: String(data.questionId || ''),
        collectionIds: Array.isArray(data.collectionIds)
          ? data.collectionIds.filter((c): c is string => typeof c === 'string')
          : [],
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
        revision: Number(data.revision) || 1,
        deletedAt: typeof data.deletedAt === 'string' ? data.deletedAt : null,
      };
    });

    const questionNotes: QuestionNoteRecord[] = noteSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        profileId: String(data.profileId || ''),
        questionId: String(data.questionId || ''),
        content: String(data.content || ''),
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
        revision: Number(data.revision) || 1,
        deletedAt: typeof data.deletedAt === 'string' ? data.deletedAt : null,
      };
    });

    return {reviewStates, studyCollections, bookmarks, questionNotes};
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/learning`);
    throw err;
  }
}

