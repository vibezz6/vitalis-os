import { describe, expect, it } from 'vitest';
import { shiftDayDate } from '@/lib/analytics/insights';
import { computeHrvTrendBand, computeStrainAcwr } from '@/lib/analytics/physiology';
import { FIXTURE_TODAY, makeWhoopDay } from './fixtures/os-payload';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function sampleStddev(values: number[]): number {
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function hrvDays(
  dayCount: number,
  latestDate: string,
  hrvForIndex: (index: number) => number,
) {
  return Array.from({ length: dayCount }, (_, index) =>
    makeWhoopDay({
      day_date: shiftDayDate(latestDate, -(dayCount - 1 - index)),
      hrv_rmssd_milli: hrvForIndex(index),
    }),
  );
}

function strainDays(
  values: number[],
  latestDate: string,
  overrides?: { cycle_end?: string | null },
) {
  return values.map((strain, index) =>
    makeWhoopDay({
      day_date: shiftDayDate(latestDate, -(values.length - 1 - index)),
      strain,
      ...(overrides ?? {}),
    }),
  );
}

describe('computeHrvTrendBand', () => {
  it('locks below 7 HRV days and stays provisional from 7–13', () => {
    const locked = computeHrvTrendBand(hrvDays(6, FIXTURE_TODAY, () => 58), FIXTURE_TODAY);
    expect(locked.state).toBe('locked');
    expect(locked.band).toBeNull();
    expect(locked.label).toBe('Need 7 HRV days (6/7)');
    expect(locked.sampleDays30d).toBe(6);

    const provisional = computeHrvTrendBand(hrvDays(7, FIXTURE_TODAY, () => 58), FIXTURE_TODAY);
    expect(provisional.state).toBe('provisional');
    expect(provisional.band).toBe('stable');
    expect(provisional.label).toBe('Stable');

    const stillProvisional = computeHrvTrendBand(
      hrvDays(13, FIXTURE_TODAY, () => 58),
      FIXTURE_TODAY,
    );
    expect(stillProvisional.state).toBe('provisional');
  });

  it('unlocks ready at 14 HRV days with at least 4 recent samples', () => {
    const ready = computeHrvTrendBand(hrvDays(14, FIXTURE_TODAY, () => 60), FIXTURE_TODAY);
    expect(ready.state).toBe('ready');
    expect(ready.sampleDays30d).toBe(14);
    expect(ready.sampleDays7d).toBe(7);
    expect(ready.band).toBe('stable');
    expect(ready.label).toBe('Stable');
  });

  it('locks when 30d coverage is enough but recent HRV days are thin', () => {
    const metrics = hrvDays(7, shiftDayDate(FIXTURE_TODAY, -7), () => 55);
    const summary = computeHrvTrendBand(metrics, FIXTURE_TODAY);
    expect(summary.sampleDays30d).toBe(7);
    expect(summary.sampleDays7d).toBe(0);
    expect(summary.state).toBe('locked');
    expect(summary.band).toBeNull();
    expect(summary.label).toBe('Need 3 recent HRV days (0/3)');
  });

  it('classifies adapting, fatiguing, and stable against the SWC band', () => {
    const adapting = computeHrvTrendBand(
      hrvDays(14, FIXTURE_TODAY, (index) => (index < 7 ? 50 : 70)),
      FIXTURE_TODAY,
    );
    expect(adapting.state).toBe('ready');
    expect(adapting.band).toBe('adapting');
    expect(adapting.label).toBe('Adapting');
    expect(adapting.rolling7dMs).toBe(70);
    expect(adapting.baseline30dMs).toBe(60);
    expect(adapting.rolling7dMs!).toBeGreaterThan(adapting.upperMs!);

    const fatiguing = computeHrvTrendBand(
      hrvDays(14, FIXTURE_TODAY, (index) => (index < 7 ? 70 : 50)),
      FIXTURE_TODAY,
    );
    expect(fatiguing.band).toBe('fatiguing');
    expect(fatiguing.label).toBe('Fatiguing');
    expect(fatiguing.rolling7dMs!).toBeLessThan(fatiguing.lowerMs!);

    const stable = computeHrvTrendBand(
      hrvDays(14, FIXTURE_TODAY, (index) => 58 + (index % 3)),
      FIXTURE_TODAY,
    );
    expect(stable.band).toBe('stable');
    expect(stable.label).toBe('Stable');
    expect(stable.rolling7dMs!).toBeGreaterThanOrEqual(stable.lowerMs!);
    expect(stable.rolling7dMs!).toBeLessThanOrEqual(stable.upperMs!);
  });

  it('treats inclusive SWC bounds as stable and reports 1-decimal SWC math', () => {
    const values = [50, 52, 54, 56, 58, 60, 62, 51, 53, 55, 57, 59, 61, 63];
    const summary = computeHrvTrendBand(
      hrvDays(14, FIXTURE_TODAY, (index) => values[index]!),
      FIXTURE_TODAY,
    );
    const sd = round1(sampleStddev(values));
    const baseline = round1(values.reduce((sum, value) => sum + value, 0) / values.length);
    const rolling = round1(values.slice(-7).reduce((sum, value) => sum + value, 0) / 7);
    const swc = round1(0.5 * sd);

    expect(summary.sd30dMs).toBe(sd);
    expect(summary.swcMs).toBe(swc);
    expect(summary.lowerMs).toBe(round1(baseline - swc));
    expect(summary.upperMs).toBe(round1(baseline + swc));
    expect(summary.deltaMs).toBe(round1(rolling - baseline));
    expect(summary.band).toBe('stable');
  });

  it('keeps the last valid RMSSD per day, drops <=0, and ignores future rows', () => {
    const base = hrvDays(14, FIXTURE_TODAY, () => 60);
    const metrics = [
      ...base,
      makeWhoopDay({ day_date: FIXTURE_TODAY, hrv_rmssd_milli: 0 }),
      makeWhoopDay({ day_date: FIXTURE_TODAY, hrv_rmssd_milli: 72 }),
      makeWhoopDay({
        day_date: shiftDayDate(FIXTURE_TODAY, -1),
        hrv_rmssd_milli: -4,
      }),
      makeWhoopDay({
        day_date: shiftDayDate(FIXTURE_TODAY, 1),
        hrv_rmssd_milli: 90,
      }),
    ];
    const summary = computeHrvTrendBand(metrics, FIXTURE_TODAY);
    expect(summary.sampleDays30d).toBe(14);
    expect(summary.sampleDays7d).toBe(7);
    expect(summary.rolling7dMs).toBe(round1((60 * 6 + 72) / 7));
    expect(summary.state).toBe('ready');
  });
});

describe('computeStrainAcwr', () => {
  it('locks below 14 completed strain days, provisional at 14, ready at 21', () => {
    const locked = computeStrainAcwr(strainDays(Array(13).fill(10), FIXTURE_TODAY), FIXTURE_TODAY);
    expect(locked.state).toBe('locked');
    expect(locked.band).toBeNull();
    expect(locked.ratio).toBeNull();
    expect(locked.label).toBe('Need 14 completed strain days (13/14)');

    const provisional = computeStrainAcwr(
      strainDays(Array(14).fill(10), FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(provisional.state).toBe('provisional');
    expect(provisional.band).toBe('building');
    expect(provisional.ratio).toBe(1);

    const ready = computeStrainAcwr(strainDays(Array(21).fill(10), FIXTURE_TODAY), FIXTURE_TODAY);
    expect(ready.state).toBe('ready');
    expect(ready.days28d).toBe(21);
    expect(ready.band).toBe('building');
    expect(ready.label).toBe('Building');
  });

  it('asks for 3 recent strain days once the 28d gate is open', () => {
    const metrics = strainDays(Array(14).fill(11), shiftDayDate(FIXTURE_TODAY, -7));
    const summary = computeStrainAcwr(metrics, FIXTURE_TODAY);
    expect(summary.days28d).toBe(14);
    expect(summary.days7d).toBe(0);
    expect(summary.state).toBe('provisional');
    expect(summary.band).toBeNull();
    expect(summary.ratio).toBeNull();
    expect(summary.label).toBe('Need 3 recent strain days (0/3)');
  });

  it('maps all five ACWR bands from the 7d/28d ratio', () => {
    const cases: Array<{
      values: number[];
      band: ReturnType<typeof computeStrainAcwr>['band'];
      label: string;
    }> = [
      {
        values: [...Array(14).fill(12), ...Array(7).fill(4)],
        band: 'detraining',
        label: 'Detraining',
      },
      {
        values: [...Array(14).fill(11.2), ...Array(7).fill(7.7)],
        band: 'watch_low',
        label: 'Watch',
      },
      {
        values: Array(21).fill(10),
        band: 'building',
        label: 'Building',
      },
      {
        values: [...Array(14).fill(8.4), ...Array(7).fill(13.2)],
        band: 'watch_high',
        label: 'Watch',
      },
      {
        values: [...Array(14).fill(8), ...Array(7).fill(16)],
        band: 'overreaching',
        label: 'Overreaching',
      },
    ];

    for (const row of cases) {
      const summary = computeStrainAcwr(strainDays(row.values, FIXTURE_TODAY), FIXTURE_TODAY);
      const avg7d = round1(row.values.slice(-7).reduce((sum, value) => sum + value, 0) / 7);
      const avg28d = round1(row.values.reduce((sum, value) => sum + value, 0) / row.values.length);
      expect(summary.avg7d).toBe(avg7d);
      expect(summary.avg28d).toBe(avg28d);
      expect(summary.ratio).toBe(round2(avg7d / avg28d));
      expect(summary.band).toBe(row.band);
      expect(summary.label).toBe(row.label);
    }
  });

  it('uses inclusive ACWR cutovers at 0.75, 0.80, 1.30, and 1.35', () => {
    const at075 = computeStrainAcwr(
      strainDays([...Array(14).fill(11.25), ...Array(7).fill(7.5)], FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(at075.ratio).toBe(0.75);
    expect(at075.band).toBe('watch_low');

    const at080 = computeStrainAcwr(
      strainDays([...Array(14).fill(11), ...Array(7).fill(8)], FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(at080.ratio).toBe(0.8);
    expect(at080.band).toBe('building');

    const at130 = computeStrainAcwr(
      strainDays([...Array(14).fill(8.5), ...Array(7).fill(13)], FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(at130.ratio).toBe(1.3);
    expect(at130.band).toBe('building');

    const at135 = computeStrainAcwr(
      strainDays([...Array(14).fill(8.25), ...Array(7).fill(13.5)], FIXTURE_TODAY),
      FIXTURE_TODAY,
    );
    expect(at135.ratio).toBe(1.35);
    expect(at135.band).toBe('watch_high');
  });

  it('excludes open cycles, future rows, and non-positive strain, keeping the last day value', () => {
    const completed = strainDays(Array(21).fill(10), FIXTURE_TODAY);
    const metrics = [
      ...completed,
      makeWhoopDay({
        day_date: FIXTURE_TODAY,
        strain: 18,
        cycle_end: null,
      }),
      makeWhoopDay({
        day_date: shiftDayDate(FIXTURE_TODAY, -1),
        strain: 0,
      }),
      makeWhoopDay({
        day_date: shiftDayDate(FIXTURE_TODAY, 1),
        strain: 19,
      }),
      makeWhoopDay({
        day_date: shiftDayDate(FIXTURE_TODAY, -2),
        strain: 12,
      }),
    ];
    const summary = computeStrainAcwr(metrics, FIXTURE_TODAY);
    expect(summary.days28d).toBe(21);
    expect(summary.days7d).toBe(7);
    expect(summary.avg7d).toBe(round1((10 * 5 + 10 + 12) / 7));
    expect(summary.state).toBe('ready');
  });
});
