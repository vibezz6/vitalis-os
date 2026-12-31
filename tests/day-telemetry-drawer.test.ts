import { describe, expect, it } from 'vitest';
import { buildDayTelemetryModel } from '@/components/charts/DayTelemetryDrawer';
import {
  computeHrPctOfMax,
  computeTotalSleepNeedMin,
  extractSleepNeedParts,
} from '@/lib/analytics/physiology';
import type { DaySummary } from '@/types/os';
import {
  FIXTURE_TODAY,
  makeOsPayload,
  makeProfile,
  makeWhoopDay,
  makeWhoopWorkout,
} from './fixtures/os-payload';

function makeArchiveDay(overrides: Partial<DaySummary> & Pick<DaySummary, 'dayDate'>): DaySummary {
  return {
    whoop: null,
    whoopWorkouts: [],
    workoutSessions: [],
    hydrationMl: 0,
    studySessions: [],
    studyMinutes: 0,
    focusMinutes: 0,
    tasksCompleted: [],
    tasksCompletedCount: 0,
    mitCompletedCount: 0,
    habitLogs: [],
    habitCompletedCount: 0,
    habitLoggedCount: 0,
    habitCompletionRate: null,
    entry: null,
    ...overrides,
  };
}

describe('buildDayTelemetryModel WHOOP night', () => {
  it('returns calm nulls for the expanded WHOOP night when the day is missing', () => {
    const model = buildDayTelemetryModel(makeOsPayload(), '2026-12-18');
    expect(model.whoop.sleepNeedMin).toBeNull();
    expect(model.sleepNeedParts).toBeNull();
    expect(model.whoop.sleepDebtMin).toBeNull();
    expect(model.whoop.spo2).toBeNull();
    expect(model.whoop.skinTemp).toBeNull();
    expect(model.whoop.respiratoryRate).toBeNull();
    expect(model.whoop.deepMin).toBeNull();
    expect(model.whoop.remMin).toBeNull();
    expect(model.whoop.maxHrPct).toBeNull();
    expect(model.whoop.dayZones).toBeNull();
  });

  it('populates the full WHOOP night including the signed nap need term', () => {
    const metric = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      sleep_need_baseline_min: 460,
      sleep_debt_min: 24,
      sleep_need_strain_min: 12,
      sleep_need_nap_min: -18,
      sleep_performance: 91,
      sleep_efficiency: 93,
      deep_min: 88,
      rem_min: 110,
      light_min: 230,
      respiratory_rate: 14.6,
      spo2_percentage: 97.2,
      skin_temp_celsius: 33.1,
      nap_total_min: 22,
      step_count: 9100,
      avg_hr: 71,
      max_hr: 168,
    });
    const data = makeOsPayload({
      profile: makeProfile({ max_hr: 190 }),
      allHistoryMetrics: [metric],
    });
    const model = buildDayTelemetryModel(data, FIXTURE_TODAY);

    expect(model.whoop.sleepNeedMin).toBe(computeTotalSleepNeedMin(metric));
    expect(model.whoop.sleepNeedMin).toBe(478);
    expect(model.whoop.sleepDebtMin).toBe(24);
    expect(model.whoop.sleepPerformance).toBe(91);
    expect(model.whoop.sleepEfficiency).toBe(93);
    expect(model.whoop.deepMin).toBe(88);
    expect(model.whoop.remMin).toBe(110);
    expect(model.whoop.lightMin).toBe(230);
    expect(model.whoop.respiratoryRate).toBe(14.6);
    expect(model.whoop.spo2).toBe(97.2);
    expect(model.whoop.skinTemp).toBe(33.1);
    expect(model.whoop.napTotalMin).toBe(22);
    expect(model.whoop.stepCount).toBe(9100);
    expect(model.whoop.avgHr).toBe(71);
    expect(model.whoop.maxHr).toBe(168);
    expect(model.whoop.maxHrPct).toBe(computeHrPctOfMax(168, 190));
    expect(model.whoop.maxHrPct).toBe(88);
  });

  it('exposes signed sleepNeedParts and metNeedPct, and null when baseline is missing', () => {
    const metric = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      sleep_need_baseline_min: 460,
      sleep_debt_min: 24,
      sleep_need_strain_min: 18,
      sleep_need_nap_min: -18,
      sleep_duration_min: 450,
    });
    const model = buildDayTelemetryModel(
      makeOsPayload({ allHistoryMetrics: [metric] }),
      FIXTURE_TODAY,
    );

    expect(model.sleepNeedParts).toEqual(extractSleepNeedParts(metric));
    expect(model.sleepNeedParts).toEqual({
      dayDate: FIXTURE_TODAY,
      baselineMin: 460,
      debtMin: 24,
      strainMin: 18,
      napMin: -18,
      totalNeedMin: 484,
      actualSleepMin: 450,
      metNeedPct: (100 * 450) / 484,
    });
    expect(model.sleepNeedParts?.metNeedPct).toBeCloseTo((100 * 450) / 484, 8);

    const missingBaseline = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      sleep_need_baseline_min: null,
      sleep_debt_min: 24,
      sleep_need_strain_min: 18,
      sleep_need_nap_min: -18,
      sleep_duration_min: 450,
    });
    const missingModel = buildDayTelemetryModel(
      makeOsPayload({ allHistoryMetrics: [missingBaseline] }),
      FIXTURE_TODAY,
    );
    expect(missingModel.sleepNeedParts).toBeNull();
  });

  it('keeps Z0 separate and drops workouts recorded below 90%', () => {
    const quality = makeWhoopWorkout({
      id: 'w-quality',
      start_time: `${FIXTURE_TODAY}T17:00:00.000Z`,
      timezone_offset: '-05:00',
      percent_recorded: 100,
      zone_durations: {
        zone_zero_milli: 600_000,
        zone_one_milli: 300_000,
        zone_two_milli: 240_000,
        zone_three_milli: 180_000,
        zone_four_milli: 120_000,
        zone_five_milli: 60_000,
      },
    });
    const unknownQuality = makeWhoopWorkout({
      id: 'w-null-pct',
      start_time: `${FIXTURE_TODAY}T19:00:00.000Z`,
      timezone_offset: '-05:00',
      percent_recorded: null,
      zone_durations: {
        zone_zero_milli: 120_000,
        zone_one_milli: 60_000,
        zone_two_milli: 0,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const lowQuality = makeWhoopWorkout({
      id: 'w-low',
      start_time: `${FIXTURE_TODAY}T21:00:00.000Z`,
      timezone_offset: '-05:00',
      percent_recorded: 80,
      zone_durations: {
        zone_zero_milli: 1_800_000,
        zone_one_milli: 1_800_000,
        zone_two_milli: 1_800_000,
        zone_three_milli: 1_800_000,
        zone_four_milli: 1_800_000,
        zone_five_milli: 1_800_000,
      },
    });
    const otherDay = makeWhoopWorkout({
      id: 'w-other',
      start_time: '2026-12-29T17:00:00.000Z',
      timezone_offset: '-05:00',
      percent_recorded: 100,
      zone_durations: {
        zone_zero_milli: 3_600_000,
        zone_one_milli: 0,
        zone_two_milli: 0,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const data = makeOsPayload({
      allHistoryMetrics: [makeWhoopDay({ day_date: FIXTURE_TODAY })],
      whoopWorkouts: [quality, unknownQuality, lowQuality, otherDay],
    });
    const model = buildDayTelemetryModel(data, FIXTURE_TODAY);

    expect(model.whoop.dayZones).toEqual({
      z0: 12,
      z1: 6,
      z2: 4,
      z3: 3,
      z4: 2,
      z5: 1,
      total: 28,
    });
    expect(model.whoop.dayZones?.z0).toBe(12);
    expect(model.workouts.map((workout) => workout.id)).toEqual([
      'w-quality',
      'w-null-pct',
      'w-low',
    ]);
  });

  it('reads archive-day workouts for the selected date and still quality-filters zones', () => {
    const kept = makeWhoopWorkout({
      id: 'w-archive',
      start_time: `${FIXTURE_TODAY}T16:00:00.000Z`,
      timezone_offset: '-05:00',
      percent_recorded: 95,
      zone_durations: {
        zone_zero_milli: 180_000,
        zone_one_milli: 120_000,
        zone_two_milli: 60_000,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const dropped = makeWhoopWorkout({
      id: 'w-archive-low',
      start_time: `${FIXTURE_TODAY}T18:00:00.000Z`,
      timezone_offset: '-05:00',
      percent_recorded: 70,
      zone_durations: {
        zone_zero_milli: 600_000,
        zone_one_milli: 0,
        zone_two_milli: 0,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const metric = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      sleep_need_nap_min: -10,
    });
    const data = makeOsPayload({
      dayArchive: [
        makeArchiveDay({
          dayDate: FIXTURE_TODAY,
          whoop: metric,
          whoopWorkouts: [kept, dropped],
        }),
      ],
    });
    const model = buildDayTelemetryModel(data, FIXTURE_TODAY);
    expect(model.whoop.sleepNeedMin).toBe(computeTotalSleepNeedMin(metric));
    expect(model.whoop.dayZones).toEqual({
      z0: 3,
      z1: 2,
      z2: 1,
      z3: 0,
      z4: 0,
      z5: 0,
      total: 6,
    });
  });
});
