import {SEED_QUESTIONS} from '../data/seedQuestions';
import {IKnowledgeRepository} from '../storage/storageAdapter';
import {
  AnswerRecord,
  BookmarkRecord,
  CreateProfileInput,
  CURRENT_SCHEMA_VERSION,
  DifficultyLevel,
  ExamSessionRecord,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  LearningSyncBundle,
  LocalBackupSnapshot,
  LocalUserProfile,
  NewQuestionInput,
  ProfileAnswerHistoryEntry,
  QuestionCategory,
  QuestionNoteRecord,
  QuestionOrigin,
  QuizSelectionMode,
  ReviewQuality,
  ReviewStateRecord,
  StudyCollectionRecord,
  StudyGuideCache,
  UpdateProfileInput,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {
  applyReviewRating,
  makeCompositeProfileKey,
  qualityFromAnswerCorrectness,
} from '../utils/spacedRepetition';
import {
  addToDuplicateIndex,
  buildDuplicateIndex,
  findDuplicateInIndex,
  hasDuplicateInternalOptions,
  normalizeQuestionHash as sharedNormalizeQuestionHash,
} from '../utils/deduplication';
import {type ProfileQuestionStats} from '../utils/analytics';
import {
  calculateAnswerScoring,
  calculateDifficultyAnswerPoints,
  calculateNegativeMarkingPenalty,
  getDifficultyMeta,
  isLegacyDifficultyValue,
  MAX_STREAK_BONUS,
  normalizeDifficultyLevel,
} from '../utils/difficulty';
import {sanitizeHttpUrl} from '../utils/importExport';
import {sanitizeQuestionMedia} from '../utils/media';
import {
  computeBackupChecksum,
  computeNextSequenceNumber,
  formatQuestionCode,
  normalizeQuestionCode,
} from '../utils/questionCode';
import {
  buildDefaultUsername,
  clampDailyGoal,
  createSaltedPinHash,
  normalizeUsername,
  sanitizeAvatarColor,
  validateDisplayName,
  verifySaltedPinHash,
} from '../utils/profileSecurity';
import {
  cryptoRandomInt,
  cryptoShuffle,
  shuffleOptionsWithCorrectIndex,
} from '../utils/random';

const DB_NAME = 'dananama_knowledge_db';
const DB_VERSION = 6;
const STORE_QUESTIONS = 'questions';
const STORE_META = 'meta';
const STORE_SNAPSHOTS = 'snapshots';
const STORE_PROFILES = 'profiles';
const STORE_PROFILE_HISTORY = 'profileHistory';
const STORE_EXAM_SESSIONS = 'examSessions';
const STORE_REVIEW_STATES = 'reviewStates';
const STORE_STUDY_COLLECTIONS = 'studyCollections';
const STORE_BOOKMARKS = 'bookmarks';
const STORE_QUESTION_NOTES = 'questionNotes';
const MAX_LOCAL_SNAPSHOTS = 6;

function generateId(prefix = 'q'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function getOrCreatePersistentDeviceId(): string {
  const storageKey = 'dananama_device_id';
  try {
    const existing = window.localStorage.getItem(storageKey);
    if (existing) return existing;
    const created = generateId('win');
    window.localStorage.setItem(storageKey, created);
    return created;
  } catch {
    return generateId('win');
  }
}

export const DEFAULT_META: UserKnowledgeMeta = {
  id: 'primary',
  schemaVersion: CURRENT_SCHEMA_VERSION,
  deviceId: 'local-node',
  nextQuestionNumber: 1,
  totalScore: 0,
  currentStreak: 0,
  bestStreak: 0,
  totalAnswered: 0,
  totalCorrect: 0,
  dailyGoal: 10,
  autoCurateEnabled: false,
  autoCurateIntervalHours: 24,
  lastAutoCurateAt: null,
  preferredMode: QuizSelectionMode.Random,
  networkSyncUrl: '',
  autoNetworkSync: false,
  lastSyncedAt: null,
};

export function normalizeQuestionHash(questionText: string): string {
  return sharedNormalizeQuestionHash(questionText);
}

const SEED_DIFFICULTY_BY_HASH = new Map<string, DifficultyLevel>(
  SEED_QUESTIONS.map((seed) => [normalizeQuestionHash(seed.questionText), seed.difficulty])
);

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const oldVersion = event.oldVersion;
      const tx = request.transaction;

      if (oldVersion < 1 || !db.objectStoreNames.contains(STORE_QUESTIONS)) {
        const qStore = db.createObjectStore(STORE_QUESTIONS, {keyPath: 'id'});
        qStore.createIndex('category', 'category', {unique: false});
        qStore.createIndex('hash', 'hash', {unique: false});
        qStore.createIndex('code', 'code', {unique: false});
        qStore.createIndex('shownCount', 'shownCount', {unique: false});
        qStore.createIndex('createdAt', 'createdAt', {unique: false});
        qStore.createIndex('updatedAt', 'updatedAt', {unique: false});
        qStore.createIndex('deletedAt', 'deletedAt', {unique: false});
      } else if (tx) {
        const qStore = tx.objectStore(STORE_QUESTIONS);
        if (!qStore.indexNames.contains('updatedAt')) {
          qStore.createIndex('updatedAt', 'updatedAt', {unique: false});
        }
        if (!qStore.indexNames.contains('deletedAt')) {
          qStore.createIndex('deletedAt', 'deletedAt', {unique: false});
        }
        if (!qStore.indexNames.contains('code')) {
          qStore.createIndex('code', 'code', {unique: false});
        }
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, {keyPath: 'id'});
      }

      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, {keyPath: 'id'});
      }

      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        const pStore = db.createObjectStore(STORE_PROFILES, {keyPath: 'id'});
        pStore.createIndex('username', 'username', {unique: true});
      }

      if (!db.objectStoreNames.contains(STORE_PROFILE_HISTORY)) {
        const hStore = db.createObjectStore(STORE_PROFILE_HISTORY, {keyPath: 'id'});
        hStore.createIndex('profileId', 'profileId', {unique: false});
        hStore.createIndex('answeredAt', 'answeredAt', {unique: false});
        hStore.createIndex('questionId', 'questionId', {unique: false});
      }

      if (!db.objectStoreNames.contains(STORE_EXAM_SESSIONS)) {
        const eStore = db.createObjectStore(STORE_EXAM_SESSIONS, {keyPath: 'id'});
        eStore.createIndex('profileId', 'profileId', {unique: false});
        eStore.createIndex('completedAt', 'completedAt', {unique: false});
        eStore.createIndex('mode', 'mode', {unique: false});
      }

      if (!db.objectStoreNames.contains(STORE_REVIEW_STATES)) {
        const rStore = db.createObjectStore(STORE_REVIEW_STATES, {keyPath: 'id'});
        rStore.createIndex('profileId', 'profileId', {unique: false});
        rStore.createIndex('questionId', 'questionId', {unique: false});
        rStore.createIndex('updatedAt', 'updatedAt', {unique: false});
        rStore.createIndex('nextReviewAt', 'nextReviewAt', {unique: false});
      }

      if (!db.objectStoreNames.contains(STORE_STUDY_COLLECTIONS)) {
        const cStore = db.createObjectStore(STORE_STUDY_COLLECTIONS, {keyPath: 'id'});
        cStore.createIndex('profileId', 'profileId', {unique: false});
        cStore.createIndex('updatedAt', 'updatedAt', {unique: false});
      }

      if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
        const bStore = db.createObjectStore(STORE_BOOKMARKS, {keyPath: 'id'});
        bStore.createIndex('profileId', 'profileId', {unique: false});
        bStore.createIndex('questionId', 'questionId', {unique: false});
        bStore.createIndex('updatedAt', 'updatedAt', {unique: false});
      }

      if (!db.objectStoreNames.contains(STORE_QUESTION_NOTES)) {
        const nStore = db.createObjectStore(STORE_QUESTION_NOTES, {keyPath: 'id'});
        nStore.createIndex('profileId', 'profileId', {unique: false});
        nStore.createIndex('questionId', 'questionId', {unique: false});
        nStore.createIndex('updatedAt', 'updatedAt', {unique: false});
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('خطا در باز کردن دیتابیس محلی'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('خطا در عملیات دیتابیس'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('خطا در تراکنش دیتابیس'));
    tx.onabort = () => reject(tx.error ?? new Error('تراکنش دیتابیس لغو شد'));
  });
}

function upgradeQuestionShape(raw: KnowledgeQuestion, deviceId: string): {
  record: KnowledgeQuestion;
  changed: boolean;
} {
  let changed = false;
  const updatedAt = raw.updatedAt || raw.createdAt || new Date().toISOString();
  const revision = typeof raw.revision === 'number' && raw.revision >= 1 ? raw.revision : 1;
  const originDeviceId = raw.originDeviceId || deviceId;
  const deletedAt = raw.deletedAt === undefined ? null : raw.deletedAt;

  if (
    !raw.updatedAt ||
    typeof raw.revision !== 'number' ||
    !raw.originDeviceId ||
    raw.deletedAt === undefined
  ) {
    changed = true;
  }

  const cleanSourceUrl = sanitizeHttpUrl(raw.sourceUrl);
  if (raw.sourceUrl !== cleanSourceUrl) {
    changed = true;
  }

  const hash = normalizeQuestionHash(raw.questionText);
  if (raw.hash !== hash) {
    changed = true;
  }
  let normalizedDifficulty = normalizeDifficultyLevel(raw.difficulty);
  if (raw.origin === QuestionOrigin.Seed && isLegacyDifficultyValue(raw.difficulty)) {
    normalizedDifficulty = SEED_DIFFICULTY_BY_HASH.get(hash) ?? normalizedDifficulty;
  }
  if (raw.difficulty !== normalizedDifficulty) {
    changed = true;
  }

  const normalizedCode = normalizeQuestionCode(raw.code);
  if (raw.code && raw.code !== normalizedCode && normalizedCode) {
    changed = true;
  }

  const cleanLegacy = Array.isArray(raw.legacyCodes)
    ? Array.from(
        new Set(
          raw.legacyCodes
            .map((c) => normalizeQuestionCode(c))
            .filter((c): c is string => Boolean(c) && c !== normalizedCode)
        )
      )
    : undefined;

  const cleanMedia = sanitizeQuestionMedia(raw.media);

  return {
    record: {
      ...raw,
      code: normalizedCode ?? '',
      legacyCodes: cleanLegacy && cleanLegacy.length > 0 ? cleanLegacy : undefined,
      hash,
      difficulty: normalizedDifficulty,
      sourceUrl: cleanSourceUrl,
      media: cleanMedia,
      updatedAt,
      revision,
      originDeviceId,
      deletedAt,
    },
    changed,
  };
}

function mergeLegacyCodes(
  keepCode: string,
  ...lists: Array<string | readonly string[] | undefined>
): string[] | undefined {
  const set = new Set<string>();
  const normKeep = normalizeQuestionCode(keepCode) ?? keepCode;
  for (const item of lists) {
    if (!item) continue;
    if (typeof item === 'string') {
      const n = normalizeQuestionCode(item);
      if (n && n !== normKeep) set.add(n);
    } else {
      for (const c of item) {
        const n = normalizeQuestionCode(c);
        if (n && n !== normKeep) set.add(n);
      }
    }
  }
  return set.size > 0 ? Array.from(set) : undefined;
}

export function mergeTwoQuestions(
  local: KnowledgeQuestion,
  remote: KnowledgeQuestion
): KnowledgeQuestion {
  const localTime = Date.parse(local.updatedAt || local.createdAt) || 0;
  const remoteTime = Date.parse(remote.updatedAt || remote.createdAt) || 0;
  const remoteWinsContent =
    remoteTime > localTime || (remoteTime === localTime && remote.revision > local.revision);

  const primary = remoteWinsContent ? remote : local;

  // Deterministic set-union of answerHistory by AnswerRecord.id
  const historyMap = new Map<string, AnswerRecord>();
  for (const h of local.answerHistory || []) historyMap.set(h.id, h);
  for (const h of remote.answerHistory || []) historyMap.set(h.id, h);
  const mergedHistory = Array.from(historyMap.values()).sort((a, b) =>
    b.answeredAt.localeCompare(a.answeredAt)
  );

  const localLastShown = local.lastShownAt ? Date.parse(local.lastShownAt) : 0;
  const remoteLastShown = remote.lastShownAt ? Date.parse(remote.lastShownAt) : 0;
  const latestShown =
    localLastShown >= remoteLastShown ? local.lastShownAt : remote.lastShownAt;

  const preservedCode = normalizeQuestionCode(local.code) || normalizeQuestionCode(remote.code) || '';
  const mergedLegacy = mergeLegacyCodes(
    preservedCode,
    local.code,
    remote.code,
    local.legacyCodes,
    remote.legacyCodes
  );

  return {
    ...primary,
    id: local.id, // Preserve local store key
    code: preservedCode,
    legacyCodes: mergedLegacy,
    hash: primary.hash || normalizeQuestionHash(primary.questionText),
    shownCount: Math.max(local.shownCount || 0, remote.shownCount || 0),
    lastShownAt: latestShown ?? null,
    answerHistory: mergedHistory,
    updatedAt:
      remoteTime >= localTime ? remote.updatedAt : local.updatedAt,
    revision: Math.max(local.revision || 1, remote.revision || 1),
  };
}

export async function initializeDatabase(): Promise<{
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
}> {
  const db = await openDatabase();
  const deviceId = getOrCreatePersistentDeviceId();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  const existingAll = (await reqToPromise(qStore.getAll())) as KnowledgeQuestion[];

  const rawMeta = (await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;
  let nextSeq =
    typeof rawMeta?.nextQuestionNumber === 'number' && rawMeta.nextQuestionNumber >= 1
      ? Math.trunc(rawMeta.nextQuestionNumber)
      : 1;

  const finalRecords: KnowledgeQuestion[] = [];

  if (existingAll.length === 0) {
    const now = new Date().toISOString();
    for (const seed of SEED_QUESTIONS) {
      const placed = shuffleOptionsWithCorrectIndex(seed.options, seed.correctIndex);
      const code = formatQuestionCode(nextSeq++);
      const item: KnowledgeQuestion = {
        id: generateId('seed'),
        code,
        hash: normalizeQuestionHash(seed.questionText),
        category: seed.category,
        questionText: seed.questionText.trim(),
        options: placed.options,
        correctIndex: placed.correctIndex,
        explanation: seed.explanation.trim(),
        sourceName: seed.sourceName.trim(),
        sourceUrl: seed.sourceUrl?.trim() || undefined,
        difficulty: seed.difficulty,
        media: sanitizeQuestionMedia(seed.media),
        shownCount: 0,
        lastShownAt: null,
        answerHistory: [],
        createdAt: now,
        updatedAt: now,
        revision: 1,
        originDeviceId: deviceId,
        deletedAt: null,
        origin: seed.origin ?? QuestionOrigin.Seed,
      };
      qStore.put(item);
      finalRecords.push(item);
    }
  } else {
    // Seamless v1/v2/v3 -> v4 record migration with stable sequential DN-xxxx codes
    const sortedExisting = [...existingAll].sort((a, b) => {
      const tDiff = (a.createdAt || '').localeCompare(b.createdAt || '');
      if (tDiff !== 0) return tDiff;
      return (a.id || '').localeCompare(b.id || '');
    });

    const usedCodes = new Set<string>();
    const migratedRecords: Array<{record: KnowledgeQuestion; changed: boolean}> = [];
    for (const item of sortedExisting) {
      const migrated = upgradeQuestionShape(item, deviceId);
      if (migrated.record.code && !usedCodes.has(migrated.record.code)) {
        usedCodes.add(migrated.record.code);
      } else {
        migrated.record.code = '';
      }
      migratedRecords.push(migrated);
    }

    nextSeq = computeNextSequenceNumber(Array.from(usedCodes), nextSeq);

    const existingHashes = new Set<string>();
    for (const entry of migratedRecords) {
      if (!entry.record.code) {
        entry.record.code = formatQuestionCode(nextSeq++);
        usedCodes.add(entry.record.code);
        entry.changed = true;
      }
      existingHashes.add(entry.record.hash);
      if (entry.changed) {
        qStore.put(entry.record);
      }
      if (!entry.record.deletedAt) {
        finalRecords.push(entry.record);
      }
    }

    // Add starter questions for newly introduced categories without duplicating or restoring deleted items
    const now = new Date().toISOString();
    for (const seed of SEED_QUESTIONS) {
      const seedHash = normalizeQuestionHash(seed.questionText);
      if (!existingHashes.has(seedHash)) {
        const placed = shuffleOptionsWithCorrectIndex(seed.options, seed.correctIndex);
        const code = formatQuestionCode(nextSeq++);
        const item: KnowledgeQuestion = {
          id: generateId('seed'),
          code,
          hash: seedHash,
          category: seed.category,
          questionText: seed.questionText.trim(),
          options: placed.options,
          correctIndex: placed.correctIndex,
          explanation: seed.explanation.trim(),
          sourceName: seed.sourceName.trim(),
          sourceUrl: seed.sourceUrl?.trim() || undefined,
          difficulty: seed.difficulty,
          media: sanitizeQuestionMedia(seed.media),
          shownCount: 0,
          lastShownAt: null,
          answerHistory: [],
          createdAt: now,
          updatedAt: now,
          revision: 1,
          originDeviceId: deviceId,
          deletedAt: null,
          origin: seed.origin ?? QuestionOrigin.Seed,
        };
        qStore.put(item);
        existingHashes.add(seedHash);
        finalRecords.push(item);
      }
    }
  }

  const meta: UserKnowledgeMeta = {
    ...DEFAULT_META,
    ...rawMeta,
    id: 'primary',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    nextQuestionNumber: nextSeq,
    dailyGoal:
      typeof rawMeta?.dailyGoal === 'number' && rawMeta.dailyGoal >= 1
        ? Math.min(200, Math.trunc(rawMeta.dailyGoal))
        : DEFAULT_META.dailyGoal,
    deviceId: rawMeta?.deviceId && rawMeta.deviceId !== 'local-node' ? rawMeta.deviceId : deviceId,
    networkSyncUrl: rawMeta?.networkSyncUrl ?? '',
    autoNetworkSync: rawMeta?.autoNetworkSync ?? false,
    lastSyncedAt: rawMeta?.lastSyncedAt ?? null,
  };
  mStore.put(meta);

  await txDone(tx);
  finalRecords.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {questions: finalRecords, meta};
}

export async function getAllQuestions(): Promise<KnowledgeQuestion[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readonly');
  const store = tx.objectStore(STORE_QUESTIONS);
  const all = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];
  await txDone(tx);
  return all
    .filter((q) => !q.deletedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getAllQuestionsIncludingDeleted(): Promise<KnowledgeQuestion[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readonly');
  const store = tx.objectStore(STORE_QUESTIONS);
  const all = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];
  await txDone(tx);
  return all;
}

export async function getPendingSyncChanges(sinceIso: string | null): Promise<KnowledgeQuestion[]> {
  const all = await getAllQuestionsIncludingDeleted();
  if (!sinceIso) return all;
  const sinceMs = Date.parse(sinceIso) || 0;
  return all.filter((q) => (Date.parse(q.updatedAt || q.createdAt) || 0) > sinceMs);
}

export async function getMetaStats(): Promise<UserKnowledgeMeta> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_META, 'readonly');
  const store = tx.objectStore(STORE_META);
  const raw = (await reqToPromise(store.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;
  await txDone(tx);
  return {
    ...DEFAULT_META,
    ...raw,
    deviceId: raw?.deviceId || getOrCreatePersistentDeviceId(),
  };
}

export async function updateMetaStats(patch: Partial<UserKnowledgeMeta>): Promise<UserKnowledgeMeta> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_META, 'readwrite');
  const store = tx.objectStore(STORE_META);
  const current = ((await reqToPromise(store.get('primary'))) as Partial<UserKnowledgeMeta> | undefined) ?? {};
  const updated: UserKnowledgeMeta = {
    ...DEFAULT_META,
    ...current,
    ...patch,
    id: 'primary',
    schemaVersion: CURRENT_SCHEMA_VERSION,
  };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function incrementQuestionShown(questionId: string): Promise<KnowledgeQuestion | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const q = (await reqToPromise(store.get(questionId))) as KnowledgeQuestion | undefined;
  if (!q || q.deletedAt) {
    await txDone(tx);
    return null;
  }
  const now = new Date().toISOString();
  const updated: KnowledgeQuestion = {
    ...q,
    shownCount: q.shownCount + 1,
    lastShownAt: now,
    updatedAt: now,
    revision: (q.revision || 1) + 1,
  };
  store.put(updated);
  await txDone(tx);
  return updated;
}

function getPointsForDifficulty(difficulty: DifficultyLevel, newStreak: number): number {
  return calculateDifficultyAnswerPoints(difficulty, newStreak).totalPoints;
}

export async function recordQuestionAnswer(
  questionId: string,
  selectedIndex: number
): Promise<{
  question: KnowledgeQuestion;
  meta: UserKnowledgeMeta;
  answerRecord: AnswerRecord;
}> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  const q = (await reqToPromise(qStore.get(questionId))) as KnowledgeQuestion | undefined;
  if (!q) {
    throw new Error('سوال مورد نظر در دیتابیس یافت نشد');
  }

  const rawMeta = (await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;
  const meta: UserKnowledgeMeta = {
    ...DEFAULT_META,
    ...rawMeta,
    deviceId: rawMeta?.deviceId || getOrCreatePersistentDeviceId(),
  };

  const isCorrect = selectedIndex === q.correctIndex;
  const newStreak = isCorrect ? meta.currentStreak + 1 : 0;
  const pointsEarned = isCorrect ? getPointsForDifficulty(q.difficulty, newStreak) : 0;
  const now = new Date().toISOString();

  const answerRecord: AnswerRecord = {
    id: generateId('ans'),
    answeredAt: now,
    selectedIndex,
    correctIndex: q.correctIndex,
    isCorrect,
    pointsEarned,
    deviceId: meta.deviceId,
  };

  const updatedQuestion: KnowledgeQuestion = {
    ...q,
    answerHistory: [answerRecord, ...q.answerHistory],
    updatedAt: now,
    revision: (q.revision || 1) + 1,
  };

  const updatedMeta: UserKnowledgeMeta = {
    ...meta,
    id: 'primary',
    totalScore: meta.totalScore + pointsEarned,
    currentStreak: newStreak,
    bestStreak: Math.max(meta.bestStreak, newStreak),
    totalAnswered: meta.totalAnswered + 1,
    totalCorrect: meta.totalCorrect + (isCorrect ? 1 : 0),
  };

  qStore.put(updatedQuestion);
  mStore.put(updatedMeta);
  await txDone(tx);

  return {question: updatedQuestion, meta: updatedMeta, answerRecord};
}

function shuffleOptionsWithIndex(
  options: [string, string, string, string],
  correctIndex: number
): {options: [string, string, string, string]; correctIndex: number} {
  return shuffleOptionsWithCorrectIndex(options, correctIndex);
}

export async function addQuestionsDeduplicated(
  inputs: NewQuestionInput[],
  options?: {skipSimilar?: boolean}
): Promise<{
  added: KnowledgeQuestion[];
  skippedDuplicates: number;
  skippedSimilar: number;
}> {
  const skipSimilar = options?.skipSimilar ?? true;
  const db = await openDatabase();
  const deviceId = getOrCreatePersistentDeviceId();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);
  const existing = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];
  const rawMeta = (await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;

  const byHash = new Map<string, KnowledgeQuestion>();
  const usedCodes = new Set<string>();
  const activeExisting: KnowledgeQuestion[] = [];
  for (const item of existing) {
    const upgradedHash = normalizeQuestionHash(item.questionText);
    byHash.set(upgradedHash, item);
    if (item.code) {
      const nCode = normalizeQuestionCode(item.code);
      if (nCode) usedCodes.add(nCode);
    }
    if (item.legacyCodes) {
      for (const lc of item.legacyCodes) {
        const nLc = normalizeQuestionCode(lc);
        if (nLc) usedCodes.add(nLc);
      }
    }
    if (!item.deletedAt) {
      activeExisting.push({...item, hash: upgradedHash});
    }
  }
  let nextSeq = computeNextSequenceNumber(Array.from(usedCodes), rawMeta?.nextQuestionNumber);
  const dupIndex = buildDuplicateIndex(activeExisting);

  const added: KnowledgeQuestion[] = [];
  let skippedDuplicates = 0;
  let skippedSimilar = 0;
  const now = new Date().toISOString();

  for (const input of inputs) {
    const cleanText = input.questionText?.trim();
    if (!cleanText || !Array.isArray(input.options) || input.options.length !== 4) {
      continue;
    }

    const cleanOptions: [string, string, string, string] = [
      String(input.options[0]).trim(),
      String(input.options[1]).trim(),
      String(input.options[2]).trim(),
      String(input.options[3]).trim(),
    ];

    if (cleanOptions.some((o) => !o) || hasDuplicateInternalOptions(cleanOptions)) {
      continue;
    }

    const safeCorrectIndex =
      Number.isInteger(input.correctIndex) && input.correctIndex >= 0 && input.correctIndex <= 3
        ? input.correctIndex
        : 0;

    const hash = normalizeQuestionHash(cleanText);
    const existingItem = byHash.get(hash);

    if (existingItem && !existingItem.deletedAt) {
      skippedDuplicates += 1;
      continue;
    }

    const match = findDuplicateInIndex(
      {questionText: cleanText, options: cleanOptions, correctIndex: safeCorrectIndex},
      dupIndex
    );

    if (match.kind === 'exact') {
      skippedDuplicates += 1;
      continue;
    }
    if (match.kind === 'similar' && skipSimilar) {
      skippedSimilar += 1;
      continue;
    }

    const origin = input.origin ?? QuestionOrigin.Manual;
    const finalPlacement =
      origin === QuestionOrigin.Manual
        ? {options: cleanOptions, correctIndex: safeCorrectIndex}
        : shuffleOptionsWithIndex(cleanOptions, safeCorrectIndex);

    const requestedCode = normalizeQuestionCode(input.code);
    let assignedCode = existingItem?.code ? normalizeQuestionCode(existingItem.code) : null;
    if (!assignedCode) {
      if (requestedCode && !usedCodes.has(requestedCode)) {
        assignedCode = requestedCode;
      } else {
        assignedCode = formatQuestionCode(nextSeq++);
      }
    }
    usedCodes.add(assignedCode);
    nextSeq = computeNextSequenceNumber([assignedCode], nextSeq);

    const record: KnowledgeQuestion = {
      id: existingItem ? existingItem.id : generateId('q'),
      code: assignedCode,
      legacyCodes: existingItem?.legacyCodes,
      hash,
      category: Object.values(QuestionCategory).includes(input.category)
        ? input.category
        : QuestionCategory.ScienceTech,
      questionText: cleanText,
      options: finalPlacement.options,
      correctIndex: finalPlacement.correctIndex,
      explanation: (input.explanation || 'توضیح تکمیلی ثبت نشده است.').trim(),
      sourceName: (input.sourceName || 'منبع کاربر').trim(),
      sourceUrl: sanitizeHttpUrl(input.sourceUrl),
      curatedBy: input.curatedBy?.trim() || undefined,
      difficulty: normalizeDifficultyLevel(input.difficulty, DifficultyLevel.Level5),
      media: sanitizeQuestionMedia(input.media),
      shownCount: existingItem ? existingItem.shownCount : 0,
      lastShownAt: existingItem ? existingItem.lastShownAt : null,
      answerHistory: existingItem ? existingItem.answerHistory : [],
      createdAt: existingItem ? existingItem.createdAt : now,
      updatedAt: now,
      revision: existingItem ? (existingItem.revision || 1) + 1 : 1,
      originDeviceId: deviceId,
      deletedAt: null,
      origin,
    };

    byHash.set(hash, record);
    addToDuplicateIndex(dupIndex, record);
    store.put(record);
    added.push(record);
  }

  if (added.length > 0) {
    mStore.put({
      ...DEFAULT_META,
      ...rawMeta,
      id: 'primary',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      nextQuestionNumber: nextSeq,
      deviceId: rawMeta?.deviceId || deviceId,
    });
  }

  await txDone(tx);
  return {added, skippedDuplicates, skippedSimilar};
}

export async function correctQuestionRecord(
  updated: KnowledgeQuestion,
  recalculatePastAnswers = true
): Promise<{question: KnowledgeQuestion; meta: UserKnowledgeMeta}> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  const existing = (await reqToPromise(qStore.get(updated.id))) as KnowledgeQuestion | undefined;
  const rawMeta = (await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;
  const meta: UserKnowledgeMeta = {
    ...DEFAULT_META,
    ...rawMeta,
    deviceId: rawMeta?.deviceId || getOrCreatePersistentDeviceId(),
  };

  let nextHistory = updated.answerHistory;
  let nextMeta: UserKnowledgeMeta = meta;

  const cleanDifficulty = normalizeDifficultyLevel(updated.difficulty);

  if (existing && recalculatePastAnswers && existing.answerHistory.length > 0) {
    let oldCorrectCount = 0;
    let oldScoreSum = 0;
    let newCorrectCount = 0;
    let newScoreSum = 0;

    const oldNormDifficulty = normalizeDifficultyLevel(existing.difficulty);
    const oldBasePts = getDifficultyMeta(oldNormDifficulty).basePoints;
    const newBasePts = getDifficultyMeta(cleanDifficulty).basePoints;
    const difficultyChanged = oldNormDifficulty !== cleanDifficulty;

    nextHistory = existing.answerHistory.map((rec) => {
      if (rec.isCorrect) oldCorrectCount += 1;
      oldScoreSum += rec.pointsEarned;

      const isNowCorrect = rec.selectedIndex === updated.correctIndex;
      let newPts = 0;
      if (isNowCorrect) {
        if (rec.isCorrect && rec.pointsEarned > 0) {
          if (difficultyChanged) {
            const preservedBonus = Math.min(
              MAX_STREAK_BONUS,
              Math.max(0, rec.pointsEarned - oldBasePts)
            );
            newPts = newBasePts + preservedBonus;
          } else {
            newPts = rec.pointsEarned;
          }
        } else {
          newPts = newBasePts;
        }
      }

      if (isNowCorrect) newCorrectCount += 1;
      newScoreSum += newPts;

      return {
        ...rec,
        correctIndex: updated.correctIndex,
        isCorrect: isNowCorrect,
        pointsEarned: newPts,
      };
    });

    nextMeta = {
      ...meta,
      totalCorrect: Math.max(0, meta.totalCorrect - oldCorrectCount + newCorrectCount),
      totalScore: Math.max(0, meta.totalScore - oldScoreSum + newScoreSum),
    };
  }

  const nextHash = normalizeQuestionHash(updated.questionText);
  const hashMatches = (await reqToPromise(
    qStore.index('hash').getAll(nextHash)
  )) as KnowledgeQuestion[];
  const conflicting = hashMatches.find(
    (item) => !item.deletedAt && item.id !== updated.id
  );
  if (conflicting) {
    throw new Error('متن جدید این سوال با یک سوال فعال دیگر در بانک کاملاً تکراری است.');
  }

  const now = new Date().toISOString();
  const clean: KnowledgeQuestion = {
    ...updated,
    code: existing?.code || updated.code || '',
    legacyCodes: existing?.legacyCodes ?? updated.legacyCodes,
    difficulty: cleanDifficulty,
    questionText: updated.questionText.trim(),
    options: [
      updated.options[0].trim(),
      updated.options[1].trim(),
      updated.options[2].trim(),
      updated.options[3].trim(),
    ],
    explanation: updated.explanation.trim(),
    sourceName: updated.sourceName.trim(),
    sourceUrl: sanitizeHttpUrl(updated.sourceUrl),
    media: sanitizeQuestionMedia(updated.media),
    hash: nextHash,
    answerHistory: nextHistory,
    updatedAt: now,
    revision: (existing?.revision ?? updated.revision ?? 1) + 1,
    originDeviceId: updated.originDeviceId || meta.deviceId,
    deletedAt: updated.deletedAt ?? null,
  };

  qStore.put(clean);
  mStore.put(nextMeta);
  await txDone(tx);
  return {question: clean, meta: nextMeta};
}

export async function mergeDuplicateQuestionRecords(
  keepId: string,
  duplicateIds: string[]
): Promise<{kept: KnowledgeQuestion; removedCount: number}> {
  const uniqueDupIds = Array.from(new Set(duplicateIds.filter((id) => id && id !== keepId)));
  if (uniqueDupIds.length === 0) {
    throw new Error('حداقل یک سوال تکراری برای ادغام باید مشخص شود.');
  }

  const db = await openDatabase();
  const deviceId = getOrCreatePersistentDeviceId();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);

  const keep = (await reqToPromise(store.get(keepId))) as KnowledgeQuestion | undefined;
  if (!keep || keep.deletedAt) {
    throw new Error('سوال مبنا در دیتابیس یافت نشد.');
  }

  const historyMap = new Map<string, AnswerRecord>();
  for (const h of keep.answerHistory || []) historyMap.set(h.id, h);

  let totalShown = keep.shownCount || 0;
  let latestShownMs = keep.lastShownAt ? Date.parse(keep.lastShownAt) || 0 : 0;
  let latestShownIso = keep.lastShownAt ?? null;
  let bestExplanation = keep.explanation || '';
  let bestSourceName = keep.sourceName || '';
  let bestSourceUrl = sanitizeHttpUrl(keep.sourceUrl);
  let bestMedia = sanitizeQuestionMedia(keep.media);
  let bestCuratedBy = keep.curatedBy;
  let maxRevision = keep.revision || 1;
  let removedCount = 0;
  const absorbedLegacy = new Set<string>(keep.legacyCodes ?? []);
  const now = new Date().toISOString();

  for (const dupId of uniqueDupIds) {
    const dup = (await reqToPromise(store.get(dupId))) as KnowledgeQuestion | undefined;
    if (!dup || dup.deletedAt) continue;

    if (dup.code && dup.code !== keep.code) {
      const normDupCode = normalizeQuestionCode(dup.code);
      if (normDupCode) absorbedLegacy.add(normDupCode);
    }
    if (dup.legacyCodes) {
      for (const lc of dup.legacyCodes) {
        const normLc = normalizeQuestionCode(lc);
        if (normLc && normLc !== keep.code) absorbedLegacy.add(normLc);
      }
    }

    totalShown += dup.shownCount || 0;
    const dupShownMs = dup.lastShownAt ? Date.parse(dup.lastShownAt) || 0 : 0;
    if (dupShownMs > latestShownMs) {
      latestShownMs = dupShownMs;
      latestShownIso = dup.lastShownAt;
    }

    for (const h of dup.answerHistory || []) {
      historyMap.set(h.id, h);
    }

    if ((dup.explanation || '').trim().length > bestExplanation.trim().length) {
      bestExplanation = dup.explanation.trim();
    }
    if (!bestSourceName && dup.sourceName) {
      bestSourceName = dup.sourceName;
    }
    if (!bestSourceUrl && dup.sourceUrl) {
      bestSourceUrl = sanitizeHttpUrl(dup.sourceUrl);
    }
    if (!bestMedia && dup.media) {
      bestMedia = sanitizeQuestionMedia(dup.media);
    }
    if (!bestCuratedBy && dup.curatedBy) {
      bestCuratedBy = dup.curatedBy;
    }
    maxRevision = Math.max(maxRevision, dup.revision || 1);

    // Soft-delete redundant duplicate so LAN sync propagates removal cleanly
    store.put({
      ...dup,
      deletedAt: now,
      updatedAt: now,
      revision: (dup.revision || 1) + 1,
      originDeviceId: dup.originDeviceId || deviceId,
    });
    removedCount += 1;
  }

  const mergedHistory = Array.from(historyMap.values()).sort((a, b) =>
    b.answeredAt.localeCompare(a.answeredAt)
  );

  const kept: KnowledgeQuestion = {
    ...keep,
    legacyCodes: mergeLegacyCodes(keep.code, Array.from(absorbedLegacy)),
    hash: normalizeQuestionHash(keep.questionText),
    shownCount: totalShown,
    lastShownAt: latestShownIso,
    answerHistory: mergedHistory,
    explanation: bestExplanation || keep.explanation,
    sourceName: bestSourceName || keep.sourceName,
    sourceUrl: bestSourceUrl,
    media: bestMedia,
    curatedBy: bestCuratedBy,
    updatedAt: now,
    revision: maxRevision + 1,
    originDeviceId: keep.originDeviceId || deviceId,
    deletedAt: null,
  };

  store.put(kept);
  await txDone(tx);
  return {kept, removedCount};
}

export async function deleteQuestionRecord(questionId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const existing = (await reqToPromise(store.get(questionId))) as KnowledgeQuestion | undefined;
  if (existing) {
    const now = new Date().toISOString();
    // Soft-delete tombstone for network synchronization integrity
    store.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
      revision: (existing.revision || 1) + 1,
    });
  }
  await txDone(tx);
}

export async function applyRemoteSyncChanges(
  remoteQuestions: KnowledgeQuestion[]
): Promise<{inserted: number; merged: number}> {
  if (!remoteQuestions || remoteQuestions.length === 0) {
    return {inserted: 0, merged: 0};
  }

  const db = await openDatabase();
  const deviceId = getOrCreatePersistentDeviceId();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);
  const existing = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];
  const rawMeta = (await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;

  const byId = new Map<string, KnowledgeQuestion>();
  const byHash = new Map<string, KnowledgeQuestion>();
  const usedCodes = new Set<string>();
  for (const item of existing) {
    byId.set(item.id, item);
    byHash.set(item.hash, item);
    if (item.code) {
      const nCode = normalizeQuestionCode(item.code);
      if (nCode) usedCodes.add(nCode);
    }
  }
  let nextSeq = computeNextSequenceNumber(Array.from(usedCodes), rawMeta?.nextQuestionNumber);

  let inserted = 0;
  let merged = 0;

  for (const rawRemote of remoteQuestions) {
    if (!rawRemote.questionText || !Array.isArray(rawRemote.options) || rawRemote.options.length !== 4) {
      continue;
    }
    const {record: remote} = upgradeQuestionShape(rawRemote, rawRemote.originDeviceId || deviceId);
    const local = byId.get(remote.id) ?? byHash.get(remote.hash);

    if (!local) {
      let codeToUse = normalizeQuestionCode(remote.code);
      if (!codeToUse || usedCodes.has(codeToUse)) {
        codeToUse = formatQuestionCode(nextSeq++);
      }
      usedCodes.add(codeToUse);
      nextSeq = computeNextSequenceNumber([codeToUse], nextSeq);
      const insertedRecord: KnowledgeQuestion = {
        ...remote,
        code: codeToUse,
      };
      store.put(insertedRecord);
      byId.set(insertedRecord.id, insertedRecord);
      byHash.set(insertedRecord.hash, insertedRecord);
      inserted += 1;
    } else {
      const combined = mergeTwoQuestions(local, remote);
      if (!combined.code) {
        combined.code = formatQuestionCode(nextSeq++);
        usedCodes.add(combined.code);
      }
      store.put(combined);
      byId.set(combined.id, combined);
      byHash.set(combined.hash, combined);
      merged += 1;
    }
  }

  mStore.put({
    ...DEFAULT_META,
    ...rawMeta,
    id: 'primary',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    nextQuestionNumber: nextSeq,
    deviceId: rawMeta?.deviceId || deviceId,
  });

  await txDone(tx);
  return {inserted, merged};
}

function pickCryptographicRandom(
  candidates: KnowledgeQuestion[],
  excludeId?: string | null,
  recentIds?: readonly string[]
): KnowledgeQuestion {
  let working = candidates;
  if (working.length > 1 && excludeId) {
    working = working.filter((q) => q.id !== excludeId);
  }
  if (working.length > 1 && recentIds && recentIds.length > 0) {
    const recentSet = new Set(recentIds);
    const fresh = working.filter((q) => !recentSet.has(q.id));
    if (fresh.length > 0) {
      working = fresh;
    }
  }
  const shuffled = cryptoShuffle(working);
  return shuffled[cryptoRandomInt(shuffled.length)];
}

export function selectNextQuestion(
  questions: KnowledgeQuestion[],
  options: {
    categories: QuestionCategory[];
    difficulty?: DifficultyLevel | 'ALL';
    mode: QuizSelectionMode;
    excludeId?: string | null;
    recentIds?: readonly string[];
    profileStatsMap?: ReadonlyMap<string, ProfileQuestionStats>;
  }
): {question: KnowledgeQuestion | null; fallbackReason?: string} {
  const selectedCategorySet =
    options.categories.length > 0 ? new Set(options.categories) : null;

  let pool = questions.filter((q) => {
    if (q.deletedAt) return false;
    if (selectedCategorySet && !selectedCategorySet.has(q.category)) return false;
    if (
      options.difficulty &&
      options.difficulty !== 'ALL' &&
      normalizeDifficultyLevel(q.difficulty) !== options.difficulty
    ) {
      return false;
    }
    return true;
  });

  if (pool.length === 0) {
    return {question: null};
  }

  if (pool.length > 1 && options.excludeId) {
    pool = pool.filter((q) => q.id !== options.excludeId);
  }

  const pMap = options.profileStatsMap;

  if (options.mode === QuizSelectionMode.ReviewMistakes) {
    const mistaken = pool.filter((q) => {
      if (pMap) {
        const ps = pMap.get(q.id);
        return Boolean(ps && ps.lastIsCorrect === false);
      }
      if (q.answerHistory.length === 0) return false;
      const latest = q.answerHistory[0];
      return !latest.isCorrect;
    });
    if (mistaken.length > 0) {
      return {
        question: pickCryptographicRandom(mistaken, options.excludeId, options.recentIds),
      };
    }
    return {
      question: pickCryptographicRandom(pool, options.excludeId, options.recentIds),
      fallbackReason: 'با این فیلترها سوالِ دارای پاسخ نادرست اخیر یافت نشد؛ یک سوال تصادفی نمایش داده شد.',
    };
  }

  if (options.mode === QuizSelectionMode.SmartReview) {
    const nowMs = Date.now();
    const scored = cryptoShuffle(pool).map((q) => {
      let totalAns: number;
      let correctAns: number;
      let lastIsCorrect: boolean | null;
      let lastTimestampIso: string | null;
      let effectiveShown: number;

      if (pMap) {
        const ps = pMap.get(q.id);
        totalAns = ps?.totalAns ?? 0;
        correctAns = ps?.correctAns ?? 0;
        lastIsCorrect = ps?.lastIsCorrect ?? null;
        lastTimestampIso = ps?.lastAnsweredAt ?? null;
        effectiveShown = totalAns;
      } else {
        const history = q.answerHistory || [];
        totalAns = history.length;
        correctAns = 0;
        for (let i = 0; i < history.length; i += 1) {
          if (history[i].isCorrect) correctAns += 1;
        }
        lastIsCorrect = history[0] ? history[0].isCorrect : null;
        lastTimestampIso = q.lastShownAt;
        effectiveShown = q.shownCount;
      }

      const errorRate = totalAns > 0 ? 1 - correctAns / totalAns : 0.45;
      const daysSinceShown = lastTimestampIso
        ? Math.max(0, (nowMs - Date.parse(lastTimestampIso)) / (1000 * 60 * 60 * 24))
        : 14;
      let priority = errorRate * 55 + Math.min(30, daysSinceShown * 3.5);
      if (effectiveShown === 0) priority += 25;
      if (lastIsCorrect === false) priority += 35;
      if (lastIsCorrect === true && daysSinceShown < 0.25) priority -= 25;
      return {q, priority};
    });
    scored.sort((a, b) => b.priority - a.priority);
    const topBandSize = Math.min(scored.length, Math.max(2, Math.ceil(scored.length * 0.3)));
    const topBand = scored.slice(0, topBandSize).map((item) => item.q);
    return {
      question: pickCryptographicRandom(topBand, options.excludeId, options.recentIds),
    };
  }

  if (options.mode === QuizSelectionMode.UnseenFirst) {
    const getCount = (q: KnowledgeQuestion) => (pMap ? pMap.get(q.id)?.totalAns ?? 0 : q.shownCount);
    const unseen = pool.filter((q) => getCount(q) === 0);
    if (unseen.length > 0) {
      return {
        question: pickCryptographicRandom(unseen, options.excludeId, options.recentIds),
      };
    }
    // Safe O(N) loop avoids call-stack RangeError on 100k+ question banks
    let minShown = Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      const c = getCount(pool[i]);
      if (c < minShown) minShown = c;
    }
    const leastShown = pool.filter((q) => getCount(q) === minShown);
    return {
      question: pickCryptographicRandom(leastShown, options.excludeId, options.recentIds),
    };
  }

  return {
    question: pickCryptographicRandom(pool, options.excludeId, options.recentIds),
  };
}

export async function listAllProfileHistories(): Promise<ProfileAnswerHistoryEntry[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROFILE_HISTORY, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_PROFILE_HISTORY).getAll()
  )) as ProfileAnswerHistoryEntry[];
  await txDone(tx);
  return rows;
}

export async function listAllExamSessions(): Promise<ExamSessionRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_EXAM_SESSIONS, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_EXAM_SESSIONS).getAll()
  )) as ExamSessionRecord[];
  await txDone(tx);
  return rows.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const rows = (await reqToPromise(tx.objectStore(storeName).getAll())) as T[];
  await txDone(tx);
  return rows;
}

export async function exportFullBackup(
  source: 'client' | 'snapshot' = 'client'
): Promise<KnowledgeBackupPayload> {
  const [
    questions,
    meta,
    profiles,
    profileHistory,
    examSessions,
    reviewStates,
    studyCollections,
    bookmarks,
    questionNotes,
  ] = await Promise.all([
    getAllQuestionsIncludingDeleted(),
    getMetaStats(),
    listProfiles(),
    listAllProfileHistories(),
    listAllExamSessions(),
    getAllFromStore<ReviewStateRecord>(STORE_REVIEW_STATES),
    getAllFromStore<StudyCollectionRecord>(STORE_STUDY_COLLECTIONS),
    getAllFromStore<BookmarkRecord>(STORE_BOOKMARKS),
    getAllFromStore<QuestionNoteRecord>(STORE_QUESTION_NOTES),
  ]);
  const checksum = computeBackupChecksum(questions, CURRENT_SCHEMA_VERSION);
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appName: 'دانانما',
    deviceId: meta.deviceId,
    source,
    checksum,
    meta,
    questions,
    profiles,
    profileHistory,
    examSessions,
    reviewStates,
    studyCollections,
    bookmarks,
    questionNotes,
  };
}

export async function listLocalSnapshots(): Promise<LocalBackupSnapshot[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
  const store = tx.objectStore(STORE_SNAPSHOTS);
  const all = (await reqToPromise(store.getAll())) as LocalBackupSnapshot[];
  await txDone(tx);
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createLocalSnapshot(
  label?: string,
  reason: 'manual' | 'auto-pre-restore' = 'manual'
): Promise<LocalBackupSnapshot> {
  const payload = await exportFullBackup('snapshot');
  const activeQuestions = payload.questions.filter((q) => !q.deletedAt).length;
  const serialized = JSON.stringify(payload);
  const sizeBytes =
    typeof Blob !== 'undefined'
      ? new Blob([serialized]).size
      : serialized.length;

  const snapshot: LocalBackupSnapshot = {
    id: generateId('snap'),
    label:
      label?.trim() ||
      (reason === 'auto-pre-restore'
        ? 'پشتیبان ایمنی خودکار پیش از بازیابی'
        : `نقطه بازیابی دستی (${activeQuestions} سوال)`),
    reason,
    createdAt: new Date().toISOString(),
    schemaVersion: payload.schemaVersion,
    activeQuestions,
    totalQuestions: payload.questions.length,
    sizeBytes,
    payload,
  };

  const db = await openDatabase();
  const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
  const store = tx.objectStore(STORE_SNAPSHOTS);
  store.put(snapshot);

  const all = (await reqToPromise(store.getAll())) as LocalBackupSnapshot[];
  if (all.length > MAX_LOCAL_SNAPSHOTS) {
    const sorted = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const latestSafety = sorted.find((s) => s.reason === 'auto-pre-restore');
    const keepIds = new Set<string>();
    if (latestSafety) keepIds.add(latestSafety.id);
    for (const item of sorted) {
      if (keepIds.size >= MAX_LOCAL_SNAPSHOTS) break;
      keepIds.add(item.id);
    }
    for (const item of sorted) {
      if (!keepIds.has(item.id)) {
        store.delete(item.id);
      }
    }
  }

  await txDone(tx);
  return snapshot;
}

export async function deleteLocalSnapshot(snapshotId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
  const store = tx.objectStore(STORE_SNAPSHOTS);
  store.delete(snapshotId);
  await txDone(tx);
}

export async function restoreFromBackup(
  payload: KnowledgeBackupPayload,
  strategy: 'merge' | 'replace'
): Promise<{added: number; merged: number; total: number; safetySnapshotId?: string}> {
  if (!payload || !Array.isArray(payload.questions)) {
    throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  }

  let safetySnapshotId: string | undefined;
  if (strategy === 'replace') {
    const currentCount = (await getAllQuestionsIncludingDeleted()).length;
    if (currentCount > 0) {
      const safety = await createLocalSnapshot(
        'پشتیبان ایمنی خودکار پیش از جایگزینی کامل',
        'auto-pre-restore'
      );
      safetySnapshotId = safety.id;
    }
  }

  const db = await openDatabase();
  const deviceId = getOrCreatePersistentDeviceId();
  const hasProfileBackup = Array.isArray(payload.profiles) && payload.profiles.length > 0;
  const hasExamBackup = Array.isArray(payload.examSessions);
  const hasReviewBackup = Array.isArray(payload.reviewStates);
  const hasCollectionBackup = Array.isArray(payload.studyCollections);
  const hasBookmarkBackup = Array.isArray(payload.bookmarks);
  const hasNoteBackup = Array.isArray(payload.questionNotes);
  const txStores = [STORE_QUESTIONS, STORE_META];
  if (hasProfileBackup) {
    txStores.push(STORE_PROFILES, STORE_PROFILE_HISTORY);
  }
  if (hasExamBackup) {
    txStores.push(STORE_EXAM_SESSIONS);
  }
  if (hasReviewBackup) txStores.push(STORE_REVIEW_STATES);
  if (hasCollectionBackup) txStores.push(STORE_STUDY_COLLECTIONS);
  if (hasBookmarkBackup) txStores.push(STORE_BOOKMARKS);
  if (hasNoteBackup) txStores.push(STORE_QUESTION_NOTES);
  const tx = db.transaction(txStores, 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  let added = 0;
  let merged = 0;

  if (strategy === 'replace') {
    await reqToPromise(qStore.clear());
    const usedCodes = new Set<string>();
    let nextSeq = computeNextSequenceNumber([], payload.meta?.nextQuestionNumber);

    for (const q of payload.questions) {
      if (!q || !q.questionText || !Array.isArray(q.options) || q.options.length !== 4) {
        continue;
      }
      const {record} = upgradeQuestionShape(q, deviceId);
      let assignedCode = normalizeQuestionCode(record.code);
      if (!assignedCode || usedCodes.has(assignedCode)) {
        assignedCode = formatQuestionCode(nextSeq++);
      }
      usedCodes.add(assignedCode);
      nextSeq = computeNextSequenceNumber([assignedCode], nextSeq);
      qStore.put({...record, code: assignedCode});
      added += 1;
    }
    const existingMeta =
      ((await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined) ?? {};
    mStore.put({
      ...DEFAULT_META,
      ...existingMeta,
      ...(payload.meta ?? {}),
      id: 'primary',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      nextQuestionNumber: nextSeq,
      deviceId,
    });
  } else {
    const existing = (await reqToPromise(qStore.getAll())) as KnowledgeQuestion[];
    const existingMeta =
      ((await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined) ?? {};
    const byHash = new Map<string, KnowledgeQuestion>();
    const usedCodes = new Set<string>();
    for (const item of existing) {
      byHash.set(normalizeQuestionHash(item.questionText), item);
      if (item.code) {
        const nCode = normalizeQuestionCode(item.code);
        if (nCode) usedCodes.add(nCode);
      }
    }
    let nextSeq = computeNextSequenceNumber(
      Array.from(usedCodes),
      Math.max(existingMeta.nextQuestionNumber ?? 1, payload.meta?.nextQuestionNumber ?? 1)
    );

    for (const rawIncoming of payload.questions) {
      if (!rawIncoming || !rawIncoming.questionText || !Array.isArray(rawIncoming.options) || rawIncoming.options.length !== 4) {
        continue;
      }
      const {record: incoming} = upgradeQuestionShape(rawIncoming, deviceId);
      const current = byHash.get(incoming.hash);
      if (!current) {
        let codeToUse = normalizeQuestionCode(incoming.code);
        if (!codeToUse || usedCodes.has(codeToUse)) {
          codeToUse = formatQuestionCode(nextSeq++);
        }
        usedCodes.add(codeToUse);
        nextSeq = computeNextSequenceNumber([codeToUse], nextSeq);
        const stored = {...incoming, code: codeToUse};
        qStore.put(stored);
        byHash.set(stored.hash, stored);
        added += 1;
      } else {
        const combined = mergeTwoQuestions(current, incoming);
        if (!combined.code) {
          combined.code = formatQuestionCode(nextSeq++);
          usedCodes.add(combined.code);
        }
        qStore.put(combined);
        byHash.set(combined.hash, combined);
        merged += 1;
      }
    }

    mStore.put({
      ...DEFAULT_META,
      ...existingMeta,
      id: 'primary',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      nextQuestionNumber: nextSeq,
      deviceId,
    });
  }

  if (hasProfileBackup && Array.isArray(payload.profiles)) {
    const pStore = tx.objectStore(STORE_PROFILES);
    const hStore = tx.objectStore(STORE_PROFILE_HISTORY);
    if (strategy === 'replace') {
      await reqToPromise(pStore.clear());
      await reqToPromise(hStore.clear());
      const usedNames = new Set<string>();
      for (const p of payload.profiles) {
        if (!p || !p.id || !p.displayName) continue;
        const baseName = normalizeUsername(p.username) || 'user';
        const safeUsername = usedNames.has(baseName)
          ? buildDefaultUsername(baseName, usedNames)
          : baseName;
        usedNames.add(safeUsername);
        pStore.put({
          ...p,
          username: safeUsername,
        });
      }
      if (Array.isArray(payload.profileHistory)) {
        for (const h of payload.profileHistory) {
          if (h && h.id && h.profileId && h.questionId) {
            hStore.put(h);
          }
        }
      }
    } else {
      const existingProfiles = (await reqToPromise(pStore.getAll())) as LocalUserProfile[];
      const byId = new Map<string, LocalUserProfile>(existingProfiles.map((p) => [p.id, p]));
      const usedUsernames = new Set(existingProfiles.map((p) => p.username.toLowerCase()));
      for (const p of payload.profiles) {
        if (!p || !p.id || !p.displayName) continue;
        if (byId.has(p.id)) {
          const cur = byId.get(p.id)!;
          const keepIncoming = (p.lastActiveAt || '') > (cur.lastActiveAt || '');
          if (keepIncoming) {
            pStore.put({
              ...cur,
              ...p,
              username: cur.username, // Preserve local unique username on merge
            });
          }
        } else {
          const clean = normalizeUsername(p.username) || 'user';
          const safeUsername = usedUsernames.has(clean)
            ? buildDefaultUsername(clean, usedUsernames)
            : clean;
          usedUsernames.add(safeUsername);
          pStore.put({
            ...p,
            username: safeUsername,
          });
        }
      }
      if (Array.isArray(payload.profileHistory)) {
        for (const h of payload.profileHistory) {
          if (h && h.id && h.profileId && h.questionId) {
            hStore.put(h);
          }
        }
      }
    }
  }

  if (hasExamBackup && Array.isArray(payload.examSessions)) {
    const eStore = tx.objectStore(STORE_EXAM_SESSIONS);
    if (strategy === 'replace' && hasProfileBackup) {
      await reqToPromise(eStore.clear());
    }
    for (const s of payload.examSessions) {
      if (s && s.id && s.profileId && Array.isArray(s.items)) {
        eStore.put(s);
      }
    }
  }

  const restoreLwwStore = async <T extends {id: string; profileId: string; updatedAt?: string; revision?: number}>(
    storeName: string,
    items: T[] | undefined,
    enabled: boolean
  ) => {
    if (!enabled || !Array.isArray(items)) return;
    const store = tx.objectStore(storeName);
    if (strategy === 'replace' && hasProfileBackup) {
      await reqToPromise(store.clear());
    }
    for (const item of items) {
      if (!item || !item.id || !item.profileId) continue;
      if (strategy === 'replace') {
        store.put(item);
      } else {
        const existing = (await reqToPromise(store.get(item.id))) as T | undefined;
        if (!existing || isIncomingRecordNewer(existing, item)) {
          store.put(item);
        }
      }
    }
  };

  await restoreLwwStore(STORE_REVIEW_STATES, payload.reviewStates, hasReviewBackup);
  await restoreLwwStore(STORE_STUDY_COLLECTIONS, payload.studyCollections, hasCollectionBackup);
  await restoreLwwStore(STORE_BOOKMARKS, payload.bookmarks, hasBookmarkBackup);
  await restoreLwwStore(STORE_QUESTION_NOTES, payload.questionNotes, hasNoteBackup);

  await txDone(tx);
  const finalList = await getAllQuestions();
  return {added, merged, total: finalList.length, safetySnapshotId};
}

// ---------------------------------------------------------------------------
// Local Multi-User Profiles & Per-User Answer History (Shared Question Bank)
// ---------------------------------------------------------------------------

export interface LegacyDeviceHistoryStats {
  totalAnswered: number;
  totalCorrect: number;
  totalScore: number;
  currentStreak: number;
  bestStreak: number;
  recordCount: number;
}

export async function listProfiles(): Promise<LocalUserProfile[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROFILES, 'readonly');
  const store = tx.objectStore(STORE_PROFILES);
  const all = (await reqToPromise(store.getAll())) as LocalUserProfile[];
  await txDone(tx);
  return all.sort((a, b) => (b.lastActiveAt || b.createdAt).localeCompare(a.lastActiveAt || a.createdAt));
}

export async function getProfileById(profileId: string): Promise<LocalUserProfile | null> {
  if (!profileId) return null;
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROFILES, 'readonly');
  const store = tx.objectStore(STORE_PROFILES);
  const profile = (await reqToPromise(store.get(profileId))) as LocalUserProfile | undefined;
  await txDone(tx);
  return profile ?? null;
}

export async function getLegacyDeviceHistoryStats(): Promise<LegacyDeviceHistoryStats> {
  const [meta, questions] = await Promise.all([
    getMetaStats(),
    getAllQuestionsIncludingDeleted(),
  ]);
  let recordCount = 0;
  for (const q of questions) {
    recordCount += q.answerHistory?.length ?? 0;
  }
  return {
    totalAnswered: Math.max(meta.totalAnswered || 0, recordCount),
    totalCorrect: meta.totalCorrect || 0,
    totalScore: meta.totalScore || 0,
    currentStreak: meta.currentStreak || 0,
    bestStreak: meta.bestStreak || 0,
    recordCount,
  };
}

export async function verifyProfilePin(profileId: string, pin: string): Promise<boolean> {
  const profile = await getProfileById(profileId);
  if (!profile) return false;
  return verifySaltedPinHash(pin, profile.pinHash, profile.pinSalt);
}

export async function createProfile(input: CreateProfileInput): Promise<LocalUserProfile> {
  const displayName = validateDisplayName(input.displayName);
  const avatarColor = sanitizeAvatarColor(input.avatarColor);
  const dailyGoal = clampDailyGoal(input.dailyGoal);

  // Hash PIN outside of IDB transaction so async Web Crypto never stalls/aborts tx
  const pinCreds =
    input.pin && input.pin.trim().length > 0
      ? await createSaltedPinHash(input.pin)
      : {pinHash: null, pinSalt: null};

  const db = await openDatabase();
  const stores = input.importLegacyDeviceHistory
    ? [STORE_PROFILES, STORE_PROFILE_HISTORY, STORE_QUESTIONS, STORE_META]
    : [STORE_PROFILES];
  const tx = db.transaction(stores, 'readwrite');
  const pStore = tx.objectStore(STORE_PROFILES);

  const existingProfiles = (await reqToPromise(pStore.getAll())) as LocalUserProfile[];
  const existingUsernames = new Set(existingProfiles.map((p) => p.username.toLowerCase()));

  let username: string;
  if (input.username && input.username.trim().length > 0) {
    const cleaned = normalizeUsername(input.username);
    if (cleaned.length < 2) {
      throw new Error('نام کاربری باید حداقل ۲ کاراکتر معتبر (حروف یا عدد) باشد.');
    }
    if (existingUsernames.has(cleaned)) {
      throw new Error('این نام کاربری قبلاً توسط پروفایل دیگری انتخاب شده است.');
    }
    username = cleaned;
  } else {
    username = buildDefaultUsername(displayName, existingUsernames);
  }

  const now = new Date().toISOString();
  const profileId = generateId('usr');

  let totalScore = 0;
  let totalAnswered = 0;
  let totalCorrect = 0;
  let currentStreak = 0;
  let bestStreak = 0;

  if (input.importLegacyDeviceHistory) {
    const qStore = tx.objectStore(STORE_QUESTIONS);
    const mStore = tx.objectStore(STORE_META);
    const hStore = tx.objectStore(STORE_PROFILE_HISTORY);

    const [allQuestions, rawMeta] = await Promise.all([
      reqToPromise(qStore.getAll()) as Promise<KnowledgeQuestion[]>,
      reqToPromise(mStore.get('primary')) as Promise<Partial<UserKnowledgeMeta> | undefined>,
    ]);

    let importedCount = 0;
    let importedCorrect = 0;
    let importedScore = 0;

    for (const q of allQuestions) {
      const history = q.answerHistory || [];
      for (const rec of history) {
        const entry: ProfileAnswerHistoryEntry = {
          id: generateId('ph'),
          profileId,
          questionId: q.id,
          questionCode: q.code || '',
          questionText: q.questionText,
          category: q.category,
          difficulty: normalizeDifficultyLevel(q.difficulty),
          selectedIndex: rec.selectedIndex,
          selectedOptionText: q.options[rec.selectedIndex] ?? '',
          correctIndex: rec.correctIndex,
          correctOptionText: q.options[rec.correctIndex] ?? q.options[q.correctIndex] ?? '',
          isCorrect: rec.isCorrect,
          pointsEarned: rec.pointsEarned,
          answeredAt: rec.answeredAt,
        };
        hStore.put(entry);
        importedCount += 1;
        if (rec.isCorrect) importedCorrect += 1;
        importedScore += rec.pointsEarned || 0;
      }
    }

    totalAnswered = importedCount > 0 ? importedCount : rawMeta?.totalAnswered || 0;
    totalCorrect = importedCount > 0 ? importedCorrect : rawMeta?.totalCorrect || 0;
    totalScore = Math.max(0, importedCount > 0 ? importedScore : rawMeta?.totalScore || 0);
    currentStreak = rawMeta?.currentStreak || 0;
    bestStreak = rawMeta?.bestStreak || 0;
  }

  const profile: LocalUserProfile = {
    id: profileId,
    displayName,
    username,
    avatarColor,
    pinHash: pinCreds.pinHash,
    pinSalt: pinCreds.pinSalt,
    dailyGoal,
    totalScore,
    totalAnswered,
    totalCorrect,
    currentStreak,
    bestStreak,
    createdAt: now,
    lastActiveAt: now,
  };

  pStore.put(profile);
  await txDone(tx);
  return profile;
}

export async function updateProfile(
  profileId: string,
  patch: UpdateProfileInput
): Promise<LocalUserProfile> {
  const existing = await getProfileById(profileId);
  if (!existing) {
    throw new Error('پروفایل مورد نظر یافت نشد.');
  }

  const wantsPinChange = patch.newPin !== undefined;
  if (wantsPinChange && existing.pinHash && existing.pinSalt) {
    const ok = await verifySaltedPinHash(patch.currentPin ?? '', existing.pinHash, existing.pinSalt);
    if (!ok) {
      throw new Error('رمز عبور فعلی نادرست است.');
    }
  }

  let nextPinHash = existing.pinHash;
  let nextPinSalt = existing.pinSalt;
  if (wantsPinChange) {
    if (!patch.newPin || patch.newPin.trim() === '') {
      nextPinHash = null;
      nextPinSalt = null;
    } else {
      const creds = await createSaltedPinHash(patch.newPin);
      nextPinHash = creds.pinHash;
      nextPinSalt = creds.pinSalt;
    }
  }

  const nextDisplayName =
    patch.displayName !== undefined ? validateDisplayName(patch.displayName) : existing.displayName;
  const nextAvatarColor =
    patch.avatarColor !== undefined ? sanitizeAvatarColor(patch.avatarColor) : existing.avatarColor;
  const nextDailyGoal =
    patch.dailyGoal !== undefined ? clampDailyGoal(patch.dailyGoal) : existing.dailyGoal;

  let nextUsername = existing.username;
  if (patch.username !== undefined) {
    const cleaned = normalizeUsername(patch.username);
    if (cleaned.length < 2) {
      throw new Error('نام کاربری باید حداقل ۲ کاراکتر معتبر باشد.');
    }
    nextUsername = cleaned;
  }

  const db = await openDatabase();
  const tx = db.transaction(STORE_PROFILES, 'readwrite');
  const store = tx.objectStore(STORE_PROFILES);

  if (nextUsername !== existing.username) {
    const conflict = (await reqToPromise(store.index('username').get(nextUsername))) as
      | LocalUserProfile
      | undefined;
    if (conflict && conflict.id !== profileId) {
      throw new Error('این نام کاربری قبلاً توسط پروفایل دیگری استفاده شده است.');
    }
  }

  const currentInTx = ((await reqToPromise(store.get(profileId))) as LocalUserProfile | undefined) ?? existing;
  const updated: LocalUserProfile = {
    ...currentInTx,
    displayName: nextDisplayName,
    username: nextUsername,
    avatarColor: nextAvatarColor,
    dailyGoal: nextDailyGoal,
    pinHash: nextPinHash,
    pinSalt: nextPinSalt,
    lastActiveAt: new Date().toISOString(),
  };

  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function touchProfileLastActive(profileId: string): Promise<LocalUserProfile | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROFILES, 'readwrite');
  const store = tx.objectStore(STORE_PROFILES);
  const current = (await reqToPromise(store.get(profileId))) as LocalUserProfile | undefined;
  if (!current) {
    await txDone(tx);
    return null;
  }
  const updated: LocalUserProfile = {
    ...current,
    lastActiveAt: new Date().toISOString(),
  };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function recordProfileAnswer(
  profileId: string,
  question: KnowledgeQuestion,
  selectedIndex: number,
  answeredAtIso?: string,
  options?: {negativeMarking?: boolean}
): Promise<{
  profile: LocalUserProfile;
  entry: ProfileAnswerHistoryEntry;
}> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROFILES, STORE_PROFILE_HISTORY], 'readwrite');
  const pStore = tx.objectStore(STORE_PROFILES);
  const hStore = tx.objectStore(STORE_PROFILE_HISTORY);

  const profile = (await reqToPromise(pStore.get(profileId))) as LocalUserProfile | undefined;
  if (!profile) {
    throw new Error('پروفایل فعال در دیتابیس یافت نشد.');
  }

  const isCorrect = selectedIndex === question.correctIndex;
  const newStreak = isCorrect ? profile.currentStreak + 1 : 0;
  const scoring = calculateAnswerScoring(question.difficulty, newStreak, isCorrect, options);
  const pointsEarned = scoring.totalPoints;
  const now = answeredAtIso || new Date().toISOString();

  const entry: ProfileAnswerHistoryEntry = {
    id: generateId('ph'),
    profileId,
    questionId: question.id,
    questionCode: question.code || '',
    questionText: question.questionText,
    category: question.category,
    difficulty: normalizeDifficultyLevel(question.difficulty),
    selectedIndex,
    selectedOptionText: question.options[selectedIndex] ?? '',
    correctIndex: question.correctIndex,
    correctOptionText: question.options[question.correctIndex] ?? '',
    isCorrect,
    pointsEarned,
    ...(options?.negativeMarking
      ? {negativeMarking: true, penaltyPoints: scoring.penaltyPoints}
      : {}),
    answeredAt: now,
  };

  const updatedProfile: LocalUserProfile = {
    ...profile,
    totalScore: Math.max(0, profile.totalScore + pointsEarned),
    totalAnswered: profile.totalAnswered + 1,
    totalCorrect: profile.totalCorrect + (isCorrect ? 1 : 0),
    currentStreak: newStreak,
    bestStreak: Math.max(profile.bestStreak, newStreak),
    lastActiveAt: now,
  };

  hStore.put(entry);
  pStore.put(updatedProfile);
  await txDone(tx);
  return {profile: updatedProfile, entry};
}

export async function resetProfileStreak(profileId: string): Promise<LocalUserProfile | null> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROFILES, STORE_META], 'readwrite');
  const pStore = tx.objectStore(STORE_PROFILES);
  const mStore = tx.objectStore(STORE_META);

  const [profile, rawMeta] = await Promise.all([
    reqToPromise(pStore.get(profileId)) as Promise<LocalUserProfile | undefined>,
    reqToPromise(mStore.get('primary')) as Promise<Partial<UserKnowledgeMeta> | undefined>,
  ]);

  let updatedProfile: LocalUserProfile | null = null;
  if (profile) {
    updatedProfile =
      profile.currentStreak === 0 ? profile : {...profile, currentStreak: 0};
    if (profile.currentStreak !== 0) {
      pStore.put(updatedProfile);
    }
  }
  if (rawMeta && rawMeta.currentStreak) {
    mStore.put({
      ...DEFAULT_META,
      ...rawMeta,
      id: 'primary',
      currentStreak: 0,
    });
  }

  await txDone(tx);
  return updatedProfile;
}

export async function getProfileHistory(profileId: string): Promise<ProfileAnswerHistoryEntry[]> {
  if (!profileId) return [];
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROFILE_HISTORY, 'readonly');
  const hStore = tx.objectStore(STORE_PROFILE_HISTORY);
  const rows = (await reqToPromise(
    hStore.index('profileId').getAll(profileId)
  )) as ProfileAnswerHistoryEntry[];
  await txDone(tx);
  return rows.sort((a, b) => b.answeredAt.localeCompare(a.answeredAt));
}

export async function syncProfileHistoryOnQuestionCorrection(
  updatedQuestion: KnowledgeQuestion,
  oldDifficulty: DifficultyLevel,
  recalculatePastAnswers: boolean
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROFILE_HISTORY, STORE_PROFILES], 'readwrite');
  const hStore = tx.objectStore(STORE_PROFILE_HISTORY);
  const pStore = tx.objectStore(STORE_PROFILES);

  const matching = (await reqToPromise(
    hStore.index('questionId').getAll(updatedQuestion.id)
  )) as ProfileAnswerHistoryEntry[];

  if (matching.length === 0) {
    await txDone(tx);
    return;
  }

  const cleanDifficulty = normalizeDifficultyLevel(updatedQuestion.difficulty);
  const fallbackOldDiff = normalizeDifficultyLevel(oldDifficulty);
  const newBasePts = getDifficultyMeta(cleanDifficulty).basePoints;

  const deltas = new Map<string, {correctDelta: number; scoreDelta: number}>();

  for (const row of matching) {
    const rowOldDifficulty = row.difficulty
      ? normalizeDifficultyLevel(row.difficulty)
      : fallbackOldDiff;
    const rowOldBasePts = getDifficultyMeta(rowOldDifficulty).basePoints;
    const rowDifficultyChanged = rowOldDifficulty !== cleanDifficulty;

    const isNowCorrect = row.selectedIndex === updatedQuestion.correctIndex;
    let newPts = row.pointsEarned;
    let nextCorrect = row.isCorrect;
    let nextPenalty = row.penaltyPoints;

    if (recalculatePastAnswers) {
      nextCorrect = isNowCorrect;
      if (isNowCorrect) {
        nextPenalty = row.negativeMarking ? 0 : undefined;
        if (row.isCorrect && row.pointsEarned > 0) {
          if (rowDifficultyChanged) {
            const preservedBonus = Math.min(
              MAX_STREAK_BONUS,
              Math.max(0, row.pointsEarned - rowOldBasePts)
            );
            newPts = newBasePts + preservedBonus;
          } else {
            newPts = row.pointsEarned;
          }
        } else {
          newPts = newBasePts;
        }
      } else if (row.negativeMarking) {
        const penalty = calculateNegativeMarkingPenalty(cleanDifficulty);
        nextPenalty = penalty;
        newPts = -penalty;
      } else {
        nextPenalty = undefined;
        newPts = 0;
      }

      const prevDelta = deltas.get(row.profileId) ?? {correctDelta: 0, scoreDelta: 0};
      prevDelta.correctDelta += (nextCorrect ? 1 : 0) - (row.isCorrect ? 1 : 0);
      prevDelta.scoreDelta += newPts - row.pointsEarned;
      deltas.set(row.profileId, prevDelta);
    }

    hStore.put({
      ...row,
      questionCode: updatedQuestion.code || row.questionCode,
      questionText: updatedQuestion.questionText,
      category: updatedQuestion.category,
      difficulty: recalculatePastAnswers ? cleanDifficulty : rowOldDifficulty,
      selectedOptionText: recalculatePastAnswers
        ? updatedQuestion.options[row.selectedIndex] ?? row.selectedOptionText
        : row.selectedOptionText,
      correctIndex: recalculatePastAnswers ? updatedQuestion.correctIndex : row.correctIndex,
      correctOptionText: recalculatePastAnswers
        ? updatedQuestion.options[updatedQuestion.correctIndex] ?? row.correctOptionText
        : row.correctOptionText,
      isCorrect: nextCorrect,
      pointsEarned: newPts,
      ...(row.negativeMarking ? {negativeMarking: true, penaltyPoints: nextPenalty ?? 0} : {}),
    });
  }

  for (const [profileId, delta] of deltas.entries()) {
    if (delta.correctDelta === 0 && delta.scoreDelta === 0) continue;
    const p = (await reqToPromise(pStore.get(profileId))) as LocalUserProfile | undefined;
    if (p) {
      pStore.put({
        ...p,
        totalCorrect: Math.max(0, p.totalCorrect + delta.correctDelta),
        totalScore: Math.max(0, p.totalScore + delta.scoreDelta),
      });
    }
  }

  await txDone(tx);
}

export async function clearProfileHistory(
  profileId: string,
  currentPin?: string
): Promise<LocalUserProfile> {
  const existing = await getProfileById(profileId);
  if (!existing) {
    throw new Error('پروفایل مورد نظر یافت نشد.');
  }
  if (existing.pinHash && existing.pinSalt) {
    const ok = await verifySaltedPinHash(currentPin ?? '', existing.pinHash, existing.pinSalt);
    if (!ok) {
      throw new Error('رمز عبور پروفایل نادرست است.');
    }
  }

  const db = await openDatabase();
  const tx = db.transaction(
    [STORE_PROFILES, STORE_PROFILE_HISTORY, STORE_EXAM_SESSIONS],
    'readwrite'
  );
  const pStore = tx.objectStore(STORE_PROFILES);
  const hStore = tx.objectStore(STORE_PROFILE_HISTORY);
  const eStore = tx.objectStore(STORE_EXAM_SESSIONS);

  const [keys, examKeys] = await Promise.all([
    reqToPromise(hStore.index('profileId').getAllKeys(profileId)) as Promise<IDBValidKey[]>,
    reqToPromise(eStore.index('profileId').getAllKeys(profileId)) as Promise<IDBValidKey[]>,
  ]);
  for (const key of keys) {
    hStore.delete(key);
  }
  for (const key of examKeys) {
    eStore.delete(key);
  }

  const currentInTx = ((await reqToPromise(pStore.get(profileId))) as LocalUserProfile | undefined) ?? existing;
  const reset: LocalUserProfile = {
    ...currentInTx,
    totalScore: 0,
    totalAnswered: 0,
    totalCorrect: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastActiveAt: new Date().toISOString(),
  };
  pStore.put(reset);
  await txDone(tx);
  return reset;
}

export async function deleteProfile(profileId: string, currentPin?: string): Promise<void> {
  const existing = await getProfileById(profileId);
  if (!existing) return;

  if (existing.pinHash && existing.pinSalt) {
    const ok = await verifySaltedPinHash(currentPin ?? '', existing.pinHash, existing.pinSalt);
    if (!ok) {
      throw new Error('رمز عبور پروفایل نادرست است.');
    }
  }

  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORE_PROFILES,
      STORE_PROFILE_HISTORY,
      STORE_EXAM_SESSIONS,
      STORE_REVIEW_STATES,
      STORE_STUDY_COLLECTIONS,
      STORE_BOOKMARKS,
      STORE_QUESTION_NOTES,
    ],
    'readwrite'
  );
  const pStore = tx.objectStore(STORE_PROFILES);
  const profileStores = [
    tx.objectStore(STORE_PROFILE_HISTORY),
    tx.objectStore(STORE_EXAM_SESSIONS),
    tx.objectStore(STORE_REVIEW_STATES),
    tx.objectStore(STORE_STUDY_COLLECTIONS),
    tx.objectStore(STORE_BOOKMARKS),
    tx.objectStore(STORE_QUESTION_NOTES),
  ];

  const keyLists = await Promise.all(
    profileStores.map((st) => reqToPromise(st.index('profileId').getAllKeys(profileId)) as Promise<IDBValidKey[]>)
  );
  profileStores.forEach((st, idx) => {
    for (const key of keyLists[idx]) {
      st.delete(key);
    }
  });
  pStore.delete(profileId);
  await txDone(tx);
}

export async function saveExamSession(session: ExamSessionRecord): Promise<ExamSessionRecord> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_EXAM_SESSIONS, 'readwrite');
  tx.objectStore(STORE_EXAM_SESSIONS).put(session);
  await txDone(tx);
  return session;
}

export async function listExamSessionsByProfile(profileId: string): Promise<ExamSessionRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_EXAM_SESSIONS, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_EXAM_SESSIONS).index('profileId').getAll(profileId)
  )) as ExamSessionRecord[];
  await txDone(tx);
  return rows.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
}

export async function deleteExamSession(sessionId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_EXAM_SESSIONS, 'readwrite');
  tx.objectStore(STORE_EXAM_SESSIONS).delete(sessionId);
  await txDone(tx);
}

export async function pruneOrphanedProfileHistory(
  profileId: string
): Promise<{profile: LocalUserProfile; removedCount: number}> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROFILES, STORE_PROFILE_HISTORY, STORE_QUESTIONS], 'readwrite');
  const pStore = tx.objectStore(STORE_PROFILES);
  const hStore = tx.objectStore(STORE_PROFILE_HISTORY);
  const qStore = tx.objectStore(STORE_QUESTIONS);

  const profile = (await reqToPromise(pStore.get(profileId))) as LocalUserProfile | undefined;
  if (!profile) {
    await txDone(tx);
    throw new Error('پروفایل مورد نظر یافت نشد.');
  }

  const [allQuestions, rows] = await Promise.all([
    reqToPromise(qStore.getAll()) as Promise<KnowledgeQuestion[]>,
    reqToPromise(hStore.index('profileId').getAll(profileId)) as Promise<ProfileAnswerHistoryEntry[]>,
  ]);

  const activeIds = new Set<string>();
  for (const q of allQuestions) {
    if (!q.deletedAt) activeIds.add(q.id);
  }

  let removedCount = 0;
  let keptTotal = 0;
  let keptCorrect = 0;
  let keptScore = 0;

  for (const row of rows) {
    if (!activeIds.has(row.questionId)) {
      hStore.delete(row.id);
      removedCount += 1;
    } else {
      keptTotal += 1;
      if (row.isCorrect) keptCorrect += 1;
      keptScore += row.pointsEarned || 0;
    }
  }

  const updatedProfile: LocalUserProfile =
    removedCount > 0
      ? {
          ...profile,
          totalAnswered: keptTotal,
          totalCorrect: keptCorrect,
          totalScore: Math.max(0, keptScore),
          lastActiveAt: new Date().toISOString(),
        }
      : profile;

  if (removedCount > 0) {
    pStore.put(updatedProfile);
  }

  await txDone(tx);
  return {profile: updatedProfile, removedCount};
}

// ---------------------------------------------------------------------------
// Phase 2: Study Guide Cache, SM-2/Leitner Review, Bookmarks, Collections & Notes
// ---------------------------------------------------------------------------

function isIncomingRecordNewer(
  existing: {updatedAt?: string; revision?: number},
  incoming: {updatedAt?: string; revision?: number}
): boolean {
  const existingTime = Date.parse(existing.updatedAt || '') || 0;
  const incomingTime = Date.parse(incoming.updatedAt || '') || 0;
  if (incomingTime !== existingTime) return incomingTime > existingTime;
  return (incoming.revision ?? 0) > (existing.revision ?? 0);
}

export async function saveQuestionStudyGuide(
  questionId: string,
  partial: Partial<Omit<StudyGuideCache, 'updatedAt'>>
): Promise<KnowledgeQuestion | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const existing = (await reqToPromise(store.get(questionId))) as KnowledgeQuestion | undefined;
  if (!existing) {
    await txDone(tx);
    return null;
  }
  const now = new Date().toISOString();
  const mergedGuide: StudyGuideCache = {
    ...(existing.studyGuide ?? {updatedAt: now}),
    ...partial,
    updatedAt: now,
  };
  const updated: KnowledgeQuestion = {
    ...existing,
    studyGuide: mergedGuide,
  };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function listReviewStatesByProfile(profileId: string): Promise<ReviewStateRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_REVIEW_STATES, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_REVIEW_STATES).index('profileId').getAll(profileId)
  )) as ReviewStateRecord[];
  await txDone(tx);
  return rows.filter((r) => !r.deletedAt);
}

export async function recordReviewRating(
  profileId: string,
  questionId: string,
  quality: ReviewQuality
): Promise<ReviewStateRecord> {
  const db = await openDatabase();
  const id = makeCompositeProfileKey(profileId, questionId);
  const tx = db.transaction(STORE_REVIEW_STATES, 'readwrite');
  const store = tx.objectStore(STORE_REVIEW_STATES);
  const existing = (await reqToPromise(store.get(id))) as ReviewStateRecord | undefined;
  const next = applyReviewRating(existing ?? null, profileId, questionId, quality);
  store.put(next);
  await txDone(tx);
  return next;
}

export async function recordReviewFromAnswer(
  profileId: string,
  questionId: string,
  isCorrect: boolean
): Promise<ReviewStateRecord> {
  return recordReviewRating(profileId, questionId, qualityFromAnswerCorrectness(isCorrect));
}

export async function listStudyCollectionsByProfile(
  profileId: string
): Promise<StudyCollectionRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_STUDY_COLLECTIONS, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_STUDY_COLLECTIONS).index('profileId').getAll(profileId)
  )) as StudyCollectionRecord[];
  await txDone(tx);
  return rows
    .filter((c) => !c.deletedAt)
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

export async function upsertStudyCollection(input: {
  id?: string;
  profileId: string;
  name: string;
  description?: string;
  color?: string;
}): Promise<StudyCollectionRecord> {
  const cleanName = input.name.trim().slice(0, 60);
  if (cleanName.length < 2) {
    throw new Error('نام مجموعه باید حداقل ۲ حرف باشد.');
  }
  const db = await openDatabase();
  const tx = db.transaction(STORE_STUDY_COLLECTIONS, 'readwrite');
  const store = tx.objectStore(STORE_STUDY_COLLECTIONS);
  const now = new Date().toISOString();
  const id = input.id || generateId('col');
  const existing = input.id
    ? ((await reqToPromise(store.get(id))) as StudyCollectionRecord | undefined)
    : undefined;
  const record: StudyCollectionRecord = {
    id,
    profileId: input.profileId,
    name: cleanName,
    description: (input.description ?? existing?.description ?? '').trim().slice(0, 240),
    color: sanitizeAvatarColor(input.color ?? existing?.color),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    deletedAt: null,
  };
  store.put(record);
  await txDone(tx);
  return record;
}

export async function deleteStudyCollection(collectionId: string, profileId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_STUDY_COLLECTIONS, STORE_BOOKMARKS], 'readwrite');
  const cStore = tx.objectStore(STORE_STUDY_COLLECTIONS);
  const bStore = tx.objectStore(STORE_BOOKMARKS);
  const now = new Date().toISOString();

  const existing = (await reqToPromise(cStore.get(collectionId))) as StudyCollectionRecord | undefined;
  if (existing && existing.profileId === profileId) {
    cStore.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
      revision: existing.revision + 1,
    });
  }

  const bookmarks = (await reqToPromise(
    bStore.index('profileId').getAll(profileId)
  )) as BookmarkRecord[];
  for (const bm of bookmarks) {
    if (bm.collectionIds.includes(collectionId)) {
      bStore.put({
        ...bm,
        collectionIds: bm.collectionIds.filter((cid) => cid !== collectionId),
        updatedAt: now,
        revision: bm.revision + 1,
      });
    }
  }
  await txDone(tx);
}

export async function listBookmarksByProfile(profileId: string): Promise<BookmarkRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_BOOKMARKS).index('profileId').getAll(profileId)
  )) as BookmarkRecord[];
  await txDone(tx);
  return rows.filter((b) => !b.deletedAt);
}

export async function toggleBookmark(
  profileId: string,
  questionId: string
): Promise<BookmarkRecord> {
  const db = await openDatabase();
  const id = makeCompositeProfileKey(profileId, questionId);
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKMARKS);
  const existing = (await reqToPromise(store.get(id))) as BookmarkRecord | undefined;
  const now = new Date().toISOString();
  const willDelete = Boolean(existing && !existing.deletedAt);

  const next: BookmarkRecord = {
    id,
    profileId,
    questionId,
    collectionIds: willDelete ? [] : (existing?.collectionIds ?? []),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    deletedAt: willDelete ? now : null,
  };
  store.put(next);
  await txDone(tx);
  return next;
}

export async function setBookmarkCollections(
  profileId: string,
  questionId: string,
  collectionIds: string[]
): Promise<BookmarkRecord> {
  const db = await openDatabase();
  const id = makeCompositeProfileKey(profileId, questionId);
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKMARKS);
  const existing = (await reqToPromise(store.get(id))) as BookmarkRecord | undefined;
  const now = new Date().toISOString();
  const cleanIds = Array.from(new Set(collectionIds.filter(Boolean))).slice(0, 30);

  const next: BookmarkRecord = {
    id,
    profileId,
    questionId,
    collectionIds: cleanIds,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    deletedAt: null,
  };
  store.put(next);
  await txDone(tx);
  return next;
}

export async function listQuestionNotesByProfile(
  profileId: string
): Promise<QuestionNoteRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTION_NOTES, 'readonly');
  const rows = (await reqToPromise(
    tx.objectStore(STORE_QUESTION_NOTES).index('profileId').getAll(profileId)
  )) as QuestionNoteRecord[];
  await txDone(tx);
  return rows.filter((n) => !n.deletedAt && n.content.trim().length > 0);
}

export async function saveQuestionNote(
  profileId: string,
  questionId: string,
  content: string
): Promise<QuestionNoteRecord> {
  const db = await openDatabase();
  const id = makeCompositeProfileKey(profileId, questionId);
  const tx = db.transaction(STORE_QUESTION_NOTES, 'readwrite');
  const store = tx.objectStore(STORE_QUESTION_NOTES);
  const existing = (await reqToPromise(store.get(id))) as QuestionNoteRecord | undefined;
  const now = new Date().toISOString();
  const cleanContent = content.trim().slice(0, 2000);

  const next: QuestionNoteRecord = {
    id,
    profileId,
    questionId,
    content: cleanContent,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    deletedAt: cleanContent.length === 0 ? now : null,
  };
  store.put(next);
  await txDone(tx);
  return next;
}

export async function getAllLearningSyncBundle(
  profileId?: string,
  sinceIso?: string | null
): Promise<LearningSyncBundle> {
  const filterRows = <T extends {profileId: string; updatedAt: string}>(rows: T[]): T[] => {
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    return rows.filter((r) => {
      if (profileId && r.profileId !== profileId) return false;
      if (sinceMs > 0) {
        return (Date.parse(r.updatedAt) || 0) > sinceMs;
      }
      return true;
    });
  };

  const [reviewStates, studyCollections, bookmarks, questionNotes] = await Promise.all([
    getAllFromStore<ReviewStateRecord>(STORE_REVIEW_STATES),
    getAllFromStore<StudyCollectionRecord>(STORE_STUDY_COLLECTIONS),
    getAllFromStore<BookmarkRecord>(STORE_BOOKMARKS),
    getAllFromStore<QuestionNoteRecord>(STORE_QUESTION_NOTES),
  ]);

  return {
    reviewStates: filterRows(reviewStates),
    studyCollections: filterRows(studyCollections),
    bookmarks: filterRows(bookmarks),
    questionNotes: filterRows(questionNotes),
  };
}

export async function applyRemoteLearningSyncBundle(
  bundle: Partial<LearningSyncBundle>
): Promise<{mergedCount: number}> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORE_REVIEW_STATES,
      STORE_STUDY_COLLECTIONS,
      STORE_BOOKMARKS,
      STORE_QUESTION_NOTES,
    ],
    'readwrite'
  );
  let mergedCount = 0;

  const mergeList = async <T extends {id: string; profileId: string; updatedAt: string; revision: number}>(
    storeName: string,
    incomingList: T[] | undefined
  ) => {
    if (!Array.isArray(incomingList)) return;
    const store = tx.objectStore(storeName);
    for (const incoming of incomingList) {
      if (!incoming || !incoming.id || !incoming.profileId) continue;
      const existing = (await reqToPromise(store.get(incoming.id))) as T | undefined;
      if (!existing || isIncomingRecordNewer(existing, incoming)) {
        store.put(incoming);
        mergedCount += 1;
      }
    }
  };

  await mergeList(STORE_REVIEW_STATES, bundle.reviewStates);
  await mergeList(STORE_STUDY_COLLECTIONS, bundle.studyCollections);
  await mergeList(STORE_BOOKMARKS, bundle.bookmarks);
  await mergeList(STORE_QUESTION_NOTES, bundle.questionNotes);

  await txDone(tx);
  return {mergedCount};
}

export const indexedDbRepository: IKnowledgeRepository = {
  initialize: initializeDatabase,
  getActiveQuestions: getAllQuestions,
  getAllQuestionsForSync: getAllQuestionsIncludingDeleted,
  getMeta: getMetaStats,
  updateMeta: updateMetaStats,
  incrementShown: incrementQuestionShown,
  recordAnswer: recordQuestionAnswer,
  addQuestions: addQuestionsDeduplicated,
  correctQuestion: correctQuestionRecord,
  mergeDuplicateQuestions: mergeDuplicateQuestionRecords,
  softDeleteQuestion: deleteQuestionRecord,
  exportBackup: exportFullBackup,
  restoreBackup: restoreFromBackup,
  listLocalSnapshots,
  createLocalSnapshot,
  deleteLocalSnapshot,
};
