export type SyncNoticeType = 'data_updated' | 'whoop_sync_started' | 'whoop_sync_done';

const CHANNEL_NAME = 'malexos-sync';
const LEASE_KEY = 'malexos:whoop-autosync-lease:v1';
const TAB_ID_KEY = 'malexos:tab-id:v1';

type SyncNoticeHandler = (type: SyncNoticeType) => void;

interface WhoopAutoSyncLease {
  tabId: string;
  expiresAt: number;
}

const localHandlers = new Set<SyncNoticeHandler>();

let sharedChannel: BroadcastChannel | null | undefined;

function isSyncNoticeType(value: unknown): value is SyncNoticeType {
  return value === 'data_updated' || value === 'whoop_sync_started' || value === 'whoop_sync_done';
}

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (sharedChannel !== undefined) return sharedChannel;
  try {
    sharedChannel = new BroadcastChannel(CHANNEL_NAME);
    sharedChannel.addEventListener('message', (event: MessageEvent<unknown>) => {
      const payload = event.data;
      const type =
        payload && typeof payload === 'object' && 'type' in payload
          ? (payload as { type: unknown }).type
          : payload;
      if (!isSyncNoticeType(type)) return;
      for (const handler of localHandlers) handler(type);
    });
  } catch {
    sharedChannel = null;
  }
  return sharedChannel;
}

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getTabId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    const existing = window.sessionStorage.getItem(TAB_ID_KEY);
    if (existing) return existing;
    const next = createTabId();
    window.sessionStorage.setItem(TAB_ID_KEY, next);
    return next;
  } catch {
    return createTabId();
  }
}

function readLease(): WhoopAutoSyncLease | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WhoopAutoSyncLease>;
    if (typeof parsed.tabId !== 'string' || typeof parsed.expiresAt !== 'number') return null;
    return { tabId: parsed.tabId, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function broadcastSyncNotice(type: SyncNoticeType): void {
  const channel = getChannel();
  if (!channel) return;
  try {
    channel.postMessage({ type });
  } catch {
    // Ignore closed or unsupported channels.
  }
}

export function subscribeSyncNotices(handler: SyncNoticeHandler): () => void {
  localHandlers.add(handler);
  getChannel();
  return () => {
    localHandlers.delete(handler);
  };
}

export function tryClaimWhoopAutoSyncLease(ttlMs = 30_000): boolean {
  if (typeof window === 'undefined') return false;
  const now = Date.now();
  const tabId = getTabId();
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 30_000;

  try {
    const existing = readLease();
    if (existing && existing.tabId !== tabId && existing.expiresAt > now) {
      return false;
    }
    const next: WhoopAutoSyncLease = { tabId, expiresAt: now + ttl };
    window.localStorage.setItem(LEASE_KEY, JSON.stringify(next));
    const confirmed = readLease();
    return confirmed?.tabId === tabId;
  } catch {
    return true;
  }
}
