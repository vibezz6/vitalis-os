import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeDesktopPhysiology,
  normalizeDesktopRollupRows,
  type DesktopRollupRpcRow,
} from '@/lib/analytics/desktop-physiology';
import { compileWeeklyDigest } from '@/lib/analytics/weekly-digest';
import { handleFocusAction } from '@/lib/desktop/actions/focus';
import { handleHydrationAction } from '@/lib/desktop/actions/hydration';
import { handleJournalAction } from '@/lib/desktop/actions/journal';
import { handleTasksAction } from '@/lib/desktop/actions/tasks';
import {
  deriveIdempotencyUuid,
  readIdempotencyKeyHeader,
  resolveIdempotencyKey,
  resolveMutationId,
  type QuickActionContext,
  type QuickActionSupabase,
} from '@/lib/desktop/actions/types';
import {
  buildDesktopHealthPayload,
  classifyMalexMathHealth,
  evaluateOriginDrift,
  resolveRequestOrigin,
} from '@/lib/desktop/health';
import {
  DesktopQuickActionSchema,
  DesktopTelemetrySchema,
  filterTelemetryBlocksForPauseState,
  normalizeTelemetryBlocks,
} from '@/lib/desktop/schemas';
import { MALEX_MATH_LAUNCH_URL, MALEX_MATH_TOTAL_NODES, type MalexMathSummary } from '@/lib/integrations/malex-math';
import { computeLockInRecoveryGuidance } from '@/lib/lockin/presets';
import {
  makeBaseDailyRow,
  resolveWhoopTokenExpiresAt,
  sanitizeWhoopDailyRow,
  sanitizeWhoopWorkoutRow,
} from '@/lib/whoop/client';
import { buildDesktopTasksSummary, sumLoggedFocusMinutesToday } from '@/lib/desktop/status';
import { getWhoopEncryptionKeyMode } from '@/lib/whoop/crypto';
import type { ActiveFocusSession, WhoopDailyMetric } from '@/types/os';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEVICE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeBlock(
  overrides: Partial<{
    started_at: string;
    ended_at: string;
    category: 'deep_work' | 'shallow' | 'comms' | 'call' | 'distraction' | 'idle' | 'private';
    app_name: string;
    domain: string | null;
    context_switches: number;
    is_lock_in: boolean;
  }> = {},
) {
  return {
    started_at: '2027-01-01T15:00:00.000Z',
    ended_at: '2027-01-01T15:05:00.000Z',
    category: 'deep_work' as const,
    app_name: 'Cursor',
    domain: 'github.com' as string | null,
    context_switches: 2,
    ...overrides,
  };
}

function makeQuickActionContext(
  supabase: unknown,
  overrides: Partial<QuickActionContext> = {},
): QuickActionContext {
  return {
    supabase: supabase as QuickActionSupabase,
    userId: USER_ID,
    deviceId: DEVICE_ID,
    idempotencyKey: null,
    profile: {
      timezone: 'America/New_York',
      todayDate: '2027-01-01',
      yesterdayDate: '2026-12-31',
      bottleSizeMl: 500,
      activeFocus: null,
    },
    ...overrides,
  };
}

function makeEmptyMathSummary(overrides: Partial<MalexMathSummary> = {}): MalexMathSummary {
  return {
    configured: true,
    connected: true,
    launchUrl: MALEX_MATH_LAUNCH_URL,
    totalNodes: MALEX_MATH_TOTAL_NODES,
    masteredNodes: 0,
    learningNodes: 0,
    dueReviewsCount: 0,
    weakestDueNodes: [],
    todayXp: 0,
    weekXp: 0,
    accuracy7dPct: null,
    streakDays: 0,
    completedLabMissions: 0,
    lastStudiedAt: null,
    recentEvents: [],
    guidance: computeLockInRecoveryGuidance(80, 0),
    ...overrides,
  };
}

describe('v2.12 Lock-In vs passive telemetry pause boundary', () => {
  it('allows all blocks when passive tracking is not paused', () => {
    const blocks = [makeBlock(), makeBlock({ is_lock_in: false })];
    const decision = filterTelemetryBlocksForPauseState({
      blocks,
      trackingPaused: false,
    });
    expect(decision.rejectPaused).toBe(false);
    expect(decision.skippedPassive).toBe(0);
    expect(decision.allowed).toHaveLength(2);
  });

  it('rejects passive-only batches with rejectPaused=true when trackingPaused=true', () => {
    const decision = filterTelemetryBlocksForPauseState({
      blocks: [makeBlock()],
      trackingPaused: true,
      activeLockInSession: null,
    });
    expect(decision.rejectPaused).toBe(true);
    expect(decision.allowed).toHaveLength(0);
    expect(decision.skippedPassive).toBe(1);
  });

  it('allows block-level is_lock_in=true and skips passive blocks in mixed batches when paused', () => {
    const decision = filterTelemetryBlocksForPauseState({
      blocks: [
        makeBlock({ started_at: '2027-01-01T15:00:00.000Z', is_lock_in: true }),
        makeBlock({ started_at: '2027-01-01T15:05:00.000Z', is_lock_in: false }),
        makeBlock({ started_at: '2027-01-01T15:10:00.000Z' }),
      ],
      trackingPaused: true,
    });
    expect(decision.rejectPaused).toBe(false);
    expect(decision.allowed).toHaveLength(1);
    expect(decision.allowed[0]?.is_lock_in).toBe(true);
    expect(decision.skippedPassive).toBe(2);
  });

  it('allows request-level isLockIn=true while still rejecting explicit is_lock_in=false blocks', () => {
    const decision = filterTelemetryBlocksForPauseState({
      blocks: [
        makeBlock({ started_at: '2027-01-01T15:00:00.000Z' }),
        makeBlock({ started_at: '2027-01-01T15:05:00.000Z', is_lock_in: false }),
      ],
      trackingPaused: true,
      requestIsLockIn: true,
    });
    expect(decision.rejectPaused).toBe(false);
    expect(decision.allowed).toHaveLength(1);
    expect(decision.allowed[0]?.is_lock_in).toBe(true);
    expect(decision.skippedPassive).toBe(1);
  });

  it('allows untagged blocks overlapping a running Lock-In session, but not paused sessions or stale blocks', () => {
    const runningSession = {
      startedAt: '2027-01-01T15:00:00.000Z',
      pausedAt: null,
      isLockIn: true,
    };
    const overlapping = filterTelemetryBlocksForPauseState({
      blocks: [
        makeBlock({
          started_at: '2027-01-01T15:02:00.000Z',
          ended_at: '2027-01-01T15:05:00.000Z',
        }),
        makeBlock({
          started_at: '2027-01-01T13:00:00.000Z',
          ended_at: '2027-01-01T13:05:00.000Z',
        }),
      ],
      trackingPaused: true,
      activeLockInSession: runningSession,
    });
    expect(overlapping.rejectPaused).toBe(false);
    expect(overlapping.allowed).toHaveLength(1);
    expect(overlapping.allowed[0]?.is_lock_in).toBe(true);
    expect(overlapping.skippedPassive).toBe(1);

    const pausedSession = filterTelemetryBlocksForPauseState({
      blocks: [makeBlock()],
      trackingPaused: true,
      activeLockInSession: {
        startedAt: '2027-01-01T15:00:00.000Z',
        pausedAt: '2027-01-01T15:03:00.000Z',
        isLockIn: true,
      },
    });
    expect(pausedSession.rejectPaused).toBe(true);
  });

  it('parses and normalizes isLockIn / is_lock_in cleanly', () => {
    const parsed = DesktopTelemetrySchema.safeParse({
      isLockIn: true,
      blocks: [makeBlock({ is_lock_in: true })],
    });
    expect(parsed.success).toBe(true);

    const normalized = normalizeTelemetryBlocks(
      [makeBlock()],
      'America/New_York',
      new Date('2027-01-01T15:10:00.000Z'),
      { requestIsLockIn: true },
    );
    expect(normalized[0]?.is_lock_in).toBe(true);
  });
});

describe('v2.12 Quick-action decomposition & idempotency', () => {
  it('derives deterministic RFC 4122 UUIDs scoped by user, action scope, and key', () => {
    const a = deriveIdempotencyUuid(USER_ID, 'hydrate_bottle', 'mac-retry-1');
    const b = deriveIdempotencyUuid(USER_ID, 'hydrate_bottle', 'mac-retry-1');
    const diffScope = deriveIdempotencyUuid(USER_ID, 'hydrate_half', 'mac-retry-1');
    const diffKey = deriveIdempotencyUuid(USER_ID, 'hydrate_bottle', 'mac-retry-2');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(diffScope);
    expect(a).not.toBe(diffKey);

    const req = new Request('https://malex-os.vercel.app/api/desktop/quick-action', {
      headers: { 'Idempotency-Key': '  hdr-key-42  ' },
    });
    expect(readIdempotencyKeyHeader(req)).toBe('hdr-key-42');
    expect(resolveIdempotencyKey(undefined, 'hdr-key-42')).toBe('hdr-key-42');
    expect(resolveIdempotencyKey('body-key', 'hdr-key-42')).toBe('body-key');
    expect(
      resolveMutationId({
        explicitId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        idempotencyKey: 'ignored',
        userId: USER_ID,
        scope: 'hydrate_bottle',
      }),
    ).toBe('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
  });

  it('accepts optional idempotencyKey in DesktopQuickActionSchema', () => {
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'hydrate_bottle',
        idempotencyKey: 'mac-hydrate-1',
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'focus_stop',
        idempotencyKey: 'mac-focus-stop-1',
      }).success,
    ).toBe(true);
  });

  it('deduplicates hydrate_bottle retries on Postgres 23505 unique violation', async () => {
    const expectedId = deriveIdempotencyUuid(USER_ID, 'hydrate_bottle', 'wifi-retry-1');
    const existingRow = { id: expectedId, day_date: '2027-01-01', amount_ml: 500, drink_type: 'water' };
    let insertedPayload: Record<string, unknown> | null = null;

    const supabase = {
      from: vi.fn(() => ({
        insert: vi.fn((payload: Record<string, unknown>) => {
          insertedPayload = payload;
          return {
            select: () => ({
              single: async () => ({
                data: null,
                error: { code: '23505', message: 'duplicate key value violates unique constraint' },
              }),
            }),
          };
        }),
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: existingRow, error: null }),
            }),
          }),
        }),
      })),
    };

    const outcome = await handleHydrationAction(
      makeQuickActionContext(supabase, { idempotencyKey: 'wifi-retry-1' }),
      { action: 'hydrate_bottle' },
    );

    expect(insertedPayload).toMatchObject({ id: expectedId, amount_ml: 500 });
    expect(outcome).toEqual({
      ok: true,
      deduplicated: true,
      result: { log: existingRow, deduplicated: true },
    });
  });

  it('deduplicates capture_note, journal_ocr, and vault_ocr retries deterministically', async () => {
    const noteId = deriveIdempotencyUuid(USER_ID, 'capture_note', 'note-key-1');
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const vaultId = deriveIdempotencyUuid(USER_ID, 'vault_ocr', 'snap-key-1');
    const existingVault = { id: vaultId, title: 'Eigenvalues', kind: 'reference' };

    const supabase = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: { day_date: '2027-01-01' }, error: null };
      }),
      from: vi.fn(() => ({
        insert: () => ({
          select: () => ({
            single: async () => ({
              data: null,
              error: { code: '23505', message: 'duplicate key' },
            }),
          }),
        }),
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: existingVault, error: null }),
            }),
          }),
        }),
      })),
    };

    const noteOutcome = await handleJournalAction(
      makeQuickActionContext(supabase, { idempotencyKey: 'note-key-1' }),
      { action: 'capture_note', text: 'Ship v2.12' },
    );
    expect(noteOutcome.ok).toBe(true);
    expect(rpcCalls[0]).toMatchObject({
      fn: 'append_quick_note',
      args: { p_bullet_id: noteId, p_text: 'Ship v2.12' },
    });

    const vaultOutcome = await handleJournalAction(
      makeQuickActionContext(supabase, { idempotencyKey: 'snap-key-1' }),
      { action: 'vault_ocr', title: 'Eigenvalues', source_app: 'Preview' },
    );
    expect(vaultOutcome).toEqual({
      ok: true,
      deduplicated: true,
      result: { item: existingVault, deduplicated: true },
    });
  });

  it('deduplicates capture_task retries for both standard and priority MIT tasks', async () => {
    const taskId = deriveIdempotencyUuid(USER_ID, 'capture_task', 'task-retry-1');
    const existingTask = { id: taskId, title: 'Review linear algebra', is_priority: true, priority_slot: 1 };

    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: existingTask, error: null }),
            }),
          }),
        }),
      })),
    };

    const outcome = await handleTasksAction(
      makeQuickActionContext(supabase, { idempotencyKey: 'task-retry-1' }),
      { action: 'capture_task', title: 'Review linear algebra', isPriority: true },
    );
    expect(outcome).toEqual({
      ok: true,
      deduplicated: true,
      result: { task: existingTask, deduplicated: true },
    });
  });

  it('deduplicates focus_start while active and focus_stop even after active_focus is already cleared', async () => {
    const startId = deriveIdempotencyUuid(USER_ID, 'focus_start', 'lockin-start-1');
    const activeFocus: ActiveFocusSession = {
      id: startId,
      startedAt: '2027-01-01T14:00:00.000Z',
      pausedAt: null,
      accumulatedMs: 0,
      mode: 'countdown',
      plannedMin: 50,
      kind: 'deep_work',
      subject: 'MalexOS v2.12',
      taskId: null,
      goalId: null,
      isLockIn: true,
    };

    const startOutcome = await handleFocusAction(
      makeQuickActionContext({}, {
        idempotencyKey: 'lockin-start-1',
        profile: {
          timezone: 'America/New_York',
          todayDate: '2027-01-01',
          yesterdayDate: '2026-12-31',
          bottleSizeMl: 500,
          activeFocus,
        },
      }),
      {
        action: 'focus_start',
        subject: 'MalexOS v2.12',
        kind: 'deep_work',
        mode: 'countdown',
        plannedMin: 50,
      },
    );
    expect(startOutcome).toEqual({
      ok: true,
      deduplicated: true,
      result: { activeFocus, deduplicated: true },
    });

    const stopId = deriveIdempotencyUuid(USER_ID, 'focus_stop', 'lockin-stop-1');
    const existingSession = { id: stopId, subject: 'MalexOS v2.12', duration_min: 48 };
    const stopSupabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: existingSession, error: null }),
            }),
          }),
        }),
      })),
    };

    const stopOutcome = await handleFocusAction(
      makeQuickActionContext(stopSupabase, { idempotencyKey: 'lockin-stop-1' }),
      { action: 'focus_stop' },
    );
    expect(stopOutcome).toEqual({
      ok: true,
      deduplicated: true,
      result: { session: existingSession, deduplicated: true },
    });
  });
});

describe('v2.12 Server-side SQL desktop rollup pipeline', () => {
  it('normalizes RPC rollup rows and powers computeDesktopPhysiology + compileWeeklyDigest without raw blocks', () => {
    const rpcRows: DesktopRollupRpcRow[] = [
      {
        day_date: '2026-12-31',
        deep_work_sec: '5400',
        shallow_sec: '1200',
        comms_sec: '600',
        call_sec: 0,
        distraction_sec: '300',
        idle_sec: '900',
        private_sec: 0,
        context_switches: '45',
        block_count: '25',
        late_night_sec: '2400',
        top_apps: [
          { appName: 'Cursor', minutes: 80.5 },
          { appName: 'Chrome', minutes: 20 },
        ],
        hourly_buckets: [
          { hour: 10, deepSec: 3600, activeSec: 3600 },
          { hour: 14, deepSec: 1800, activeSec: 2700 },
        ],
      },
      {
        day_date: '2027-01-01',
        deep_work_sec: '3600',
        shallow_sec: '600',
        comms_sec: 0,
        call_sec: 0,
        distraction_sec: 0,
        idle_sec: 0,
        private_sec: 0,
        context_switches: '14',
        block_count: '14',
        late_night_sec: '600',
        top_apps: [{ appName: 'Xcode', minutes: 60 }],
        hourly_buckets: [{ hour: 10, deepSec: 3600, activeSec: 4200 }],
      },
    ];

    const days = normalizeDesktopRollupRows(rpcRows);
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({
      dayDate: '2026-12-31',
      deepWorkMin: 90,
      activeMin: 125,
      lateNightScreenMin: 40,
      blockCount: 25,
    });
    expect(days[0]?.hourlyBuckets).toEqual([
      { hour: 10, deepSec: 3600, activeSec: 3600 },
      { hour: 14, deepSec: 1800, activeSec: 2700 },
    ]);

    const metrics: WhoopDailyMetric[] = [
      {
        id: 'm1',
        day_date: '2027-01-01',
        recovery_score: 78,
        hrv_rmssd_milli: 64,
        resting_heart_rate: 52,
        sleep_performance: 88,
        sleep_duration_min: 450,
        deep_min: 95,
        rem_min: 105,
        strain: 11.4,
      } as WhoopDailyMetric,
    ];

    const physiology = computeDesktopPhysiology({
      todayDate: '2027-01-01',
      timezone: 'America/New_York',
      range: 14,
      blocks: [],
      metrics,
      days,
    });
    expect(physiology.hasTelemetry).toBe(true);
    expect(physiology.today?.dayDate).toBe('2027-01-01');
    expect(physiology.hourlyDeepWork?.find((h) => h.hour === 10)?.deepWorkMin).toBe(120);
    expect(physiology.lateNightSleep.pairedDays).toBe(1);
    expect(physiology.lateNightSleep.highLateNightDays).toBe(1);

    const digest = compileWeeklyDigest({
      weekStart: '2026-12-28',
      todayDate: '2027-01-01',
      timezone: 'America/New_York',
      allMetrics: metrics,
      desktopDays: days,
      desktopBlocks: [],
      whoopWorkouts: [],
      workoutSessions: [],
      personalRecords: [],
      habits: [],
      habitLogs: [],
    });
    expect(digest.macDays).toBe(2);
    expect(digest.peakHour).toBe(10);
  });
});

describe('v2.12 /api/desktop/health diagnostics', () => {
  const originalEnv = {
    WHOOP_TOKEN_ENCRYPTION_KEY: process.env.WHOOP_TOKEN_ENCRYPTION_KEY,
    WHOOP_CLIENT_SECRET: process.env.WHOOP_CLIENT_SECRET,
    WHOOP_CLIENT_ID: process.env.WHOOP_CLIENT_ID,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('reports WHOOP encryption key mode accurately (dedicated vs fallback vs unconfigured)', () => {
    delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
    delete process.env.WHOOP_CLIENT_SECRET;
    expect(getWhoopEncryptionKeyMode()).toBe('unconfigured');

    process.env.WHOOP_CLIENT_SECRET = 'client-secret-only';
    expect(getWhoopEncryptionKeyMode()).toBe('fallback');

    process.env.WHOOP_TOKEN_ENCRYPTION_KEY = 'dedicated-key-32-bytes';
    expect(getWhoopEncryptionKeyMode()).toBe('dedicated');
  });

  it('detects NEXT_PUBLIC_APP_URL vs request origin drift and resolves forwarded headers', () => {
    const req = new Request('http://internal/api/desktop/health', {
      headers: {
        'x-forwarded-host': 'malex-os.vercel.app',
        'x-forwarded-proto': 'https',
      },
    });
    const reqOrigin = resolveRequestOrigin(req);
    expect(reqOrigin).toBe('https://malex-os.vercel.app');

    const drifted = evaluateOriginDrift(reqOrigin, 'https://vitalis-hud.vercel.app');
    expect(drifted.drifted).toBe(true);
    expect(drifted.configuredOrigin).toBe('https://vitalis-hud.vercel.app');

    const aligned = evaluateOriginDrift(reqOrigin, 'https://malex-os.vercel.app');
    expect(aligned.drifted).toBe(false);
  });

  it('classifies Malex Math states (unconfigured, unmatched, connected-empty, connected-with-data)', () => {
    expect(
      classifyMalexMathHealth(makeEmptyMathSummary({ configured: false, connected: false })).status,
    ).toBe('unconfigured');

    const unmatched = classifyMalexMathHealth(
      makeEmptyMathSummary({ configured: true, connected: false, reason: 'user_not_found' }),
    );
    expect(unmatched.status).toBe('unmatched');
    expect(unmatched.dataNote).toContain('no matching email');

    const emptyConnected = classifyMalexMathHealth(makeEmptyMathSummary());
    expect(emptyConnected.status).toBe('connected');
    expect(emptyConnected.hasStudyData).toBe(false);
    expect(emptyConnected.dataNote).toContain('0 rows');

    const populated = classifyMalexMathHealth(
      makeEmptyMathSummary({ masteredNodes: 12, streakDays: 5 }),
    );
    expect(populated.status).toBe('connected');
    expect(populated.hasStudyData).toBe(true);
    expect(populated.dataNote).toBeNull();
  });

  it('assembles full desktop health payload with device, WHOOP reconcile, Malex Math, and origin drift', async () => {
    process.env.WHOOP_CLIENT_ID = 'whoop-id';
    process.env.WHOOP_CLIENT_SECRET = 'whoop-secret';
    delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
    process.env.NEXT_PUBLIC_APP_URL = 'https://vitalis-hud.vercel.app';

    const nowMs = Date.parse('2027-01-01T18:00:00.000Z');
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'desktop_devices') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: DEVICE_ID,
                        label: 'MacBook Pro',
                        app_version: '2.12.0',
                        tracking_paused: true,
                        last_seen_at: '2027-01-01T17:58:00.000Z',
                        revoked_at: null,
                        created_at: '2026-12-20T00:00:00.000Z',
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'whoop_connections') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    whoop_user_id: 'w-42',
                    last_synced_at: '2027-01-01T17:30:00.000Z',
                    last_sync_attempt_at: '2027-01-01T17:30:00.000Z',
                    last_webhook_at: '2027-01-01T17:20:00.000Z',
                    last_sync_error: null,
                    last_sync_error_code: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              not: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: { recovery_score: 82 }, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }),
    };

    const admin = {
      from: vi.fn(() => ({
        select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
          if (opts?.head) {
            return {
              eq: () => ({
                eq: async () => ({ count: 2, error: null }),
              }),
            };
          }
          return {
            order: () => ({
              limit: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      processed_at: '2027-01-01T17:45:00.000Z',
                      synced_at: '2027-01-01T17:44:00.000Z',
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        },
      })),
    };

    const payload = await buildDesktopHealthPayload({
      supabase: supabase as never,
      adminClient: admin as never,
      user: { id: USER_ID, email: 'alex@example.com' },
      authMode: 'desktop',
      activeDeviceId: DEVICE_ID,
      requestOrigin: 'https://malex-os.vercel.app',
      nowMs,
      fetchMalexMath: async () => makeEmptyMathSummary(),
    });

    expect(payload.desktop).toMatchObject({
      connected: true,
      deviceId: DEVICE_ID,
      trackingPaused: true,
      presence: 'active',
      lockInTelemetryAllowedWhenPaused: true,
    });
    expect(payload.whoop).toMatchObject({
      connected: true,
      encryptionKeyMode: 'fallback',
      lastReconcileAt: '2027-01-01T17:45:00.000Z',
      unsyncedWebhookCount: 2,
    });
    expect(payload.malexMath.status).toBe('connected');
    expect(payload.malexMath.hasStudyData).toBe(false);
    expect(payload.origin.drifted).toBe(true);
  });
});

describe('v2.12 WHOOP null-safe upsert sanitization', () => {
  it('defaults user_calibrating=false and clamps nap_count/nap_total_min in makeBaseDailyRow & sanitizeWhoopDailyRow', () => {
    const base = makeBaseDailyRow(USER_ID, '2027-01-01');
    expect(base.user_calibrating).toBe(false);
    expect(base.nap_count).toBe(0);
    expect(base.nap_total_min).toBe(0);

    const dirty = sanitizeWhoopDailyRow({
      ...base,
      user_calibrating: undefined,
      nap_count: 99_999,
      nap_total_min: -15,
      sleep_duration_min: 432.6,
      recovery_score: Number.NaN,
      hrv_rmssd_milli: Number.POSITIVE_INFINITY,
      avg_hr: 58.4,
      cycle_start: 'not-a-timestamp',
      sleep_start: '2027-01-01T04:00:00.000Z',
    });

    expect(dirty.user_calibrating).toBe(false);
    expect(dirty.nap_count).toBe(32_767);
    expect(dirty.nap_total_min).toBe(0);
    expect(dirty.sleep_duration_min).toBe(433);
    expect(dirty.recovery_score).toBeNull();
    expect(dirty.hrv_rmssd_milli).toBeNull();
    expect(dirty.avg_hr).toBe(58);
    expect(dirty.cycle_start).toBeNull();
    expect(dirty.sleep_start).toBe('2027-01-01T04:00:00.000Z');
  });

  it('skips malformed workouts and guarantees non-null zone_durations and integer HRs', () => {
    expect(sanitizeWhoopWorkoutRow(USER_ID, { id: '', start: '2027-01-01T10:00:00Z' })).toBeNull();
    expect(sanitizeWhoopWorkoutRow(USER_ID, { id: 'wk-1', start: 'invalid-date' })).toBeNull();

    const row = sanitizeWhoopWorkoutRow(USER_ID, {
      id: 'wk-2',
      start: '2027-01-01T14:00:00.000Z',
      end: '2027-01-01T14:45:00.000Z',
      sport_id: 45.2,
      sport_name: 'weightlifting',
      score: {
        strain: 12.4,
        average_heart_rate: 132.7,
        max_heart_rate: 168.2,
        percent_recorded: 0.985,
        zone_durations: null,
      },
    });

    expect(row).not.toBeNull();
    expect(row?.duration_min).toBe(45);
    expect(row?.sport_id).toBe(45);
    expect(row?.avg_hr).toBe(133);
    expect(row?.max_hr).toBe(168);
    expect(row?.percent_recorded).toBe(98.5);
    expect(row?.zone_durations).toEqual({});
  });

  it('resolves safe WHOOP token expiration timestamps even on malformed expires_in', () => {
    const baseMs = Date.parse('2027-01-01T12:00:00.000Z');
    expect(resolveWhoopTokenExpiresAt(undefined, baseMs)).toBe('2027-01-01T13:00:00.000Z');
    expect(resolveWhoopTokenExpiresAt(Number.NaN, baseMs)).toBe('2027-01-01T13:00:00.000Z');
    expect(resolveWhoopTokenExpiresAt(-50, baseMs)).toBe('2027-01-01T13:00:00.000Z');
    expect(resolveWhoopTokenExpiresAt(7200, baseMs)).toBe('2027-01-01T14:00:00.000Z');
  });
});

describe('v2.12 Task Bar backend (status summary + promote/demote/delete)', () => {
  it('buildDesktopTasksSummary returns openMits, regular openTasks, completedToday, and accurate counts', () => {
    const summary = buildDesktopTasksSummary(
      [
        {
          id: '11111111-1111-4111-8111-111111111111',
          title: 'MIT Slot 2',
          status: 'todo',
          is_priority: true,
          scheduled_date: '2027-01-01',
          completed_day_date: null,
          priority_slot: 2,
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          title: 'MIT Slot 1',
          status: 'todo',
          is_priority: true,
          scheduled_date: '2027-01-01',
          completed_day_date: null,
          priority_slot: 1,
        },
        {
          id: '33333333-3333-4333-8333-333333333333',
          title: 'Inbox unscheduled task',
          status: 'todo',
          is_priority: false,
          scheduled_date: null,
          completed_day_date: null,
          priority_slot: null,
        },
        {
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Today regular task',
          status: 'todo',
          is_priority: false,
          scheduled_date: '2027-01-01',
          completed_day_date: null,
          priority_slot: null,
        },
        {
          id: '55555555-5555-4555-8555-555555555555',
          title: 'Completed today task',
          status: 'done',
          is_priority: false,
          scheduled_date: '2027-01-01',
          completed_day_date: '2027-01-01',
          priority_slot: null,
        },
      ],
      '2027-01-01',
    );

    expect(summary.openMits.map((t) => t.title)).toEqual(['MIT Slot 1', 'MIT Slot 2']);
    expect(summary.openTasks?.map((t) => t.title)).toEqual([
      'Today regular task',
      'Inbox unscheduled task',
    ]);
    expect(summary.completedToday?.map((t) => t.title)).toEqual(['Completed today task']);
    expect(summary.openTaskCount).toBe(4);
    expect(summary.completedTodayCount).toBe(1);
  });

  it('sumLoggedFocusMinutesToday counts all focus kinds including study, deep_work, reading, and building', () => {
    expect(
      sumLoggedFocusMinutesToday([
        { duration_min: 45, kind: 'study' },
        { duration_min: 30, kind: 'deep_work' },
        { duration_min: 20, kind: 'reading' },
        { duration_min: 15, kind: 'building' },
        { duration_min: null, kind: 'study' },
      ]),
    ).toBe(110);
  });

  it('handles promote_task_mit (demote & promote) and delete_task cleanly', async () => {
    const taskId = '66666666-6666-4666-8666-666666666666';
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'promote_task_mit',
        taskId,
        isPriority: true,
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'delete_task',
        taskId,
      }).success,
    ).toBe(true);

    const demotedRow = { id: taskId, title: 'Ship menu bar', is_priority: false, priority_slot: null };
    const demoteSupabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: taskId,
                  title: 'Ship menu bar',
                  status: 'todo',
                  is_priority: true,
                  scheduled_date: '2027-01-01',
                  priority_slot: 1,
                },
                error: null,
              }),
            }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                single: async () => ({ data: demotedRow, error: null }),
              }),
            }),
          }),
        }),
      })),
    };

    const demoteOutcome = await handleTasksAction(makeQuickActionContext(demoteSupabase), {
      action: 'promote_task_mit',
      taskId,
      isPriority: false,
    });
    expect(demoteOutcome).toEqual({ ok: true, result: { task: demotedRow } });

    const deleteSupabase = {
      from: vi.fn(() => ({
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: { id: taskId, status: 'archived' }, error: null }),
              }),
            }),
          }),
        }),
      })),
    };

    const deleteOutcome = await handleTasksAction(makeQuickActionContext(deleteSupabase), {
      action: 'delete_task',
      taskId,
    });
    expect(deleteOutcome).toEqual({ ok: true, result: { deleted: true, id: taskId } });
  });
});
