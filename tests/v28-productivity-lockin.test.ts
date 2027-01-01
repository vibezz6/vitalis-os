import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DesktopQuickActionSchema } from '@/lib/desktop/schemas';
import {
  buildTodayAttentionSummary,
  computeDailyLockInTargetMin,
  computeLockInStreak,
  computeSessionPurityPct,
  formatAppBreakdownChip,
  parseAppBreakdown,
} from '@/lib/lockin/analytics';
import type { DesktopActivityBlock, DesktopDayRollup, StudySession } from '@/types/os';
import { FIXTURE_TODAY, FIXTURE_USER_ID } from './fixtures/os-payload';

const ROOT = path.resolve(__dirname, '..');

function makeSession(overrides: Partial<StudySession>): StudySession {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: FIXTURE_USER_ID,
    day_date: FIXTURE_TODAY,
    subject: 'Malex Math',
    topic: null,
    duration_min: 50,
    started_at: `${FIXTURE_TODAY}T14:00:00.000Z`,
    time_of_day: 'morning',
    focus_rating: 5,
    notes: null,
    created_at: `${FIXTURE_TODAY}T14:50:00.000Z`,
    kind: 'study',
    task_id: null,
    mode: 'stopwatch',
    planned_min: null,
    goal_id: null,
    is_lock_in: true,
    verified_sec: 3000,
    trimmed_idle_sec: 0,
    idle_pauses: 0,
    app_breakdown: null,
    preset_key: 'malex-math',
    ...overrides,
  };
}

function makeBlock(overrides: Partial<DesktopActivityBlock>): DesktopActivityBlock {
  return {
    id: 'b1',
    user_id: FIXTURE_USER_ID,
    device_id: 'dev-1',
    day_date: FIXTURE_TODAY,
    started_at: `${FIXTURE_TODAY}T14:00:00.000Z`,
    ended_at: `${FIXTURE_TODAY}T14:05:00.000Z`,
    duration_sec: 300,
    category: 'deep_work',
    app_name: 'Cursor',
    domain: null,
    context_switches: 1,
    is_late_night: false,
    created_at: `${FIXTURE_TODAY}T14:05:00.000Z`,
    updated_at: `${FIXTURE_TODAY}T14:05:00.000Z`,
    ...overrides,
  };
}

describe('MalexOS v2.8 Productivity & Lock-In Magnetism Wave', () => {
  it('scales daily Lock-In target physiologically from WHOOP recovery score', () => {
    expect(computeDailyLockInTargetMin(84)).toBe(180);
    expect(computeDailyLockInTargetMin(67)).toBe(180);
    expect(computeDailyLockInTargetMin(55)).toBe(120);
    expect(computeDailyLockInTargetMin(34)).toBe(120);
    expect(computeDailyLockInTargetMin(28)).toBe(60);
    expect(computeDailyLockInTargetMin(null)).toBe(120);
  });

  it('computes honest session purity % and never fabricates purity when unverified', () => {
    expect(computeSessionPurityPct(makeSession({ verified_sec: 2700, trimmed_idle_sec: 300 }))).toBe(90);
    expect(computeSessionPurityPct(makeSession({ verified_sec: 3000, trimmed_idle_sec: 0 }))).toBe(100);
    expect(computeSessionPurityPct(makeSession({ verified_sec: null, trimmed_idle_sec: 0 }))).toBeNull();
  });

  it('computes multi-day Lock-In streak accurately whether today is active or pending', () => {
    const sessions = [
      makeSession({ id: 's1', day_date: '2026-04-17', duration_min: 45, verified_sec: 2700 }),
      makeSession({ id: 's2', day_date: '2026-04-16', duration_min: 60, verified_sec: 3600 }),
      makeSession({ id: 's3', day_date: '2026-04-15', duration_min: 30, verified_sec: 1800 }),
    ];

    const active = computeLockInStreak(sessions, '2026-04-17');
    expect(active.currentDays).toBe(3);
    expect(active.activeToday).toBe(true);
    expect(active.totalMinutes7d).toBe(135);
    expect(active.sessionsToday).toBe(1);

    const pendingToday = computeLockInStreak(sessions, '2026-04-18');
    expect(pendingToday.currentDays).toBe(3);
    expect(pendingToday.activeToday).toBe(false);
    expect(pendingToday.sessionsToday).toBe(0);
  });

  it('parses and formats persisted Lock-In app_breakdown entries sorted by duration', () => {
    const parsed = parseAppBreakdown([
      { app: 'Preview', domain: null, sec: 480 },
      { app: 'Safari', domain: 'malex-app.vercel.app', sec: 1860 },
      { app: '', domain: null, sec: 100 },
    ]);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.domain).toBe('malex-app.vercel.app');
    expect(formatAppBreakdownChip(parsed[0]!)).toBe('malex-app.vercel.app 31m');
    expect(formatAppBreakdownChip(parsed[1]!)).toBe('Preview 8m');
  });

  it('builds chronological attention timeline, longest deep run, top apps, and unlogged deep work', () => {
    const blocks: DesktopActivityBlock[] = [
      makeBlock({
        id: 'b1',
        started_at: `${FIXTURE_TODAY}T14:00:00.000Z`,
        ended_at: `${FIXTURE_TODAY}T14:15:00.000Z`,
        duration_sec: 900,
        category: 'deep_work',
        app_name: 'Cursor',
      }),
      makeBlock({
        id: 'b2',
        started_at: `${FIXTURE_TODAY}T14:15:00.000Z`,
        ended_at: `${FIXTURE_TODAY}T14:35:00.000Z`,
        duration_sec: 1200,
        category: 'deep_work',
        app_name: 'Safari',
        domain: 'malex-app.vercel.app',
      }),
      makeBlock({
        id: 'b3',
        started_at: `${FIXTURE_TODAY}T14:40:00.000Z`,
        ended_at: `${FIXTURE_TODAY}T14:50:00.000Z`,
        duration_sec: 600,
        category: 'distraction',
        app_name: 'Safari',
        domain: 'youtube.com',
      }),
    ];

    const rollup: DesktopDayRollup = {
      dayDate: FIXTURE_TODAY,
      deepWorkMin: 80,
      shallowMin: 10,
      commsMin: 5,
      callMin: 0,
      distractionMin: 10,
      idleMin: 15,
      privateMin: 0,
      activeMin: 105,
      contextSwitches: 12,
      contextSwitchesPerHour: 6.9,
      lateNightScreenMin: 0,
      topApps: [{ appName: 'Cursor', minutes: 50 }],
      blockCount: 3,
    };

    const summary = buildTodayAttentionSummary({
      blocks,
      todayRollup: rollup,
      loggedStudyMinToday: 40,
      todayDate: FIXTURE_TODAY,
      timezone: 'America/New_York',
    });

    expect(summary.hasData).toBe(true);
    expect(summary.segments).toHaveLength(3);
    expect(summary.longestDeepRunMin).toBe(35);
    expect(summary.deepWorkPct).toBe(76);
    expect(summary.unloggedDeepWorkMin).toBe(40);
    expect(summary.topApps[0]?.appName).toBe('Safari');
    expect(summary.topApps[1]?.appName).toBe('Cursor');
  });

  it('validates Mac focus_stop payload carrying verifiedSec, trimmedIdleSec, presetKey, and appBreakdown', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'focus_stop',
      focusRating: 5,
      isLockIn: true,
      presetKey: 'malex-math',
      verifiedSec: 2820,
      trimmedIdleSec: 180,
      idlePauses: 1,
      appBreakdown: [
        { app: 'Safari', domain: 'malex-app.vercel.app', sec: 2400 },
        { app: 'Preview', domain: null, sec: 420 },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('keeps /today free of duplicate MalexMathBridgeCard and renders AttentionPulseCard + LockInReceiptDialog', () => {
    const todaySrc = fs.readFileSync(path.join(ROOT, 'src/app/today/page.tsx'), 'utf8');
    expect(todaySrc).not.toContain('MalexMathBridgeCard');
    expect(todaySrc).toContain('AttentionPulseCard');

    const studioSrc = fs.readFileSync(path.join(ROOT, 'src/features/lockin/LockInStudioHeader.tsx'), 'utf8');
    expect(studioSrc).toContain('lockin-progress-ring');
    expect(studioSrc).toContain('LockInReceiptDialog');
  });
});
