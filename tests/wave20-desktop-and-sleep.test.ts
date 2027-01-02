import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { shiftDayDate } from '@/lib/analytics/insights';
import {
  computeSleepNeedDecomposition,
  extractSleepNeedParts,
} from '@/lib/analytics/physiology';
import {
  DesktopQuickActionSchema,
  SAVE_DAY_CHECKIN_COLUMNS,
} from '@/lib/desktop/schemas';
import type { Database } from '@/types/database';
import { FIXTURE_TODAY, makeWhoopDay } from './fixtures/os-payload';

const SAMPLE_UUID = '11111111-1111-4111-8111-111111111111';

type DailyEntryRow = Database['public']['Tables']['daily_entries']['Row'];

function sleepNeedNight(
  dayDate: string,
  overrides: {
    baseline?: number | null;
    debt?: number | null;
    strain?: number | null;
    nap?: number | null;
    actual?: number | null;
  } = {},
) {
  return makeWhoopDay({
    day_date: dayDate,
    sleep_need_baseline_min: overrides.baseline === undefined ? 460 : overrides.baseline,
    sleep_debt_min: overrides.debt === undefined ? 18 : overrides.debt,
    sleep_need_strain_min: overrides.strain === undefined ? 12 : overrides.strain,
    sleep_need_nap_min: overrides.nap === undefined ? 0 : overrides.nap,
    sleep_duration_min: overrides.actual === undefined ? 450 : overrides.actual,
  });
}

function nightsEndingOn(
  count: number,
  latestDate: string,
  factory: (index: number, dayDate: string) => ReturnType<typeof sleepNeedNight>,
) {
  return Array.from({ length: count }, (_, index) => {
    const dayDate = shiftDayDate(latestDate, -(count - 1 - index));
    return factory(index, dayDate);
  });
}

describe('extractSleepNeedParts', () => {
  it('returns null when baseline is missing so a need is never invented', () => {
    expect(extractSleepNeedParts(null)).toBeNull();
    expect(extractSleepNeedParts(undefined)).toBeNull();
    expect(
      extractSleepNeedParts(
        sleepNeedNight(FIXTURE_TODAY, { baseline: null, debt: 40, strain: 12, nap: -20 }),
      ),
    ).toBeNull();
  });

  it('preserves the signed nap term and computes metNeedPct from actual sleep', () => {
    const parts = extractSleepNeedParts(
      sleepNeedNight(FIXTURE_TODAY, {
        baseline: 460,
        debt: 18,
        strain: 12,
        nap: -20,
        actual: 450,
      }),
    );
    expect(parts).not.toBeNull();
    expect(parts?.napMin).toBe(-20);
    expect(parts?.totalNeedMin).toBe(470);
    expect(parts?.actualSleepMin).toBe(450);
    expect(parts?.metNeedPct).toBeCloseTo((100 * 450) / 470, 8);
  });

  it('leaves metNeedPct null when actual sleep or total need is not positive', () => {
    expect(
      extractSleepNeedParts(sleepNeedNight(FIXTURE_TODAY, { actual: null }))?.metNeedPct,
    ).toBeNull();
    expect(
      extractSleepNeedParts(sleepNeedNight(FIXTURE_TODAY, { actual: 0 }))?.metNeedPct,
    ).toBeNull();
  });
});

describe('computeSleepNeedDecomposition', () => {
  it('uses the newest night with a baseline and ignores future or duplicate days', () => {
    const summary = computeSleepNeedDecomposition(
      [
        sleepNeedNight(shiftDayDate(FIXTURE_TODAY, 1), { baseline: 500, nap: -5 }),
        sleepNeedNight(FIXTURE_TODAY, { baseline: null, debt: 90 }),
        sleepNeedNight(shiftDayDate(FIXTURE_TODAY, -1), { baseline: 440, nap: -8, debt: 10 }),
        sleepNeedNight(shiftDayDate(FIXTURE_TODAY, -1), { baseline: 455, nap: -12, debt: 14 }),
      ],
      FIXTURE_TODAY,
    );
    expect(summary.latest?.dayDate).toBe(shiftDayDate(FIXTURE_TODAY, -1));
    expect(summary.latest?.baselineMin).toBe(455);
    expect(summary.latest?.napMin).toBe(-12);
  });

  it('averages nightly running debt and never sums debt across nights', () => {
    const debts = [10, 20, 30, 40, 50, 60, 70];
    const metrics = nightsEndingOn(7, FIXTURE_TODAY, (index, dayDate) =>
      sleepNeedNight(dayDate, { debt: debts[index], nap: -index, actual: 400 + index }),
    );
    const summary = computeSleepNeedDecomposition(metrics, FIXTURE_TODAY);
    const meanDebt = debts.reduce((sum, value) => sum + value, 0) / debts.length;
    const summedDebt = debts.reduce((sum, value) => sum + value, 0);

    expect(summary.window7d.sampleNights).toBe(7);
    expect(summary.window7d.debtMin).toBe(meanDebt);
    expect(summary.window7d.debtMin).not.toBe(summedDebt);
    expect(summary.window30d.debtMin).toBe(meanDebt);
    expect(summary.latest?.debtMin).toBe(70);
  });

  it('applies GROK-01 gates independently on the 7d and 30d windows', () => {
    const locked = computeSleepNeedDecomposition(
      nightsEndingOn(6, FIXTURE_TODAY, (_index, dayDate) => sleepNeedNight(dayDate)),
      FIXTURE_TODAY,
    );
    expect(locked.window7d.state).toBe('locked');
    expect(locked.window30d.state).toBe('locked');
    expect(locked.window7d.sampleNights).toBe(6);

    const provisional7 = computeSleepNeedDecomposition(
      nightsEndingOn(7, FIXTURE_TODAY, (_index, dayDate) => sleepNeedNight(dayDate)),
      FIXTURE_TODAY,
    );
    expect(provisional7.window7d.state).toBe('provisional');
    expect(provisional7.window30d.state).toBe('provisional');

    const stillProvisional = computeSleepNeedDecomposition(
      nightsEndingOn(13, FIXTURE_TODAY, (_index, dayDate) => sleepNeedNight(dayDate)),
      FIXTURE_TODAY,
    );
    expect(stillProvisional.window7d.sampleNights).toBe(7);
    expect(stillProvisional.window7d.state).toBe('provisional');
    expect(stillProvisional.window30d.sampleNights).toBe(13);
    expect(stillProvisional.window30d.state).toBe('provisional');

    const ready = computeSleepNeedDecomposition(
      nightsEndingOn(14, FIXTURE_TODAY, (_index, dayDate) => sleepNeedNight(dayDate)),
      FIXTURE_TODAY,
    );
    expect(ready.window30d.sampleNights).toBe(14);
    expect(ready.window30d.state).toBe('ready');
    expect(ready.window7d.sampleNights).toBe(7);
    expect(ready.window7d.state).toBe('provisional');
  });

  it('averages signed nap and metNeedPct only across nights with a valid baseline', () => {
    const metrics = [
      sleepNeedNight(shiftDayDate(FIXTURE_TODAY, -2), {
        baseline: 400,
        debt: 10,
        strain: 0,
        nap: -20,
        actual: 390,
      }),
      sleepNeedNight(shiftDayDate(FIXTURE_TODAY, -1), {
        baseline: null,
        debt: 80,
        nap: -40,
        actual: 300,
      }),
      sleepNeedNight(FIXTURE_TODAY, {
        baseline: 500,
        debt: 30,
        strain: 10,
        nap: -10,
        actual: 530,
      }),
    ];
    const summary = computeSleepNeedDecomposition(metrics, FIXTURE_TODAY);
    expect(summary.window7d.sampleNights).toBe(2);
    expect(summary.window7d.napMin).toBe(-15);
    expect(summary.window7d.debtMin).toBe(20);
    expect(summary.window7d.baselineMin).toBe(450);
    const firstNeed = 400 + 10 + 0 + -20;
    const secondNeed = 500 + 30 + 10 + -10;
    const expectedMet =
      ((100 * 390) / firstNeed + (100 * 530) / secondNeed) / 2;
    expect(summary.window7d.avgMetNeedPct).toBeCloseTo(expectedMet, 8);
  });
});

describe('DesktopQuickActionSchema wave 20 actions', () => {
  it('accepts the five new actions and applies log_untracked_focus defaults', () => {
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_ritual',
        phase: 'morning',
        promoteYesterdayDrafts: true,
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_ritual',
        phase: 'evening',
        eveningWins: 'Shipped Wave 20',
        eveningOpenLoops: 'Review sleep need',
        tomorrowMitDrafts: ['Write tests', 'Ship search'],
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_day_checkin',
        dayRating: 4,
        energyLevel: 3,
        mood: 'steady',
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'append_scratchpad',
        text: 'Harvest note',
      }).success,
    ).toBe(true);

    const focus = DesktopQuickActionSchema.safeParse({
      action: 'log_untracked_focus',
      durationMin: 45,
    });
    expect(focus.success).toBe(true);
    if (focus.success && focus.data.action === 'log_untracked_focus') {
      expect(focus.data.subject).toBe('Mac deep work');
    }

    expect(DesktopQuickActionSchema.safeParse({ action: 'trim_mits_to_slot_1' }).success).toBe(
      true,
    );
  });

  it('rejects invalid ranges, oversized draft lists, and unknown keys', () => {
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'log_untracked_focus',
        durationMin: 2,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_day_checkin',
        dayRating: 6,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_ritual',
        phase: 'evening',
        tomorrowMitDrafts: ['a', 'b', 'c', 'd'],
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_ritual',
        phase: 'morning',
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'append_scratchpad',
        text: 'ok',
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'trim_mits_to_slot_1',
        keep: 1,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'save_day_checkin',
        energyLevel: 0,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'log_untracked_focus',
        durationMin: 721,
      }).success,
    ).toBe(false);
  });

  it('accepts log_untracked_focus durationMin 720 and an optional UUID id', () => {
    const atCap = DesktopQuickActionSchema.safeParse({
      action: 'log_untracked_focus',
      durationMin: 720,
    });
    expect(atCap.success).toBe(true);
    if (atCap.success && atCap.data.action === 'log_untracked_focus') {
      expect(atCap.data.durationMin).toBe(720);
      expect(atCap.data.id).toBeUndefined();
    }

    const withId = DesktopQuickActionSchema.safeParse({
      action: 'log_untracked_focus',
      id: SAMPLE_UUID,
      durationMin: 720,
    });
    expect(withId.success).toBe(true);
    if (withId.success && withId.data.action === 'log_untracked_focus') {
      expect(withId.data.id).toBe(SAMPLE_UUID);
      expect(withId.data.durationMin).toBe(720);
    }

    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'log_untracked_focus',
        durationMin: 481,
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'log_untracked_focus',
        durationMin: 721,
      }).success,
    ).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'log_untracked_focus',
        id: 'not-a-uuid',
        durationMin: 45,
      }).success,
    ).toBe(false);
  });
});

describe('save_day_checkin column mapping', () => {
  it('maps camelCase check-in fields onto daily_entries columns', () => {
    const rowKeys: Array<keyof DailyEntryRow> = [
      SAVE_DAY_CHECKIN_COLUMNS.dayRating,
      SAVE_DAY_CHECKIN_COLUMNS.energyLevel,
      SAVE_DAY_CHECKIN_COLUMNS.mood,
    ];
    expect(SAVE_DAY_CHECKIN_COLUMNS).toEqual({
      dayRating: 'day_rating',
      energyLevel: 'energy_level',
      mood: 'mood',
    });
    expect(rowKeys).toEqual(['day_rating', 'energy_level', 'mood']);

    const sample: Pick<DailyEntryRow, 'day_rating' | 'energy_level' | 'mood'> = {
      day_rating: 4,
      energy_level: 3,
      mood: 'steady',
    };
    expect(sample.energy_level).toBe(3);
    expect('energy' in sample).toBe(false);
  });
});

describe('wave 20.5 web hardening', () => {
  it('wires log_untracked_focus idempotency, promote retries, scratchpad CAS, and MIT slot 1', () => {
    const focusSource = readFileSync(
      path.resolve(import.meta.dirname, '../src/lib/desktop/actions/focus.ts'),
      'utf8',
    );
    const ritualsSource = readFileSync(
      path.resolve(import.meta.dirname, '../src/lib/desktop/actions/rituals.ts'),
      'utf8',
    );
    const journalSource = readFileSync(
      path.resolve(import.meta.dirname, '../src/lib/desktop/actions/journal.ts'),
      'utf8',
    );
    const tasksSource = readFileSync(
      path.resolve(import.meta.dirname, '../src/lib/desktop/actions/tasks.ts'),
      'utf8',
    );

    const focusIdx = focusSource.indexOf("case 'log_untracked_focus'");
    expect(focusIdx).toBeGreaterThan(-1);
    const focusBlock = focusSource.slice(focusIdx);
    expect(focusBlock).toContain('resolveMutationId');
    expect(focusBlock).toContain('...(recordId ? { id: recordId } : {})');
    expect(focusBlock).toContain('isUniqueViolation(error)');
    expect(focusBlock).toContain(".from('study_sessions')");

    const promoteIdx = ritualsSource.indexOf('promoteYesterdayDrafts');
    expect(promoteIdx).toBeGreaterThan(-1);
    expect(ritualsSource).toContain('isUniqueViolation(insertError)');
    expect(ritualsSource).toContain('refreshOpenTodayTasks');
    expect(ritualsSource).toContain('PROMOTE_DRAFT_MAX_ATTEMPTS');

    const scratchIdx = journalSource.indexOf("case 'append_scratchpad'");
    expect(scratchIdx).toBeGreaterThan(-1);
    const scratchBlock = journalSource.slice(scratchIdx);
    expect(scratchBlock).toContain(".select('body, updated_at')");
    expect(scratchBlock).toContain(".eq('updated_at', existing.updated_at)");
    expect(scratchBlock).toContain('Scratchpad was updated concurrently. Please retry.');
    expect(scratchBlock).toContain('SCRATCHPAD_CAS_ATTEMPTS');
    expect(scratchBlock).not.toContain('onConflict');

    const trimIdx = tasksSource.indexOf("case 'trim_mits_to_slot_1'");
    expect(trimIdx).toBeGreaterThan(-1);
    const trimBlock = tasksSource.slice(trimIdx);
    const demoteIdx = trimBlock.indexOf('is_priority: false, priority_slot: null');
    const keepIdx = trimBlock.indexOf('is_priority: true, priority_slot: 1');
    expect(demoteIdx).toBeGreaterThan(-1);
    expect(keepIdx).toBeGreaterThan(demoteIdx);
    expect(trimBlock).toContain('kept.priority_slot !== 1');
  });

  it('filters soft-deleted daily_entries and sums only deep_work minutes in desktop status', () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, '../src/lib/desktop/status.ts'),
      'utf8',
    );
    expect(source).toContain(".select('duration_min, kind')");
    expect(source).toContain(".is('deleted_at', null)");
    expect(source).toContain("(row.kind ?? 'study') !== 'deep_work'");
  });

  it('degrades optional desktop search tables instead of failing the whole query', () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, '../src/app/api/desktop/search/route.ts'),
      'utf8',
    );
    expect(source).toContain("optionalSearchRows('experiments'");
    expect(source).toContain("optionalSearchRows('commitments'");
    expect(source).toContain("optionalSearchRows('decisions'");
    expect(source).toContain("optionalSearchRows('benchmarks'");
    expect(source).toContain('console.warn');
    expect(source).not.toContain('experimentsRes.error');
    expect(source).not.toContain('commitmentsRes.error');
    expect(source).not.toContain('decisionsRes.error');
    expect(source).not.toContain('benchmarksRes.error');
  });
});
