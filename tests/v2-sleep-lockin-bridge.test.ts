import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCK_IN_PRESETS,
  computeLockInRecoveryGuidance,
  sanitizeLockInPresets,
} from '@/lib/lockin/presets';
import {
  computeMathStreakDays,
  fetchMalexMathBridgeSummary,
  summarizeMalexMathData,
} from '@/lib/integrations/malex-math';
import { DesktopQuickActionSchema } from '@/lib/desktop/schemas';
import { isDesktopAuthBypass } from '@/proxy';

describe('MalexOS v2 Lock-In presets & WHOOP recovery guidance', () => {
  it('returns default study presets including Malex Math, Khan Academy, GED Prep, Coding', () => {
    const presets = sanitizeLockInPresets(null);
    expect(presets.map((p) => p.label)).toEqual(DEFAULT_LOCK_IN_PRESETS.map((p) => p.label));
    expect(presets.some((p) => p.key === 'malex-math' && p.launchUrl === 'https://malex-app.vercel.app')).toBe(
      true,
    );
  });

  it('sanitizes custom presets and strips unsafe launch URLs', () => {
    const presets = sanitizeLockInPresets([
      {
        key: 'linear-alg',
        label: 'Linear Algebra',
        kind: 'study',
        defaultMode: 'countdown',
        defaultPlannedMin: 50,
        launchUrl: 'javascript:alert(1)',
      },
      {
        key: 'linear-alg',
        label: 'Duplicate Key Ignored',
      },
    ]);
    expect(presets).toHaveLength(1);
    expect(presets[0]?.launchUrl).toBeNull();
  });

  it('matches math difficulty recommendations to WHOOP recovery zone', () => {
    const green = computeLockInRecoveryGuidance(84, 3);
    expect(green.zone).toBe('green');
    expect(green.mathMode).toBe('push_new_concepts');
    expect(green.suggestedBlockMin).toBe(60);

    const amber = computeLockInRecoveryGuidance(52, 5);
    expect(amber.zone).toBe('amber');
    expect(amber.mathMode).toBe('balanced_review_and_lesson');

    const red = computeLockInRecoveryGuidance(24, 2);
    expect(red.zone).toBe('red');
    expect(red.mathMode).toBe('light_fsrs_review');
    expect(red.suggestedBlockMin).toBe(25);
  });
});

describe('MalexOS v2 Malex Math bridge', () => {
  it('fails calm with real zeroed state when env vars are not configured', async () => {
    const prevUrl = process.env.MALEX_MATH_SUPABASE_URL;
    const prevKey = process.env.MALEX_MATH_SUPABASE_SERVICE_KEY;
    delete process.env.MALEX_MATH_SUPABASE_URL;
    delete process.env.MALEX_MATH_SUPABASE_SERVICE_KEY;
    try {
      const summary = await fetchMalexMathBridgeSummary({ recoveryScore: 76 });
      expect(summary.configured).toBe(false);
      expect(summary.connected).toBe(false);
      expect(summary.reason).toBe('env_not_configured');
      expect(summary.totalNodes).toBe(90);
      expect(summary.guidance.zone).toBe('green');
    } finally {
      if (prevUrl !== undefined) process.env.MALEX_MATH_SUPABASE_URL = prevUrl;
      if (prevKey !== undefined) process.env.MALEX_MATH_SUPABASE_SERVICE_KEY = prevKey;
    }
  });

  it('aggregates mastery, due FSRS reviews, 7d accuracy, and streaks accurately', () => {
    const nowMs = Date.parse('2027-01-01T15:00:00.000Z');
    const summary = summarizeMalexMathData({
      masteryRows: [
        {
          node_id: 'linear-equations',
          status: 'mastered',
          mastery_score: 96,
          lapses: 0,
          due_at: '2027-01-05T00:00:00.000Z',
          updated_at: '2026-12-31T10:00:00.000Z',
        },
        {
          node_id: 'quadratic-formula',
          status: 'learning',
          mastery_score: 48,
          lapses: 2,
          due_at: '2027-01-01T08:00:00.000Z',
          updated_at: '2026-12-31T10:00:00.000Z',
        },
        {
          node_id: 'chain-rule',
          status: 'learning',
          mastery_score: 62,
          lapses: 1,
          due_at: '2026-12-31T12:00:00.000Z',
          updated_at: '2026-12-30T10:00:00.000Z',
        },
      ],
      eventRows: [
        {
          node_id: 'quadratic-formula',
          kind: 'lesson',
          is_correct: true,
          xp_earned: 25,
          created_at: '2027-01-01T12:00:00.000Z',
        },
        {
          node_id: 'quadratic-formula',
          kind: 'review',
          is_correct: false,
          xp_earned: 5,
          created_at: '2026-12-31T18:00:00.000Z',
        },
        {
          node_id: 'linear-equations',
          kind: 'review',
          is_correct: true,
          xp_earned: 20,
          created_at: '2026-12-30T16:00:00.000Z',
        },
      ],
      completedLabMissions: 7,
      recoveryScore: 81,
      nowMs,
    });

    expect(summary.masteredNodes).toBe(1);
    expect(summary.learningNodes).toBe(2);
    expect(summary.dueReviewsCount).toBe(2);
    expect(summary.weakestDueNodes[0]?.nodeId).toBe('quadratic-formula');
    expect(summary.todayXp).toBe(25);
    expect(summary.weekXp).toBe(50);
    expect(summary.accuracy7dPct).toBe(67);
    expect(summary.streakDays).toBe(3);
    expect(summary.completedLabMissions).toBe(7);
  });

  it('computes continuous day streaks even if today has not been studied yet', () => {
    const nowMs = Date.parse('2027-01-01T10:00:00.000Z');
    const streak = computeMathStreakDays(
      [Date.parse('2026-12-31T18:00:00.000Z'), Date.parse('2026-12-30T14:00:00.000Z')],
      nowMs,
    );
    expect(streak).toBe(2);
  });
});

describe('MalexOS v2 Lock-In schemas & desktop bearer proxy', () => {
  it('accepts verified Lock-In stop payloads and rejects strict extra keys', () => {
    const ok = DesktopQuickActionSchema.safeParse({
      action: 'focus_stop',
      focusRating: 5,
      isLockIn: true,
      verifiedSec: 2700,
      trimmedIdleSec: 420,
      idlePauses: 1,
      presetKey: 'malex-math',
      appBreakdown: [{ app: 'Google Chrome', domain: 'malex-app.vercel.app', sec: 2600 }],
    });
    expect(ok.success).toBe(true);

    const bad = DesktopQuickActionSchema.safeParse({
      action: 'focus_stop',
      appBreakdown: [{ app: 'Chrome', domain: 'example.com', sec: 120, windowTitle: 'Secret' }],
    });
    expect(bad.success).toBe(false);
  });

  it('routes desktop bearer calls to /api/sleep/sanctuary and /api/integrations/malex-math', () => {
    const bearer = 'Bearer ' + 'a'.repeat(40);
    expect(isDesktopAuthBypass('/api/sleep/sanctuary', 'POST', bearer)).toBe(true);
    expect(isDesktopAuthBypass('/api/integrations/malex-math', 'GET', bearer)).toBe(true);
    expect(isDesktopAuthBypass('/api/sleep/sanctuary', 'POST', null)).toBe(false);
  });
});
