import {SEED_QUESTIONS} from '../data/seedQuestions';
import {IKnowledgeRepository} from '../storage/storageAdapter';
import {
  AnswerRecord,
  CURRENT_SCHEMA_VERSION,
  DifficultyLevel,
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  NewQuestionInput,
  QuestionCategory,
  QuestionOrigin,
  QuizSelectionMode,
  UserKnowledgeMeta,
} from '../types/knowledge';
import {
  addToDuplicateIndex,
  buildDuplicateIndex,
  findDuplicateInIndex,
  hasDuplicateInternalOptions,
  normalizeQuestionHash as sharedNormalizeQuestionHash,
} from '../utils/deduplication';
import {
  calculateDifficultyAnswerPoints,
  getDifficultyMeta,
  isLegacyDifficultyValue,
  normalizeDifficultyLevel,
} from '../utils/difficulty';
import {sanitizeHttpUrl} from '../utils/importExport';
import {sanitizeQuestionMedia} from '../utils/media';
import {
  cryptoRandomInt,
  cryptoShuffle,
  shuffleOptionsWithCorrectIndex,
} from '../utils/random';

const DB_NAME = 'dananama_knowledge_db';
const DB_VERSION = 2;
const STORE_QUESTIONS = 'questions';
const STORE_META = 'meta';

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
        qStore.createIndex('shownCount', 'shownCount', {unique: false});
        qStore.createIndex('createdAt', 'createdAt', {unique: false});
        qStore.createIndex('updatedAt', 'updatedAt', {unique: false});
        qStore.createIndex('deletedAt', 'deletedAt', {unique: false});
      } else if (oldVersion < 2 && tx) {
        const qStore = tx.objectStore(STORE_QUESTIONS);
        if (!qStore.indexNames.contains('updatedAt')) {
          qStore.createIndex('updatedAt', 'updatedAt', {unique: false});
        }
        if (!qStore.indexNames.contains('deletedAt')) {
          qStore.createIndex('deletedAt', 'deletedAt', {unique: false});
        }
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

  const cleanMedia = sanitizeQuestionMedia(raw.media);

  return {
    record: {
      ...raw,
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

  return {
    ...primary,
    id: local.id, // Preserve local store key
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

  if (existingAll.length === 0) {
    const now = new Date().toISOString();
    for (const seed of SEED_QUESTIONS) {
      const placed = shuffleOptionsWithCorrectIndex(seed.options, seed.correctIndex);
      const item: KnowledgeQuestion = {
        id: generateId('seed'),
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
    }
  } else {
    // Seamless v1 -> v2 record migration preserving all user data
    const existingHashes = new Set<string>();
    for (const item of existingAll) {
      const migrated = upgradeQuestionShape(item, deviceId);
      existingHashes.add(migrated.record.hash);
      if (migrated.changed) {
        qStore.put(migrated.record);
      }
    }

    // Add starter questions for newly introduced categories without duplicating or restoring deleted items
    const now = new Date().toISOString();
    for (const seed of SEED_QUESTIONS) {
      const seedHash = normalizeQuestionHash(seed.questionText);
      if (!existingHashes.has(seedHash)) {
        const placed = shuffleOptionsWithCorrectIndex(seed.options, seed.correctIndex);
        const item: KnowledgeQuestion = {
          id: generateId('seed'),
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
      }
    }
  }

  const rawMeta = (await reqToPromise(mStore.get('primary'))) as Partial<UserKnowledgeMeta> | undefined;
  const meta: UserKnowledgeMeta = {
    ...DEFAULT_META,
    ...rawMeta,
    id: 'primary',
    schemaVersion: CURRENT_SCHEMA_VERSION,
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
  const questions = await getAllQuestions();
  return {questions, meta};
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
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const existing = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];

  const byHash = new Map<string, KnowledgeQuestion>();
  const activeExisting: KnowledgeQuestion[] = [];
  for (const item of existing) {
    const upgradedHash = normalizeQuestionHash(item.questionText);
    byHash.set(upgradedHash, item);
    if (!item.deletedAt) {
      activeExisting.push({...item, hash: upgradedHash});
    }
  }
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

    const record: KnowledgeQuestion = {
      id: existingItem ? existingItem.id : generateId('q'),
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

    const oldBasePts = getDifficultyMeta(existing.difficulty).basePoints;
    const newBasePts = getDifficultyMeta(cleanDifficulty).basePoints;
    const difficultyChanged = existing.difficulty !== cleanDifficulty;

    nextHistory = existing.answerHistory.map((rec) => {
      if (rec.isCorrect) oldCorrectCount += 1;
      oldScoreSum += rec.pointsEarned;

      const isNowCorrect = rec.selectedIndex === updated.correctIndex;
      let newPts = 0;
      if (isNowCorrect) {
        if (rec.isCorrect && rec.pointsEarned > 0) {
          if (difficultyChanged) {
            const preservedBonus = Math.max(0, rec.pointsEarned - oldBasePts);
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
  const allRecords = (await reqToPromise(qStore.getAll())) as KnowledgeQuestion[];
  const conflicting = allRecords.find(
    (item) =>
      !item.deletedAt &&
      item.id !== updated.id &&
      normalizeQuestionHash(item.questionText) === nextHash
  );
  if (conflicting) {
    throw new Error('متن جدید این سوال با یک سوال فعال دیگر در بانک کاملاً تکراری است.');
  }

  const now = new Date().toISOString();
  const clean: KnowledgeQuestion = {
    ...updated,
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
  const now = new Date().toISOString();

  for (const dupId of uniqueDupIds) {
    const dup = (await reqToPromise(store.get(dupId))) as KnowledgeQuestion | undefined;
    if (!dup || dup.deletedAt) continue;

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
  const tx = db.transaction(STORE_QUESTIONS, 'readwrite');
  const store = tx.objectStore(STORE_QUESTIONS);
  const existing = (await reqToPromise(store.getAll())) as KnowledgeQuestion[];

  const byId = new Map<string, KnowledgeQuestion>();
  const byHash = new Map<string, KnowledgeQuestion>();
  for (const item of existing) {
    byId.set(item.id, item);
    byHash.set(item.hash, item);
  }

  let inserted = 0;
  let merged = 0;

  for (const rawRemote of remoteQuestions) {
    if (!rawRemote.questionText || !Array.isArray(rawRemote.options) || rawRemote.options.length !== 4) {
      continue;
    }
    const {record: remote} = upgradeQuestionShape(rawRemote, rawRemote.originDeviceId || deviceId);
    const local = byId.get(remote.id) ?? byHash.get(remote.hash);

    if (!local) {
      store.put(remote);
      byId.set(remote.id, remote);
      byHash.set(remote.hash, remote);
      inserted += 1;
    } else {
      const combined = mergeTwoQuestions(local, remote);
      store.put(combined);
      byId.set(combined.id, combined);
      byHash.set(combined.hash, combined);
      merged += 1;
    }
  }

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

  if (options.mode === QuizSelectionMode.ReviewMistakes) {
    const mistaken = pool.filter((q) => {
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
      const history = q.answerHistory || [];
      const lastAns = history[0];
      const totalAns = history.length;
      const correctAns = history.filter((a) => a.isCorrect).length;
      const errorRate = totalAns > 0 ? 1 - correctAns / totalAns : 0.45;
      const daysSinceShown = q.lastShownAt
        ? Math.max(0, (nowMs - Date.parse(q.lastShownAt)) / (1000 * 60 * 60 * 24))
        : 14;
      let priority = errorRate * 55 + Math.min(30, daysSinceShown * 3.5);
      if (q.shownCount === 0) priority += 25;
      if (lastAns && !lastAns.isCorrect) priority += 35;
      if (lastAns && lastAns.isCorrect && daysSinceShown < 0.25) priority -= 25;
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
    const unseen = pool.filter((q) => q.shownCount === 0);
    if (unseen.length > 0) {
      return {
        question: pickCryptographicRandom(unseen, options.excludeId, options.recentIds),
      };
    }
    const minShown = Math.min(...pool.map((q) => q.shownCount));
    const leastShown = pool.filter((q) => q.shownCount === minShown);
    return {
      question: pickCryptographicRandom(leastShown, options.excludeId, options.recentIds),
    };
  }

  return {
    question: pickCryptographicRandom(pool, options.excludeId, options.recentIds),
  };
}

export async function exportFullBackup(): Promise<KnowledgeBackupPayload> {
  const [questions, meta] = await Promise.all([
    getAllQuestionsIncludingDeleted(),
    getMetaStats(),
  ]);
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appName: 'دانانما',
    deviceId: meta.deviceId,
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
  const deviceId = getOrCreatePersistentDeviceId();
  const tx = db.transaction([STORE_QUESTIONS, STORE_META], 'readwrite');
  const qStore = tx.objectStore(STORE_QUESTIONS);
  const mStore = tx.objectStore(STORE_META);

  let added = 0;
  let merged = 0;

  if (strategy === 'replace') {
    await reqToPromise(qStore.clear());
    for (const q of payload.questions) {
      const {record} = upgradeQuestionShape(q, deviceId);
      qStore.put(record);
      added += 1;
    }
    if (payload.meta) {
      mStore.put({
        ...DEFAULT_META,
        ...payload.meta,
        id: 'primary',
        schemaVersion: CURRENT_SCHEMA_VERSION,
        deviceId,
      });
    }
  } else {
    const existing = (await reqToPromise(qStore.getAll())) as KnowledgeQuestion[];
    const byHash = new Map<string, KnowledgeQuestion>();
    for (const item of existing) {
      byHash.set(item.hash, item);
    }

    for (const rawIncoming of payload.questions) {
      if (!rawIncoming.questionText || !Array.isArray(rawIncoming.options) || rawIncoming.options.length !== 4) {
        continue;
      }
      const {record: incoming} = upgradeQuestionShape(rawIncoming, deviceId);
      const current = byHash.get(incoming.hash);
      if (!current) {
        qStore.put(incoming);
        byHash.set(incoming.hash, incoming);
        added += 1;
      } else {
        const combined = mergeTwoQuestions(current, incoming);
        qStore.put(combined);
        byHash.set(combined.hash, combined);
        merged += 1;
      }
    }
  }

  await txDone(tx);
  const finalList = await getAllQuestions();
  return {added, merged, total: finalList.length};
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
};
