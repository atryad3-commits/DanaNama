import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {fileURLToPath} from 'url';
import {normalizeQuestionHash} from './src/utils/deduplication';
import {
  computeBackupChecksum,
  computeNextSequenceNumber,
  formatQuestionCode,
  normalizeQuestionCode,
} from './src/utils/questionCode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'network-knowledge-db.json');
const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
const MAX_SERVER_BACKUPS = 20;
const SNAPSHOT_ID_REGEX = /^srvsnap_[a-zA-Z0-9_-]{4,64}$/;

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
  code: string;
  legacyCodes?: string[];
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
  nextQuestionNumber: number;
  checksum?: string;
  questions: ServerQuestionRecord[];
}

export interface ServerSnapshotMeta {
  id: string;
  label: string;
  createdAt: string;
  reason: 'manual' | 'auto-pre-restore';
  schemaVersion: number;
  totalQuestions: number;
  activeQuestions: number;
  sizeBytes: number;
  checksum?: string;
}

interface ServerSnapshotFile extends NetworkDatabaseFile {
  snapshotId: string;
  label: string;
  createdAt: string;
  reason: 'manual' | 'auto-pre-restore';
  totalQuestions: number;
  activeQuestions: number;
  source: 'snapshot';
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

function resolveSafeBackupPath(snapshotId: string): string {
  if (!SNAPSHOT_ID_REGEX.test(snapshotId)) {
    throw new Error('شناسه نسخه پشتیبان سرور معتبر نیست.');
  }
  const resolved = path.resolve(BACKUPS_DIR, `${snapshotId}.json`);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) {
    throw new Error('مسیر فایل پشتیبان خارج از محدوده مجاز است.');
  }
  return resolved;
}

function mergeLegacyCodes(
  primaryCode: string,
  ...sources: Array<string | string[] | undefined>
): string[] | undefined {
  const set = new Set<string>();
  for (const src of sources) {
    if (!src) continue;
    const list = Array.isArray(src) ? src : [src];
    for (const item of list) {
      const norm = normalizeQuestionCode(item);
      if (norm && norm !== primaryCode) set.add(norm);
    }
  }
  return set.size > 0 ? Array.from(set) : undefined;
}

function ensureSequentialCodes(
  questions: ServerQuestionRecord[],
  seedNextNumber?: number
): {questions: ServerQuestionRecord[]; nextQuestionNumber: number; changed: boolean} {
  let changed = false;
  const used = new Set<string>();

  const indexed = questions.map((q, idx) => ({q, idx}));
  indexed.sort((a, b) => {
    const tA = Date.parse(a.q.createdAt || '') || 0;
    const tB = Date.parse(b.q.createdAt || '') || 0;
    if (tA !== tB) return tA - tB;
    return (a.q.id || '').localeCompare(b.q.id || '');
  });

  const out: ServerQuestionRecord[] = new Array(questions.length);
  const existingCodes: string[] = [];

  for (const entry of indexed) {
    const normCode = normalizeQuestionCode(entry.q.code);
    if (normCode && !used.has(normCode)) {
      used.add(normCode);
      existingCodes.push(normCode);
    }
  }

  let nextSeq = computeNextSequenceNumber(existingCodes, seedNextNumber ?? 1);
  const assignedSeen = new Set<string>();

  for (const entry of indexed) {
    const q = entry.q;
    const normDiff = normalizeServerDifficulty(q.difficulty);
    const normHash = normalizeHash(q.questionText);
    const normCode = normalizeQuestionCode(q.code);
    let finalCode = normCode;
    let nextLegacy = q.legacyCodes;

    if (!finalCode || assignedSeen.has(finalCode)) {
      finalCode = formatQuestionCode(nextSeq++);
      if (normCode && normCode !== finalCode) {
        nextLegacy = mergeLegacyCodes(finalCode, q.legacyCodes, normCode);
      }
      changed = true;
    }
    assignedSeen.add(finalCode);

    if (
      normDiff !== q.difficulty ||
      normHash !== q.hash ||
      finalCode !== q.code ||
      nextLegacy !== q.legacyCodes
    ) {
      changed = true;
      out[entry.idx] = {
        ...q,
        difficulty: normDiff,
        hash: normHash,
        code: finalCode,
        legacyCodes: nextLegacy,
      };
    } else {
      out[entry.idx] = q;
    }
  }

  if (nextSeq !== seedNextNumber) {
    changed = true;
  }

  return {questions: out, nextQuestionNumber: nextSeq, changed};
}

async function readDbFile(): Promise<NetworkDatabaseFile> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  try {
    const raw = await fs.readFile(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<NetworkDatabaseFile>;
    if (parsed && Array.isArray(parsed.questions)) {
      const {questions, nextQuestionNumber, changed} = ensureSequentialCodes(
        parsed.questions as ServerQuestionRecord[],
        parsed.nextQuestionNumber
      );
      const needsUpgrade = parsed.schemaVersion !== 4 || changed;
      const normalizedDb: NetworkDatabaseFile = {
        schemaVersion: 4,
        serverNodeId:
          typeof parsed.serverNodeId === 'string' && parsed.serverNodeId
            ? parsed.serverNodeId
            : `srv_${crypto.randomUUID().slice(0, 8)}`,
        lastUpdatedAt: parsed.lastUpdatedAt ?? null,
        nextQuestionNumber,
        questions,
      };
      if (needsUpgrade) {
        await writeDbFileAtomic(normalizedDb);
      }
      return normalizedDb;
    }
  } catch {
    // Initialize fresh server store if absent
  }
  const initial: NetworkDatabaseFile = {
    schemaVersion: 4,
    serverNodeId: `srv_${crypto.randomUUID().slice(0, 8)}`,
    lastUpdatedAt: null,
    nextQuestionNumber: 1,
    questions: [],
  };
  await writeDbFileAtomic(initial);
  return initial;
}

async function writeDbFileAtomic(data: NetworkDatabaseFile): Promise<void> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(data), 'utf-8');
  await fs.rename(tmpFile, DB_FILE);
}

async function createSnapshotFileInternal(
  db: NetworkDatabaseFile,
  label: string,
  reason: 'manual' | 'auto-pre-restore'
): Promise<ServerSnapshotMeta> {
  await fs.mkdir(BACKUPS_DIR, {recursive: true});
  const createdAt = new Date().toISOString();
  const stamp = createdAt.replace(/[:.]/g, '-').slice(0, 19);
  const rand = crypto.randomUUID().slice(0, 6);
  const id = `srvsnap_${stamp}_${rand}`;
  const safeLabel = (label || (reason === 'auto-pre-restore' ? 'بکاپ ایمنی پیش از بازیابی سرور' : 'نسخه پشتیبان سرور'))
    .trim()
    .slice(0, 80);

  const activeQuestions = db.questions.filter((q) => !q.deletedAt).length;
  const checksum = computeBackupChecksum(db.questions, 4);

  const payload: ServerSnapshotFile = {
    snapshotId: id,
    label: safeLabel,
    createdAt,
    reason,
    source: 'snapshot',
    schemaVersion: 4,
    serverNodeId: db.serverNodeId,
    lastUpdatedAt: db.lastUpdatedAt,
    nextQuestionNumber: db.nextQuestionNumber,
    totalQuestions: db.questions.length,
    activeQuestions,
    checksum,
    questions: db.questions,
  };

  const serialized = JSON.stringify(payload);
  const targetPath = resolveSafeBackupPath(id);
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, serialized, 'utf-8');
  await fs.rename(tmpPath, targetPath);

  // Enforce retention cap (keep newest MAX_SERVER_BACKUPS)
  try {
    const existingList = await listBackupsInternal();
    if (existingList.length > MAX_SERVER_BACKUPS) {
      const toRemove = existingList.slice(MAX_SERVER_BACKUPS);
      for (const old of toRemove) {
        const oldPath = resolveSafeBackupPath(old.id);
        await fs.unlink(oldPath).catch(() => undefined);
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  return {
    id,
    label: safeLabel,
    createdAt,
    reason,
    schemaVersion: 4,
    totalQuestions: db.questions.length,
    activeQuestions,
    sizeBytes: Buffer.byteLength(serialized, 'utf-8'),
    checksum,
  };
}

async function listBackupsInternal(): Promise<ServerSnapshotMeta[]> {
  await fs.mkdir(BACKUPS_DIR, {recursive: true});
  const entries = await fs.readdir(BACKUPS_DIR);
  const metas: ServerSnapshotMeta[] = [];

  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!SNAPSHOT_ID_REGEX.test(id)) continue;
    const fullPath = resolveSafeBackupPath(id);
    try {
      const [stat, raw] = await Promise.all([fs.stat(fullPath), fs.readFile(fullPath, 'utf-8')]);
      const parsed = JSON.parse(raw) as Partial<ServerSnapshotFile>;
      const qCount = Array.isArray(parsed.questions) ? parsed.questions.length : 0;
      const activeCount =
        typeof parsed.activeQuestions === 'number'
          ? parsed.activeQuestions
          : Array.isArray(parsed.questions)
            ? parsed.questions.filter((q) => !q.deletedAt).length
            : 0;
      metas.push({
        id,
        label: typeof parsed.label === 'string' && parsed.label ? parsed.label : id,
        createdAt:
          typeof parsed.createdAt === 'string' ? parsed.createdAt : stat.mtime.toISOString(),
        reason: parsed.reason === 'auto-pre-restore' ? 'auto-pre-restore' : 'manual',
        schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 4,
        totalQuestions:
          typeof parsed.totalQuestions === 'number' ? parsed.totalQuestions : qCount,
        activeQuestions: activeCount,
        sizeBytes: stat.size,
        checksum: typeof parsed.checksum === 'string' ? parsed.checksum : undefined,
      });
    } catch {
      // Skip malformed/unreadable snapshot files
    }
  }

  return metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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

function sanitizeIncomingQuestion(
  raw: unknown,
  fallbackDeviceId: string
): ServerQuestionRecord | null {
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
    typeof q.correctIndex === 'number' &&
    Number.isInteger(q.correctIndex) &&
    q.correctIndex >= 0 &&
    q.correctIndex <= 3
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
        typeof hr.pointsEarned === 'number' &&
        Number.isFinite(hr.pointsEarned) &&
        hr.pointsEarned >= 0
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
  const code = normalizeQuestionCode(typeof q.code === 'string' ? q.code : '') ?? '';
  const legacyRaw = Array.isArray(q.legacyCodes)
    ? q.legacyCodes.filter((c): c is string => typeof c === 'string').slice(0, 40)
    : undefined;
  const legacyCodes = mergeLegacyCodes(code, legacyRaw);

  return {
    id,
    code,
    legacyCodes,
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

  const keptCode = existing.code || incoming.code;
  const legacyCodes = mergeLegacyCodes(
    keptCode,
    existing.legacyCodes,
    incoming.legacyCodes,
    incoming.code
  );
  const legacyChanged =
    (legacyCodes?.length ?? 0) !== (existing.legacyCodes?.length ?? 0);

  const changed =
    incomingWinsContent ||
    mergedHistory.length > existing.answerHistory.length ||
    maxShown > existing.shownCount ||
    legacyChanged;

  return {
    merged: {
      ...primary,
      id: existing.id,
      code: keptCode,
      legacyCodes,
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

    // O(1) lookup maps avoid quadratic scans on 11,000+ question banks
    const indexById = new Map<string, number>();
    const indexByHash = new Map<string, number>();
    const usedCodes = new Set<string>();
    for (let i = 0; i < db.questions.length; i += 1) {
      const q = db.questions[i];
      indexById.set(q.id, i);
      indexByHash.set(q.hash, i);
      if (q.code) usedCodes.add(q.code);
    }

    let nextSeq = db.nextQuestionNumber || computeNextSequenceNumber(Array.from(usedCodes), 1);
    let acceptedOnServer = 0;
    let mergedOnServer = 0;
    let receivedFromClient = 0;

    for (const raw of params.changes) {
      const incoming = sanitizeIncomingQuestion(raw, params.deviceId);
      if (!incoming) continue;
      receivedFromClient += 1;

      const existingIdx = indexById.get(incoming.id) ?? indexByHash.get(incoming.hash);
      if (existingIdx === undefined) {
        let assignedCode = incoming.code;
        let legacyCodes = incoming.legacyCodes;
        if (!assignedCode || usedCodes.has(assignedCode)) {
          const prevCode = assignedCode;
          assignedCode = formatQuestionCode(nextSeq++);
          if (prevCode && prevCode !== assignedCode) {
            legacyCodes = mergeLegacyCodes(assignedCode, legacyCodes, prevCode);
          }
        }
        usedCodes.add(assignedCode);

        const stored: ServerQuestionRecord = {
          ...incoming,
          code: assignedCode,
          legacyCodes,
          serverReceivedAt: serverTime,
        };
        const newIdx = db.questions.length;
        db.questions.push(stored);
        indexById.set(stored.id, newIdx);
        indexByHash.set(stored.hash, newIdx);
        acceptedOnServer += 1;
      } else {
        const existing = db.questions[existingIdx];
        const {merged, changed} = mergeServerRecords(existing, incoming, serverTime);
        if (changed) {
          db.questions[existingIdx] = merged;
          indexById.set(merged.id, existingIdx);
          indexByHash.set(merged.hash, existingIdx);
          if (merged.code) usedCodes.add(merged.code);
          mergedOnServer += 1;
        }
      }
    }

    if (acceptedOnServer > 0 || mergedOnServer > 0 || nextSeq !== db.nextQuestionNumber) {
      db.lastUpdatedAt = serverTime;
      db.nextQuestionNumber = nextSeq;
      await writeDbFileAtomic(db);
    }

    const sinceMs = params.since ? Date.parse(params.since) || 0 : 0;
    const remoteChanges = params.since
      ? db.questions.filter((q) => {
          const recvMs = Date.parse(q.serverReceivedAt || q.updatedAt || q.createdAt) || 0;
          return recvMs > sinceMs;
        })
      : db.questions;

    let serverTotalQuestions = 0;
    for (let i = 0; i < db.questions.length; i += 1) {
      if (!db.questions[i].deletedAt) serverTotalQuestions += 1;
    }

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
        serverTotalQuestions,
      },
    };
  });
}

export async function exportServerSnapshot() {
  return withLock(async () => {
    const db = await readDbFile();
    return {
      ...db,
      source: 'server' as const,
      exportedAt: new Date().toISOString(),
      checksum: computeBackupChecksum(db.questions, db.schemaVersion),
    };
  });
}

export async function listServerBackups(): Promise<ServerSnapshotMeta[]> {
  return withLock(async () => listBackupsInternal());
}

export async function createServerBackup(
  label?: string,
  reason: 'manual' | 'auto-pre-restore' = 'manual'
): Promise<ServerSnapshotMeta> {
  return withLock(async () => {
    const db = await readDbFile();
    return createSnapshotFileInternal(db, label || '', reason);
  });
}

export async function readServerBackupFile(
  snapshotId: string
): Promise<{filename: string; content: string}> {
  return withLock(async () => {
    const targetPath = resolveSafeBackupPath(snapshotId);
    const content = await fs.readFile(targetPath, 'utf-8');
    return {filename: `${snapshotId}.json`, content};
  });
}

export async function restoreServerBackup(snapshotId: string): Promise<{
  restored: ServerSnapshotMeta;
  safetyBackup: ServerSnapshotMeta;
  totalQuestions: number;
  activeQuestions: number;
}> {
  return withLock(async () => {
    const targetPath = resolveSafeBackupPath(snapshotId);
    const raw = await fs.readFile(targetPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<ServerSnapshotFile>;
    if (!parsed || !Array.isArray(parsed.questions)) {
      throw new Error('ساختار فایل پشتیبان سرور معتبر نیست.');
    }

    const currentDb = await readDbFile();
    const safetyBackup = await createSnapshotFileInternal(
      currentDb,
      `بکاپ ایمنی پیش از بازیابی ${snapshotId}`,
      'auto-pre-restore'
    );

    const serverTime = new Date().toISOString();
    const sanitized: ServerQuestionRecord[] = [];
    for (const item of parsed.questions) {
      const clean = sanitizeIncomingQuestion(item, currentDb.serverNodeId);
      if (clean) {
        sanitized.push({...clean, serverReceivedAt: serverTime});
      }
    }

    const {questions, nextQuestionNumber} = ensureSequentialCodes(
      sanitized,
      parsed.nextQuestionNumber
    );

    const nextDb: NetworkDatabaseFile = {
      schemaVersion: 4,
      serverNodeId: currentDb.serverNodeId,
      lastUpdatedAt: serverTime,
      nextQuestionNumber,
      questions,
    };

    await writeDbFileAtomic(nextDb);
    const activeQuestions = questions.filter((q) => !q.deletedAt).length;

    return {
      restored: {
        id: snapshotId,
        label: typeof parsed.label === 'string' && parsed.label ? parsed.label : snapshotId,
        createdAt:
          typeof parsed.createdAt === 'string' ? parsed.createdAt : serverTime,
        reason: parsed.reason === 'auto-pre-restore' ? 'auto-pre-restore' : 'manual',
        schemaVersion: 4,
        totalQuestions: questions.length,
        activeQuestions,
        sizeBytes: Buffer.byteLength(raw, 'utf-8'),
        checksum: typeof parsed.checksum === 'string' ? parsed.checksum : undefined,
      },
      safetyBackup,
      totalQuestions: questions.length,
      activeQuestions,
    };
  });
}

export async function deleteServerBackup(snapshotId: string): Promise<void> {
  return withLock(async () => {
    const targetPath = resolveSafeBackupPath(snapshotId);
    await fs.unlink(targetPath);
  });
}

// ---------------------------------------------------------------------------
// Phase 2: Learning Bundle LWW Sync (Leitner, Collections, Bookmarks, Notes)
// ---------------------------------------------------------------------------

const LEARNING_DB_FILE = path.join(DATA_DIR, 'network-learning-db.json');

interface ServerLearningRecordBase {
  id: string;
  profileId: string;
  updatedAt: string;
  revision: number;
  deletedAt: string | null;
  serverReceivedAt?: string;
}

interface NetworkLearningFile {
  schemaVersion: number;
  serverNodeId: string;
  lastUpdatedAt: string | null;
  reviewStates: Array<ServerLearningRecordBase & Record<string, unknown>>;
  studyCollections: Array<ServerLearningRecordBase & Record<string, unknown>>;
  bookmarks: Array<ServerLearningRecordBase & Record<string, unknown>>;
  questionNotes: Array<ServerLearningRecordBase & Record<string, unknown>>;
}

async function readLearningDbFile(): Promise<NetworkLearningFile> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  try {
    const raw = await fs.readFile(LEARNING_DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<NetworkLearningFile>;
    if (parsed && typeof parsed === 'object') {
      return {
        schemaVersion: 1,
        serverNodeId:
          typeof parsed.serverNodeId === 'string' && parsed.serverNodeId
            ? parsed.serverNodeId
            : `srv_${crypto.randomUUID().slice(0, 8)}`,
        lastUpdatedAt: typeof parsed.lastUpdatedAt === 'string' ? parsed.lastUpdatedAt : null,
        reviewStates: Array.isArray(parsed.reviewStates) ? parsed.reviewStates : [],
        studyCollections: Array.isArray(parsed.studyCollections) ? parsed.studyCollections : [],
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
        questionNotes: Array.isArray(parsed.questionNotes) ? parsed.questionNotes : [],
      };
    }
  } catch {
    // Initialize fresh learning sync store
  }
  const initial: NetworkLearningFile = {
    schemaVersion: 1,
    serverNodeId: `srv_${crypto.randomUUID().slice(0, 8)}`,
    lastUpdatedAt: null,
    reviewStates: [],
    studyCollections: [],
    bookmarks: [],
    questionNotes: [],
  };
  await writeLearningDbAtomic(initial);
  return initial;
}

async function writeLearningDbAtomic(data: NetworkLearningFile): Promise<void> {
  await fs.mkdir(DATA_DIR, {recursive: true});
  const tmpFile = `${LEARNING_DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(data), 'utf-8');
  await fs.rename(tmpFile, LEARNING_DB_FILE);
}

function sanitizeLearningBase(raw: unknown): ServerLearningRecordBase | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 220) : '';
  const profileId = typeof obj.profileId === 'string' ? obj.profileId.trim().slice(0, 120) : '';
  if (!id || !profileId) return null;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim().slice(0, 64)
      : new Date().toISOString();
  const revision =
    typeof obj.revision === 'number' && Number.isFinite(obj.revision) && obj.revision >= 1
      ? Math.trunc(obj.revision)
      : 1;
  const deletedAt =
    typeof obj.deletedAt === 'string' && obj.deletedAt.trim()
      ? obj.deletedAt.trim().slice(0, 64)
      : null;
  return {id, profileId, updatedAt, revision, deletedAt};
}

function sanitizeLearningItem(
  kind: 'reviewStates' | 'studyCollections' | 'bookmarks' | 'questionNotes',
  raw: unknown
): (ServerLearningRecordBase & Record<string, unknown>) | null {
  const base = sanitizeLearningBase(raw);
  if (!base) return null;
  const obj = raw as Record<string, unknown>;

  if (kind === 'reviewStates') {
    const questionId = typeof obj.questionId === 'string' ? obj.questionId.trim().slice(0, 120) : '';
    if (!questionId) return null;
    const rawBox = Number(obj.box);
    const box = Number.isInteger(rawBox) && rawBox >= 1 && rawBox <= 5 ? rawBox : 1;
    const rawEf = Number(obj.easeFactor);
    const easeFactor = Number.isFinite(rawEf) ? Math.min(4, Math.max(1.3, rawEf)) : 2.5;
    const rawInt = Number(obj.intervalDays);
    const intervalDays = Number.isFinite(rawInt) && rawInt >= 0 ? Math.min(3650, rawInt) : 0;
    const rawReps = Number(obj.repetitions);
    const repetitions = Number.isInteger(rawReps) && rawReps >= 0 ? Math.min(100000, rawReps) : 0;
    const rawLapses = Number(obj.lapses);
    const lapses = Number.isInteger(rawLapses) && rawLapses >= 0 ? Math.min(100000, rawLapses) : 0;
    const rawQ = Number(obj.lastQuality);
    const lastQuality = Number.isInteger(rawQ) && rawQ >= 1 && rawQ <= 4 ? rawQ : null;
    return {
      ...base,
      questionId,
      box,
      easeFactor,
      intervalDays,
      repetitions,
      lapses,
      lastQuality,
      lastReviewedAt:
        typeof obj.lastReviewedAt === 'string' ? obj.lastReviewedAt.slice(0, 64) : null,
      nextReviewAt:
        typeof obj.nextReviewAt === 'string'
          ? obj.nextReviewAt.slice(0, 64)
          : base.updatedAt,
    };
  }

  if (kind === 'studyCollections') {
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 60) : '';
    if (!name) return null;
    return {
      ...base,
      name,
      description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 240) : '',
      color: typeof obj.color === 'string' ? obj.color.trim().slice(0, 20) : '#0B63A6',
      createdAt:
        typeof obj.createdAt === 'string' ? obj.createdAt.slice(0, 64) : base.updatedAt,
    };
  }

  if (kind === 'bookmarks') {
    const questionId = typeof obj.questionId === 'string' ? obj.questionId.trim().slice(0, 120) : '';
    if (!questionId) return null;
    const collectionIds = Array.isArray(obj.collectionIds)
      ? Array.from(
          new Set(
            obj.collectionIds
              .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
              .map((c) => c.trim().slice(0, 120))
          )
        ).slice(0, 30)
      : [];
    return {
      ...base,
      questionId,
      collectionIds,
      createdAt:
        typeof obj.createdAt === 'string' ? obj.createdAt.slice(0, 64) : base.updatedAt,
    };
  }

  const questionId = typeof obj.questionId === 'string' ? obj.questionId.trim().slice(0, 120) : '';
  if (!questionId) return null;
  const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 2000) : '';
  return {
    ...base,
    questionId,
    content,
    createdAt:
      typeof obj.createdAt === 'string' ? obj.createdAt.slice(0, 64) : base.updatedAt,
  };
}

function isIncomingNewer(
  existing: {updatedAt: string; revision: number},
  incoming: {updatedAt: string; revision: number}
): boolean {
  const exMs = Date.parse(existing.updatedAt || '') || 0;
  const inMs = Date.parse(incoming.updatedAt || '') || 0;
  if (inMs !== exMs) return inMs > exMs;
  return incoming.revision > existing.revision;
}

export async function exchangeServerLearningSync(params: {
  since: string | null;
  bundle: {
    reviewStates?: unknown[];
    studyCollections?: unknown[];
    bookmarks?: unknown[];
    questionNotes?: unknown[];
  };
}) {
  return withLock(async () => {
    const db = await readLearningDbFile();
    const serverTime = new Date().toISOString();
    const kinds: Array<'reviewStates' | 'studyCollections' | 'bookmarks' | 'questionNotes'> = [
      'reviewStates',
      'studyCollections',
      'bookmarks',
      'questionNotes',
    ];

    let receivedCount = 0;
    let acceptedOnServer = 0;

    for (const kind of kinds) {
      const incomingList = Array.isArray(params.bundle[kind])
        ? params.bundle[kind]!.slice(0, 3000)
        : [];
      const currentList = db[kind];
      const byId = new Map<string, number>();
      for (let i = 0; i < currentList.length; i += 1) {
        byId.set(currentList[i].id, i);
      }

      for (const raw of incomingList) {
        const clean = sanitizeLearningItem(kind, raw);
        if (!clean) continue;
        receivedCount += 1;
        const existingIdx = byId.get(clean.id);
        if (existingIdx === undefined) {
          const stored = {...clean, serverReceivedAt: serverTime};
          byId.set(stored.id, currentList.length);
          currentList.push(stored);
          acceptedOnServer += 1;
        } else if (isIncomingNewer(currentList[existingIdx], clean)) {
          currentList[existingIdx] = {...clean, serverReceivedAt: serverTime};
          acceptedOnServer += 1;
        }
      }
    }

    if (acceptedOnServer > 0) {
      db.lastUpdatedAt = serverTime;
      await writeLearningDbAtomic(db);
    }

    const sinceMs = params.since ? Date.parse(params.since) || 0 : 0;
    const filterSince = <T extends ServerLearningRecordBase>(list: T[]) =>
      sinceMs > 0
        ? list.filter(
            (item) => (Date.parse(item.serverReceivedAt || item.updatedAt) || 0) > sinceMs
          )
        : list;

    const remoteChanges = {
      reviewStates: filterSince(db.reviewStates),
      studyCollections: filterSince(db.studyCollections),
      bookmarks: filterSince(db.bookmarks),
      questionNotes: filterSince(db.questionNotes),
    };
    const sentToClient =
      remoteChanges.reviewStates.length +
      remoteChanges.studyCollections.length +
      remoteChanges.bookmarks.length +
      remoteChanges.questionNotes.length;

    return {
      serverNodeId: db.serverNodeId,
      serverTime,
      remoteChanges,
      stats: {
        receivedCount,
        acceptedOnServer,
        sentToClient,
      },
    };
  });
}


