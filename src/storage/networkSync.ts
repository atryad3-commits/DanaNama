import {
  applyRemoteLearningSyncBundle,
  applyRemoteSyncChanges,
  getAllLearningSyncBundle,
  getMetaStats,
  getPendingSyncChanges,
  updateMetaStats,
} from '../db/indexedDb';
import {
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  LearningSyncExchangeResponse,
  QuizSelectionMode,
  ServerBackupSnapshotInfo,
  SyncExchangeResponse,
  SyncNodeInfo,
} from '../types/knowledge';
import {getApiBaseUrl, isNativeCapacitorApp} from '../utils/apiBase';
import {INetworkSyncTransport} from './storageAdapter';

const SYNC_CHUNK_SIZE = 500;
let runtimeSyncToken = '';

export function setRuntimeSyncToken(token: string): void {
  runtimeSyncToken = token.trim();
}

export function getRuntimeSyncToken(): string {
  return runtimeSyncToken;
}

function buildSyncHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  if (runtimeSyncToken) {
    headers.Authorization = `Bearer ${runtimeSyncToken}`;
  }
  return headers;
}

function normalizeBaseUrl(customUrl?: string): string {
  const trimmed = (customUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    const fallbackBase = getApiBaseUrl();
    if (fallbackBase) return fallbackBase;
    if (isNativeCapacitorApp()) {
      throw new Error(
        'برای همگام‌سازی شبکه در نسخه APK، ابتدا نشانی سرور دانانما را وارد کنید.'
      );
    }
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('نشانی سرور باید با http:// یا https:// آغاز شود.');
    }
    return parsed.href.replace(/\/+$/, '');
  } catch (err) {
    if (err instanceof Error && err.message.includes('http://')) {
      throw err;
    }
    throw new Error('فرمت نشانی سرور شبکه معتبر نیست (مثال: http://192.168.1.10:3000).');
  }
}

export const httpSyncTransport: INetworkSyncTransport = {
  async ping(baseUrl?: string): Promise<SyncNodeInfo> {
    const base = normalizeBaseUrl(baseUrl);
    const res = await fetch(`${base}/api/sync/info`, {
      method: 'GET',
      headers: buildSyncHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `خطا در ارتباط با سرور شبکه (${res.status})`);
    }
    return data as SyncNodeInfo;
  },

  async exchange(
    params: {deviceId: string; since: string | null; changes: KnowledgeQuestion[]},
    baseUrl?: string
  ): Promise<SyncExchangeResponse> {
    const base = normalizeBaseUrl(baseUrl);
    const res = await fetch(`${base}/api/sync/exchange`, {
      method: 'POST',
      headers: buildSyncHeaders({'Content-Type': 'application/json'}),
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `خطا در همگام‌سازی با سرور شبکه (${res.status})`);
    }
    return data as SyncExchangeResponse;
  },
};

export interface SyncReport {
  serverNodeId: string;
  serverTime: string;
  pushedCount: number;
  pulledInserted: number;
  pulledMerged: number;
  serverTotalQuestions: number;
  chunksSent: number;
}

export async function runBidirectionalNetworkSync(
  customServerUrl?: string,
  onProgress?: (done: number, total: number) => void
): Promise<SyncReport> {
  const meta = await getMetaStats();
  const targetUrl = customServerUrl !== undefined ? customServerUrl : meta.networkSyncUrl;

  const changes = await getPendingSyncChanges(meta.lastSyncedAt);
  const totalChanges = changes.length;

  let pulledInserted = 0;
  let pulledMerged = 0;
  let lastServerNodeId = 'server-node';
  let lastServerTime = new Date().toISOString();
  let lastServerTotalQuestions = 0;
  let chunksSent = 0;

  if (totalChanges === 0) {
    // Still pull remote changes when client has nothing pending
    const response = await httpSyncTransport.exchange(
      {
        deviceId: meta.deviceId,
        since: meta.lastSyncedAt,
        changes: [],
      },
      targetUrl
    );
    const applied = await applyRemoteSyncChanges(response.remoteChanges);
    pulledInserted += applied.inserted;
    pulledMerged += applied.merged;
    lastServerNodeId = response.serverNodeId;
    lastServerTime = response.serverTime;
    lastServerTotalQuestions = response.stats.serverTotalQuestions;
    chunksSent = 1;
  } else {
    // Chunk uploads to keep large banks (11k–50k+) safely under server record & body limits
    for (let i = 0; i < totalChanges; i += SYNC_CHUNK_SIZE) {
      const slice = changes.slice(i, i + SYNC_CHUNK_SIZE);
      const isLastChunk = i + SYNC_CHUNK_SIZE >= totalChanges;
      const response = await httpSyncTransport.exchange(
        {
          deviceId: meta.deviceId,
          // Request remote delta only on the final chunk to avoid redundant pulls
          since: isLastChunk ? meta.lastSyncedAt : new Date().toISOString(),
          changes: slice,
        },
        targetUrl
      );
      if (isLastChunk || response.remoteChanges.length > 0) {
        const applied = await applyRemoteSyncChanges(response.remoteChanges);
        pulledInserted += applied.inserted;
        pulledMerged += applied.merged;
      }
      lastServerNodeId = response.serverNodeId;
      lastServerTime = response.serverTime;
      lastServerTotalQuestions = response.stats.serverTotalQuestions;
      chunksSent += 1;
      onProgress?.(Math.min(i + slice.length, totalChanges), totalChanges);
    }
  }

  try {
    await runLearningNetworkSync(targetUrl, meta.lastSyncedAt);
  } catch {
    // Keep question sync successful even if an older LAN server lacks learning endpoint
  }

  await updateMetaStats({
    lastSyncedAt: lastServerTime,
    networkSyncUrl: normalizeBaseUrl(targetUrl),
  });

  return {
    serverNodeId: lastServerNodeId,
    serverTime: lastServerTime,
    pushedCount: totalChanges,
    pulledInserted,
    pulledMerged,
    serverTotalQuestions: lastServerTotalQuestions,
    chunksSent,
  };
}

export async function runLearningNetworkSync(
  customServerUrl?: string,
  sinceIso?: string | null
): Promise<LearningSyncExchangeResponse> {
  const base = normalizeBaseUrl(customServerUrl);
  const bundle = await getAllLearningSyncBundle(undefined, sinceIso ?? null);
  const res = await fetch(`${base}/api/sync/learning/exchange`, {
    method: 'POST',
    headers: buildSyncHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({
      since: sinceIso ?? null,
      bundle,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<LearningSyncExchangeResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `خطا در همگام‌سازی داده‌های مطالعه (${res.status})`);
  }
  if (data.remoteChanges) {
    await applyRemoteLearningSyncBundle(data.remoteChanges);
  }
  return data as LearningSyncExchangeResponse;
}

export async function listServerBackups(
  customServerUrl?: string
): Promise<ServerBackupSnapshotInfo[]> {
  const base = normalizeBaseUrl(customServerUrl);
  const res = await fetch(`${base}/api/sync/backups`, {
    method: 'GET',
    headers: buildSyncHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت فهرست پشتیبان‌های سرور');
  }
  return Array.isArray(data.backups) ? (data.backups as ServerBackupSnapshotInfo[]) : [];
}

export async function createServerBackup(
  label?: string,
  customServerUrl?: string
): Promise<ServerBackupSnapshotInfo> {
  const base = normalizeBaseUrl(customServerUrl);
  const res = await fetch(`${base}/api/sync/backups`, {
    method: 'POST',
    headers: buildSyncHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({label}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ثبت نسخه پشتیبان روی سرور');
  }
  return data.backup as ServerBackupSnapshotInfo;
}

export function getServerBackupDownloadUrl(id: string, customServerUrl?: string): string {
  const base = normalizeBaseUrl(customServerUrl);
  return `${base}/api/sync/backups/${encodeURIComponent(id)}/download`;
}

export async function downloadServerBackupAuthenticated(
  id: string,
  customServerUrl?: string
): Promise<{filename: string; content: string}> {
  const url = getServerBackupDownloadUrl(id, customServerUrl);
  const res = await fetch(url, {
    method: 'GET',
    headers: buildSyncHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'خطا در دانلود فایل پشتیبان سرور');
  }
  const content = await res.text();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || `${id}.json`;
  return {filename, content};
}

export async function restoreServerBackup(
  id: string,
  customServerUrl?: string
): Promise<{
  restored: ServerBackupSnapshotInfo;
  safetyBackup: ServerBackupSnapshotInfo;
  totalQuestions: number;
  activeQuestions: number;
}> {
  const base = normalizeBaseUrl(customServerUrl);
  const res = await fetch(`${base}/api/sync/backups/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
    headers: buildSyncHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در بازیابی نسخه پشتیبان سرور');
  }
  return data;
}

export async function deleteServerBackup(
  id: string,
  customServerUrl?: string
): Promise<void> {
  const base = normalizeBaseUrl(customServerUrl);
  const res = await fetch(`${base}/api/sync/backups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildSyncHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف نسخه پشتیبان سرور');
  }
}

export async function fetchServerExportPayload(
  customServerUrl?: string
): Promise<KnowledgeBackupPayload> {
  const base = normalizeBaseUrl(customServerUrl);
  const res = await fetch(`${base}/api/sync/export`, {
    method: 'GET',
    headers: buildSyncHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت خروجی کامل سرور');
  }
  const questions = Array.isArray(data.questions) ? (data.questions as KnowledgeQuestion[]) : [];
  const schemaVersion = typeof data.schemaVersion === 'number' ? data.schemaVersion : 4;
  return {
    schemaVersion,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
    appName: 'دانانما',
    source: 'server',
    checksum: typeof data.checksum === 'string' ? data.checksum : undefined,
    meta: {
      id: 'primary',
      schemaVersion,
      totalScore: 0,
      totalAnswered: 0,
      totalCorrect: 0,
      currentStreak: 0,
      bestStreak: 0,
      dailyGoal: 20,
      nextQuestionNumber:
        typeof data.nextQuestionNumber === 'number' ? data.nextQuestionNumber : 1,
      autoCurateEnabled: false,
      autoCurateIntervalHours: 24,
      lastAutoCurateAt: null,
      preferredMode: QuizSelectionMode.Random,
      deviceId: typeof data.serverNodeId === 'string' ? data.serverNodeId : 'server-node',
      networkSyncUrl: base,
      autoNetworkSync: false,
      lastSyncedAt: null,
    },
    questions,
  };
}
