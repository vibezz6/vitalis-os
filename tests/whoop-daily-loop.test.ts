import { describe, expect, it } from 'vitest';
import { resolveCurrentVitals, shiftDayDate } from '@/lib/analytics/insights';
import {
  computeBedtimeGuidance,
  computeHrPctOfMax,
  computeStrainBudget,
  computeTotalSleepNeedMin,
  computeWeeklyHrZones,
  extractRawZoneMinutes,
} from '@/lib/analytics/physiology';
import { DesktopQuickActionSchema } from '@/lib/desktop/schemas';
import { zonedLocalToUtc } from '@/lib/desktop/status';
import type { CurrentVitals, WhoopDailyMetric } from '@/types/os';
import { FIXTURE_TODAY, makeWhoopDay, makeWhoopWorkout } from './fixtures/os-payload';

const SAMPLE_UUID = '11111111-1111-4111-8111-111111111111';
const TZ_OFFSET = '+00:00';

function vitalsFrom(metrics: WhoopDailyMetric[], todayDate: string): CurrentVitals {
  return resolveCurrentVitals(metrics, todayDate);
}

function greenStrainDays(params: {
  count: number;
  todayDate: string;
  strain?: number | ((index: number) => number);
  recovery?: number;
  nextRecovery?: number | ((index: number) => number);
  openIndex?: number;
}): WhoopDailyMetric[] {
  const recovery = params.recovery ?? 72;
  const rows: WhoopDailyMetric[] = [];
  for (let i = params.count; i >= 0; i -= 1) {
    const dayDate = shiftDayDate(params.todayDate, -i);
    const historyIndex = params.count - i;
    const isHistory = i >= 1;
    const strain = isHistory
      ? typeof params.strain === 'function'
        ? params.strain(historyIndex)
        : (params.strain ?? 12)
      : 8.1;
    rows.push(
      makeWhoopDay({
        day_date: dayDate,
        recovery_score: recovery,
        strain,
        cycle_start: `${dayDate}T04:00:00.000Z`,
        cycle_end:
          isHistory && params.openIndex === historyIndex
            ? null
            : `${dayDate}T22:00:00.000Z`,
      }),
    );
  }
  if (params.nextRecovery != null) {
    for (let i = params.count; i >= 1; i -= 1) {
      const historyIndex = params.count - i;
      const nextRecovery =
        typeof params.nextRecovery === 'function'
          ? params.nextRecovery(historyIndex)
          : params.nextRecovery;
      const nextDate = shiftDayDate(params.todayDate, -(i - 1));
      const nextRow = rows.find((row) => row.day_date === nextDate);
      if (nextRow) nextRow.recovery_score = nextRecovery;
    }
  }
  return rows.sort((a, b) => b.day_date.localeCompare(a.day_date));
}

function scoredNight(
  dayDate: string,
  wakeHour: number,
  wakeMinute: number,
  efficiency: number,
  overrides: Partial<WhoopDailyMetric> = {},
): WhoopDailyMetric {
  const hh = String(wakeHour).padStart(2, '0');
  const mm = String(wakeMinute).padStart(2, '0');
  return makeWhoopDay({
    day_date: dayDate,
    timezone_offset: TZ_OFFSET,
    sleep_end: `${dayDate}T${hh}:${mm}:00.000Z`,
    sleep_efficiency: efficiency,
    ...overrides,
  });
}

function nightsEnding(
  count: number,
  todayDate: string,
  wakeHour: number,
  wakeMinute: number,
  efficiency: number,
  overrides: Partial<WhoopDailyMetric> = {},
): WhoopDailyMetric[] {
  return Array.from({ length: count }, (_, index) =>
    scoredNight(
      shiftDayDate(todayDate, -(count - 1 - index)),
      wakeHour,
      wakeMinute,
      efficiency,
      overrides,
    ),
  );
}

describe('computeTotalSleepNeedMin', () => {
  it('sums baseline, debt, strain need, and signed nap need', () => {
    expect(
      computeTotalSleepNeedMin({
        sleep_need_baseline_min: 460,
        sleep_debt_min: 18,
        sleep_need_strain_min: 12,
        sleep_need_nap_min: -20,
      }),
    ).toBe(470);
    expect(
      computeTotalSleepNeedMin({
        sleep_need_baseline_min: 460,
        sleep_debt_min: 18,
        sleep_need_strain_min: 12,
        sleep_need_nap_min: 15,
      }),
    ).toBe(505);
    expect(
      computeTotalSleepNeedMin({
        sleep_need_baseline_min: '460',
        sleep_debt_min: '18',
        sleep_need_strain_min: '12',
        sleep_need_nap_min: 0,
      }),
    ).toBe(490);
  });

  it('treats a null nap term as omitted and never invents need without baseline', () => {
    expect(
      computeTotalSleepNeedMin({
        sleep_need_baseline_min: 460,
        sleep_debt_min: 18,
        sleep_need_strain_min: 12,
        sleep_need_nap_min: null,
      }),
    ).toBe(490);
    expect(
      computeTotalSleepNeedMin({
        sleep_need_baseline_min: null,
        sleep_debt_min: 18,
        sleep_need_strain_min: 12,
        sleep_need_nap_min: -20,
      }),
    ).toBeNull();
    expect(computeTotalSleepNeedMin(null)).toBeNull();
  });
});

describe('computeStrainBudget', () => {
  it('locks below 7 matching completed days', () => {
    const metrics = greenStrainDays({ count: 6, todayDate: FIXTURE_TODAY });
    const summary = computeStrainBudget(metrics, vitalsFrom(metrics, FIXTURE_TODAY), FIXTURE_TODAY);
    expect(summary.state).toBe('locked');
    expect(summary.sampleDays).toBe(6);
    expect(summary.target).toBeNull();
    expect(summary.remaining).toBeNull();
    expect(summary.copy).toBeNull();
    expect(summary.zone).toBe('green');
  });

  it('is provisional from 7–13 days and ready at 14', () => {
    const provisionalMetrics = greenStrainDays({ count: 7, todayDate: FIXTURE_TODAY, strain: 11.4 });
    const provisional = computeStrainBudget(
      provisionalMetrics,
      vitalsFrom(provisionalMetrics, FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(provisional.state).toBe('provisional');
    expect(provisional.sampleDays).toBe(7);
    expect(provisional.target).toBe(11.4);
    expect(provisional.copy).toContain('green');
    expect(provisional.copy).toContain('n=7');

    const readyMetrics = greenStrainDays({ count: 14, todayDate: FIXTURE_TODAY, strain: 12.2 });
    const ready = computeStrainBudget(
      readyMetrics,
      vitalsFrom(readyMetrics, FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(ready.state).toBe('ready');
    expect(ready.sampleDays).toBe(14);
    expect(ready.target).toBe(12.2);
  });

  it('excludes open cycles and days outside today recovery zone', () => {
    const metrics = greenStrainDays({
      count: 7,
      todayDate: FIXTURE_TODAY,
      strain: 12,
      openIndex: 0,
    });
    const summary = computeStrainBudget(metrics, vitalsFrom(metrics, FIXTURE_TODAY), FIXTURE_TODAY);
    expect(summary.sampleDays).toBe(6);
    expect(summary.state).toBe('locked');

    const mixed = greenStrainDays({ count: 7, todayDate: FIXTURE_TODAY, strain: 12 });
    const amberDay = mixed.find((row) => row.day_date === shiftDayDate(FIXTURE_TODAY, -3));
    if (amberDay) amberDay.recovery_score = 50;
    const mixedSummary = computeStrainBudget(
      mixed,
      vitalsFrom(mixed, FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(mixedSummary.sampleDays).toBe(6);
    expect(mixedSummary.state).toBe('locked');
  });

  it('uses the stable subset when at least 7 days kept next-day recovery within 5 pts', () => {
    const metrics = greenStrainDays({
      count: 8,
      todayDate: FIXTURE_TODAY,
      recovery: 90,
      strain: (index) => (index === 0 ? 18 : 11),
      nextRecovery: (index) => (index === 0 ? 80 : 90),
    });
    const summary = computeStrainBudget(metrics, vitalsFrom(metrics, FIXTURE_TODAY), FIXTURE_TODAY);
    expect(summary.sampleDays).toBe(8);
    expect(summary.stableDays).toBe(7);
    expect(summary.target).toBe(11);
    expect(summary.copy).toBe(
      'On prior green days, median strain was 11.0 when next-day recovery stayed within 5 pts (n=7).',
    );
  });

  it('uses honest copy when falling back to all zone history', () => {
    const metrics: WhoopDailyMetric[] = [];
    for (let i = 8; i >= 0; i -= 1) {
      const dayDate = shiftDayDate(FIXTURE_TODAY, -i);
      metrics.push(
        makeWhoopDay({
          day_date: dayDate,
          recovery_score: i === 0 ? 80 : i % 2 === 0 ? 90 : 80,
          strain: i === 0 ? 8.1 : 10 + i,
          cycle_start: `${dayDate}T04:00:00.000Z`,
          cycle_end: `${dayDate}T22:00:00.000Z`,
        }),
      );
    }
    const summary = computeStrainBudget(metrics, vitalsFrom(metrics, FIXTURE_TODAY), FIXTURE_TODAY);
    expect(summary.sampleDays).toBe(8);
    expect(summary.stableDays).toBe(4);
    expect(summary.stableDays).toBeLessThan(7);
    expect(summary.state).toBe('provisional');
    expect(summary.target).not.toBeNull();
    expect(summary.copy).toBe(
      `On prior green days, median strain was ${summary.target?.toFixed(1)} (n=8).`,
    );
    expect(summary.copy).not.toContain('when next-day recovery stayed within 5 pts');
  });

  it('clamps the personal target into [4.0, 20.0]', () => {
    const low = greenStrainDays({ count: 7, todayDate: FIXTURE_TODAY, strain: 2.5 });
    expect(
      computeStrainBudget(low, vitalsFrom(low, FIXTURE_TODAY), FIXTURE_TODAY).target,
    ).toBe(4);

    const high = greenStrainDays({ count: 7, todayDate: FIXTURE_TODAY, strain: 21 });
    expect(
      computeStrainBudget(high, vitalsFrom(high, FIXTURE_TODAY), FIXTURE_TODAY).target,
    ).toBe(20);
  });

  it('uses live pending-cycle strain for the remaining budget', () => {
    const scoredThroughYesterday = greenStrainDays({
      count: 8,
      todayDate: FIXTURE_TODAY,
      strain: 12,
    }).filter((row) => row.day_date !== FIXTURE_TODAY);
    const pending = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      recovery_score: null,
      sleep_duration_min: null,
      strain: 8.1,
      cycle_start: `${FIXTURE_TODAY}T04:00:00.000Z`,
      cycle_end: null,
    });
    const liveMetrics = [pending, ...scoredThroughYesterday];
    const currentVitals = vitalsFrom(liveMetrics, FIXTURE_TODAY);
    expect(currentVitals.pendingCycle?.day_date).toBe(FIXTURE_TODAY);
    expect(currentVitals.primary?.day_date).toBe(shiftDayDate(FIXTURE_TODAY, -1));
    const summary = computeStrainBudget(liveMetrics, currentVitals, FIXTURE_TODAY);
    expect(summary.liveStrain).toBe(8.1);
    expect(summary.target).toBe(12);
    expect(summary.remaining).toBe(3.9);
  });
});

describe('computeBedtimeGuidance', () => {
  it('locks below 7 scored nights and unlocks provisional/ready after that', () => {
    const lockedNights = nightsEnding(6, FIXTURE_TODAY, 7, 0, 92);
    const locked = computeBedtimeGuidance(lockedNights, lockedNights[5], FIXTURE_TODAY);
    expect(locked.state).toBe('locked');
    expect(locked.sampleNights).toBe(6);

    const provisionalNights = nightsEnding(7, FIXTURE_TODAY, 7, 0, 92);
    const provisional = computeBedtimeGuidance(
      provisionalNights,
      provisionalNights[6],
      FIXTURE_TODAY,
    );
    expect(provisional.state).toBe('provisional');
    expect(provisional.sampleNights).toBe(7);

    const readyNights = nightsEnding(14, FIXTURE_TODAY, 7, 0, 92);
    const ready = computeBedtimeGuidance(readyNights, readyNights[13], FIXTURE_TODAY);
    expect(ready.state).toBe('ready');
    expect(ready.sampleNights).toBe(14);
  });

  it('clamps median efficiency into [0.70, 0.99]', () => {
    const low = nightsEnding(7, FIXTURE_TODAY, 7, 0, 50);
    expect(computeBedtimeGuidance(low, low[6], FIXTURE_TODAY).medianEfficiency).toBe(0.7);

    const high = nightsEnding(7, FIXTURE_TODAY, 7, 0, 100);
    expect(computeBedtimeGuidance(high, high[6], FIXTURE_TODAY).medianEfficiency).toBe(0.99);
  });

  it('uses a circular mean for wake time across midnight', () => {
    const nights = [
      scoredNight(shiftDayDate(FIXTURE_TODAY, -6), 23, 30, 92),
      scoredNight(shiftDayDate(FIXTURE_TODAY, -5), 0, 30, 92),
      scoredNight(shiftDayDate(FIXTURE_TODAY, -4), 23, 30, 92),
      scoredNight(shiftDayDate(FIXTURE_TODAY, -3), 0, 30, 92),
      scoredNight(shiftDayDate(FIXTURE_TODAY, -2), 23, 30, 92),
      scoredNight(shiftDayDate(FIXTURE_TODAY, -1), 0, 30, 92),
      scoredNight(FIXTURE_TODAY, 23, 30, 92),
    ];
    const summary = computeBedtimeGuidance(nights, nights[6], FIXTURE_TODAY);
    expect(summary.avgWakeMin).not.toBeNull();
    const wake = summary.avgWakeMin ?? 0;
    const distToMidnight = Math.min(wake, 1440 - wake);
    expect(distToMidnight).toBeLessThan(20);
    expect(Math.abs(wake - 12 * 60)).toBeGreaterThan(180);
  });

  it('places wind-down 45 minutes before bedtime', () => {
    const nights = nightsEnding(7, FIXTURE_TODAY, 7, 0, 92);
    const primary = nights[6]!;
    const summary = computeBedtimeGuidance(nights, primary, FIXTURE_TODAY);
    expect(summary.bedMin).not.toBeNull();
    expect(summary.windDownMin).toBe(((summary.bedMin ?? 0) - 45 + 1440) % 1440);

    const need = computeTotalSleepNeedMin(primary);
    const eff = summary.medianEfficiency ?? 0.92;
    const inBed = Math.round((need ?? 0) / eff);
    expect(summary.inBedNeedMin).toBe(inBed);
    expect(summary.bedMin).toBe(Math.round((((summary.avgWakeMin ?? 0) - inBed) % 1440 + 1440) % 1440));
  });

  it('plans sleep-debt payoff from the latest night only', () => {
    const nights = nightsEnding(7, FIXTURE_TODAY, 7, 0, 92, { sleep_debt_min: 40 });
    const inside = computeBedtimeGuidance(
      nights,
      { ...nights[6]!, sleep_debt_min: 12 },
      FIXTURE_TODAY,
    );
    expect(inside.payoff).toEqual({
      debtMin: 12,
      extraPerNight: 0,
      nights: 0,
      payoffBedMin: inside.bedMin,
      copy: 'Debt inside 15 min',
    });

    const latest = { ...nights[6]!, sleep_debt_min: 40 };
    const payoff = computeBedtimeGuidance(nights, latest, FIXTURE_TODAY);
    expect(payoff.payoff?.debtMin).toBe(40);
    expect(payoff.payoff?.extraPerNight).toBe(14);
    expect(payoff.payoff?.nights).toBe(3);
    expect(payoff.payoff?.copy).toBe('Latest debt 40 min · 14 extra min/night over 3 nights');
    expect(payoff.payoff?.payoffBedMin).not.toBe(payoff.bedMin);

    const none = computeBedtimeGuidance(
      nights,
      { ...nights[6]!, sleep_debt_min: null },
      FIXTURE_TODAY,
    );
    expect(none.payoff).toBeNull();
  });

  it('keeps a post-midnight bedtime on the morning clock so status can roll it forward', () => {
    const nights = nightsEnding(7, FIXTURE_TODAY, 6, 0, 92, {
      sleep_need_baseline_min: 200,
      sleep_debt_min: 0,
      sleep_need_strain_min: 0,
      sleep_need_nap_min: 0,
    });
    const summary = computeBedtimeGuidance(nights, nights[6], FIXTURE_TODAY);
    expect(summary.avgWakeMin).toBe(360);
    expect(summary.bedMin).not.toBeNull();
    expect(summary.bedMin ?? 999).toBeLessThan(360);

    const bedMin = summary.bedMin ?? 0;
    const projectedDay = bedMin < 360 ? shiftDayDate(FIXTURE_TODAY, 1) : FIXTURE_TODAY;
    const projected = zonedLocalToUtc(
      projectedDay,
      Math.floor(bedMin / 60),
      bedMin % 60,
      'UTC',
    ).toISOString();
    const sameMorning = zonedLocalToUtc(
      FIXTURE_TODAY,
      Math.floor(bedMin / 60),
      bedMin % 60,
      'UTC',
    ).toISOString();
    expect(projectedDay).toBe(shiftDayDate(FIXTURE_TODAY, 1));
    expect(projected > sameMorning).toBe(true);
  });
});

describe('computeWeeklyHrZones', () => {
  it('keeps Z0 separate from Z1', () => {
    const zones = extractRawZoneMinutes({
      zone_zero_milli: 600_000,
      zone_one_milli: 300_000,
      zone_two_milli: 120_000,
      zone_three_milli: 60_000,
      zone_four_milli: 0,
      zone_five_milli: 0,
    });
    expect(zones).toEqual({ z0: 10, z1: 5, z2: 2, z3: 1, z4: 0, z5: 0, total: 18 });
    expect(extractRawZoneMinutes(null)).toBeNull();
  });

  it('drops workouts below 90% recorded and keeps null percent_recorded', () => {
    const weekWorkout = makeWhoopWorkout({
      id: 'w-week',
      start_time: '2026-12-29T17:00:00.000Z',
      timezone_offset: '-05:00',
      percent_recorded: 100,
      zone_durations: {
        zone_zero_milli: 600_000,
        zone_one_milli: 600_000,
        zone_two_milli: 600_000,
        zone_three_milli: 600_000,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const lowQuality = makeWhoopWorkout({
      id: 'w-low',
      start_time: '2026-12-30T17:00:00.000Z',
      timezone_offset: '-05:00',
      percent_recorded: 80,
      zone_durations: {
        zone_zero_milli: 1_800_000,
        zone_one_milli: 0,
        zone_two_milli: 0,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const unknownQuality = makeWhoopWorkout({
      id: 'w-null',
      start_time: '2026-12-28T17:00:00.000Z',
      timezone_offset: '-05:00',
      percent_recorded: null,
      zone_durations: {
        zone_zero_milli: 300_000,
        zone_one_milli: 300_000,
        zone_two_milli: 0,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const summary = computeWeeklyHrZones([weekWorkout, lowQuality, unknownQuality], FIXTURE_TODAY);
    expect(summary.workoutCount).toBe(2);
    expect(summary.weekZones.z0).toBe(15);
    expect(summary.weekZones.z1).toBe(15);
    expect(summary.weekZones.total).toBe(50);
    expect(summary.aerobicMin).toBe(50);
    expect(summary.anaerobicMin).toBe(0);
    expect(summary.locked).toBe(false);
  });

  it('locks the week when recorded zone minutes are under 30', () => {
    const short = makeWhoopWorkout({
      id: 'w-short',
      start_time: '2026-12-30T17:00:00.000Z',
      timezone_offset: '-05:00',
      percent_recorded: 95,
      zone_durations: {
        zone_zero_milli: 300_000,
        zone_one_milli: 300_000,
        zone_two_milli: 0,
        zone_three_milli: 0,
        zone_four_milli: 0,
        zone_five_milli: 0,
      },
    });
    const summary = computeWeeklyHrZones([short], FIXTURE_TODAY);
    expect(summary.weekZones.total).toBe(10);
    expect(summary.locked).toBe(true);
  });
});

describe('computeHrPctOfMax', () => {
  it('returns a rounded percent when both heart rates are positive', () => {
    expect(computeHrPctOfMax(164, 188)).toBe(87);
    expect(computeHrPctOfMax('170', '200')).toBe(85);
  });

  it('returns null when max HR or session HR is missing', () => {
    expect(computeHrPctOfMax(164, null)).toBeNull();
    expect(computeHrPctOfMax(null, 188)).toBeNull();
    expect(computeHrPctOfMax(164, 0)).toBeNull();
    expect(computeHrPctOfMax(-10, 188)).toBeNull();
  });
});

describe('DesktopQuickActionSchema', () => {
  it('validates complete_task and defaults done to true', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'complete_task',
      taskId: SAMPLE_UUID,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.action === 'complete_task') {
      expect(parsed.data.taskId).toBe(SAMPLE_UUID);
      expect(parsed.data.done).toBe(true);
    }

    const undone = DesktopQuickActionSchema.safeParse({
      action: 'complete_task',
      taskId: SAMPLE_UUID,
      done: false,
    });
    expect(undone.success).toBe(true);
    if (undone.success && undone.data.action === 'complete_task') {
      expect(undone.data.done).toBe(false);
    }

    expect(
      DesktopQuickActionSchema.safeParse({ action: 'complete_task', taskId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('accepts focus_start with a taskId', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'focus_start',
      subject: 'Ship Wave 19',
      kind: 'deep_work',
      mode: 'pomodoro',
      plannedMin: 25,
      taskId: SAMPLE_UUID,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.action === 'focus_start') {
      expect(parsed.data.taskId).toBe(SAMPLE_UUID);
      expect(parsed.data.plannedMin).toBe(25);
    }
  });
});
