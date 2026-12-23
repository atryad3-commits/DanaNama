import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {fileURLToPath} from 'url';
import {normalizeQuestionHash} from './src/utils/deduplication';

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

export interface ServerQuestionChartPoint {
  label: string;
  value: number;
}

export interface ServerQuestionChart {
  type: 'bar' | 'line' | 'pie' | 'function';
  title?: string;
  xLabel?: string;
  yLabel?: string;
  points?: ServerQuestionChartPoint[];
  expression?: string;
  xMin?: number;
  xMax?: number;
}

export interface ServerQuestionMedia {
  formulaLatex?: string;
  imageUrl?: string;
  imageCaption?: string;
  chart?: ServerQuestionChart;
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
  media?: ServerQuestionMedia;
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
  return normalizeQuestionHash(questionText);
}

async function readDbFile(): Promise<NetworkDatabaseFile> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  try {
    const raw = await fs.readFile(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as NetworkDatabaseFile;
    if (parsed && Array.isArray(parsed.questions)) {
      let upgraded = parsed.schemaVersion !== 3;
      const questions = parsed.questions.map((q) => {
        const normalizedDiff = normalizeServerDifficulty(q.difficulty);
        const normalizedH = normalizeHash(q.questionText);
        if (normalizedDiff !== q.difficulty || normalizedH !== q.hash) {
          upgraded = true;
          return {...q, difficulty: normalizedDiff, hash: normalizedH};
        }
        return q;
      });
      if (upgraded) {
        const nextDb: NetworkDatabaseFile = {
          ...parsed,
          schemaVersion: 3,
          questions,
        };
        await writeDbFileAtomic(nextDb);
        return nextDb;
      }
      return parsed;
    }
  } catch {
    // Initialize fresh server store if absent
  }
  const initial: NetworkDatabaseFile = {
    schemaVersion: 3,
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

const ALLOWED_CATEGORIES = new Set([
  'تاریخ و تمدن',
  'علوم و فناوری',
  'جغرافیا و ملل',
  'ادبیات و هنر',
  'نجوم و فضا',
  'طبیعت و زیست‌شناسی',
  'اقتصاد و جامعه',
  'ورزش و فرهنگ عمومی',
  'فیزیک و شیمی',
  'پزشکی و سلامت',
  'ریاضیات و منطق',
  'فناوری اطلاعات و هوش مصنوعی',
  'سینما و موسیقی',
  'معماری و آثار تاریخی',
  'فلسفه و اندیشه',
  'ایران‌شناسی و تمدن ایرانی',
]);

const ALLOWED_DIFFICULTIES = new Set([
  'سطح ۱',
  'سطح ۲',
  'سطح ۳',
  'سطح ۴',
  'سطح ۵',
  'سطح ۶',
  'سطح ۷',
  'سطح ۸',
  'سطح ۹',
  'سطح ۱۰',
]);

const LEVEL_NAMES = [
  'سطح ۱',
  'سطح ۲',
  'سطح ۳',
  'سطح ۴',
  'سطح ۵',
  'سطح ۶',
  'سطح ۷',
  'سطح ۸',
  'سطح ۹',
  'سطح ۱۰',
];

function normalizeServerDifficulty(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const idx = Math.min(10, Math.max(1, Math.round(raw))) - 1;
    return LEVEL_NAMES[idx];
  }
  if (typeof raw !== 'string') return 'سطح ۵';
  const trimmed = raw.trim();
  if (ALLOWED_DIFFICULTIES.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (lower === 'آسان' || lower === 'easy') return 'سطح ۲';
  if (lower === 'متوسط' || lower === 'medium') return 'سطح ۵';
  if (lower === 'دشوار' || lower === 'سخت' || lower === 'hard') return 'سطح ۸';
  const ascii = lower.replace(/[۰-۹٠-٩]/g, (c) => {
    const persian = '۰۱۲۳۴۵۶۷۸۹';
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    const pIdx = persian.indexOf(c);
    if (pIdx !== -1) return String(pIdx);
    const aIdx = arabic.indexOf(c);
    if (aIdx !== -1) return String(aIdx);
    return c;
  });
  const m = ascii.match(/\b(10|[1-9])\b/);
  if (m) return LEVEL_NAMES[Number(m[1]) - 1];
  return 'سطح ۵';
}

function sanitizeSafeHttpUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

const SAFE_SERVER_DATA_IMAGE_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

function sanitizeServerMedia(raw: unknown): ServerQuestionMedia | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;

  const formulaLatex =
    typeof obj.formulaLatex === 'string' && obj.formulaLatex.trim()
      ? obj.formulaLatex.trim().slice(0, 1500)
      : undefined;

  let imageUrl: string | undefined;
  if (typeof obj.imageUrl === 'string' && obj.imageUrl.trim()) {
    const trimmed = obj.imageUrl.trim();
    if (trimmed.toLowerCase().startsWith('data:')) {
      if (trimmed.length <= 950_000 && SAFE_SERVER_DATA_IMAGE_REGEX.test(trimmed)) {
        imageUrl = trimmed.replace(/\s+/g, '');
      }
    } else {
      imageUrl = sanitizeSafeHttpUrl(trimmed);
    }
  }

  const imageCaption =
    imageUrl && typeof obj.imageCaption === 'string' && obj.imageCaption.trim()
      ? obj.imageCaption.trim().slice(0, 300)
      : undefined;

  let chart: ServerQuestionChart | undefined;
  if (obj.chart && typeof obj.chart === 'object') {
    const c = obj.chart as Record<string, unknown>;
    const rawType = typeof c.type === 'string' ? c.type : '';
    if (rawType === 'bar' || rawType === 'line' || rawType === 'pie' || rawType === 'function') {
      const title =
        typeof c.title === 'string' && c.title.trim() ? c.title.trim().slice(0, 160) : undefined;
      const xLabel =
        typeof c.xLabel === 'string' && c.xLabel.trim() ? c.xLabel.trim().slice(0, 80) : undefined;
      const yLabel =
        typeof c.yLabel === 'string' && c.yLabel.trim() ? c.yLabel.trim().slice(0, 80) : undefined;

      if (rawType === 'function') {
        const expression =
          typeof c.expression === 'string' && c.expression.trim()
            ? c.expression.trim().slice(0, 200)
            : '';
        if (expression) {
          const rawMin = typeof c.xMin === 'number' && Number.isFinite(c.xMin) ? c.xMin : -5;
          const rawMax = typeof c.xMax === 'number' && Number.isFinite(c.xMax) ? c.xMax : 5;
          const xMin = Math.max(-1000, Math.min(1000, rawMin));
          const xMax = Math.max(xMin + 0.1, Math.min(1000, rawMax));
          chart = {type: rawType, title, xLabel, yLabel, expression, xMin, xMax};
        }
      } else {
        const rawPoints = Array.isArray(c.points) ? c.points.slice(0, 24) : [];
        const points: ServerQuestionChartPoint[] = [];
        for (const pt of rawPoints) {
          if (!pt || typeof pt !== 'object') continue;
          const p = pt as Record<string, unknown>;
          const label = typeof p.label === 'string' ? p.label.trim().slice(0, 80) : '';
          const value = Number(p.value);
          if (label && Number.isFinite(value)) {
            points.push({label, value});
          }
        }
        if (points.length >= 2) {
          chart = {type: rawType, title, xLabel, yLabel, points};
        }
      }
    }
  }

  if (!formulaLatex && !imageUrl && !chart) return undefined;
  return {formulaLatex, imageUrl, imageCaption, chart};
}

function sanitizeIncomingQuestion(raw: unknown, fallbackDeviceId: string): ServerQuestionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const id = typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 100) : '';
  const questionText =
    typeof q.questionText === 'string' ? q.questionText.trim().slice(0, 2000) : '';
  const optionsRaw = Array.isArray(q.options)
    ? q.options.map((o) => String(o).trim().slice(0, 400))
    : [];
  if (!id || questionText.length < 3 || optionsRaw.length !== 4 || optionsRaw.some((o) => !o)) {
    return null;
  }

  const correctIndex =
    typeof q.correctIndex === 'number' && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3
      ? q.correctIndex
      : 0;

  const historyRaw = Array.isArray(q.answerHistory) ? q.answerHistory.slice(0, 500) : [];
  const answerHistory: ServerAnswerRecord[] = [];
  for (const h of historyRaw) {
    if (!h || typeof h !== 'object') continue;
    const hr = h as Record<string, unknown>;
    if (typeof hr.id !== 'string' || typeof hr.answeredAt !== 'string') continue;
    const rawSel =
      typeof hr.selectedIndex === 'number' && Number.isInteger(hr.selectedIndex)
        ? hr.selectedIndex
        : 0;
    const safeSel = rawSel >= 0 && rawSel <= 3 ? rawSel : 0;
    const rawCor =
      typeof hr.correctIndex === 'number' && Number.isInteger(hr.correctIndex)
        ? hr.correctIndex
        : correctIndex;
    const safeCor = rawCor >= 0 && rawCor <= 3 ? rawCor : correctIndex;
    answerHistory.push({
      id: hr.id.slice(0, 100),
      answeredAt: hr.answeredAt.slice(0, 64),
      selectedIndex: safeSel,
      correctIndex: safeCor,
      isCorrect: Boolean(hr.isCorrect),
      pointsEarned:
        typeof hr.pointsEarned === 'number' && Number.isFinite(hr.pointsEarned) && hr.pointsEarned >= 0
          ? Math.min(1000, Math.trunc(hr.pointsEarned))
          : 0,
      deviceId: typeof hr.deviceId === 'string' ? hr.deviceId.slice(0, 80) : undefined,
    });
  }

  const createdAt =
    typeof q.createdAt === 'string' ? q.createdAt.slice(0, 64) : new Date().toISOString();
  const updatedAt = typeof q.updatedAt === 'string' ? q.updatedAt.slice(0, 64) : createdAt;

  const rawCategory = typeof q.category === 'string' ? q.category.trim() : '';
  const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'علوم و فناوری';

  const difficulty = normalizeServerDifficulty(q.difficulty);

  return {
    id,
    hash:
      typeof q.hash === 'string' && q.hash
        ? q.hash.slice(0, 2000)
        : normalizeHash(questionText),
    category,
    questionText,
    options: [optionsRaw[0], optionsRaw[1], optionsRaw[2], optionsRaw[3]],
    correctIndex,
    explanation: typeof q.explanation === 'string' ? q.explanation.trim().slice(0, 4000) : '',
    sourceName:
      typeof q.sourceName === 'string' && q.sourceName.trim()
        ? q.sourceName.trim().slice(0, 240)
        : 'منبع شبکه',
    sourceUrl: sanitizeSafeHttpUrl(q.sourceUrl),
    curatedBy:
      typeof q.curatedBy === 'string' && q.curatedBy.trim()
        ? q.curatedBy.trim().slice(0, 160)
        : undefined,
    difficulty,
    media: sanitizeServerMedia(q.media),
    shownCount:
      typeof q.shownCount === 'number' && Number.isFinite(q.shownCount) && q.shownCount >= 0
        ? Math.min(1000000, Math.trunc(q.shownCount))
        : 0,
    lastShownAt: typeof q.lastShownAt === 'string' ? q.lastShownAt.slice(0, 64) : null,
    answerHistory,
    createdAt,
    updatedAt,
    revision:
      typeof q.revision === 'number' && Number.isFinite(q.revision) && q.revision >= 1
        ? Math.trunc(q.revision)
        : 1,
    originDeviceId:
      typeof q.originDeviceId === 'string' && q.originDeviceId
        ? q.originDeviceId.slice(0, 80)
        : fallbackDeviceId.slice(0, 80),
    deletedAt: typeof q.deletedAt === 'string' ? q.deletedAt.slice(0, 64) : null,
    origin: typeof q.origin === 'string' ? q.origin.slice(0, 40) : 'manual',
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
