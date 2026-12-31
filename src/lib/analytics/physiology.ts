import type {
  DeepWorkStats,
  HrvCvSummary,
  IllnessEarlyWarning,
  IllnessSignalItem,
  InsightReadiness,
  PersonalBaselines,
  SleepTimingSummary,
  StudySession,
  WearCoverageSummary,
  WhoopDailyMetric,
} from '@/types/os';

const HRV_CV_PROVISIONAL_DAYS = 7;
const HRV_CV_READY_DAYS = 14;
const SLEEP_TIMING_PROVISIONAL_NIGHTS = 7;
const SLEEP_TIMING_READY_NIGHTS = 14;
const ILLNESS_PROVISIONAL_BASELINE_DAYS = 7;
const ILLNESS_READY_BASELINE_DAYS = 14;
const WEAR_WINDOW_DAYS = 14;
const WEAR_LOW_THRESHOLD = 12;
const MINUTES_PER_DAY = 1440;
const MS_PER_DAY = 86_400_000;

function toNum(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function shiftDayDate(dayDate: string, deltaDays: number): string {
  const ms = Date.parse(`${dayDate}T12:00:00Z`) + deltaDays * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

function parseOffsetMin(offset?: string | null): number {
  if (!offset) return 0;
  const trimmed = offset.trim();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

function localDayAndMinutes(
  iso: string,
  tzOffset?: string | null,
): { dayDate: string; minutes: number } | null {
  const baseMs = Date.parse(iso);
  if (!Number.isFinite(baseMs)) return null;
  const shifted = new Date(baseMs + parseOffsetMin(tzOffset) * 60_000);
  return {
    dayDate: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() + shifted.getUTCSeconds() / 60,
  };
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

function sampleStddev(values: number[]): number | null {
  if (values.length < 2) return null;
  const avg = mean(values);
  if (avg == null) return null;
  const variance =
    values.reduce((acc, value) => acc + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function coefficientOfVariationPct(values: number[]): number | null {
  const avg = mean(values);
  const stddev = sampleStddev(values);
  if (avg == null || stddev == null || avg === 0) return null;
  return roundTo((stddev / avg) * 100, 1);
}

function uniqueHrvByDay(
  metrics: WhoopDailyMetric[],
  startDate: string,
  endDate: string,
): number[] {
  const byDay = new Map<string, number>();
  for (const metric of metrics) {
    if (metric.day_date < startDate || metric.day_date > endDate) continue;
    const hrv = toNum(metric.hrv_rmssd_milli);
    if (hrv == null || hrv <= 0) continue;
    byDay.set(metric.day_date, hrv);
  }
  return Array.from(byDay.values());
}

function readinessFromCount(
  count: number,
  provisionalMin: number,
  readyMin: number,
): InsightReadiness {
  if (count >= readyMin) return 'ready';
  if (count >= provisionalMin) return 'provisional';
  return 'locked';
}

function minutesToAngle(minutes: number): number {
  return (minutes / MINUTES_PER_DAY) * 2 * Math.PI;
}

function circularMeanMinutes(minutesList: number[]): number | null {
  if (minutesList.length === 0) return null;
  let sumSin = 0;
  let sumCos = 0;
  for (const minutes of minutesList) {
    const angle = minutesToAngle(minutes);
    sumSin += Math.sin(angle);
    sumCos += Math.cos(angle);
  }
  if (sumSin === 0 && sumCos === 0) return null;
  let angle = Math.atan2(sumSin, sumCos);
  if (angle < 0) angle += 2 * Math.PI;
  return (angle / (2 * Math.PI)) * MINUTES_PER_DAY;
}

function circularDiffMin(a: number, b: number): number {
  const raw = Math.abs(a - b) % MINUTES_PER_DAY;
  return Math.min(raw, MINUTES_PER_DAY - raw);
}

function nightMidpointMinutes(bedMinutes: number, durationMin: number): number {
  return ((bedMinutes + durationMin / 2) % MINUTES_PER_DAY + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

function isoWeekday(dayDate: string): number {
  const ms = Date.parse(`${dayDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return 1;
  const utcDay = new Date(ms).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

function unwrapMinutes(values: number[]): number[] {
  if (values.length === 0) return [];
  const unwrapped = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    let next = values[i];
    const prev = unwrapped[i - 1];
    while (next - prev > MINUTES_PER_DAY / 2) next -= MINUTES_PER_DAY;
    while (prev - next > MINUTES_PER_DAY / 2) next += MINUTES_PER_DAY;
    unwrapped.push(next);
  }
  return unwrapped;
}

function linearSlope(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 2 || ys.length !== n) return null;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i];
    sumY += ys[i];
    sumXY += xs[i] * ys[i];
    sumXX += xs[i] * xs[i];
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null;
  return (n * sumXY - sumX * sumY) / denom;
}

function isSubstantiveWhoopDay(metric: WhoopDailyMetric): boolean {
  return (
    toNum(metric.recovery_score) != null ||
    toNum(metric.sleep_duration_min) != null ||
    (toNum(metric.strain) ?? 0) > 0
  );
}

function isScoredNight(metric: WhoopDailyMetric): boolean {
  return toNum(metric.recovery_score) != null;
}

function formatSigned(value: number, decimals: number, unit: string): string {
  const rounded = roundTo(value, decimals);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  const magnitude = Math.abs(rounded).toFixed(decimals);
  return `${sign}${magnitude} ${unit}`.trim();
}

function formatSignedPct(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${sign}${Math.abs(rounded)}%`;
}

interface SleepNight {
  wakeDate: string;
  midpointMin: number;
}

function collectSleepNights(metrics: WhoopDailyMetric[]): SleepNight[] {
  const byWakeDate = new Map<string, SleepNight>();
  for (const metric of metrics) {
    if (!metric.sleep_start || !metric.sleep_end) continue;
    const startMs = Date.parse(metric.sleep_start);
    const endMs = Date.parse(metric.sleep_end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const bedtime = localDayAndMinutes(metric.sleep_start, metric.timezone_offset);
    const wake = localDayAndMinutes(metric.sleep_end, metric.timezone_offset);
    if (!bedtime || !wake) continue;
    const durationMin = (Date.parse(metric.sleep_end) - Date.parse(metric.sleep_start)) / 60_000;
    if (!(durationMin > 0 && durationMin < MINUTES_PER_DAY)) continue;
    byWakeDate.set(wake.dayDate, {
      wakeDate: wake.dayDate,
      midpointMin: nightMidpointMinutes(bedtime.minutes, durationMin),
    });
  }
  return Array.from(byWakeDate.values()).sort((a, b) => a.wakeDate.localeCompare(b.wakeDate));
}

/** Rolling 14d and 30d HRV coefficient of variation from valid RMSSD samples. */
export function computeHrvCv(metrics: WhoopDailyMetric[], todayDate: string): HrvCvSummary {
  const start14 = shiftDayDate(todayDate, -13);
  const start30 = shiftDayDate(todayDate, -29);
  const values14 = uniqueHrvByDay(metrics, start14, todayDate);
  const values30 = uniqueHrvByDay(metrics, start30, todayDate);
  const sampleDays14d = values14.length;
  const sampleDays30d = values30.length;

  return {
    cv14d: coefficientOfVariationPct(values14),
    cv30d: coefficientOfVariationPct(values30),
    sampleDays14d,
    sampleDays30d,
    state: readinessFromCount(sampleDays14d, HRV_CV_PROVISIONAL_DAYS, HRV_CV_READY_DAYS),
  };
}

/** Circular sleep midpoint, weekday/weekend social jetlag, and 30-day midpoint drift. */
export function computeSleepTiming(metrics: WhoopDailyMetric[]): SleepTimingSummary {
  const nights = collectSleepNights(metrics);
  const sampleNights = nights.length;
  const weekdayNights = nights.filter((night) => isoWeekday(night.wakeDate) <= 5);
  const weekendNights = nights.filter((night) => isoWeekday(night.wakeDate) >= 6);

  const avgMidpoint = circularMeanMinutes(nights.map((night) => night.midpointMin));
  const weekdayMidpoint = circularMeanMinutes(weekdayNights.map((night) => night.midpointMin));
  const weekendMidpoint = circularMeanMinutes(weekendNights.map((night) => night.midpointMin));

  const socialJetlagHours =
    weekdayMidpoint != null && weekendMidpoint != null
      ? Math.round((circularDiffMin(weekdayMidpoint, weekendMidpoint) / 60) * 10) / 10
      : null;

  const newestWake = nights[nights.length - 1]?.wakeDate ?? null;
  const driftWindowStart = newestWake ? shiftDayDate(newestWake, -29) : null;
  const driftNights =
    newestWake == null || driftWindowStart == null
      ? []
      : nights.filter((night) => night.wakeDate >= driftWindowStart && night.wakeDate <= newestWake);
  const unwrapped = unwrapMinutes(driftNights.map((night) => night.midpointMin));
  const driftOrigin = driftNights[0]?.wakeDate;
  const slope = linearSlope(
    driftNights.map((night) =>
      driftOrigin == null
        ? 0
        : Math.round(
            (Date.parse(`${night.wakeDate}T12:00:00Z`) - Date.parse(`${driftOrigin}T12:00:00Z`)) /
              MS_PER_DAY,
          ),
    ),
    unwrapped,
  );
  const driftMinPer30d = slope == null ? null : roundTo(slope * 30, 1);

  return {
    avgMidpointMin: avgMidpoint == null ? null : Math.round(avgMidpoint),
    weekdayMidpointMin: weekdayMidpoint == null ? null : Math.round(weekdayMidpoint),
    weekendMidpointMin: weekendMidpoint == null ? null : Math.round(weekendMidpoint),
    socialJetlagHours,
    driftMinPer30d,
    sampleNights,
    weekdayNights: weekdayNights.length,
    weekendNights: weekendNights.length,
    state: readinessFromCount(
      sampleNights,
      SLEEP_TIMING_PROVISIONAL_NIGHTS,
      SLEEP_TIMING_READY_NIGHTS,
    ),
  };
}

type IllnessMetricKey = IllnessSignalItem['metric'];

interface IllnessRuleHit {
  metric: IllnessMetricKey;
  label: string;
  deltaText: string;
}

function priorSkinTempBaseline(
  metrics: WhoopDailyMetric[],
  beforeDate: string,
): number | null {
  const startDate = shiftDayDate(beforeDate, -30);
  const byDay = new Map<string, number>();
  for (const metric of metrics) {
    if (metric.day_date >= beforeDate || metric.day_date < startDate) continue;
    const temp = toNum(metric.skin_temp_celsius);
    if (temp == null) continue;
    byDay.set(metric.day_date, temp);
  }
  const values = Array.from(byDay.values());
  return values.length >= ILLNESS_PROVISIONAL_BASELINE_DAYS ? mean(values) : null;
}

function evaluateNightRules(
  metric: WhoopDailyMetric,
  baselines: PersonalBaselines,
  skinBaseline: number | null,
): IllnessRuleHit[] {
  const hits: IllnessRuleHit[] = [];

  const rhr = toNum(metric.resting_heart_rate);
  const rhrBaseline = baselines.rhr.baseline30d;
  if (rhr != null && rhrBaseline != null && rhr >= rhrBaseline + 3) {
    hits.push({
      metric: 'rhr',
      label: 'RHR',
      deltaText: formatSigned(rhr - rhrBaseline, 1, 'bpm'),
    });
  }

  const hrv = toNum(metric.hrv_rmssd_milli);
  const hrvBaseline = baselines.hrv.baseline30d;
  if (hrv != null && hrvBaseline != null && hrvBaseline > 0 && hrv <= hrvBaseline * 0.85) {
    hits.push({
      metric: 'hrv',
      label: 'HRV',
      deltaText: formatSignedPct(((hrv - hrvBaseline) / hrvBaseline) * 100),
    });
  }

  const resp = toNum(metric.respiratory_rate);
  const respBaseline = baselines.respiratoryRate.baseline30d;
  if (resp != null && respBaseline != null && resp >= respBaseline + 1) {
    hits.push({
      metric: 'respiratory_rate',
      label: 'Resp',
      deltaText: formatSigned(resp - respBaseline, 1, 'rpm'),
    });
  }

  const skin = toNum(metric.skin_temp_celsius);
  if (skin != null && skinBaseline != null && Math.abs(skin - skinBaseline) >= 0.5) {
    hits.push({
      metric: 'skin_temp',
      label: 'Skin',
      deltaText: formatSigned(skin - skinBaseline, 1, '°C'),
    });
  }

  return hits;
}

function consecutiveScoredNights(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): WhoopDailyMetric[] {
  const byDay = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    if (metric.day_date > todayDate || !isScoredNight(metric)) continue;
    byDay.set(metric.day_date, metric);
  }
  const dates = Array.from(byDay.keys()).sort((a, b) => b.localeCompare(a));
  if (dates.length === 0) return [];

  const run: WhoopDailyMetric[] = [byDay.get(dates[0])!];
  for (let i = 1; i < dates.length; i += 1) {
    const expected = shiftDayDate(run[run.length - 1].day_date, -1);
    if (dates[i] !== expected) break;
    run.push(byDay.get(dates[i])!);
  }
  return run;
}

function summarizeIllness(
  consecutiveNights: number,
  signals: IllnessSignalItem[],
): string {
  const parts = signals.map((signal) => `${signal.label} ${signal.deltaText}`);
  const joined =
    parts.length <= 1
      ? (parts[0] ?? '')
      : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${consecutiveNights} consecutive nights with ${joined} vs 30d baseline`;
}

/**
 * Factual multi-night baseline shift. Active only when 2+ of 4 rules fire
 * across 2+ consecutive scored nights. No diagnostic language.
 */
export function computeIllnessEarlyWarning(
  metrics: WhoopDailyMetric[],
  baselines: PersonalBaselines,
  todayDate: string,
): IllnessEarlyWarning {
  const priorBaselineDays = baselines.hrv.sampleDays;
  const state = readinessFromCount(
    priorBaselineDays,
    ILLNESS_PROVISIONAL_BASELINE_DAYS,
    ILLNESS_READY_BASELINE_DAYS,
  );

  const inactive: IllnessEarlyWarning = {
    active: false,
    state,
    consecutiveNights: 0,
    triggeredCount: 0,
    signals: [],
    baselineDays: priorBaselineDays,
    summary: null,
  };

  if (state === 'locked') return inactive;

  const run = consecutiveScoredNights(metrics, todayDate);
  if (run.length < 2) {
    return { ...inactive, consecutiveNights: run.length };
  }

  let suffixLength = 0;
  let suffixSignals: IllnessSignalItem[] = [];
  let suffixSkinBaseline: number | null = null;

  for (let length = run.length; length >= 2; length -= 1) {
    const nights = run.slice(0, length);
    const oldestNight = nights[nights.length - 1].day_date;
    const skinBaseline = priorSkinTempBaseline(metrics, oldestNight);
    const hitsByMetric = new Map<IllnessMetricKey, { label: string; deltas: string[]; dates: string[] }>();

    let allNightsQualify = true;
    for (const night of nights) {
      const hits = evaluateNightRules(night, baselines, skinBaseline);
      if (hits.length < 2) {
        allNightsQualify = false;
        break;
      }
      for (const hit of hits) {
        const current = hitsByMetric.get(hit.metric) ?? {
          label: hit.label,
          deltas: [],
          dates: [],
        };
        current.deltas.push(hit.deltaText);
        current.dates.push(night.day_date);
        hitsByMetric.set(hit.metric, current);
      }
    }
    if (!allNightsQualify) continue;

    const persistent = Array.from(hitsByMetric.entries()).filter(
      ([, row]) => row.dates.length === nights.length,
    );
    if (persistent.length < 2) continue;

    suffixLength = nights.length;
    suffixSkinBaseline = skinBaseline;
    suffixSignals = persistent.map(([metric, row]) => ({
      metric,
      label: row.label,
      deltaText: row.deltas[0] ?? '',
      dates: [...row.dates].sort(),
    }));
    break;
  }

  if (suffixLength < 2 || suffixSignals.length < 2) {
    return { ...inactive, consecutiveNights: run.length };
  }

  const nights = run.slice(0, suffixLength);
  const averagedSignals: IllnessSignalItem[] = suffixSignals.map((signal) => {
    const deltas: number[] = [];
    for (const night of nights) {
      if (signal.metric === 'rhr') {
        const value = toNum(night.resting_heart_rate);
        const baseline = baselines.rhr.baseline30d;
        if (value != null && baseline != null) deltas.push(value - baseline);
      } else if (signal.metric === 'hrv') {
        const value = toNum(night.hrv_rmssd_milli);
        const baseline = baselines.hrv.baseline30d;
        if (value != null && baseline != null && baseline > 0) {
          deltas.push(((value - baseline) / baseline) * 100);
        }
      } else if (signal.metric === 'respiratory_rate') {
        const value = toNum(night.respiratory_rate);
        const baseline = baselines.respiratoryRate.baseline30d;
        if (value != null && baseline != null) deltas.push(value - baseline);
      } else {
        const value = toNum(night.skin_temp_celsius);
        if (value != null && suffixSkinBaseline != null) deltas.push(value - suffixSkinBaseline);
      }
    }
    const avg = mean(deltas);
    let deltaText = signal.deltaText;
    if (avg != null) {
      if (signal.metric === 'hrv') deltaText = formatSignedPct(avg);
      else if (signal.metric === 'rhr') deltaText = formatSigned(avg, 1, 'bpm');
      else if (signal.metric === 'respiratory_rate') deltaText = formatSigned(avg, 1, 'rpm');
      else deltaText = formatSigned(avg, 1, '°C');
    }
    return { ...signal, deltaText };
  });

  return {
    active: true,
    state,
    consecutiveNights: suffixLength,
    triggeredCount: averagedSignals.length,
    signals: averagedSignals,
    baselineDays: priorBaselineDays,
    summary: summarizeIllness(suffixLength, averagedSignals),
  };
}

/** Deep-work minutes, share of total focus, and longest logged block. */
export function computeDeepWorkStats(studySessions: StudySession[]): DeepWorkStats {
  let deepWorkMin = 0;
  let totalFocusMin = 0;
  let longestBlockMin: number | null = null;

  for (const session of studySessions) {
    const duration = Number(session.duration_min);
    if (!Number.isFinite(duration) || duration < 0) continue;
    totalFocusMin += duration;
    if ((session.kind ?? 'study') === 'deep_work') deepWorkMin += duration;
    longestBlockMin = longestBlockMin == null ? duration : Math.max(longestBlockMin, duration);
  }

  return {
    deepWorkMin,
    totalFocusMin,
    ratioPct: totalFocusMin > 0 ? Math.round((deepWorkMin / totalFocusMin) * 100) : null,
    longestBlockMin,
    sampleSessions: studySessions.length,
  };
}

/** Distinct substantive WHOOP days in the 14 calendar days ending on todayDate. */
export function computeWearCoverage14d(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): WearCoverageSummary {
  const startDate = shiftDayDate(todayDate, -(WEAR_WINDOW_DAYS - 1));
  const covered = new Set<string>();
  for (const metric of metrics) {
    if (metric.day_date < startDate || metric.day_date > todayDate) continue;
    if (!isSubstantiveWhoopDay(metric)) continue;
    covered.add(metric.day_date);
  }
  const coveredDays = covered.size;
  return {
    coveredDays,
    windowDays: WEAR_WINDOW_DAYS,
    pct: Math.round((coveredDays / WEAR_WINDOW_DAYS) * 100),
    isLow: coveredDays < WEAR_LOW_THRESHOLD && coveredDays > 0,
  };
}

export type HrvTrendBandLabel = 'adapting' | 'stable' | 'fatiguing';

export interface HrvTrendBandSummary {
  rolling7dMs: number | null;
  baseline30dMs: number | null;
  sd30dMs: number | null;
  swcMs: number | null;
  lowerMs: number | null;
  upperMs: number | null;
  deltaMs: number | null;
  sampleDays7d: number;
  sampleDays30d: number;
  band: HrvTrendBandLabel | null;
  state: InsightReadiness;
  label: string;
}

export type StrainAcwrBand =
  | 'detraining'
  | 'watch_low'
  | 'building'
  | 'watch_high'
  | 'overreaching';

export interface StrainAcwrSummary {
  avg7d: number | null;
  avg28d: number | null;
  ratio: number | null;
  days7d: number;
  days28d: number;
  band: StrainAcwrBand | null;
  state: InsightReadiness;
  label: string;
}

function uniqueCompletedStrainByDay(
  metrics: WhoopDailyMetric[],
  startDate: string,
  endDate: string,
): number[] {
  const byDay = new Map<string, number>();
  for (const metric of metrics) {
    if (metric.day_date < startDate || metric.day_date > endDate) continue;
    const strain = toNum(metric.strain);
    if (strain == null || strain <= 0) continue;
    if (Boolean(metric.cycle_start) && !metric.cycle_end) continue;
    byDay.set(metric.day_date, strain);
  }
  return Array.from(byDay.values());
}

function hrvTrendBandLabel(band: HrvTrendBandLabel): string {
  if (band === 'adapting') return 'Adapting';
  if (band === 'fatiguing') return 'Fatiguing';
  return 'Stable';
}

function classifyHrvTrendBand(
  rolling7dMs: number,
  baseline30dMs: number,
  sd30dMs: number,
  lowerMs: number,
  upperMs: number,
): HrvTrendBandLabel {
  if (rolling7dMs > upperMs || (sd30dMs === 0 && rolling7dMs > baseline30dMs)) {
    return 'adapting';
  }
  if (rolling7dMs < lowerMs || (sd30dMs === 0 && rolling7dMs < baseline30dMs)) {
    return 'fatiguing';
  }
  return 'stable';
}

function classifyStrainAcwrBand(ratio: number): { band: StrainAcwrBand; label: string } {
  if (ratio < 0.75) return { band: 'detraining', label: 'Detraining' };
  if (ratio < 0.8) return { band: 'watch_low', label: 'Watch' };
  if (ratio <= 1.3) return { band: 'building', label: 'Building' };
  if (ratio <= 1.35) return { band: 'watch_high', label: 'Watch' };
  return { band: 'overreaching', label: 'Overreaching' };
}

/** 7-day HRV vs 30-day baseline with a 0.5 SD smallest-worthwhile-change band. */
export function computeHrvTrendBand(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): HrvTrendBandSummary {
  const start7 = shiftDayDate(todayDate, -6);
  const start30 = shiftDayDate(todayDate, -29);
  const values7 = uniqueHrvByDay(metrics, start7, todayDate);
  const values30 = uniqueHrvByDay(metrics, start30, todayDate);
  const sampleDays7d = values7.length;
  const sampleDays30d = values30.length;

  const rollingMean = mean(values7);
  const baselineMean = mean(values30);
  const sdRaw = sampleDays30d >= 2 ? sampleStddev(values30) : null;
  const rolling7dMs = rollingMean == null ? null : roundTo(rollingMean, 1);
  const baseline30dMs = baselineMean == null ? null : roundTo(baselineMean, 1);
  const sd30dMs = sdRaw == null ? null : roundTo(sdRaw, 1);
  const swcMs = sd30dMs == null ? null : roundTo(0.5 * sd30dMs, 1);
  const lowerMs =
    baseline30dMs == null || swcMs == null ? null : roundTo(baseline30dMs - swcMs, 1);
  const upperMs =
    baseline30dMs == null || swcMs == null ? null : roundTo(baseline30dMs + swcMs, 1);
  const deltaMs =
    rolling7dMs == null || baseline30dMs == null ? null : roundTo(rolling7dMs - baseline30dMs, 1);

  const locked = sampleDays30d < 7 || sampleDays7d < 3;
  const state: InsightReadiness = locked
    ? 'locked'
    : sampleDays30d < 14 || sampleDays7d < 4
      ? 'provisional'
      : 'ready';

  if (locked) {
    const label =
      sampleDays30d >= 7 && sampleDays7d < 3
        ? `Need 3 recent HRV days (${sampleDays7d}/3)`
        : `Need 7 HRV days (${sampleDays30d}/7)`;
    return {
      rolling7dMs,
      baseline30dMs,
      sd30dMs,
      swcMs,
      lowerMs,
      upperMs,
      deltaMs,
      sampleDays7d,
      sampleDays30d,
      band: null,
      state,
      label,
    };
  }

  const band =
    rolling7dMs != null &&
    baseline30dMs != null &&
    sd30dMs != null &&
    lowerMs != null &&
    upperMs != null
      ? classifyHrvTrendBand(rolling7dMs, baseline30dMs, sd30dMs, lowerMs, upperMs)
      : null;

  return {
    rolling7dMs,
    baseline30dMs,
    sd30dMs,
    swcMs,
    lowerMs,
    upperMs,
    deltaMs,
    sampleDays7d,
    sampleDays30d,
    band,
    state,
    label: band == null ? `Need 7 HRV days (${sampleDays30d}/7)` : hrvTrendBandLabel(band),
  };
}

/** Acute:chronic strain ratio from completed WHOOP cycles. */
export function computeStrainAcwr(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): StrainAcwrSummary {
  const start7 = shiftDayDate(todayDate, -6);
  const start28 = shiftDayDate(todayDate, -27);
  const strains7d = uniqueCompletedStrainByDay(metrics, start7, todayDate);
  const strains28d = uniqueCompletedStrainByDay(metrics, start28, todayDate);
  const days7d = strains7d.length;
  const days28d = strains28d.length;

  const avg7Mean = days7d >= 3 ? mean(strains7d) : null;
  const avg28Mean = days28d >= 14 ? mean(strains28d) : null;
  const avg7d = avg7Mean == null ? null : roundTo(avg7Mean, 1);
  const avg28d = avg28Mean == null ? null : roundTo(avg28Mean, 1);
  const ratio =
    avg7d != null && avg28d != null && avg28d > 0 ? roundTo(avg7d / avg28d, 2) : null;

  const state: InsightReadiness =
    days28d >= 21 ? 'ready' : days28d >= 14 ? 'provisional' : 'locked';

  if (state === 'locked') {
    return {
      avg7d,
      avg28d,
      ratio: null,
      days7d,
      days28d,
      band: null,
      state,
      label: `Need 14 completed strain days (${days28d}/14)`,
    };
  }

  if (days7d < 3) {
    return {
      avg7d,
      avg28d,
      ratio: null,
      days7d,
      days28d,
      band: null,
      state,
      label: `Need 3 recent strain days (${days7d}/3)`,
    };
  }

  if (ratio == null) {
    return {
      avg7d,
      avg28d,
      ratio: null,
      days7d,
      days28d,
      band: null,
      state,
      label: `Need 14 completed strain days (${days28d}/14)`,
    };
  }

  const classified = classifyStrainAcwrBand(ratio);
  return {
    avg7d,
    avg28d,
    ratio,
    days7d,
    days28d,
    band: classified.band,
    state,
    label: classified.label,
  };
}
