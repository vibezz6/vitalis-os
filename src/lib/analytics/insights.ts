import { getHourInTimeZone, getTimeOfDayFromHour } from '@/lib/format';
import type {
  BaselineMetric,
  CalibrationProgress,
  CurrentVitals,
  DailyEntry,
  DailyEntryRow,
  DaySummary,
  HydrationCorrelation,
  HydrationLog,
  InsightReadiness,
  OSRange,
  PersonalBaselines,
  PersonalInsights,
  QuickNoteItem,
  SleepArchitectureSummary,
  SleepStudyCorrelation,
  StrainLoadSummary,
  StudySession,
  StudySubjectStat,
  StudyTimeOfDayStat,
  TimeOfDay,
  WhoopDailyMetric,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
  WorkoutTimingBucket,
} from '@/types/os';

const TIME_OF_DAY_ORDER: TimeOfDay[] = ['morning', 'afternoon', 'evening', 'night'];

export const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const BASELINE_PROVISIONAL_DAYS = 7;
const BASELINE_READY_DAYS = 14;
const CORRELATION_PROVISIONAL_N = 3;
const CORRELATION_READY_N = 5;

function parseOffsetMin(offset?: string | null): number {
  if (!offset) return 0;
  const trimmed = offset.trim();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

export function localDateAndTimeFromOffset(
  iso: string,
  tzOffset?: string | null,
): { dayDate: string; hour: number; timeOfDay: TimeOfDay } {
  const baseMs = Date.parse(iso);
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const shifted = new Date(safeMs + parseOffsetMin(tzOffset) * 60_000);
  const dayDate = shifted.toISOString().slice(0, 10);
  const hour = shifted.getUTCHours();
  return { dayDate, hour, timeOfDay: getTimeOfDayFromHour(hour) };
}

export function shiftDayDate(dayDate: string, deltaDays: number): string {
  const ms = Date.parse(`${dayDate}T12:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function normalizeQuickNotes(raw: unknown): QuickNoteItem[] {
  if (!Array.isArray(raw)) return [];
  const items: QuickNoteItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!text) continue;
    items.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `qn-${items.length + 1}`,
      text,
      created_at:
        typeof obj.created_at === 'string' && obj.created_at
          ? obj.created_at
          : new Date().toISOString(),
    });
  }
  return items;
}

export function normalizeDailyEntry(row: DailyEntryRow): DailyEntry {
  return {
    ...row,
    quick_notes: normalizeQuickNotes(row.quick_notes),
  };
}

function mean(values: number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((acc, v) => acc + v, 0);
  const factor = 10 ** decimals;
  return Math.round((total / values.length) * factor) / factor;
}

function toNum(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** True when a WHOOP daily row contains real physiological data rather than a 0-strain pairing stub. */
export function isSubstantiveWhoopDay(
  m: WhoopDailyMetric | null | undefined,
): m is WhoopDailyMetric {
  if (!m) return false;
  return (
    toNum(m.recovery_score) != null ||
    toNum(m.sleep_duration_min) != null ||
    (toNum(m.strain) ?? 0) > 0
  );
}

function buildBaselineMetric(
  latestVal: number | null,
  priorSeries30d: number[],
  decimals = 1,
): BaselineMetric {
  const sampleDays = priorSeries30d.length;
  const state: InsightReadiness =
    sampleDays >= BASELINE_READY_DAYS
      ? 'ready'
      : sampleDays >= BASELINE_PROVISIONAL_DAYS
        ? 'provisional'
        : 'locked';

  const baseline30d = state === 'locked' ? null : mean(priorSeries30d, decimals);
  const factor = 10 ** decimals;
  const delta =
    latestVal != null && baseline30d != null
      ? Math.round((latestVal - baseline30d) * factor) / factor
      : null;

  return {
    latest: latestVal != null ? Math.round(latestVal * factor) / factor : null,
    baseline30d,
    delta,
    sampleDays,
    state,
  };
}

export function getWorkoutLocalDayDate(w: WhoopWorkout): string {
  return localDateAndTimeFromOffset(w.start_time, w.timezone_offset).dayDate;
}

export function getWorkoutTimeOfDay(w: WhoopWorkout): TimeOfDay {
  if (
    w.time_of_day === 'morning' ||
    w.time_of_day === 'afternoon' ||
    w.time_of_day === 'evening' ||
    w.time_of_day === 'night'
  ) {
    return w.time_of_day;
  }
  return localDateAndTimeFromOffset(w.start_time, w.timezone_offset).timeOfDay;
}

export function resolveCurrentVitals(
  allMetrics: WhoopDailyMetric[],
  todayDate: string,
): CurrentVitals {
  const substantive = allMetrics.filter(isSubstantiveWhoopDay);
  if (substantive.length === 0) {
    return { primary: null, pendingCycle: null, isHistorical: false, isOpenCycle: false };
  }

  // Ignore any future-dated anomalies > tomorrow
  const valid = substantive.filter((m) => m.day_date <= shiftDayDate(todayDate, 1));
  const sorted = valid.length > 0 ? valid : substantive;
  const newest = sorted[0];

  // Primary cycle = newest row that has a scored recovery (or sleep if no recovery yet)
  const newestScoredRecovery = sorted.find((m) => toNum(m.recovery_score) != null);
  const primary = newestScoredRecovery ?? newest;
  const pendingCycle = newest.id !== primary.id ? newest : null;

  const primaryDayMs = Date.parse(`${primary.day_date}T12:00:00Z`);
  const todayMs = Date.parse(`${todayDate}T12:00:00Z`);
  const ageDays = Math.round((todayMs - primaryDayMs) / 86_400_000);
  const isHistorical = ageDays >= 2;

  const isOpenCycle =
    primary.id === newest.id &&
    primary.cycle_start != null &&
    primary.cycle_end == null &&
    ageDays <= 1;

  return { primary, pendingCycle, isHistorical, isOpenCycle };
}

export function computePersonalInsights(params: {
  range: OSRange;
  todayDate: string;
  timezone?: string;
  allMetrics: WhoopDailyMetric[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions?: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  dailyEntries: DailyEntry[];
  studySessions: StudySession[];
  hydrationLogs: HydrationLog[];
  goalMl: number;
}): PersonalInsights {
  const {
    range,
    todayDate,
    timezone,
    allMetrics: rawMetrics,
    whoopWorkouts,
    workoutSessions = [],
    dailyEntries,
    studySessions,
    hydrationLogs,
    goalMl,
  } = params;

  const allMetrics = rawMetrics.filter(isSubstantiveWhoopDay);
  const cutoffDate = shiftDayDate(todayDate, -(range - 1));
  const cutoff30Date = shiftDayDate(todayDate, -30);
  const cutoff28Date = shiftDayDate(todayDate, -27);
  const cutoff7Date = shiftDayDate(todayDate, -6);

  const metricsByDate = new Map<string, WhoopDailyMetric>();
  for (const m of allMetrics) {
    metricsByDate.set(m.day_date, m);
  }

  const entryByDate = new Map<string, DailyEntry>();
  for (const e of dailyEntries) {
    entryByDate.set(e.day_date, e);
  }

  const rangeMetrics = allMetrics.filter((m) => m.day_date >= cutoffDate && m.day_date <= todayDate);
  const vitals = resolveCurrentVitals(allMetrics, todayDate);
  const latest = vitals.primary;
  const latestDate = latest?.day_date ?? todayDate;

  // Prior days strictly BEFORE latestDate (so today never compares against itself!)
  const prior30Metrics = allMetrics.filter(
    (m) => m.day_date < latestDate && m.day_date >= cutoff30Date,
  );

  // 1. Calibration Progress (computed across substantive WHOOP days, independent of selected range)
  const scoredRecoveryDays = allMetrics.filter((m) => toNum(m.recovery_score) != null).length;
  const scoredSleepDays = allMetrics.filter((m) => toNum(m.sleep_duration_min) != null).length;
  const scoredStrainDays = allMetrics.filter((m) => (toNum(m.strain) ?? 0) > 0).length;
  const priorBaselineDays = prior30Metrics.filter((m) => toNum(m.hrv_rmssd_milli) != null).length;

  const calibration: CalibrationProgress = {
    scoredRecoveryDays,
    scoredSleepDays,
    scoredStrainDays,
    isCalibrating: Boolean(latest?.user_calibrating) || scoredRecoveryDays < 4,
    priorBaselineDays,
    baselineTargetDays: BASELINE_READY_DAYS,
    provisionalTargetDays: BASELINE_PROVISIONAL_DAYS,
    isBaselineReady: priorBaselineDays >= BASELINE_READY_DAYS,
  };

  // 2. 30-Day Rolling Personal Baselines (excluding latest day; gated at >= 7 provisional, >= 14 ready)
  const hrvPrior = prior30Metrics
    .map((m) => toNum(m.hrv_rmssd_milli))
    .filter((v): v is number => v != null);
  const rhrPrior = prior30Metrics
    .map((m) => toNum(m.resting_heart_rate))
    .filter((v): v is number => v != null);
  const sleepPrior = prior30Metrics
    .map((m) => toNum(m.sleep_duration_min))
    .filter((v): v is number => v != null);
  const respPrior = prior30Metrics
    .map((m) => toNum(m.respiratory_rate))
    .filter((v): v is number => v != null);
  const recPrior = prior30Metrics
    .map((m) => toNum(m.recovery_score))
    .filter((v): v is number => v != null);
  const strainPrior = prior30Metrics
    .filter((m) => !(m.cycle_start && !m.cycle_end))
    .map((m) => toNum(m.strain))
    .filter((v): v is number => v != null);

  const baselines: PersonalBaselines = {
    hrv: buildBaselineMetric(toNum(latest?.hrv_rmssd_milli), hrvPrior, 1),
    rhr: buildBaselineMetric(toNum(latest?.resting_heart_rate), rhrPrior, 1),
    sleepMin: buildBaselineMetric(toNum(latest?.sleep_duration_min), sleepPrior, 0),
    respiratoryRate: buildBaselineMetric(toNum(latest?.respiratory_rate), respPrior, 1),
    recovery: buildBaselineMetric(toNum(latest?.recovery_score), recPrior, 0),
    strain: buildBaselineMetric(toNum(latest?.strain), strainPrior, 1),
  };

  // 3. Strain Load (7-day avg vs 28-day avg on completed cycles — honest, no log-ratio ACWR)
  const completedMetrics = allMetrics.filter((m) => {
    const s = toNum(m.strain);
    if (s == null || s <= 0) return false;
    // Exclude any currently open unfinished cycle regardless of day_date
    if (m.cycle_start && !m.cycle_end) return false;
    return true;
  });

  const strains7d = completedMetrics
    .filter((m) => m.day_date >= cutoff7Date)
    .map((m) => toNum(m.strain))
    .filter((v): v is number => v != null);
  const strains28d = completedMetrics
    .filter((m) => m.day_date >= cutoff28Date)
    .map((m) => toNum(m.strain))
    .filter((v): v is number => v != null);

  const avg7d = strains7d.length >= 3 ? mean(strains7d, 1) : null;
  const avg28d = strains28d.length >= 14 ? mean(strains28d, 1) : null;
  const strainLoadState: InsightReadiness =
    strains28d.length >= 21 ? 'ready' : strains28d.length >= 14 ? 'provisional' : 'locked';

  let strainLoadLabel = `Need 14 completed days (${strains28d.length}/14)`;
  if (strainLoadState !== 'locked' && avg7d != null && avg28d != null) {
    const diff = Math.round((avg7d - avg28d) * 10) / 10;
    if (diff > 1.5) strainLoadLabel = 'Higher recent strain';
    else if (diff < -1.5) strainLoadLabel = 'Lighter recent strain';
    else strainLoadLabel = 'Steady weekly load';
  }

  const strainLoad: StrainLoadSummary = {
    avg7d,
    avg28d,
    days7d: strains7d.length,
    days28d: strains28d.length,
    state: strainLoadState,
    label: strainLoadLabel,
  };

  // 4. Sleep Architecture (uses latest running sleep debt only — never summed!)
  const sleepDurations = rangeMetrics
    .map((m) => toNum(m.sleep_duration_min))
    .filter((v): v is number => v != null);
  const deepList = rangeMetrics.map((m) => toNum(m.deep_min)).filter((v): v is number => v != null);
  const remList = rangeMetrics.map((m) => toNum(m.rem_min)).filter((v): v is number => v != null);
  const lightList = rangeMetrics.map((m) => toNum(m.light_min)).filter((v): v is number => v != null);
  const awakeList = rangeMetrics.map((m) => toNum(m.awake_min)).filter((v): v is number => v != null);
  const effList = rangeMetrics
    .map((m) => toNum(m.sleep_efficiency))
    .filter((v): v is number => v != null);
  const consList = rangeMetrics
    .map((m) => toNum(m.sleep_consistency))
    .filter((v): v is number => v != null);
  const cyclesList = rangeMetrics
    .map((m) => toNum(m.sleep_cycles))
    .filter((v): v is number => v != null);
  const distList = rangeMetrics
    .map((m) => toNum(m.sleep_disturbances))
    .filter((v): v is number => v != null);

  const latestSleepRow = rangeMetrics.find((m) => toNum(m.sleep_duration_min) != null) ?? latest;

  const sleep: SleepArchitectureSummary = {
    avgDurationMin: mean(sleepDurations, 0),
    avgDeepMin: mean(deepList, 0),
    avgRemMin: mean(remList, 0),
    avgLightMin: mean(lightList, 0),
    avgAwakeMin: mean(awakeList, 0),
    avgEfficiency: mean(effList, 0),
    avgConsistency: mean(consList, 0),
    latestDebtMin: toNum(latestSleepRow?.sleep_debt_min),
    avgCycles: mean(cyclesList, 1),
    avgDisturbances: mean(distList, 1),
    sampleDays: sleepDurations.length,
  };

  // 5. Workout Timing Analysis (WHOOP + deduplicated manual strength sessions)
  interface UnifiedWorkout {
    dayDate: string;
    startMs: number;
    timeOfDay: TimeOfDay;
    strain: number | null;
  }

  const unifiedWorkouts: UnifiedWorkout[] = [];
  for (const w of whoopWorkouts) {
    const dayDate = getWorkoutLocalDayDate(w);
    if (dayDate < cutoffDate) continue;
    unifiedWorkouts.push({
      dayDate,
      startMs: Date.parse(w.start_time) || 0,
      timeOfDay: getWorkoutTimeOfDay(w),
      strain: toNum(w.strain),
    });
  }

  for (const s of workoutSessions) {
    if (s.day_date < cutoffDate) continue;
    const sMs = Date.parse(s.started_at) || 0;
    // Deduplicate manual sessions that overlap a synced WHOOP workout within 90 minutes
    const overlapsWhoop = unifiedWorkouts.some(
      (uw) => uw.dayDate === s.day_date && Math.abs(uw.startMs - sMs) <= 90 * 60_000,
    );
    if (overlapsWhoop) continue;
    const localHour = timezone ? getHourInTimeZone(s.started_at, timezone) : new Date(sMs).getHours();
    unifiedWorkouts.push({
      dayDate: s.day_date,
      startMs: sMs,
      timeOfDay: getTimeOfDayFromHour(localHour),
      strain: null,
    });
  }

  const timingAccum = new Map<
    TimeOfDay,
    {
      count: number;
      pairedDates: Set<string>;
      strains: number[];
      nextRec: number[];
      nextHrvDelta: number[];
      nextRhrDelta: number[];
      nightDeepRem: number[];
      nightEff: number[];
      nextRating: number[];
    }
  >();

  for (const tod of TIME_OF_DAY_ORDER) {
    timingAccum.set(tod, {
      count: 0,
      pairedDates: new Set(),
      strains: [],
      nextRec: [],
      nextHrvDelta: [],
      nextRhrDelta: [],
      nightDeepRem: [],
      nightEff: [],
      nextRating: [],
    });
  }

  for (const w of unifiedWorkouts) {
    const acc = timingAccum.get(w.timeOfDay)!;
    acc.count += 1;
    if (w.strain != null) acc.strains.push(w.strain);

    const nextDay = shiftDayDate(w.dayDate, 1);
    const nextMetrics = metricsByDate.get(nextDay);
    if (nextMetrics && !acc.pairedDates.has(w.dayDate)) {
      acc.pairedDates.add(w.dayDate);
      const nr = toNum(nextMetrics.recovery_score);
      if (nr != null) acc.nextRec.push(nr);

      const nhrv = toNum(nextMetrics.hrv_rmssd_milli);
      if (nhrv != null && baselines.hrv.baseline30d != null) {
        acc.nextHrvDelta.push(nhrv - baselines.hrv.baseline30d);
      }

      const nrhr = toNum(nextMetrics.resting_heart_rate);
      if (nrhr != null && baselines.rhr.baseline30d != null) {
        acc.nextRhrDelta.push(nrhr - baselines.rhr.baseline30d);
      }

      const deep = toNum(nextMetrics.deep_min);
      const rem = toNum(nextMetrics.rem_min);
      if (deep != null && rem != null) {
        acc.nightDeepRem.push(deep + rem);
      }

      const eff = toNum(nextMetrics.sleep_efficiency);
      if (eff != null) acc.nightEff.push(eff);

      const nextEntry = entryByDate.get(nextDay);
      if (nextEntry?.day_rating != null) {
        acc.nextRating.push(nextEntry.day_rating);
      }
    }
  }

  const timingBuckets: WorkoutTimingBucket[] = TIME_OF_DAY_ORDER.map((bucket) => {
    const acc = timingAccum.get(bucket)!;
    return {
      bucket,
      label: TIME_OF_DAY_LABELS[bucket],
      workoutCount: acc.count,
      pairedDays: acc.pairedDates.size,
      avgStrain: mean(acc.strains, 1),
      avgNextDayRecovery: mean(acc.nextRec, 0),
      avgNextDayHrvDelta: mean(acc.nextHrvDelta, 1),
      avgNextDayRhrDelta: mean(acc.nextRhrDelta, 1),
      avgNightDeepRemMin: mean(acc.nightDeepRem, 0),
      avgNightEfficiency: mean(acc.nightEff, 0),
      avgNextDayRating: mean(acc.nextRating, 1),
    };
  });

  const readyTimingBuckets = timingBuckets.filter(
    (b) => b.pairedDays >= CORRELATION_READY_N && b.avgNextDayRecovery != null,
  );
  const provisionalTimingBuckets = timingBuckets.filter(
    (b) => b.pairedDays >= CORRELATION_PROVISIONAL_N && b.avgNextDayRecovery != null,
  );

  const timingState: InsightReadiness =
    readyTimingBuckets.length >= 2
      ? 'ready'
      : provisionalTimingBuckets.length >= 2
        ? 'provisional'
        : 'locked';

  let bestTimingBucket: TimeOfDay | null = null;
  let timingSummary = `Log ${CORRELATION_READY_N}+ workouts in at least two time windows to compare next-day recovery.`;

  const activeTimingBuckets =
    timingState === 'ready' ? readyTimingBuckets : provisionalTimingBuckets;
  if (activeTimingBuckets.length >= 2) {
    const sorted = [...activeTimingBuckets].sort(
      (a, b) => (b.avgNextDayRecovery ?? 0) - (a.avgNextDayRecovery ?? 0),
    );
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    bestTimingBucket = best.bucket;
    const diff = Math.round((best.avgNextDayRecovery ?? 0) - (worst.avgNextDayRecovery ?? 0));
    const prefix = timingState === 'provisional' ? 'Early signal: ' : 'Observed difference: ';
    timingSummary = `${prefix}${best.label} workouts averaged ${best.avgNextDayRecovery}% next-day recovery (n=${best.pairedDays}) vs ${worst.avgNextDayRecovery}% after ${worst.label.toLowerCase()} workouts (n=${worst.pairedDays}, ${diff >= 0 ? `+${diff}%` : `${diff}%`}).`;
  }

  // 6. Sleep -> Study & Cognitive Output
  const rangeStudies = studySessions.filter((s) => s.day_date >= cutoffDate);
  const studyByDay = new Map<string, StudySession[]>();
  for (const s of rangeStudies) {
    const arr = studyByDay.get(s.day_date) ?? [];
    arr.push(s);
    studyByDay.set(s.day_date, arr);
  }

  const highSleepStudyMins: number[] = [];
  const lowSleepStudyMins: number[] = [];
  const highSleepFocus: number[] = [];
  const lowSleepFocus: number[] = [];
  const highSleepRatings: number[] = [];
  const lowSleepRatings: number[] = [];
  let highSleepDays = 0;
  let lowSleepDays = 0;

  for (const m of rangeMetrics) {
    const dur = toNum(m.sleep_duration_min);
    if (dur == null) continue;
    const dayStudies = studyByDay.get(m.day_date) ?? [];
    const dayStudyMin = dayStudies.reduce((acc, s) => acc + s.duration_min, 0);
    const dayFocusVals = dayStudies
      .map((s) => s.focus_rating)
      .filter((v): v is number => v != null);
    const dayEntry = entryByDate.get(m.day_date);

    if (dur >= 450) {
      highSleepDays += 1;
      if (dayStudies.length > 0) highSleepStudyMins.push(dayStudyMin);
      highSleepFocus.push(...dayFocusVals);
      if (dayEntry?.day_rating != null) highSleepRatings.push(dayEntry.day_rating);
    } else if (dur < 420) {
      lowSleepDays += 1;
      if (dayStudies.length > 0) lowSleepStudyMins.push(dayStudyMin);
      lowSleepFocus.push(...dayFocusVals);
      if (dayEntry?.day_rating != null) lowSleepRatings.push(dayEntry.day_rating);
    }
  }

  const studyByTod: StudyTimeOfDayStat[] = TIME_OF_DAY_ORDER.map((bucket) => {
    const list = rangeStudies.filter((s) => {
      const tod =
        s.time_of_day === 'morning' ||
        s.time_of_day === 'afternoon' ||
        s.time_of_day === 'evening' ||
        s.time_of_day === 'night'
          ? s.time_of_day
          : timezone ? getTimeOfDayFromHour(getHourInTimeZone(s.started_at, timezone)) : localDateAndTimeFromOffset(s.started_at, null).timeOfDay;
      return tod === bucket;
    });
    const focusVals = list.map((s) => s.focus_rating).filter((v): v is number => v != null);
    return {
      bucket,
      label: TIME_OF_DAY_LABELS[bucket],
      sessionCount: list.length,
      totalMinutes: list.reduce((acc, s) => acc + s.duration_min, 0),
      avgFocus: mean(focusVals, 1),
    };
  });

  // Case-insensitive subject grouping preserving first-seen display capitalization
  const subjectMap = new Map<string, { label: string; count: number; mins: number; focus: number[] }>();
  for (const s of rangeStudies) {
    const display = s.subject.trim() || 'General';
    const key = display.toLowerCase();
    const curr = subjectMap.get(key) ?? { label: display, count: 0, mins: 0, focus: [] };
    curr.count += 1;
    curr.mins += s.duration_min;
    if (s.focus_rating != null) curr.focus.push(s.focus_rating);
    subjectMap.set(key, curr);
  }

  const bySubject: StudySubjectStat[] = Array.from(subjectMap.values())
    .map((stat) => ({
      subject: stat.label,
      sessionCount: stat.count,
      totalMinutes: stat.mins,
      avgFocus: mean(stat.focus, 1),
    }))
    .sort((a, b) => b.totalMinutes - a.totalMinutes)
    .slice(0, 6);

  const qualifyingStudyWindows = studyByTod.filter(
    (w) => w.sessionCount >= CORRELATION_PROVISIONAL_N && w.avgFocus != null,
  );
  const bestStudyWindow =
    qualifyingStudyWindows.length >= 2
      ? [...qualifyingStudyWindows].sort((a, b) => (b.avgFocus ?? 0) - (a.avgFocus ?? 0))[0].bucket
      : null;

  const sleepStudyState: InsightReadiness =
    highSleepStudyMins.length >= CORRELATION_READY_N &&
    lowSleepStudyMins.length >= CORRELATION_READY_N
      ? 'ready'
      : highSleepStudyMins.length >= CORRELATION_PROVISIONAL_N &&
          lowSleepStudyMins.length >= CORRELATION_PROVISIONAL_N
        ? 'provisional'
        : 'locked';

  const highSleepAvgFocus = mean(highSleepFocus, 1);
  const lowSleepAvgFocus = mean(lowSleepFocus, 1);
  const allStudyFocus = rangeStudies
    .map((s) => s.focus_rating)
    .filter((v): v is number => v != null);

  let sleepStudySummary = `Need ${CORRELATION_READY_N}+ study days after both 7.5h+ and <7h sleep nights to compare cognitive focus.`;
  if (sleepStudyState !== 'locked' && highSleepAvgFocus != null && lowSleepAvgFocus != null) {
    const diff = Math.round((highSleepAvgFocus - lowSleepAvgFocus) * 10) / 10;
    const prefix = sleepStudyState === 'provisional' ? 'Early signal: ' : 'Observed difference: ';
    sleepStudySummary = `${prefix}7.5h+ sleep averaged ${highSleepAvgFocus}/5 focus (n=${highSleepFocus.length}) vs ${lowSleepAvgFocus}/5 under 7h (n=${lowSleepFocus.length}, ${diff >= 0 ? `+${diff}` : diff}).`;
  }

  const sleepToStudy: SleepStudyCorrelation = {
    state: sleepStudyState,
    minGroupSamples: CORRELATION_READY_N,
    highSleepDays,
    lowSleepDays,
    highSleepStudyDays: highSleepStudyMins.length,
    lowSleepStudyDays: lowSleepStudyMins.length,
    highSleepAvgStudyMin: mean(highSleepStudyMins, 0),
    lowSleepAvgStudyMin: mean(lowSleepStudyMins, 0),
    highSleepAvgFocus,
    lowSleepAvgFocus,
    highSleepAvgDayRating: mean(highSleepRatings, 1),
    lowSleepAvgDayRating: mean(lowSleepRatings, 1),
    totalStudyMinutes: rangeStudies.reduce((acc, s) => acc + s.duration_min, 0),
    totalStudySessions: rangeStudies.length,
    avgStudyFocus: mean(allStudyFocus, 1),
    byTimeOfDay: studyByTod,
    bySubject,
    bestStudyWindow,
    summary: sleepStudySummary,
  };

  // 7. Hydration -> Next-Day Recovery & RHR
  const waterByDay = new Map<string, number>();
  for (const h of hydrationLogs) {
    if (h.day_date < cutoffDate) continue;
    waterByDay.set(h.day_date, (waterByDay.get(h.day_date) ?? 0) + h.amount_ml);
  }

  const highHydRec: number[] = [];
  const lowHydRec: number[] = [];
  const highHydRhr: number[] = [];
  const lowHydRhr: number[] = [];
  const thresholdMl = goalMl * 0.9;

  for (const [dayDate, ml] of waterByDay.entries()) {
    // Only treat days with >= 2 logged entries/bottles (>= 1000ml) as genuinely tracked lower-intake days
    if (ml < 500) continue;
    const nextMetrics = metricsByDate.get(shiftDayDate(dayDate, 1));
    if (!nextMetrics) continue;
    const nr = toNum(nextMetrics.recovery_score);
    const nrhr = toNum(nextMetrics.resting_heart_rate);
    if (ml >= thresholdMl) {
      if (nr != null) highHydRec.push(nr);
      if (nrhr != null) highHydRhr.push(nrhr);
    } else {
      if (nr != null) lowHydRec.push(nr);
      if (nrhr != null) lowHydRhr.push(nrhr);
    }
  }

  const hydrationState: InsightReadiness =
    highHydRec.length >= CORRELATION_READY_N && lowHydRec.length >= CORRELATION_READY_N
      ? 'ready'
      : highHydRec.length >= CORRELATION_PROVISIONAL_N &&
          lowHydRec.length >= CORRELATION_PROVISIONAL_N
        ? 'provisional'
        : 'locked';

  const highHydNextRec = mean(highHydRec, 0);
  const lowHydNextRec = mean(lowHydRec, 0);
  let hydrationSummary = `Need ${CORRELATION_READY_N}+ paired days in both goal-met (≥90%) and lower-hydration groups.`;
  if (hydrationState !== 'locked' && highHydNextRec != null && lowHydNextRec != null) {
    const diff = Math.round(highHydNextRec - lowHydNextRec);
    const prefix = hydrationState === 'provisional' ? 'Early signal: ' : 'Observed difference: ';
    hydrationSummary = `${prefix}Goal-met days preceded ${highHydNextRec}% recovery (n=${highHydRec.length}) vs ${lowHydNextRec}% on lower-intake days (n=${lowHydRec.length}, ${diff >= 0 ? `+${diff}%` : `${diff}%`}).`;
  }

  const hydrationImpact: HydrationCorrelation = {
    state: hydrationState,
    minGroupSamples: CORRELATION_READY_N,
    loggedDays: waterByDay.size,
    highHydrationDays: highHydRec.length,
    lowHydrationDays: lowHydRec.length,
    highHydrationNextRecovery: highHydNextRec,
    lowHydrationNextRecovery: lowHydNextRec,
    highHydrationNextRhr: mean(highHydRhr, 1),
    lowHydrationNextRhr: mean(lowHydRhr, 1),
    summary: hydrationSummary,
  };

  const rangeHrvs = rangeMetrics
    .map((m) => toNum(m.hrv_rmssd_milli))
    .filter((v): v is number => v != null);
  const rangeRhrs = rangeMetrics
    .map((m) => toNum(m.resting_heart_rate))
    .filter((v): v is number => v != null);

  return {
    range,
    syncedDaysInRange: rangeMetrics.length,
    calibration,
    baselines,
    strainLoad,
    sleep,
    workoutTiming: {
      state: timingState,
      minBucketSamples: CORRELATION_READY_N,
      qualifyingBuckets: readyTimingBuckets.length,
      buckets: timingBuckets,
      totalWorkouts: unifiedWorkouts.length,
      bestBucket: bestTimingBucket,
      summary: timingSummary,
    },
    sleepToStudy,
    hydrationImpact,
    hrvPeak: rangeHrvs.length > 0 ? Math.round(Math.max(...rangeHrvs)) : null,
    rhrFloor: rangeRhrs.length > 0 ? Math.round(Math.min(...rangeRhrs)) : null,
  };
}

export function buildDayArchive(params: {
  todayDate: string;
  historyMetrics: WhoopDailyMetric[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  hydrationByDay: Record<string, number>;
  dailyEntries: DailyEntry[];
  studySessions: StudySession[];
}): DaySummary[] {
  const dateSet = new Set<string>([params.todayDate]);
  const whoopByDate = new Map<string, WhoopDailyMetric>();
  for (const m of params.historyMetrics) {
    if (!isSubstantiveWhoopDay(m)) continue;
    dateSet.add(m.day_date);
    whoopByDate.set(m.day_date, m);
  }

  const whoopWorkoutsByDate = new Map<string, WhoopWorkout[]>();
  for (const w of params.whoopWorkouts) {
    const day = getWorkoutLocalDayDate(w);
    dateSet.add(day);
    const list = whoopWorkoutsByDate.get(day) ?? [];
    list.push(w);
    whoopWorkoutsByDate.set(day, list);
  }

  const sessionsByDate = new Map<string, Array<WorkoutSession & { sets: WorkoutSet[] }>>();
  for (const s of params.workoutSessions) {
    const day = s.day_date;
    dateSet.add(day);
    const list = sessionsByDate.get(day) ?? [];
    list.push(s);
    sessionsByDate.set(day, list);
  }

  for (const day of Object.keys(params.hydrationByDay)) {
    if ((params.hydrationByDay[day] ?? 0) > 0) dateSet.add(day);
  }

  const entryByDate = new Map<string, DailyEntry>();
  for (const e of params.dailyEntries) {
    dateSet.add(e.day_date);
    entryByDate.set(e.day_date, e);
  }

  const studyByDate = new Map<string, StudySession[]>();
  for (const s of params.studySessions) {
    dateSet.add(s.day_date);
    const list = studyByDate.get(s.day_date) ?? [];
    list.push(s);
    studyByDate.set(s.day_date, list);
  }

  const sortedDates = Array.from(dateSet).sort((a, b) => (a < b ? 1 : -1));

  return sortedDates.map((dayDate) => {
    const studies = studyByDate.get(dayDate) ?? [];
    return {
      dayDate,
      whoop: whoopByDate.get(dayDate) ?? null,
      whoopWorkouts: whoopWorkoutsByDate.get(dayDate) ?? [],
      workoutSessions: sessionsByDate.get(dayDate) ?? [],
      hydrationMl: params.hydrationByDay[dayDate] ?? 0,
      studySessions: studies,
      studyMinutes: studies.reduce((acc, s) => acc + s.duration_min, 0),
      entry: entryByDate.get(dayDate) ?? null,
    };
  });
}
