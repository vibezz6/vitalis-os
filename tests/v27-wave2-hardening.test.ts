import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeApiError, safeErrorMessage } from '@/lib/api/http';
import {
  dismissFailedDurableMutations,
  enqueueDurableMutation,
  MAX_MUTATION_ATTEMPTS,
  MUTATION_TTL_MS,
  readDurableMutationSummary,
  retryFailedDurableMutations,
} from '@/lib/os/mutation-journal';
import { createOSDomainStore } from '@/lib/os/store/create-store';
import { makeOsPayload } from './fixtures/os-payload';

const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir: string, matcher: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, matcher));
    } else if (matcher(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('MalexOS v2.7 Wave 2 — crash proofing, queue integrity, store stability, API hygiene & modularity', () => {
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    const storage = new MemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'window', {
      value: origWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: origFetch,
      configurable: true,
      writable: true,
    });
  });

  // --- Phase 1: Error boundaries ---
  it('ships Obsidian-themed error.tsx, global-error.tsx, and not-found.tsx without leaking stacks or raw messages', () => {
    const boundaries = ['src/app/error.tsx', 'src/app/global-error.tsx', 'src/app/not-found.tsx'];
    for (const rel of boundaries) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content.length, `${rel} should exist and be non-empty`).toBeGreaterThan(200);
      expect(content, `${rel} must not render error.stack`).not.toContain('error.stack');
      expect(content, `${rel} must not render raw error.message in JSX`).not.toContain('{error.message}');
    }
    const globalErr = fs.readFileSync(path.join(ROOT, 'src/app/global-error.tsx'), 'utf8');
    expect(globalErr).toContain('#0e0e0e');
  });

  // --- Phase 1: Dead-letter mutation queue recovery ---
  it('partitions pending vs failed mutations, prunes expired entries (>7d), and supports Retry & Dismiss', async () => {
    const now = Date.parse('2027-01-01T12:00:00.000Z');
    const expiredAt = new Date(now - MUTATION_TTL_MS - 60_000).toISOString();
    const recentAt = new Date(now - 60_000).toISOString();

    enqueueDurableMutation({
      id: 'expired-1',
      kind: 'hydration_log',
      endpoint: '/api/hydration',
      method: 'POST',
      body: { delta_ml: 500 },
      createdAt: expiredAt,
      attempts: 1,
    });
    enqueueDurableMutation({
      id: 'pending-1',
      kind: 'hydration_log',
      endpoint: '/api/hydration',
      method: 'POST',
      body: { delta_ml: 500 },
      createdAt: recentAt,
      attempts: 2,
    });
    enqueueDurableMutation({
      id: 'dead-1',
      kind: 'task_create',
      endpoint: '/api/tasks',
      method: 'POST',
      body: { title: 'Review calculus' },
      createdAt: recentAt,
      attempts: MAX_MUTATION_ATTEMPTS,
      lastError: 'HTTP 503',
    });

    const summary = readDurableMutationSummary(now);
    expect(summary.totalCount).toBe(2);
    expect(summary.pendingCount).toBe(1);
    expect(summary.failedCount).toBe(1);
    expect(summary.pending[0]?.id).toBe('pending-1');
    expect(summary.failed[0]?.id).toBe('dead-1');

    // Dismissing failed removes only dead-1, leaving pending-1 untouched.
    const dismissed = dismissFailedDurableMutations();
    expect(dismissed).toBe(1);
    const afterDismiss = readDurableMutationSummary(now);
    expect(afterDismiss.failedCount).toBe(0);
    expect(afterDismiss.pendingCount).toBe(1);

    // Enqueue another failed mutation and verify Retry resets attempts and replays it cleanly.
    enqueueDurableMutation({
      id: 'dead-2',
      kind: 'quick_bullet',
      endpoint: '/api/journal',
      method: 'POST',
      body: { text: 'Retry me' },
      createdAt: new Date().toISOString(),
      attempts: MAX_MUTATION_ATTEMPTS,
    });

    const replayedEndpoints: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      replayedEndpoints.push(String(input));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: fetchMock,
      configurable: true,
      writable: true,
    });

    let replayedCount = 0;
    await retryFailedDurableMutations(() => {
      replayedCount += 1;
    });

    expect(replayedEndpoints).toContain('/api/journal');
    expect(replayedCount).toBeGreaterThan(0);
    const afterRetry = readDurableMutationSummary();
    expect(afterRetry.totalCount).toBe(0);
    expect(afterRetry.failedCount).toBe(0);
  });

  // --- Phase 2: Store callback identity stability & abort control ---
  it('createOSDomainStore preserves identical action references across snapshot updates', () => {
    const noopSetter = vi.fn();
    const store = createOSDomainStore({
      setServerData: noopSetter,
      setMutationCounts: noopSetter,
      setFocusSyncError: noopSetter,
      overlays: {
        setPendingWaterAdds: noopSetter,
        setPendingWaterDeletes: noopSetter,
        setPendingBullets: noopSetter,
        setPendingBulletDeletes: noopSetter,
        setPendingStudyAdds: noopSetter,
        setPendingStudyDeletes: noopSetter,
        upsertPendingTasks: noopSetter,
        clearPendingTasks: noopSetter,
        setPendingTaskDeletes: noopSetter,
        setPendingHabitUpserts: noopSetter,
        setPendingHabitLogUpserts: noopSetter,
        setPendingGoalUpserts: noopSetter,
        setPendingGoalDeletes: noopSetter,
        setPendingMilestoneUpserts: noopSetter,
        setPendingMilestoneDeletes: noopSetter,
        setPendingScratchpad: noopSetter,
        setPendingVaultUpserts: noopSetter,
        setPendingVaultDeletes: noopSetter,
        setPendingCommitmentUpserts: noopSetter,
        setPendingCommitmentDeletes: noopSetter,
        setPendingDecisionUpserts: noopSetter,
        setPendingDecisionDeletes: noopSetter,
        setPendingBodyMetricUpserts: noopSetter,
        setPendingBodyMetricDeletes: noopSetter,
        setPendingBenchmarkUpserts: noopSetter,
        setPendingBenchmarkDeletes: noopSetter,
      },
    });

    const initialLogWater = store.actions.logWater;
    const initialToggleHabit = store.actions.toggleHabit;
    const initialStartFocus = store.actions.startFocus;

    const payloadA = makeOsPayload();
    store.syncSnapshot({
      data: payloadA,
      serverData: payloadA,
      activeFocus: null,
      storedFocus: null,
      pushLogin: () => undefined,
      refreshOS: async () => undefined,
      markMutated: () => undefined,
    });

    const payloadB = makeOsPayload();
    store.syncSnapshot({
      data: payloadB,
      serverData: payloadB,
      activeFocus: null,
      storedFocus: null,
      pushLogin: () => undefined,
      refreshOS: async () => undefined,
      markMutated: () => undefined,
    });

    expect(store.actions.logWater).toBe(initialLogWater);
    expect(store.actions.toggleHabit).toBe(initialToggleHabit);
    expect(store.actions.startFocus).toBe(initialStartFocus);
  });

  it('OSProvider aborts superseded /api/os fetches and migrates all app consumers off broad useOS()', () => {
    const providerSrc = fs.readFileSync(path.join(ROOT, 'src/components/OSProvider.tsx'), 'utf8');
    expect(providerSrc).toContain('AbortController');
    expect(providerSrc).toContain('fetchAbortControllerRef');

    const srcFiles = walkFiles(path.join(ROOT, 'src'), (n) => n.endsWith('.ts') || n.endsWith('.tsx'));
    const broadConsumers: string[] = [];
    for (const file of srcFiles) {
      if (file.endsWith('OSProvider.tsx')) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/\buseOS\s*\(/.test(content)) {
        broadConsumers.push(path.relative(ROOT, file));
      }
    }
    expect(broadConsumers).toEqual([]);
  });

  // --- Phase 3: safeApiError sanitization, column projections & import bounds ---
  it('safeApiError masks raw Postgres errors server-side and returns private, no-store JSON', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const safeMsg = safeErrorMessage(
      { code: '23505', message: 'duplicate key value violates unique constraint "tasks_pkey"', details: 'secret' },
      'Unable to save task.',
      'POST /api/tasks',
    );
    expect(safeMsg).toBe('Unable to save task.');
    expect(consoleSpy).toHaveBeenCalledTimes(1);

    const res = safeApiError(
      new Error('relation "public.daily_entries" does not exist'),
      'Unable to load journal.',
      { status: 500, context: 'GET /api/journal' },
    );
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as { error: string };
    expect(body).toEqual({ error: 'Unable to load journal.' });
    expect(body.error).not.toContain('daily_entries');
  });

  it('has zero raw Supabase/Postgres error.message leaks across src/app/api/** routes', () => {
    const apiRoutes = walkFiles(path.join(ROOT, 'src/app/api'), (n) => n === 'route.ts');
    expect(apiRoutes.length).toBeGreaterThan(20);
    const leaks: string[] = [];
    for (const routeFile of apiRoutes) {
      const content = fs.readFileSync(routeFile, 'utf8');
      if (/\{\s*error\s*:\s*error\??\.message/.test(content)) {
        leaks.push(path.relative(ROOT, routeFile));
      }
    }
    expect(leaks).toEqual([]);
  });

  it('load-os.ts uses explicit column projections on all heavy tables and import enforces size/row bounds', () => {
    const loadOs = fs.readFileSync(path.join(ROOT, 'src/lib/os/load-os.ts'), 'utf8');
    const heavyTables = [
      'whoop_daily_metrics',
      'whoop_workouts',
      'desktop_activity_blocks',
      'daily_entries',
      'profiles',
    ];
    for (const table of heavyTables) {
      const re = new RegExp(`from\\(['"]${table}['"]\\)\\s*\\.select\\(\\s*['"]\\*['"]\\s*\\)`);
      expect(loadOs, `${table} must use explicit columns in load-os.ts`).not.toMatch(re);
    }
    expect(loadOs).toContain('WHOOP_DAILY_METRIC_COLUMNS');
    expect(loadOs).toContain('WHOOP_WORKOUT_COLUMNS');
    expect(loadOs).toContain('DESKTOP_ACTIVITY_BLOCK_COLUMNS');
    expect(loadOs).toContain('DAILY_ENTRY_SUMMARY_COLUMNS');
    expect(loadOs).toContain('PROFILE_COLUMNS');

    const importRoute = fs.readFileSync(path.join(ROOT, 'src/app/api/import/route.ts'), 'utf8');
    expect(importRoute).toContain('MAX_IMPORT_BYTES');
    expect(importRoute).toContain('MAX_IMPORT_ROWS');
  });

  // --- Phase 4: Web monolith modularization & code-splitting ---
  it('keeps workout, charts, and settings entry pages lean and code-split with next/dynamic', () => {
    const pages = [
      'src/app/workout/page.tsx',
      'src/app/charts/page.tsx',
      'src/app/settings/page.tsx',
    ];
    for (const rel of pages) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const lines = content.split('\n').length;
      expect(lines, `${rel} should stay lean (< 450 LOC), got ${lines}`).toBeLessThan(450);
      expect(content, `${rel} should code-split secondary panels via next/dynamic`).toContain("from 'next/dynamic'");
    }
  });
});
