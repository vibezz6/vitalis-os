import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveFocusSession } from '@/types/os';
import {
  notifyDataSynced,
  reconcileActiveFocus,
  tryClaimWhoopAutoSyncLease,
  type FocusReconcileInput,
} from '@/lib/os/broadcast';

const LEASE_KEY = 'malexos:whoop-autosync-lease:v1';

const channelPosts: unknown[] = [];
const desktopPosts: Array<{ type: string; payload?: Record<string, unknown> }> = [];

class FakeBroadcastChannel {
  addEventListener() {
    // Tests only assert outbound posts.
  }

  postMessage(data: unknown) {
    channelPosts.push(data);
  }

  close() {
    // No-op for the in-memory channel.
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function installWindow(options?: { throwStorage?: boolean }) {
  const localStorage = options?.throwStorage
    ? {
        getItem() {
          throw new Error('storage blocked');
        },
        setItem() {
          throw new Error('storage blocked');
        },
        removeItem() {
          throw new Error('storage blocked');
        },
      }
    : memoryStorage();
  const sessionStorage = memoryStorage();
  const windowMock = {
    localStorage,
    sessionStorage,
    malexDesktop: {
      isDesktop: true,
      post(type: string, payload?: Record<string, unknown>) {
        desktopPosts.push({ type, payload });
      },
    },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: windowMock,
  });
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    writable: true,
    value: FakeBroadcastChannel,
  });
}

function session(overrides: Partial<ActiveFocusSession> = {}): ActiveFocusSession {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    startedAt: '2026-12-31T12:00:00.000Z',
    pausedAt: null,
    accumulatedMs: 0,
    mode: 'stopwatch',
    plannedMin: null,
    kind: 'deep_work',
    subject: 'Deep work',
    taskId: null,
    goalId: null,
    ...overrides,
  };
}

function reconcile(overrides: Partial<FocusReconcileInput> = {}) {
  return reconcileActiveFocus({
    local: session(),
    server: session(),
    lastServerId: '11111111-1111-4111-8111-111111111111',
    dismissedId: null,
    hasLocalWriteInFlight: false,
    hasLocalUnsavedChanges: false,
    unconfirmedLocalId: null,
    ...overrides,
  });
}

beforeAll(() => {
  installWindow();
});

beforeEach(() => {
  channelPosts.length = 0;
  desktopPosts.length = 0;
  installWindow();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reconcileActiveFocus', () => {
  it('clears a ghost timer when the Menu Bar stops the session', () => {
    expect(
      reconcile({
        local: session(),
        server: null,
      }),
    ).toBeNull();
  });

  it('keeps an unsynced local timer after reload when the server is still empty', () => {
    const local = session();
    expect(
      reconcile({
        local,
        server: null,
        unconfirmedLocalId: local.id,
      }),
    ).toEqual(local);
  });

  it('still clears a confirmed session stopped on the Menu Bar when unconfirmedLocalId is null', () => {
    expect(
      reconcile({
        local: session(),
        server: null,
        unconfirmedLocalId: null,
      }),
    ).toBeNull();
  });

  it('adopts a Menu Bar pause or resume of the same session', () => {
    const local = session({ pausedAt: null, accumulatedMs: 12_000 });
    const paused = session({
      pausedAt: '2026-12-31T12:05:00.000Z',
      accumulatedMs: 300_000,
    });
    expect(reconcile({ local, server: paused })).toEqual(paused);

    const resumed = session({
      pausedAt: null,
      startedAt: '2026-12-31T12:06:00.000Z',
      accumulatedMs: 300_000,
    });
    expect(reconcile({ local: paused, server: resumed })).toEqual(resumed);
  });

  it('adopts a different session started from the Menu Bar', () => {
    const local = session();
    const server = session({
      id: '22222222-2222-4222-8222-222222222222',
      subject: 'Menu Bar block',
      mode: 'pomodoro',
      plannedMin: 25,
    });
    expect(reconcile({ local, server })).toEqual(server);
  });

  it('preserves local state while a write is in flight or unsaved', () => {
    const local = session({ subject: 'Local edit' });
    const server = session({ subject: 'Server copy' });
    expect(
      reconcile({
        local,
        server,
        hasLocalWriteInFlight: true,
      }),
    ).toEqual(local);
    expect(
      reconcile({
        local,
        server: null,
        hasLocalUnsavedChanges: true,
      }),
    ).toEqual(local);
  });

  it('hides a confirmed dismissed server session', () => {
    const server = session();
    expect(
      reconcile({
        local: null,
        server,
        dismissedId: server.id,
      }),
    ).toBeNull();
  });
});

describe('notifyDataSynced', () => {
  it('posts to BroadcastChannel and the desktop bridge for data, whoop, and focus', () => {
    notifyDataSynced('task-complete', 'data');
    notifyDataSynced('whoop-sync', 'whoop');
    notifyDataSynced('focus-updated', 'focus');

    expect(channelPosts).toEqual([
      { type: 'data_updated' },
      { type: 'whoop_sync_done' },
      { type: 'data_updated' },
    ]);
    expect(desktopPosts).toEqual([
      { type: 'dataChanged', payload: { reason: 'task-complete' } },
      { type: 'whoopSynced', payload: { reason: 'whoop-sync' } },
      { type: 'focusChanged', payload: { reason: 'focus-updated' } },
    ]);
  });
});

describe('tryClaimWhoopAutoSyncLease', () => {
  it('fails closed when localStorage throws', () => {
    installWindow({ throwStorage: true });
    expect(tryClaimWhoopAutoSyncLease()).toBe(false);
  });

  it('uses a 90 second default lease', () => {
    const before = Date.now();
    expect(tryClaimWhoopAutoSyncLease()).toBe(true);
    const raw = window.localStorage.getItem(LEASE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as { expiresAt: number };
    const ttl = parsed.expiresAt - before;
    expect(ttl).toBeGreaterThanOrEqual(89_000);
    expect(ttl).toBeLessThanOrEqual(91_000);
  });
});
