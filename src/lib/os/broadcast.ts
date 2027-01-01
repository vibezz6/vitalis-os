import type { ActiveFocusSession } from '@/types/os';

export type SyncNoticeType = 'data_updated' | 'whoop_sync_started' | 'whoop_sync_done';

const CHANNEL_NAME = 'malexos-sync';
const LEASE_KEY = 'malexos:whoop-autosync-lease:v1';
const TAB_ID_KEY = 'malexos:tab-id:v1';
const DEFAULT_WHOOP_LEASE_TTL_MS = 90_000;

type SyncNoticeHandler = (type: SyncNoticeType) => void;

export type DesktopBridgeEvent = 'dataChanged' | 'whoopSynced' | 'focusChanged';
export type DataSyncedKind = 'data' | 'whoop' | 'focus';

export interface FocusReconcileInput {
  local: ActiveFocusSession | null;
  server: ActiveFocusSession | null;
  lastServerId: string | null;
  dismissedId: string | null;
  hasLocalWriteInFlight: boolean;
  hasLocalUnsavedChanges: boolean;
  unconfirmedLocalId?: string | null;
}

interface WhoopAutoSyncLease {
  tabId: string;
  expiresAt: number;
}

interface MalexDesktopBridge {
  post?: (type: string, payload?: Record<string, unknown>) => void;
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

function getMalexDesktop(): MalexDesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { malexDesktop?: MalexDesktopBridge }).malexDesktop;
}

function bridgeTypeForKind(kind: DataSyncedKind): DesktopBridgeEvent {
  if (kind === 'whoop') return 'whoopSynced';
  if (kind === 'focus') return 'focusChanged';
  return 'dataChanged';
}

export function reconcileActiveFocus(input: FocusReconcileInput): ActiveFocusSession | null {
  const {
    local,
    server,
    dismissedId,
    hasLocalWriteInFlight,
    hasLocalUnsavedChanges,
    unconfirmedLocalId,
  } = input;
  void input.lastServerId;

  if (hasLocalWriteInFlight || hasLocalUnsavedChanges) {
    return local;
  }
  if (server === null) {
    if (local && unconfirmedLocalId && local.id === unconfirmedLocalId) {
      return local;
    }
    return null;
  }
  if (dismissedId && server.id === dismissedId) {
    return null;
  }
  return server;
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

export function notifyDesktopBridge(
  type: DesktopBridgeEvent,
  payload?: Record<string, unknown>,
): void {
  if (typeof window === 'undefined') return;
  try {
    getMalexDesktop()?.post?.(type, payload);
  } catch {
    // Native bridge is optional outside MalexOS.app.
  }
}

export function notifyDataSynced(reason: string, kind: DataSyncedKind = 'data'): void {
  broadcastSyncNotice(kind === 'whoop' ? 'whoop_sync_done' : 'data_updated');
  notifyDesktopBridge(bridgeTypeForKind(kind), { reason });
}

export function tryClaimWhoopAutoSyncLease(ttlMs = DEFAULT_WHOOP_LEASE_TTL_MS): boolean {
  if (typeof window === 'undefined') return false;
  const now = Date.now();
  const tabId = getTabId();
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_WHOOP_LEASE_TTL_MS;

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
    return false;
  }
}
