import { describe, expect, it } from 'vitest';
import {
  buildDayArchive,
  computeHabitAdherenceWindow,
  computePersonalInsights,
  shiftDayDate,
} from '@/lib/analytics/insights';
import {
  computeHrvCv,
  computeIllnessEarlyWarning,
  computeSleepTiming,
} from '@/lib/analytics/physiology';
import { calculatePlates } from '@/components/workout/PlateCalculatorPopover';
import type { BaselineMetric, PersonalBaselines } from '@/types/os';
import {
  FIXTURE_TODAY,
  FIXTURE_TZ,
  makeHabit,
  makeHabitLog,
  makeWhoopDay,
  makeWhoopWorkout,
} from './fixtures/os-payload';

function sampleStddev(values: number[]): number {
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function expectedCvPct(values: number[]): number {
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.round((sampleStddev(values) / avg) * 1000) / 10;
}

function hrvHistory(dayCount: number, latestDate: string, hrvForIndex: (index: number) => number) {
  return Array.from({ length: dayCount }, (_, index) =>
    makeWhoopDay({
      day_date: shiftDayDate(latestDate, -index),
      hrv_rmssd_milli: hrvForIndex(index),
    }),
  );
}

function sleepNight(wakeDate: string, startIso: string, endIso: string) {
  return makeWhoopDay({
    day_date: wakeDate,
    sleep_start: startIso,
    sleep_end: endIso,
    timezone_offset: '+00:00',
    sleep_duration_min: Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000),
  });
}

function baselineMetric(baseline30d: number, sampleDays: number): BaselineMetric {
  return {
    latest: baseline30d,
    baseline30d,
    delta: 0,
    sampleDays,
    state: sampleDays >= 14 ? 'ready' : sampleDays >= 7 ? 'provisional' : 'locked',
  };
}

function personalBaselines(sampleDays: number): PersonalBaselines {
  return {
    hrv: baselineMetric(60, sampleDays),
    rhr: baselineMetric(50, sampleDays),
    sleepMin: baselineMetric(450, sampleDays),
    respiratoryRate: baselineMetric(14, sampleDays),
    recovery: baselineMetric(70, sampleDays),
    strain: baselineMetric(10, sampleDays),
  };
}

function illnessHistory(options: {
  todayDate: string;
  priorDays: number;
  sickDates: string[];
}) {
  const rows = [];
  for (let i = options.priorDays; i >= 1; i -= 1) {
    const dayDate = shiftDayDate(options.todayDate, -i);
    rows.push(
      makeWhoopDay({
        day_date: dayDate,
        recovery_score: 72,
        hrv_rmssd_milli: 60,
        resting_heart_rate: 50,
        respiratory_rate: 14,
        skin_temp_celsius: 33.4,
      }),
    );
  }
  for (const dayDate of options.sickDates) {
    rows.push(
      makeWhoopDay({
        day_date: dayDate,
        recovery_score: 41,
        hrv_rmssd_milli: 48,
        resting_heart_rate: 55,
        respiratory_rate: 14.1,
        skin_temp_celsius: 33.4,
      }),
    );
  }
  if (!options.sickDates.includes(options.todayDate)) {
    rows.push(
      makeWhoopDay({
        day_date: options.todayDate,
        recovery_score: 70,
        hrv_rmssd_milli: 59,
        resting_heart_rate: 50,
        respiratory_rate: 14,
        skin_temp_celsius: 33.4,
      }),
    );
  }
  return rows;
}

function pairedTimingInsights(pairedDays: number) {
  const todayDate = FIXTURE_TODAY;
  const metrics = [];
  const workouts = [];
  for (let i = pairedDays; i >= 0; i -= 1) {
    const dayDate = shiftDayDate(todayDate, -i);
    metrics.push(
      makeWhoopDay({
        day_date: dayDate,
        recovery_score: 60 + (i % 5),
      }),
    );
  }
  for (let i = pairedDays; i >= 1; i -= 1) {
    const dayDate = shiftDayDate(todayDate, -i);
    workouts.push(
      makeWhoopWorkout({
        id: `morning-${dayDate}`,
        start_time: `${dayDate}T13:00:00.000Z`,
        time_of_day: 'morning',
        timezone_offset: '-05:00',
      }),
      makeWhoopWorkout({
        id: `evening-${dayDate}`,
        start_time: `${dayDate}T23:30:00.000Z`,
        time_of_day: 'evening',
        timezone_offset: '-05:00',
      }),
    );
  }

  return computePersonalInsights({
    range: 90,
    todayDate,
    timezone: FIXTURE_TZ,
    allMetrics: metrics,
    whoopWorkouts: workouts,
    dailyEntries: [],
    studySessions: [],
    hydrationLogs: [],
    goalMl: 3500,
  });
}

describe('computeHrvCv', () => {
  it('stays locked under 7 sample days, provisional from 7–13, and ready at 14+', () => {
    expect(computeHrvCv(hrvHistory(6, FIXTURE_TODAY, () => 55), FIXTURE_TODAY).state).toBe('locked');
    expect(computeHrvCv(hrvHistory(7, FIXTURE_TODAY, () => 55), FIXTURE_TODAY).state).toBe(
      'provisional',
    );
    expect(computeHrvCv(hrvHistory(13, FIXTURE_TODAY, () => 55), FIXTURE_TODAY).state).toBe(
      'provisional',
    );
    expect(computeHrvCv(hrvHistory(14, FIXTURE_TODAY, () => 55), FIXTURE_TODAY).state).toBe('ready');
  });

  it('computes 14-day CV% from unique valid RMSSD samples', () => {
    const values = [48, 50, 52, 54, 56, 58, 60, 49, 51, 53, 55, 57, 59, 61];
    const metrics = values.map((hrv, index) =>
      makeWhoopDay({
        day_date: shiftDayDate(FIXTURE_TODAY, -(values.length - 1 - index)),
        hrv_rmssd_milli: hrv,
      }),
    );
    const summary = computeHrvCv(metrics, FIXTURE_TODAY);
    expect(summary.sampleDays14d).toBe(14);
    expect(summary.cv14d).toBe(expectedCvPct(values));
    expect(summary.state).toBe('ready');
  });
});

describe('computeSleepTiming', () => {
  it('averages midnight-wrapping nights near 04:00 rather than noon', () => {
    const lateNight = sleepNight('2026-12-29', '2026-12-28T23:30:00.000Z', '2026-12-29T07:30:00.000Z');
    const afterMidnight = sleepNight(
      '2026-12-30',
      '2026-12-30T00:30:00.000Z',
      '2026-12-30T08:30:00.000Z',
    );
    const summary = computeSleepTiming([lateNight, afterMidnight]);

    expect(summary.avgMidpointMin).not.toBeNull();
    expect(summary.avgMidpointMin!).toBeGreaterThan(180);
    expect(summary.avgMidpointMin!).toBeLessThan(300);
    expect(Math.abs((summary.avgMidpointMin ?? 0) - 720)).toBeGreaterThan(300);
  });

  it('reports weekday vs weekend social jetlag in hours', () => {
    const weekday = sleepNight('2026-12-28', '2026-12-27T23:30:00.000Z', '2026-12-28T07:30:00.000Z');
    const weekend = sleepNight('2026-12-27', '2026-12-27T01:30:00.000Z', '2026-12-27T09:30:00.000Z');
    const summary = computeSleepTiming([weekday, weekend]);

    expect(summary.weekdayNights).toBe(1);
    expect(summary.weekendNights).toBe(1);
    expect(summary.weekdayMidpointMin).toBeGreaterThan(180);
    expect(summary.weekdayMidpointMin!).toBeLessThan(240);
    expect(summary.weekendMidpointMin).toBeGreaterThan(300);
    expect(summary.weekendMidpointMin!).toBeLessThan(360);
    expect(summary.socialJetlagHours).toBe(2);
  });

  it('keeps a 12h overnight midpoint near 04:00 rather than flipping by 12 hours', () => {
    const night = sleepNight('2026-12-29', '2026-12-28T22:00:00.000Z', '2026-12-29T10:00:00.000Z');
    const summary = computeSleepTiming([night]);

    expect(summary.sampleNights).toBe(1);
    expect(summary.avgMidpointMin).toBe(240);
    expect(summary.avgMidpointMin).not.toBe(945);
  });

  it('keeps a 12h30m overnight midpoint near 03:45 rather than 15:45', () => {
    const night = sleepNight('2026-12-29', '2026-12-28T21:30:00.000Z', '2026-12-29T10:00:00.000Z');
    const summary = computeSleepTiming([night]);

    expect(summary.sampleNights).toBe(1);
    expect(summary.avgMidpointMin).toBe(225);
    expect(summary.avgMidpointMin).not.toBe(945);
  });
});

describe('computeIllnessEarlyWarning', () => {
  it('stays silent on a single-night blip and respects baseline readiness', () => {
    const locked = computeIllnessEarlyWarning(
      illnessHistory({
        todayDate: FIXTURE_TODAY,
        priorDays: 10,
        sickDates: [shiftDayDate(FIXTURE_TODAY, -1), FIXTURE_TODAY],
      }),
      personalBaselines(6),
      FIXTURE_TODAY,
    );
    expect(locked.active).toBe(false);
    expect(locked.state).toBe('locked');

    const blip = computeIllnessEarlyWarning(
      illnessHistory({
        todayDate: FIXTURE_TODAY,
        priorDays: 14,
        sickDates: [FIXTURE_TODAY],
      }),
      personalBaselines(14),
      FIXTURE_TODAY,
    );
    expect(blip.active).toBe(false);
    expect(blip.consecutiveNights).toBeGreaterThanOrEqual(1);
  });

  it('fires only when 2+ of 4 rules persist across 2+ consecutive nights', () => {
    const warning = computeIllnessEarlyWarning(
      illnessHistory({
        todayDate: FIXTURE_TODAY,
        priorDays: 14,
        sickDates: [shiftDayDate(FIXTURE_TODAY, -1), FIXTURE_TODAY],
      }),
      personalBaselines(14),
      FIXTURE_TODAY,
    );

    expect(warning.active).toBe(true);
    expect(warning.consecutiveNights).toBeGreaterThanOrEqual(2);
    expect(warning.triggeredCount).toBeGreaterThanOrEqual(2);
    expect(warning.signals.map((signal) => signal.metric).sort()).toEqual(['hrv', 'rhr']);
    expect(warning.summary).toMatch(/consecutive nights/);
  });
});

describe('GROK-01 honesty gate', () => {
  it('keeps n=5 paired workout-timing days locked with no observed difference', () => {
    const insights = pairedTimingInsights(5);
    expect(insights.workoutTiming.state).toBe('locked');
    expect(insights.workoutTiming.bestBucket).toBeNull();
    expect(insights.workoutTiming.summary).not.toContain('Observed difference');
  });

  it('unlocks ready workout timing at n=14 paired days in two windows', () => {
    const insights = pairedTimingInsights(14);
    expect(insights.workoutTiming.state).toBe('ready');
    expect(insights.workoutTiming.bestBucket).not.toBeNull();
    expect(insights.workoutTiming.summary).toContain('Observed difference');
  });
});

describe('computeHabitAdherenceWindow', () => {
  it('excludes planned_rest and travel exempt logs from eligible', () => {
    const habit = makeHabit({ id: 'habit-walk', name: 'Walk' });
    const startDate = '2026-12-24';
    const endDate = '2026-12-30';
    const logs = [
      makeHabitLog({
        id: 'log-24',
        habit_id: habit.id,
        day_date: '2026-12-24',
        completed: true,
      }),
      makeHabitLog({
        id: 'log-25',
        habit_id: habit.id,
        day_date: '2026-12-25',
        completed: false,
        exempt_reason: 'planned_rest',
      }),
      makeHabitLog({
        id: 'log-26',
        habit_id: habit.id,
        day_date: '2026-12-26',
        completed: false,
        exempt_reason: 'travel',
      }),
      makeHabitLog({
        id: 'log-27',
        habit_id: habit.id,
        day_date: '2026-12-27',
        completed: true,
      }),
    ];

    const window = computeHabitAdherenceWindow({
      habits: [habit],
      habitLogs: logs,
      startDate,
      endDate,
      timezone: FIXTURE_TZ,
    });

    expect(window.eligible).toBe(5);
    expect(window.completed).toBe(2);
    expect(window.rate).toBe(0.4);
  });

  it('keeps [travelFrom, travelUntil] exemptions after travel ends without wiping earlier days', () => {
    const habit = makeHabit({ id: 'habit-walk', name: 'Walk' });
    const startDate = '2026-12-20';
    const todayDate = '2026-12-30';
    const travelFrom = '2026-12-24';
    const travelUntil = '2026-12-27';
    const logs = [
      makeHabitLog({
        id: 'log-22',
        habit_id: habit.id,
        day_date: '2026-12-22',
        completed: true,
      }),
      makeHabitLog({
        id: 'log-29',
        habit_id: habit.id,
        day_date: '2026-12-29',
        completed: true,
      }),
    ];

    const afterTravel = computeHabitAdherenceWindow({
      habits: [habit],
      habitLogs: logs,
      startDate,
      endDate: todayDate,
      timezone: FIXTURE_TZ,
      travelFrom,
      travelUntil,
    });

    // Eligible: 20–23 before the trip and 28–30 after it. Trip days 24–27 stay exempt
    // even though travelUntil is already before today.
    expect(afterTravel.eligible).toBe(7);
    expect(afterTravel.completed).toBe(2);
    expect(afterTravel.rate).toBe(0.29);

    const duringTravel = computeHabitAdherenceWindow({
      habits: [habit],
      habitLogs: logs,
      startDate,
      endDate: todayDate,
      timezone: FIXTURE_TZ,
      travelFrom: '2026-12-28',
      travelUntil: '2026-12-31',
    });

    // Active travel must not exempt 20–27, which sit before travelFrom.
    expect(duringTravel.eligible).toBe(8);
    expect(duringTravel.completed).toBe(1);
    expect(duringTravel.rate).toBe(0.13);
  });
});

describe('buildDayArchive', () => {
  it('excludes planned_rest logs from heatmap protocol counts and completion rate', () => {
    const archive = buildDayArchive({
      todayDate: FIXTURE_TODAY,
      historyMetrics: [],
      whoopWorkouts: [],
      workoutSessions: [],
      hydrationByDay: {},
      dailyEntries: [],
      studySessions: [],
      habitLogs: [
        makeHabitLog({
          id: 'log-done',
          habit_id: 'habit-walk',
          day_date: FIXTURE_TODAY,
          completed: true,
        }),
        makeHabitLog({
          id: 'log-rest',
          habit_id: 'habit-lift',
          day_date: FIXTURE_TODAY,
          completed: false,
          exempt_reason: 'planned_rest',
        }),
      ],
    });

    const today = archive.find((day) => day.dayDate === FIXTURE_TODAY);
    expect(today?.habitLoggedCount).toBe(1);
    expect(today?.habitCompletedCount).toBe(1);
    expect(today?.habitCompletionRate).toBe(1);
  });
});

describe('calculatePlates', () => {
  it('breaks 225 lb on a 45 lb bar into 2×45 per side', () => {
    const breakdown = calculatePlates(225, 45, 'total');
    expect(breakdown.perSide).toEqual([{ weight: 45, count: 2 }]);
    expect(breakdown.exactTotalLb).toBe(225);
    expect(breakdown.remainderLb).toBe(0);
  });

  it('loads a 35 lb dip-belt added stack and a per-hand dumbbell', () => {
    const added = calculatePlates(35, 0, 'added');
    expect(added.perSide).toEqual([{ weight: 35, count: 1 }]);
    expect(added.exactTotalLb).toBe(35);

    const perHand = calculatePlates(50, 0, 'per_hand');
    expect(perHand.perSide).toEqual([
      { weight: 45, count: 1 },
      { weight: 5, count: 1 },
    ]);
    expect(perHand.exactTotalLb).toBe(50);

    const handled = calculatePlates(55, 5, 'per_hand');
    expect(handled.perSide).toEqual([{ weight: 25, count: 1 }]);
    expect(handled.exactTotalLb).toBe(55);
  });
});
