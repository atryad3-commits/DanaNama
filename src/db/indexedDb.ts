import {SEED_QUESTIONS} from '../data/seedQuestions';
import {
  AnswerRecord,
  DifficultyLevel,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionOrigin,
  QuizSelectionMode,
  UserKnowledgeMeta,
} from '../types/knowledge';

const DB_NAME = 'dananama_knowledge_db';
const DB_VERSION = 1;
const STORE_QUESTIONS = 'questions';
const STORE_META = 'meta';

export const DEFAULT_META: UserKnowledgeMeta = {
  id: 'primary',
  totalScore: 0,
  currentStreak: 0,
  bestStreak: 0,
  totalAnswered: 0,
  totalCorrect: 0,
  autoCurateEnabled: false,
  autoCurateIntervalHours: 24,
  lastAutoCurateAt: null,
  preferredMode: QuizSelectionMode.UnseenFirst,
};

export function normalizeQuestionHash(questionText: string): string {
  return questionText
    .trim()
    .replace(/[\u200c\u200f\s]+/g, ' ')
    .replace(/[؟?!.,،؛:«»"']/g, '')
    .toLowerCase();
}

function generateId(prefix = 'q'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_QUESTIONS)) {
        const qStore = db.createObjectStore(STORE_QUESTIONS, {keyPath: 'id'});
        qStore.createIndex('category', 'category', {unique: false});
        qStore.createIndex('hash', 'hash', {unique: false});
        qStore.createIndex('shownCount', 'shownCount', {unique: false});
        qStore.createIndex('createdAt', 'createdAt', {unique: false});
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, {keyPath: 'id'});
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

export async function initializeDatabase(): Promise<{
  questions: KnowledgeQuestion[];
  meta: UserKnowledgeMeta;
}> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  const existingCount = await reqToPromise(qStore.count());
  if (existingCount === 0) {
    const now = new Date().toISOString();
    for (const seed of SEED_QUESTIONS) {
      const item: KnowledgeQuestion = {
        id: generateId('seed'),
        hash: normalizeQuestionHash(seed.questionText),
        category: seed.category,
        questionText: seed.questionText.trim(),
        options: seed.options,
        correctIndex: seed.correctIndex,
        explanation: seed.explanation.trim(),
        sourceName: seed.sourceName.trim(),
        sourceUrl: seed.sourceUrl?.trim() || undefined,
        difficulty: seed.difficulty,
        shownCount: 0,
        lastShownAt: null,
        answerHistory: [],
        createdAt: now,
        origin: seed.origin ?? QuestionOrigin.Seed,
      };
      qStore.put(item);
    }
  }

  let meta = await reqToPromise(mStore.get('primary')) as UserKnowledgeMeta | undefined;
  if (!meta) {
    meta = {...DEFAULT_META};
    mStore.put(meta);
  }

  await txDone(tx);
  const questions = await getAllQuestions();
  return {questions, meta};
}

export async function getAllQuestions(): Promise<KnowledgeQuestion[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readonly');
  const store = tx.objectStore(STORE_QUESTIONS);
  const all = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];
  await txDone(tx);
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getMetaStats(): Promise<UserKnowledgeMeta> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_META, 'readonly');
  const store = tx.objectStore(STORE_META);
  const meta = (await reqToPromise(store.get('primary'))) as UserKnowledgeMeta | undefined;
  await txDone(tx);
  return meta ?? {...DEFAULT_META};
}

export async function updateMetaStats(patch: Partial<UserKnowledgeMeta>): Promise<UserKnowledgeMeta> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_META, 'readwrite');
  const store = tx.objectStore(STORE_META);
  const current = ((await reqToPromise(store.get('primary'))) as UserKnowledgeMeta | undefined) ?? {...DEFAULT_META};
  const updated: UserKnowledgeMeta = {...current, ...patch, id: 'primary'};
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function incrementQuestionShown(questionId: string): Promise<KnowledgeQuestion | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const q = (await reqToPromise(store.get(questionId))) as KnowledgeQuestion | undefined;
  if (!q) {
    await txDone(tx);
    return null;
  }
  const updated: KnowledgeQuestion = {
    ...q,
    shownCount: q.shownCount + 1,
    lastShownAt: new Date().toISOString(),
  };
  store.put(updated);
  await txDone(tx);
  return updated;
}

function getPointsForDifficulty(difficulty: DifficultyLevel, newStreak: number): number {
  const base =
    difficulty === DifficultyLevel.Hard ? 20 : difficulty === DifficultyLevel.Medium ? 15 : 10;
  const streakBonus = Math.min(10, Math.max(0, (newStreak - 1) * 2));
  return base + streakBonus;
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

  const meta = ((await reqToPromise(mStore.get('primary'))) as UserKnowledgeMeta | undefined) ?? {...DEFAULT_META};

  const isCorrect = selectedIndex === q.correctIndex;
  const newStreak = isCorrect ? meta.currentStreak + 1 : 0;
  const pointsEarned = isCorrect ? getPointsForDifficulty(q.difficulty, newStreak) : 0;

  const answerRecord: AnswerRecord = {
    id: generateId('ans'),
    answeredAt: new Date().toISOString(),
    selectedIndex,
    correctIndex: q.correctIndex,
    isCorrect,
    pointsEarned,
  };

  const updatedQuestion: KnowledgeQuestion = {
    ...q,
    answerHistory: [answerRecord, ...q.answerHistory],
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
  const indexed = options.map((text, idx) => ({text, isCorrect: idx === correctIndex}));
  for (let i = indexed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = indexed[i];
    indexed[i] = indexed[j];
    indexed[j] = tmp;
  }
  const newCorrectIndex = indexed.findIndex((item) => item.isCorrect);
  return {
    options: [
      indexed[0].text,
      indexed[1].text,
      indexed[2].text,
      indexed[3].text,
    ],
    correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : 0,
  };
}

export async function addQuestionsDeduplicated(inputs: NewQuestionInput[]): Promise<{
  added: KnowledgeQuestion[];
  skippedDuplicates: number;
}> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const existing = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];

  const knownHashes = new Set(existing.map((item) => item.hash));
  const added: KnowledgeQuestion[] = [];
  let skippedDuplicates = 0;

  const now = new Date().toISOString();

  for (const input of inputs) {
    const cleanText = input.questionText?.trim();
    if (!cleanText || !Array.isArray(input.options) || input.options.length !== 4) {
      continue;
    }
    const hash = normalizeQuestionHash(cleanText);
    if (knownHashes.has(hash)) {
      skippedDuplicates += 1;
      continue;
    }
    knownHashes.add(hash);

    const safeCorrectIndex =
      Number.isInteger(input.correctIndex) && input.correctIndex >= 0 && input.correctIndex <= 3
        ? input.correctIndex
        : 0;

    const cleanOptions: [string, string, string, string] = [
      String(input.options[0]).trim(),
      String(input.options[1]).trim(),
      String(input.options[2]).trim(),
      String(input.options[3]).trim(),
    ];

    const origin = input.origin ?? QuestionOrigin.Manual;
    const finalPlacement =
      origin === QuestionOrigin.Manual
        ? {options: cleanOptions, correctIndex: safeCorrectIndex}
        : shuffleOptionsWithIndex(cleanOptions, safeCorrectIndex);

    const record: KnowledgeQuestion = {
      id: generateId('q'),
      hash,
      category: Object.values(QuestionCategory).includes(input.category)
        ? input.category
        : QuestionCategory.ScienceTech,
      questionText: cleanText,
      options: finalPlacement.options,
      correctIndex: finalPlacement.correctIndex,
      explanation: (input.explanation || 'توضیح تکمیلی ثبت نشده است.').trim(),
      sourceName: (input.sourceName || 'منبع کاربر').trim(),
      sourceUrl: input.sourceUrl?.trim() || undefined,
      curatedBy: input.curatedBy?.trim() || undefined,
      difficulty: Object.values(DifficultyLevel).includes(input.difficulty)
        ? input.difficulty
        : DifficultyLevel.Medium,
      shownCount: 0,
      lastShownAt: null,
      answerHistory: [],
      createdAt: now,
      origin,
    };

    store.put(record);
    added.push(record);
  }

  await txDone(tx);
  return {added, skippedDuplicates};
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
  const meta = ((await reqToPromise(mStore.get('primary'))) as UserKnowledgeMeta | undefined) ?? {...DEFAULT_META};

  let nextHistory = updated.answerHistory;
  let nextMeta: UserKnowledgeMeta = meta;

  if (existing && recalculatePastAnswers && existing.answerHistory.length > 0) {
    let oldCorrectCount = 0;
    let oldScoreSum = 0;
    let newCorrectCount = 0;
    let newScoreSum = 0;

    nextHistory = existing.answerHistory.map((rec) => {
      if (rec.isCorrect) oldCorrectCount += 1;
      oldScoreSum += rec.pointsEarned;

      const isNowCorrect = rec.selectedIndex === updated.correctIndex;
      const basePts =
        updated.difficulty === DifficultyLevel.Hard
          ? 20
          : updated.difficulty === DifficultyLevel.Medium
            ? 15
            : 10;
      const newPts = isNowCorrect ? (rec.pointsEarned > 0 ? rec.pointsEarned : basePts) : 0;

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

  const clean: KnowledgeQuestion = {
    ...updated,
    questionText: updated.questionText.trim(),
    options: [
      updated.options[0].trim(),
      updated.options[1].trim(),
      updated.options[2].trim(),
      updated.options[3].trim(),
    ],
    explanation: updated.explanation.trim(),
    sourceName: updated.sourceName.trim(),
    sourceUrl: updated.sourceUrl?.trim() || undefined,
    hash: normalizeQuestionHash(updated.questionText),
    answerHistory: nextHistory,
  };

  qStore.put(clean);
  mStore.put(nextMeta);
  await txDone(tx);
  return {question: clean, meta: nextMeta};
}

export async function deleteQuestionRecord(questionId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  store.delete(questionId);
  await txDone(tx);
}

export function selectNextQuestion(
  questions: KnowledgeQuestion[],
  options: {
    category: QuestionCategory | 'ALL';
    difficulty?: DifficultyLevel | 'ALL';
    mode: QuizSelectionMode;
    excludeId?: string | null;
  }
): {question: KnowledgeQuestion | null; fallbackReason?: string} {
  let pool = questions.filter((q) => {
    if (options.category !== 'ALL' && q.category !== options.category) return false;
    if (options.difficulty && options.difficulty !== 'ALL' && q.difficulty !== options.difficulty) {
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

  if (options.mode === QuizSelectionMode.ReviewMistakes) {
    const mistaken = pool.filter((q) => {
      if (q.answerHistory.length === 0) return false;
      const latest = q.answerHistory[0];
      return !latest.isCorrect;
    });
    if (mistaken.length > 0) {
      const idx = Math.floor(Math.random() * mistaken.length);
      return {question: mistaken[idx]};
    }
    const idx = Math.floor(Math.random() * pool.length);
    return {
      question: pool[idx],
      fallbackReason: 'با این فیلترها سوالِ دارای پاسخ نادرست اخیر یافت نشد؛ یک سوال تصادفی نمایش داده شد.',
    };
  }

  if (options.mode === QuizSelectionMode.UnseenFirst) {
    const unseen = pool.filter((q) => q.shownCount === 0);
    if (unseen.length > 0) {
      const idx = Math.floor(Math.random() * unseen.length);
      return {question: unseen[idx]};
    }
    const minShown = Math.min(...pool.map((q) => q.shownCount));
    const leastShown = pool.filter((q) => q.shownCount === minShown);
    const idx = Math.floor(Math.random() * leastShown.length);
    return {question: leastShown[idx]};
  }

  const randomIndex = Math.floor(Math.random() * pool.length);
  return {question: pool[randomIndex]};
}

export async function exportFullBackup(): Promise<KnowledgeBackupPayload> {
  const [questions, meta] = await Promise.all([getAllQuestions(), getMetaStats()]);
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    appName: 'دانانما',
    meta,
    questions,
  };
}

export async function restoreFromBackup(
  payload: KnowledgeBackupPayload,
  strategy: 'merge' | 'replace'
): Promise<{added: number; merged: number; total: number}> {
  if (!payload || !Array.isArray(payload.questions)) {
    throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  }

  const db = await openDatabase();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  let added = 0;
  let merged = 0;

  if (strategy === 'replace') {
    await reqToPromise(qStore.clear());
    for (const q of payload.questions) {
      qStore.put({
        ...q,
        hash: q.hash || normalizeQuestionHash(q.questionText),
      });
      added += 1;
    }
    if (payload.meta) {
      mStore.put({...DEFAULT_META, ...payload.meta, id: 'primary'});
    }
  } else {
    const existing = (await reqToPromise(qStore.getAll())) as KnowledgeQuestion[];
    const byHash = new Map<string, KnowledgeQuestion>();
    for (const item of existing) {
      byHash.set(item.hash, item);
    }

    for (const incoming of payload.questions) {
      if (!incoming.questionText || !Array.isArray(incoming.options) || incoming.options.length !== 4) {
        continue;
      }
      const hash = incoming.hash || normalizeQuestionHash(incoming.questionText);
      const current = byHash.get(hash);
      if (!current) {
        qStore.put({...incoming, hash});
        added += 1;
      } else {
        // Merge history & keep max exposure count
        const knownAnswerIds = new Set(current.answerHistory.map((a) => a.id));
        const extraHistory = (incoming.answerHistory || []).filter((a) => !knownAnswerIds.has(a.id));
        const mergedHistory = [...current.answerHistory, ...extraHistory].sort((a, b) =>
          b.answeredAt.localeCompare(a.answeredAt)
        );
        const mergedQuestion: KnowledgeQuestion = {
          ...current,
          shownCount: Math.max(current.shownCount, incoming.shownCount || 0),
          answerHistory: mergedHistory,
        };
        qStore.put(mergedQuestion);
        merged += 1;
      }
    }
  }

  await txDone(tx);
  const finalList = await getAllQuestions();
  return {added, merged, total: finalList.length};
}
