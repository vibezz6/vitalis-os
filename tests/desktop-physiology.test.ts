import { describe, expect, it } from 'vitest';
import {
  computeDesktopPhysiology,
  computePearsonR,
  DESKTOP_CORRELATION_PROVISIONAL_N,
  DESKTOP_CORRELATION_READY_N,
  rollupDesktopDays,
} from '@/lib/analytics/desktop-physiology';
import { shiftDayDate } from '@/lib/analytics/insights';
import type { DesktopActivityBlock, DesktopActivityCategory, WhoopDailyMetric } from '@/types/os';
import { FIXTURE_TODAY, FIXTURE_TZ, FIXTURE_USER_ID, makeWhoopDay } from './fixtures/os-payload';

const CONNECT_SUMMARY =
  'Connect MalexOS Desktop in Settings to unlock Mac × WHOOP correlations';

function nyIso(dayDate: string, hour: number, minute: number): string {
  const utcHour = hour + 5;
  const dayOffset = utcHour >= 24 ? 1 : 0;
  const wrappedHour = utcHour % 24;
  const utcDate = shiftDayDate(dayDate, dayOffset);
  const hh = String(wrappedHour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return `${utcDate}T${hh}:${mm}:00.000Z`;
}

function makeBlock(
  overrides: Partial<DesktopActivityBlock> &
    Pick<DesktopActivityBlock, 'id' | 'day_date' | 'started_at'>,
): DesktopActivityBlock {
  const startedMs = Date.parse(overrides.started_at);
  const durationSec = overrides.duration_sec ?? 300;
  return {
    user_id: FIXTURE_USER_ID,
    device_id: null,
    ended_at: new Date(startedMs + durationSec * 1000).toISOString(),
    duration_sec: durationSec,
    category: 'deep_work',
    app_name: 'Cursor',
    domain: null,
    context_switches: 1,
    is_late_night: false,
    created_at: overrides.started_at,
    updated_at: overrides.started_at,
    ...overrides,
  };
}

function daytimeBlock(dayDate: string, index: number, category: DesktopActivityCategory = 'deep_work') {
  return makeBlock({
    id: `day-${dayDate}-${index}`,
    day_date: dayDate,
    started_at: nyIso(dayDate, 10, index * 5),
    category,
    app_name: 'Cursor',
  });
}

describe('computeDesktopPhysiology empty telemetry', () => {
  it('locks both correlations and uses the Settings connect sentence', () => {
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks: [],
      metrics: [],
    });

    expect(result.hasTelemetry).toBe(false);
    expect(result.today).toBeNull();
    expect(result.last7).toEqual([]);
    expect(result.last14).toEqual([]);
    expect(result.recoveryFocus.state).toBe('locked');
    expect(result.lateNightSleep.state).toBe('locked');
    expect(result.recoveryFocus.summary).toBe(CONNECT_SUMMARY);
    expect(result.lateNightSleep.summary).toBe(CONNECT_SUMMARY);
  });
});

describe('rollupDesktopDays', () => {
  it('sums three 5-minute Cursor deep-work blocks and excludes private apps from topApps', () => {
    const dayDate = '2026-12-20';
    const blocks = [
      makeBlock({
        id: 'c1',
        day_date: dayDate,
        started_at: nyIso(dayDate, 9, 0),
        app_name: 'Cursor',
        category: 'deep_work',
      }),
      makeBlock({
        id: 'c2',
        day_date: dayDate,
        started_at: nyIso(dayDate, 9, 5),
        app_name: 'Cursor',
        category: 'deep_work',
      }),
      makeBlock({
        id: 'c3',
        day_date: dayDate,
        started_at: nyIso(dayDate, 9, 10),
        app_name: 'Cursor',
        category: 'deep_work',
      }),
      makeBlock({
        id: 'p1',
        day_date: dayDate,
        started_at: nyIso(dayDate, 11, 0),
        app_name: '1Password',
        category: 'private',
        duration_sec: 300,
      }),
    ];

    const rollups = rollupDesktopDays(blocks, [], FIXTURE_TZ);
    expect(rollups).toHaveLength(1);
    expect(rollups[0]?.dayDate).toBe(dayDate);
    expect(rollups[0]?.deepWorkMin).toBe(15);
    expect(rollups[0]?.privateMin).toBe(5);
    expect(rollups[0]?.topApps[0]?.appName).toBe('Cursor');
    expect(rollups[0]?.topApps.some((app) => app.appName === '1Password')).toBe(false);
    expect(rollups.map((row) => row.dayDate)).toEqual(
      [...rollups.map((row) => row.dayDate)].sort((a, b) => a.localeCompare(b)),
    );
  });

  it('omits unsynced dates instead of inventing zero rollups', () => {
    const blocks = [daytimeBlock('2026-12-20', 0)];
    const rollups = rollupDesktopDays(blocks, [], FIXTURE_TZ);
    expect(rollups.map((row) => row.dayDate)).toEqual(['2026-12-20']);
  });

  it('attributes 22:30 on D and 00:30 on D+1 to night D without double counting', () => {
    const nightDate = '2026-12-20';
    const nextDate = '2026-12-21';
    const lateEvening = makeBlock({
      id: 'late-2230',
      day_date: nightDate,
      started_at: nyIso(nightDate, 22, 30),
      category: 'shallow',
      app_name: 'Safari',
      is_late_night: true,
    });
    const afterMidnight = makeBlock({
      id: 'late-0030',
      day_date: nextDate,
      started_at: nyIso(nextDate, 0, 30),
      category: 'distraction',
      app_name: 'Safari',
      is_late_night: true,
    });
    const metrics = [
      makeWhoopDay({
        day_date: nextDate,
        sleep_start: nyIso(nightDate, 23, 30),
        sleep_end: nyIso(nextDate, 7, 0),
      }),
    ];

    const rollups = rollupDesktopDays([lateEvening, afterMidnight], metrics, FIXTURE_TZ);
    const nightRollup = rollups.find((row) => row.dayDate === nightDate);
    const nextRollup = rollups.find((row) => row.dayDate === nextDate);

    expect(nightRollup?.lateNightScreenMin).toBe(10);
    expect(nextRollup?.lateNightScreenMin).toBe(0);
  });
});

describe('computePearsonR', () => {
  it('returns null below the provisional sample gate or with zero variance', () => {
    expect(DESKTOP_CORRELATION_PROVISIONAL_N).toBe(7);
    expect(DESKTOP_CORRELATION_READY_N).toBe(14);
    expect(computePearsonR([1, 2, 3, 4, 5, 6], [2, 3, 4, 5, 6, 7])).toBeNull();
    expect(computePearsonR([1, 2, 3, 4, 5, 6, 7], [4, 4, 4, 4, 4, 4, 4])).toBeNull();
  });

  it('returns Pearson r rounded to 2 decimals', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7];
    const ys = [2, 4, 6, 8, 10, 12, 14];
    expect(computePearsonR(xs, ys)).toBe(1);
  });
});

function recoveryHistory(greenDays: number, amberDays: number) {
  const blocks: DesktopActivityBlock[] = [];
  const metrics: WhoopDailyMetric[] = [];
  let offset = 0;
  for (let i = 0; i < greenDays; i += 1) {
    const dayDate = shiftDayDate(FIXTURE_TODAY, -offset);
    offset += 1;
    blocks.push(daytimeBlock(dayDate, 0), daytimeBlock(dayDate, 1), daytimeBlock(dayDate, 2));
    metrics.push(makeWhoopDay({ day_date: dayDate, recovery_score: 80 }));
  }
  for (let i = 0; i < amberDays; i += 1) {
    const dayDate = shiftDayDate(FIXTURE_TODAY, -offset);
    offset += 1;
    blocks.push(daytimeBlock(dayDate, 0));
    metrics.push(makeWhoopDay({ day_date: dayDate, recovery_score: 50 }));
  }
  return { blocks, metrics };
}

describe('recovery × focus gates', () => {
  it('stays locked at 6+6 Mac days and never says Observed difference', () => {
    const { blocks, metrics } = recoveryHistory(6, 6);
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.hasTelemetry).toBe(true);
    expect(result.recoveryFocus.state).toBe('locked');
    expect(result.recoveryFocus.summary).not.toContain('Observed difference');
    expect(result.recoveryFocus.summary).toContain('Need 7+');
  });

  it('is provisional at 7+7 with Early signal copy', () => {
    const { blocks, metrics } = recoveryHistory(7, 7);
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.recoveryFocus.state).toBe('provisional');
    expect(result.recoveryFocus.summary).toContain('Early signal');
    expect(result.recoveryFocus.summary).not.toContain('Observed difference');
    expect(result.recoveryFocus.summary.toLowerCase()).not.toContain('causes');
  });

  it('is ready at 14+14 with Observed difference copy', () => {
    const { blocks, metrics } = recoveryHistory(14, 14);
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.recoveryFocus.state).toBe('ready');
    expect(result.recoveryFocus.summary).toContain('Observed difference');
    expect(result.recoveryFocus.summary.toLowerCase()).not.toContain('causes');
    const green = result.recoveryFocus.zones.find((row) => row.zone === 'green');
    const amber = result.recoveryFocus.zones.find((row) => row.zone === 'amber');
    expect(green?.days).toBe(14);
    expect(amber?.days).toBe(14);
    expect(green?.avgDeepWorkMin).toBe(15);
    expect(amber?.avgDeepWorkMin).toBe(5);
  });
});

function lateNightHistory(options: {
  highDays: number;
  lowDays: number;
  constantHrv?: boolean;
}) {
  const blocks: DesktopActivityBlock[] = [];
  const metrics: WhoopDailyMetric[] = [];
  let nightOffset = 1;
  const addNight = (high: boolean, index: number) => {
    const nightDate = shiftDayDate(FIXTURE_TODAY, -nightOffset);
    const wakeDate = shiftDayDate(nightDate, 1);
    nightOffset += 1;
    blocks.push(daytimeBlock(nightDate, 0));
    const lateCount = high ? 6 : 2;
    for (let i = 0; i < lateCount; i += 1) {
      blocks.push(
        makeBlock({
          id: `ln-${nightDate}-${i}`,
          day_date: nightDate,
          started_at: nyIso(nightDate, 22, i * 5),
          category: 'shallow',
          app_name: 'Safari',
          is_late_night: true,
        }),
      );
    }
    metrics.push(
      makeWhoopDay({
        day_date: wakeDate,
        hrv_rmssd_milli: options.constantHrv ? 58 : high ? 48 + (index % 3) : 62 + (index % 3),
        deep_min: high ? 70 + (index % 4) : 95 + (index % 4),
        sleep_start: nyIso(nightDate, 23, 40),
        sleep_end: nyIso(wakeDate, 7, 10),
      }),
    );
  };

  for (let i = 0; i < options.highDays; i += 1) addNight(true, i);
  for (let i = 0; i < options.lowDays; i += 1) addNight(false, i);
  return { blocks, metrics };
}

describe('late-night × next-day sleep/HRV gates', () => {
  it('keeps Pearson null and locked at 6 paired nights', () => {
    const { blocks, metrics } = lateNightHistory({ highDays: 3, lowDays: 3 });
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.lateNightSleep.pairedDays).toBe(6);
    expect(result.lateNightSleep.pearsonLateNightVsNextHrv).toBeNull();
    expect(result.lateNightSleep.pearsonLateNightVsNextDeepMin).toBeNull();
    expect(result.lateNightSleep.state).toBe('locked');
    expect(result.lateNightSleep.summary).not.toContain('Observed difference');
  });

  it('computes Pearson and stays provisional at 7+7', () => {
    const { blocks, metrics } = lateNightHistory({ highDays: 7, lowDays: 7 });
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.lateNightSleep.pairedDays).toBe(14);
    expect(result.lateNightSleep.highLateNightDays).toBe(7);
    expect(result.lateNightSleep.lowLateNightDays).toBe(7);
    expect(result.lateNightSleep.pearsonLateNightVsNextHrv).not.toBeNull();
    expect(result.lateNightSleep.pearsonLateNightVsNextDeepMin).not.toBeNull();
    expect(result.lateNightSleep.state).toBe('provisional');
    expect(result.lateNightSleep.summary).toContain('Early signal');
    expect(result.lateNightSleep.summary).toContain('14');
    expect(result.lateNightSleep.summary).not.toContain('Observed difference');
    expect(result.lateNightSleep.summary.toLowerCase()).not.toContain('causes');
  });

  it('is ready at 14+14 with Observed difference copy', () => {
    const { blocks, metrics } = lateNightHistory({ highDays: 14, lowDays: 14 });
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.lateNightSleep.pairedDays).toBe(28);
    expect(result.lateNightSleep.highLateNightDays).toBe(14);
    expect(result.lateNightSleep.lowLateNightDays).toBe(14);
    expect(result.lateNightSleep.state).toBe('ready');
    expect(result.lateNightSleep.summary).toContain('Observed difference');
    expect(result.lateNightSleep.summary.toLowerCase()).not.toContain('causes');
  });

  it('returns null Pearson HRV when next-day HRV is constant', () => {
    const { blocks, metrics } = lateNightHistory({
      highDays: 7,
      lowDays: 7,
      constantHrv: true,
    });
    const result = computeDesktopPhysiology({
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      range: 90,
      blocks,
      metrics,
    });
    expect(result.lateNightSleep.pairedDays).toBe(14);
    expect(result.lateNightSleep.pearsonLateNightVsNextHrv).toBeNull();
    expect(result.lateNightSleep.pearsonLateNightVsNextDeepMin).not.toBeNull();
  });
});
