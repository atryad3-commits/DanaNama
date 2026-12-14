import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'network-knowledge-db.json');

export interface ServerAnswerRecord {
  id: string;
  answeredAt: string;
  selectedIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  pointsEarned: number;
  deviceId?: string;
}

export interface ServerQuestionRecord {
  id: string;
  hash: string;
  category: string;
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceName: string;
  sourceUrl?: string;
  curatedBy?: string;
  difficulty: string;
  shownCount: number;
  lastShownAt: string | null;
  answerHistory: ServerAnswerRecord[];
  createdAt: string;
  updatedAt: string;
  revision: number;
  originDeviceId: string;
  deletedAt: string | null;
  origin: string;
  serverReceivedAt?: string;
}

interface NetworkDatabaseFile {
  schemaVersion: number;
  serverNodeId: string;
  lastUpdatedAt: string | null;
  questions: ServerQuestionRecord[];
}

let writeQueue: Promise<unknown> = Promise.resolve();

function withLock<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => undefined);
  return next;
}

function normalizeHash(questionText: string): string {
  return questionText
    .trim()
    .replace(/[\u200c\u200f\s]+/g, ' ')
    .replace(/[؟?!.,،؛:«»"']/g, '')
    .toLowerCase();
}

async function readDbFile(): Promise<NetworkDatabaseFile> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  try {
    const raw = await fs.readFile(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as NetworkDatabaseFile;
    if (parsed && Array.isArray(parsed.questions)) {
      return parsed;
    }
  } catch {
    // Initialize fresh server store if absent
  }
  const initial: NetworkDatabaseFile = {
    schemaVersion: 2,
    serverNodeId: `srv_${crypto.randomUUID().slice(0, 8)}`,
    lastUpdatedAt: null,
    questions: [],
  };
  await writeDbFileAtomic(initial);
  return initial;
}

async function writeDbFileAtomic(data: NetworkDatabaseFile): Promise<void> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  const tmpFile = `${DB_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tmpFile, DB_FILE);
}

function sanitizeIncomingQuestion(raw: unknown, fallbackDeviceId: string): ServerQuestionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const id = typeof q.id === 'string' && q.id.trim() ? q.id.trim() : '';
  const questionText = typeof q.questionText === 'string' ? q.questionText.trim() : '';
  const optionsRaw = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()) : [];
  if (!id || questionText.length < 3 || optionsRaw.length !== 4 || optionsRaw.some((o) => !o)) {
    return null;
  }

  const correctIndex =
    typeof q.correctIndex === 'number' && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3
      ? q.correctIndex
      : 0;

  const historyRaw = Array.isArray(q.answerHistory) ? q.answerHistory : [];
  const answerHistory: ServerAnswerRecord[] = [];
  for (const h of historyRaw) {
    if (!h || typeof h !== 'object') continue;
    const hr = h as Record<string, unknown>;
    if (typeof hr.id !== 'string' || typeof hr.answeredAt !== 'string') continue;
    answerHistory.push({
      id: hr.id,
      answeredAt: hr.answeredAt,
      selectedIndex: typeof hr.selectedIndex === 'number' ? hr.selectedIndex : 0,
      correctIndex: typeof hr.correctIndex === 'number' ? hr.correctIndex : correctIndex,
      isCorrect: Boolean(hr.isCorrect),
      pointsEarned: typeof hr.pointsEarned === 'number' ? hr.pointsEarned : 0,
      deviceId: typeof hr.deviceId === 'string' ? hr.deviceId : undefined,
    });
  }

  const createdAt = typeof q.createdAt === 'string' ? q.createdAt : new Date().toISOString();
  const updatedAt = typeof q.updatedAt === 'string' ? q.updatedAt : createdAt;

  return {
    id,
    hash: typeof q.hash === 'string' && q.hash ? q.hash : normalizeHash(questionText),
    category: typeof q.category === 'string' ? q.category : 'علوم و فناوری',
    questionText,
    options: [optionsRaw[0], optionsRaw[1], optionsRaw[2], optionsRaw[3]],
    correctIndex,
    explanation: typeof q.explanation === 'string' ? q.explanation : '',
    sourceName: typeof q.sourceName === 'string' ? q.sourceName : 'منبع شبکه',
    sourceUrl: typeof q.sourceUrl === 'string' && q.sourceUrl.trim() ? q.sourceUrl.trim() : undefined,
    curatedBy: typeof q.curatedBy === 'string' && q.curatedBy.trim() ? q.curatedBy.trim() : undefined,
    difficulty: typeof q.difficulty === 'string' ? q.difficulty : 'متوسط',
    shownCount: typeof q.shownCount === 'number' && q.shownCount >= 0 ? Math.trunc(q.shownCount) : 0,
    lastShownAt: typeof q.lastShownAt === 'string' ? q.lastShownAt : null,
    answerHistory,
    createdAt,
    updatedAt,
    revision: typeof q.revision === 'number' && q.revision >= 1 ? Math.trunc(q.revision) : 1,
    originDeviceId:
      typeof q.originDeviceId === 'string' && q.originDeviceId ? q.originDeviceId : fallbackDeviceId,
    deletedAt: typeof q.deletedAt === 'string' ? q.deletedAt : null,
    origin: typeof q.origin === 'string' ? q.origin : 'manual',
  };
}

function mergeServerRecords(
  existing: ServerQuestionRecord,
  incoming: ServerQuestionRecord,
  serverTime: string
): {merged: ServerQuestionRecord; changed: boolean} {
  const existingTime = Date.parse(existing.updatedAt || existing.createdAt) || 0;
  const incomingTime = Date.parse(incoming.updatedAt || incoming.createdAt) || 0;
  const incomingWinsContent =
    incomingTime > existingTime ||
    (incomingTime === existingTime && incoming.revision > existing.revision);

  const primary = incomingWinsContent ? incoming : existing;

  const historyMap = new Map<string, ServerAnswerRecord>();
  for (const h of existing.answerHistory) historyMap.set(h.id, h);
  for (const h of incoming.answerHistory) historyMap.set(h.id, h);
  const mergedHistory = Array.from(historyMap.values()).sort((a, b) =>
    b.answeredAt.localeCompare(a.answeredAt)
  );

  const maxShown = Math.max(existing.shownCount, incoming.shownCount);
  const exLast = existing.lastShownAt ? Date.parse(existing.lastShownAt) : 0;
  const inLast = incoming.lastShownAt ? Date.parse(incoming.lastShownAt) : 0;
  const latestShown = exLast >= inLast ? existing.lastShownAt : incoming.lastShownAt;

  const changed =
    incomingWinsContent ||
    mergedHistory.length > existing.answerHistory.length ||
    maxShown > existing.shownCount;

  return {
    merged: {
      ...primary,
      id: existing.id,
      hash: primary.hash || normalizeHash(primary.questionText),
      shownCount: maxShown,
      lastShownAt: latestShown,
      answerHistory: mergedHistory,
      updatedAt: incomingTime >= existingTime ? incoming.updatedAt : existing.updatedAt,
      revision: Math.max(existing.revision, incoming.revision),
      serverReceivedAt: changed ? serverTime : existing.serverReceivedAt || serverTime,
    },
    changed,
  };
}

export async function getServerSyncInfo() {
  return withLock(async () => {
    const db = await readDbFile();
    const activeQuestions = db.questions.filter((q) => !q.deletedAt).length;
    return {
      serverNodeId: db.serverNodeId,
      schemaVersion: db.schemaVersion,
      totalQuestions: db.questions.length,
      activeQuestions,
      lastUpdatedAt: db.lastUpdatedAt,
    };
  });
}

export async function exchangeServerSync(params: {
  deviceId: string;
  since: string | null;
  changes: unknown[];
}) {
  return withLock(async () => {
    const db = await readDbFile();
    const serverTime = new Date().toISOString();

    const byId = new Map<string, ServerQuestionRecord>();
    const byHash = new Map<string, ServerQuestionRecord>();
    for (const q of db.questions) {
      byId.set(q.id, q);
      byHash.set(q.hash, q);
    }

    let acceptedOnServer = 0;
    let mergedOnServer = 0;
    let receivedFromClient = 0;

    for (const raw of params.changes) {
      const incoming = sanitizeIncomingQuestion(raw, params.deviceId);
      if (!incoming) continue;
      receivedFromClient += 1;

      const existing = byId.get(incoming.id) ?? byHash.get(incoming.hash);
      if (!existing) {
        const stored: ServerQuestionRecord = {
          ...incoming,
          serverReceivedAt: serverTime,
        };
        byId.set(stored.id, stored);
        byHash.set(stored.hash, stored);
        db.questions.push(stored);
        acceptedOnServer += 1;
      } else {
        const {merged, changed} = mergeServerRecords(existing, incoming, serverTime);
        if (changed) {
          const idx = db.questions.findIndex((x) => x.id === existing.id);
          if (idx !== -1) db.questions[idx] = merged;
          byId.set(merged.id, merged);
          byHash.set(merged.hash, merged);
          mergedOnServer += 1;
        }
      }
    }

    if (acceptedOnServer > 0 || mergedOnServer > 0) {
      db.lastUpdatedAt = serverTime;
      await writeDbFileAtomic(db);
    }

    const sinceMs = params.since ? Date.parse(params.since) || 0 : 0;
    const remoteChanges = params.since
      ? db.questions.filter((q) => {
          const recvMs = Date.parse(q.serverReceivedAt || q.updatedAt || q.createdAt) || 0;
          return recvMs > sinceMs;
        })
      : db.questions;

    return {
      serverNodeId: db.serverNodeId,
      serverTime,
      schemaVersion: db.schemaVersion,
      remoteChanges,
      stats: {
        receivedFromClient,
        acceptedOnServer,
        mergedOnServer,
        sentToClient: remoteChanges.length,
        serverTotalQuestions: db.questions.filter((q) => !q.deletedAt).length,
      },
    };
  });
}

export async function exportServerSnapshot() {
  return withLock(async () => readDbFile());
}
