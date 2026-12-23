import {
  applyRemoteSyncChanges,
  getMetaStats,
  getPendingSyncChanges,
  updateMetaStats,
} from '../db/indexedDb';
import {
  KnowledgeBackupPayload,
  KnowledgeQuestion,
  ServerBackupSnapshotInfo,
  SyncExchangeResponse,
  SyncNodeInfo,
} from '../types/knowledge';
import {INetworkSyncTransport} from './storageAdapter';

function normalizeBaseUrl(customUrl?: string): string {
  const trimmed = (customUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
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
      headers: {Accept: 'application/json'},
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
      headers: {'Content-Type': 'application/json'},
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
}

export async function runBidirectionalNetworkSync(
  customServerUrl?: string
): Promise<SyncReport> {
  const meta = await getMetaStats();
  const targetUrl = customServerUrl !== undefined ? customServerUrl : meta.networkSyncUrl;

  // On first sync (lastSyncedAt === null), exchange all local questions so server and client converge cleanly
  const changes = await getPendingSyncChanges(meta.lastSyncedAt);

  const response = await httpSyncTransport.exchange(
    {
      deviceId: meta.deviceId,
      since: meta.lastSyncedAt,
      changes,
    },
    targetUrl
  );

  const applied = await applyRemoteSyncChanges(response.remoteChanges);

  await updateMetaStats({
    lastSyncedAt: response.serverTime,
    networkSyncUrl: normalizeBaseUrl(targetUrl),
  });

  return {
    serverNodeId: response.serverNodeId,
    serverTime: response.serverTime,
    pushedCount: changes.length,
    pulledInserted: applied.inserted,
    pulledMerged: applied.merged,
    serverTotalQuestions: response.stats.serverTotalQuestions,
  };
}

export async function listServerBackups(
  customServerUrl?: string
): Promise<ServerBackupSnapshotInfo[]> {
  const base = normalizeBaseUrl(customServerUrl);
  const res = await fetch(`${base}/api/sync/backups`, {
    method: 'GET',
    headers: {Accept: 'application/json'},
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
    headers: {'Content-Type': 'application/json'},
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
    headers: {Accept: 'application/json'},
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
    headers: {Accept: 'application/json'},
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
    headers: {Accept: 'application/json'},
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
      preferredMode: 'RANDOM' as KnowledgeBackupPayload['meta']['preferredMode'],
      deviceId: typeof data.serverNodeId === 'string' ? data.serverNodeId : 'server-node',
      networkSyncUrl: base,
      autoNetworkSync: false,
      lastSyncedAt: null,
    },
    questions,
  };
}

