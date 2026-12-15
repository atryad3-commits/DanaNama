import {
  applyRemoteSyncChanges,
  getMetaStats,
  getPendingSyncChanges,
  updateMetaStats,
} from '../db/indexedDb';
import {
  KnowledgeQuestion,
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
