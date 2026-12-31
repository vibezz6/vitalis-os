import type {
  CurrentVitals,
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
  WhoopWorkout,
} from '@/types/os';

const HRV_CV_PROVISIONAL_DAYS = 7;
const HRV_CV_READY_DAYS = 14;
const SLEEP_TIMING_PROVISIONAL_NIGHTS = 7;
const SLEEP_TIMING_READY_NIGHTS = 14;
const ILLNESS_PROVISIONAL_BASELINE_DAYS = 7;
const ILLNESS_READY_BASELINE_DAYS = 14;
const WEAR_WINDOW_DAYS = 14;
const WEAR_LOW_THRESHOLD = 12;
const SLEEP_NEED_PROVISIONAL_NIGHTS = 7;
const SLEEP_NEED_READY_NIGHTS = 14;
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

const STRAIN_BUDGET_WINDOW_DAYS = 90;
const STRAIN_BUDGET_PROVISIONAL_DAYS = 7;
const STRAIN_BUDGET_READY_DAYS = 14;
const STRAIN_TARGET_MIN = 4;
const STRAIN_TARGET_MAX = 20;
const STRAIN_STABLE_RECOVERY_SLACK = 5;
const BEDTIME_WINDOW_NIGHTS = 14;
const BEDTIME_PROVISIONAL_NIGHTS = 7;
const BEDTIME_READY_NIGHTS = 14;
const BEDTIME_EFFICIENCY_MIN = 0.7;
const BEDTIME_EFFICIENCY_MAX = 0.99;
const WIND_DOWN_LEAD_MIN = 45;
const SLEEP_DEBT_INSIDE_MIN = 15;
const SLEEP_DEBT_MAX_EXTRA_MIN = 45;
const WEEKLY_ZONE_LOCK_MIN = 30;
const ROLLING_ZONE_WINDOW_DAYS = 28;
const ROLLING_ZONE_PROVISIONAL_WORKOUTS = 7;
const ROLLING_ZONE_READY_WORKOUTS = 14;
const WORKOUT_PERCENT_RECORDED_MIN = 90;

export interface StrainBudgetSummary {
  zone: 'green' | 'amber' | 'red' | 'unknown';
  target: number | null;
  liveStrain: number | null;
  remaining: number | null;
  pctUsed: number | null;
  sampleDays: number;
  stableDays: number;
  state: InsightReadiness;
  copy: string | null;
}

export interface SleepDebtPayoff {
  debtMin: number;
  extraPerNight: number;
  nights: number;
  payoffBedMin: number | null;
  copy: string;
}

export interface BedtimeGuidanceSummary {
  state: InsightReadiness;
  sampleNights: number;
  medianEfficiency: number | null;
  avgWakeMin: number | null;
  inBedNeedMin: number | null;
  bedMin: number | null;
  windDownMin: number | null;
  payoff: SleepDebtPayoff | null;
}

export interface RawHrZoneMinutes {
  z0: number;
  z1: number;
  z2: number;
  z3: number;
  z4: number;
  z5: number;
  total: number;
}

export interface WeeklyHrZonesSummary {
  weekZones: RawHrZoneMinutes;
  aerobicMin: number;
  anaerobicMin: number;
  aerobicSharePct: number | null;
  workoutCount: number;
  locked: boolean;
  rolling4wZones: RawHrZoneMinutes;
  rolling4wWorkouts: number;
  rolling4wState: InsightReadiness;
}

type SleepNeedMetric = {
  sleep_need_baseline_min?: number | string | null;
  sleep_debt_min?: number | string | null;
  sleep_need_strain_min?: number | string | null;
  sleep_need_nap_min?: number | string | null;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const lower = sorted[mid - 1];
  const upper = sorted[mid];
  if (lower == null || upper == null) return null;
  return (lower + upper) / 2;
}

function recoveryZoneFromScore(
  score: number | null,
): 'green' | 'amber' | 'red' | 'unknown' {
  if (score == null) return 'unknown';
  if (score >= 67) return 'green';
  if (score >= 34) return 'amber';
  return 'red';
}

function isOpenWhoopCycle(metric: WhoopDailyMetric): boolean {
  return Boolean(metric.cycle_start) && !metric.cycle_end;
}

function emptyRawHrZoneMinutes(): RawHrZoneMinutes {
  return { z0: 0, z1: 0, z2: 0, z3: 0, z4: 0, z5: 0, total: 0 };
}

function addRawHrZoneMinutes(target: RawHrZoneMinutes, source: RawHrZoneMinutes): void {
  target.z0 += source.z0;
  target.z1 += source.z1;
  target.z2 += source.z2;
  target.z3 += source.z3;
  target.z4 += source.z4;
  target.z5 += source.z5;
  target.total += source.total;
}

function isoWeekStartMonday(dayDate: string): string {
  return shiftDayDate(dayDate, 1 - isoWeekday(dayDate));
}

function workoutLocalDayDate(workout: Pick<WhoopWorkout, 'start_time' | 'timezone_offset'>): string | null {
  return localDayAndMinutes(workout.start_time, workout.timezone_offset)?.dayDate ?? null;
}

function workoutPassesQualityFilter(
  workout: Pick<WhoopWorkout, 'percent_recorded'>,
): boolean {
  if (workout.percent_recorded == null) return true;
  const pct = Number(workout.percent_recorded);
  return Number.isFinite(pct) && pct >= WORKOUT_PERCENT_RECORDED_MIN;
}

function liveStrainFromVitals(currentVitals: CurrentVitals, todayDate: string): number | null {
  const pending = currentVitals.pendingCycle;
  if (pending?.day_date === todayDate && toNum(pending.strain) != null) {
    return toNum(pending.strain);
  }
  return toNum(currentVitals.primary?.strain);
}

function wrapMinutes(minutes: number): number {
  return ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

function sleepDebtPayoffFromLatest(
  debt: number | null,
  bedMin: number | null,
  eff: number | null,
): SleepDebtPayoff | null {
  if (debt == null) return null;
  const debtMin = Math.round(debt);
  if (debt <= SLEEP_DEBT_INSIDE_MIN) {
    return {
      debtMin,
      extraPerNight: 0,
      nights: 0,
      payoffBedMin: bedMin,
      copy: 'Debt inside 15 min',
    };
  }
  const extraPerNight = Math.min(SLEEP_DEBT_MAX_EXTRA_MIN, Math.ceil(debt / 3));
  const nights = Math.ceil(debt / extraPerNight);
  const payoffBedMin =
    bedMin != null && eff != null
      ? Math.round(wrapMinutes(bedMin - extraPerNight / eff))
      : null;
  return {
    debtMin,
    extraPerNight,
    nights,
    payoffBedMin,
    copy: `Latest debt ${debtMin} min · ${extraPerNight} extra min/night over ${nights} nights`,
  };
}

/**
 * WHOOP four-term sleep need: baseline + debt + strain need + signed nap need.
 * Returns null when baseline is missing so a need is never invented.
 */
export function computeTotalSleepNeedMin(
  metric: SleepNeedMetric | null | undefined,
): number | null {
  if (!metric) return null;
  const baseline = toNum(metric.sleep_need_baseline_min);
  if (baseline == null) return null;
  return (
    baseline +
    (toNum(metric.sleep_debt_min) ?? 0) +
    (toNum(metric.sleep_need_strain_min) ?? 0) +
    (toNum(metric.sleep_need_nap_min) ?? 0)
  );
}

export interface SleepNeedParts {
  dayDate: string;
  baselineMin: number;
  debtMin: number;
  strainMin: number;
  napMin: number; // signed (typically <= 0)
  totalNeedMin: number;
  actualSleepMin: number | null;
  metNeedPct: number | null; // 100 * actual / totalNeedMin when both > 0
}

export interface SleepNeedWindowMeans {
  sampleNights: number;
  baselineMin: number | null;
  debtMin: number | null; // mean nightly running debt (NEVER cumulative sum!)
  strainMin: number | null;
  napMin: number | null;
  totalNeedMin: number | null;
  avgMetNeedPct: number | null;
  state: InsightReadiness; // locked <7, provisional 7..13, ready >=14
}

export interface SleepNeedDecompositionSummary {
  latest: SleepNeedParts | null;
  window7d: SleepNeedWindowMeans;
  window30d: SleepNeedWindowMeans;
}

function emptySleepNeedWindow(): SleepNeedWindowMeans {
  return {
    sampleNights: 0,
    baselineMin: null,
    debtMin: null,
    strainMin: null,
    napMin: null,
    totalNeedMin: null,
    avgMetNeedPct: null,
    state: 'locked',
  };
}

function uniqueMetricsByDay(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): WhoopDailyMetric[] {
  const byDay = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    if (!metric.day_date || metric.day_date > todayDate) continue;
    byDay.set(metric.day_date, metric);
  }
  return Array.from(byDay.values());
}

function sleepNeedWindowMeans(
  parts: SleepNeedParts[],
  startDate: string,
  endDate: string,
): SleepNeedWindowMeans {
  const nights = parts.filter((part) => part.dayDate >= startDate && part.dayDate <= endDate);
  const sampleNights = nights.length;
  if (sampleNights === 0) return emptySleepNeedWindow();

  const metNeedValues = nights
    .map((part) => part.metNeedPct)
    .filter((value): value is number => value != null);

  return {
    sampleNights,
    baselineMin: mean(nights.map((part) => part.baselineMin)),
    debtMin: mean(nights.map((part) => part.debtMin)),
    strainMin: mean(nights.map((part) => part.strainMin)),
    napMin: mean(nights.map((part) => part.napMin)),
    totalNeedMin: mean(nights.map((part) => part.totalNeedMin)),
    avgMetNeedPct: mean(metNeedValues),
    state: readinessFromCount(
      sampleNights,
      SLEEP_NEED_PROVISIONAL_NIGHTS,
      SLEEP_NEED_READY_NIGHTS,
    ),
  };
}

/** Per-night WHOOP sleep-need terms. Returns null when baseline is missing. */
export function extractSleepNeedParts(
  metric: WhoopDailyMetric | null | undefined,
): SleepNeedParts | null {
  if (!metric) return null;
  const baselineMin = toNum(metric.sleep_need_baseline_min);
  if (baselineMin == null) return null;

  const debtMin = toNum(metric.sleep_debt_min) ?? 0;
  const strainMin = toNum(metric.sleep_need_strain_min) ?? 0;
  const napMin = toNum(metric.sleep_need_nap_min) ?? 0;
  const totalNeedMin = baselineMin + debtMin + strainMin + napMin;
  const actualSleepMin = toNum(metric.sleep_duration_min);
  const metNeedPct =
    actualSleepMin != null && actualSleepMin > 0 && totalNeedMin > 0
      ? (100 * actualSleepMin) / totalNeedMin
      : null;

  return {
    dayDate: metric.day_date,
    baselineMin,
    debtMin,
    strainMin,
    napMin,
    totalNeedMin,
    actualSleepMin,
    metNeedPct,
  };
}

/**
 * Latest night plus 7d/30d means of signed sleep-need parts.
 * Debt is the nightly running value, never a cumulative sum across nights.
 * GROK-01: locked <7, provisional 7–13, ready ≥14.
 */
export function computeSleepNeedDecomposition(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): SleepNeedDecompositionSummary {
  const unique = uniqueMetricsByDay(metrics, todayDate);
  const parts = unique
    .map((metric) => extractSleepNeedParts(metric))
    .filter((part): part is SleepNeedParts => part != null)
    .sort((a, b) => a.dayDate.localeCompare(b.dayDate));

  const latest = parts.length > 0 ? (parts[parts.length - 1] ?? null) : null;
  const start7 = shiftDayDate(todayDate, -6);
  const start30 = shiftDayDate(todayDate, -29);

  return {
    latest,
    window7d: sleepNeedWindowMeans(parts, start7, todayDate),
    window30d: sleepNeedWindowMeans(parts, start30, todayDate),
  };
}

/**
 * Personal recovery-zone strain target from completed cycles whose next-day
 * recovery stayed scored. GROK-01: locked <7, provisional 7–13, ready ≥14.
 */
export function computeStrainBudget(
  metrics: WhoopDailyMetric[],
  currentVitals: CurrentVitals,
  todayDate: string,
): StrainBudgetSummary {
  const liveStrain = liveStrainFromVitals(currentVitals, todayDate);
  const zone = recoveryZoneFromScore(toNum(currentVitals.primary?.recovery_score));
  const windowStart = shiftDayDate(todayDate, -(STRAIN_BUDGET_WINDOW_DAYS - 1));

  const byDay = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    if (metric.day_date < windowStart || metric.day_date > todayDate) continue;
    byDay.set(metric.day_date, metric);
  }
  const nextDayByDate = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    nextDayByDate.set(metric.day_date, metric);
  }

  const history: Array<{ strain: number; recovery: number; nextRecovery: number }> = [];
  for (const metric of byDay.values()) {
    const strain = toNum(metric.strain);
    if (strain == null || strain <= 0) continue;
    if (isOpenWhoopCycle(metric)) continue;
    const recovery = toNum(metric.recovery_score);
    if (recovery == null) continue;
    if (recoveryZoneFromScore(recovery) !== zone) continue;
    const nextRecovery = toNum(nextDayByDate.get(shiftDayDate(metric.day_date, 1))?.recovery_score);
    if (nextRecovery == null) continue;
    history.push({ strain, recovery, nextRecovery });
  }

  const sampleDays = history.length;
  const stable = history.filter(
    (day) => day.nextRecovery >= day.recovery - STRAIN_STABLE_RECOVERY_SLACK,
  );
  const stableDays = stable.length;
  const state = readinessFromCount(
    sampleDays,
    STRAIN_BUDGET_PROVISIONAL_DAYS,
    STRAIN_BUDGET_READY_DAYS,
  );

  if (state === 'locked' || zone === 'unknown') {
    return {
      zone,
      target: null,
      liveStrain,
      remaining: null,
      pctUsed: null,
      sampleDays,
      stableDays,
      state: 'locked',
      copy: null,
    };
  }

  const source = stableDays >= STRAIN_BUDGET_PROVISIONAL_DAYS ? stable : history;
  const medianStrain = median(source.map((day) => day.strain));
  const target =
    medianStrain == null
      ? null
      : clamp(roundTo(medianStrain, 1), STRAIN_TARGET_MIN, STRAIN_TARGET_MAX);
  const remaining =
    target != null && liveStrain != null ? roundTo(Math.max(0, target - liveStrain), 1) : null;
  const pctUsed =
    target != null && liveStrain != null && target > 0
      ? roundTo((liveStrain / target) * 100, 1)
      : null;
  const copy =
    target == null
      ? null
      : source === stable
        ? `On prior ${zone} days, median strain was ${target.toFixed(1)} when next-day recovery stayed within 5 pts (n=${stableDays}).`
        : `On prior ${zone} days, median strain was ${target.toFixed(1)} (n=${history.length}).`;

  return {
    zone,
    target,
    liveStrain,
    remaining,
    pctUsed,
    sampleDays,
    stableDays,
    state,
    copy,
  };
}

/**
 * Efficiency-adjusted bedtime from the last 14 scored nights, plus a latest-night
 * sleep-debt payoff. GROK-01: locked <7, provisional 7–13, ready ≥14.
 */
export function computeBedtimeGuidance(
  metrics: WhoopDailyMetric[],
  primary: WhoopDailyMetric | null | undefined,
  todayDate: string,
): BedtimeGuidanceSummary {
  const byDay = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    if (metric.day_date > todayDate) continue;
    if (!metric.sleep_end) continue;
    const efficiency = toNum(metric.sleep_efficiency);
    if (efficiency == null) continue;
    const wake = localDayAndMinutes(metric.sleep_end, metric.timezone_offset);
    if (!wake) continue;
    byDay.set(metric.day_date, metric);
  }

  const nights = Array.from(byDay.values())
    .sort((a, b) => b.day_date.localeCompare(a.day_date))
    .slice(0, BEDTIME_WINDOW_NIGHTS);
  const sampleNights = nights.length;
  const state = readinessFromCount(
    sampleNights,
    BEDTIME_PROVISIONAL_NIGHTS,
    BEDTIME_READY_NIGHTS,
  );

  const efficiencies = nights
    .map((night) => toNum(night.sleep_efficiency))
    .filter((value): value is number => value != null)
    .map((value) => value / 100);
  const medianEfficiencyRaw = median(efficiencies);
  const medianEfficiency =
    medianEfficiencyRaw == null
      ? null
      : clamp(medianEfficiencyRaw, BEDTIME_EFFICIENCY_MIN, BEDTIME_EFFICIENCY_MAX);

  const wakeMinutes = nights
    .map((night) =>
      night.sleep_end ? localDayAndMinutes(night.sleep_end, night.timezone_offset)?.minutes : null,
    )
    .filter((value): value is number => value != null);
  const wakeMean = circularMeanMinutes(wakeMinutes);
  const avgWakeMin = wakeMean == null ? null : Math.round(wrapMinutes(wakeMean)) % MINUTES_PER_DAY;

  const needMin = computeTotalSleepNeedMin(primary);
  const inBedNeedMin =
    needMin != null && medianEfficiency != null ? Math.round(needMin / medianEfficiency) : null;
  const bedMin =
    avgWakeMin != null && inBedNeedMin != null
      ? Math.round(wrapMinutes(avgWakeMin - inBedNeedMin))
      : null;
  const windDownMin = bedMin == null ? null : wrapMinutes(bedMin - WIND_DOWN_LEAD_MIN);

  return {
    state,
    sampleNights,
    medianEfficiency,
    avgWakeMin,
    inBedNeedMin,
    bedMin,
    windDownMin,
    payoff: sleepDebtPayoffFromLatest(toNum(primary?.sleep_debt_min), bedMin, medianEfficiency),
  };
}

/** Zone minutes with Z0 kept separate. Returns null when durations are missing. */
export function extractRawZoneMinutes(zoneDurations: unknown): RawHrZoneMinutes | null {
  if (!zoneDurations || typeof zoneDurations !== 'object') return null;
  const obj = zoneDurations as Record<string, unknown>;
  const toMin = (key: string) => {
    const val = Number(obj[key]);
    return Number.isFinite(val) && val > 0 ? Math.round(val / 60_000) : 0;
  };
  const z0 = toMin('zone_zero_milli');
  const z1 = toMin('zone_one_milli');
  const z2 = toMin('zone_two_milli');
  const z3 = toMin('zone_three_milli');
  const z4 = toMin('zone_four_milli');
  const z5 = toMin('zone_five_milli');
  return { z0, z1, z2, z3, z4, z5, total: z0 + z1 + z2 + z3 + z4 + z5 };
}

/** ISO-week and 28-day HR zone totals. Workouts below 90% recorded are dropped. */
export function computeWeeklyHrZones(
  workouts: WhoopWorkout[],
  todayDate: string,
): WeeklyHrZonesSummary {
  const weekStart = isoWeekStartMonday(todayDate);
  const weekEnd = shiftDayDate(weekStart, 6);
  const rollingStart = shiftDayDate(todayDate, -(ROLLING_ZONE_WINDOW_DAYS - 1));

  const weekZones = emptyRawHrZoneMinutes();
  const rolling4wZones = emptyRawHrZoneMinutes();
  let workoutCount = 0;
  let rolling4wWorkouts = 0;

  for (const workout of workouts) {
    if (!workoutPassesQualityFilter(workout)) continue;
    const dayDate = workoutLocalDayDate(workout);
    if (!dayDate) continue;
    const zones = extractRawZoneMinutes(workout.zone_durations) ?? emptyRawHrZoneMinutes();

    if (dayDate >= weekStart && dayDate <= weekEnd) {
      workoutCount += 1;
      addRawHrZoneMinutes(weekZones, zones);
    }
    if (dayDate >= rollingStart && dayDate <= todayDate) {
      rolling4wWorkouts += 1;
      addRawHrZoneMinutes(rolling4wZones, zones);
    }
  }

  const aerobicMin = weekZones.z0 + weekZones.z1 + weekZones.z2 + weekZones.z3;
  const anaerobicMin = weekZones.z4 + weekZones.z5;

  return {
    weekZones,
    aerobicMin,
    anaerobicMin,
    aerobicSharePct:
      weekZones.total > 0 ? Math.round((aerobicMin / weekZones.total) * 100) : null,
    workoutCount,
    locked: weekZones.total < WEEKLY_ZONE_LOCK_MIN,
    rolling4wZones,
    rolling4wWorkouts,
    rolling4wState: readinessFromCount(
      rolling4wWorkouts,
      ROLLING_ZONE_PROVISIONAL_WORKOUTS,
      ROLLING_ZONE_READY_WORKOUTS,
    ),
  };
}

/** Session peak HR as a percent of profile max HR. */
export function computeHrPctOfMax(
  hrBpm: number | string | null | undefined,
  maxHr: number | string | null | undefined,
): number | null {
  const hr = toNum(hrBpm);
  const max = toNum(maxHr);
  if (hr == null || max == null || hr <= 0 || max <= 0) return null;
  return Math.round((hr / max) * 100);
}
