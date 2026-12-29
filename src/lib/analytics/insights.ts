import { toLocalDateAndHour } from '@/lib/whoop/client';
import type {
  ACWRMetrics,
  BaselineMetric,
  DailyEntry,
  DailyEntryRow,
  DaySummary,
  HydrationCorrelation,
  HydrationLog,
  OSRange,
  PersonalBaselines,
  PersonalInsights,
  QuickNoteItem,
  SleepArchitectureSummary,
  SleepStudyCorrelation,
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

function buildBaselineMetric(
  latestVal: number | null,
  series30d: number[],
  decimals = 1,
): BaselineMetric {
  const baseline30d = mean(series30d, decimals);
  const factor = 10 ** decimals;
  const delta =
    latestVal != null && baseline30d != null
      ? Math.round((latestVal - baseline30d) * factor) / factor
      : null;
  return {
    latest: latestVal != null ? Math.round(latestVal * factor) / factor : null,
    baseline30d,
    delta,
    sampleDays: series30d.length,
  };
}

export function getWorkoutLocalDayDate(w: WhoopWorkout): string {
  return toLocalDateAndHour(w.start_time, w.timezone_offset).dayDate;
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
  return toLocalDateAndHour(w.start_time, w.timezone_offset).timeOfDay;
}

export function computePersonalInsights(params: {
  range: OSRange;
  todayDate: string;
  allMetrics: WhoopDailyMetric[]; // sorted newest first, up to 90+ days
  whoopWorkouts: WhoopWorkout[];
  dailyEntries: DailyEntry[];
  studySessions: StudySession[];
  hydrationLogs: HydrationLog[];
  baseWaterGoalMl: number;
}): PersonalInsights {
  const {
    range,
    todayDate,
    allMetrics,
    whoopWorkouts,
    dailyEntries,
    studySessions,
    hydrationLogs,
    baseWaterGoalMl,
  } = params;

  const cutoffDate = shiftDayDate(todayDate, -(range - 1));
  const cutoff30Date = shiftDayDate(todayDate, -29);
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

  const rangeMetrics = allMetrics.filter((m) => m.day_date >= cutoffDate);
  const last30Metrics = allMetrics.filter((m) => m.day_date >= cutoff30Date);
  const latest = allMetrics[0] ?? null;

  // 1. 30-Day Rolling Personal Baselines
  const hrv30 = last30Metrics.map((m) => toNum(m.hrv_rmssd_milli)).filter((v): v is number => v != null);
  const rhr30 = last30Metrics.map((m) => toNum(m.resting_heart_rate)).filter((v): v is number => v != null);
  const sleep30 = last30Metrics.map((m) => toNum(m.sleep_duration_min)).filter((v): v is number => v != null);
  const resp30 = last30Metrics.map((m) => toNum(m.respiratory_rate)).filter((v): v is number => v != null);
  const rec30 = last30Metrics.map((m) => toNum(m.recovery_score)).filter((v): v is number => v != null);
  const strain30 = last30Metrics.map((m) => toNum(m.strain)).filter((v): v is number => v != null);

  const baselines: PersonalBaselines = {
    hrv: buildBaselineMetric(toNum(latest?.hrv_rmssd_milli), hrv30, 1),
    rhr: buildBaselineMetric(toNum(latest?.resting_heart_rate), rhr30, 1),
    sleepMin: buildBaselineMetric(toNum(latest?.sleep_duration_min), sleep30, 0),
    respiratoryRate: buildBaselineMetric(toNum(latest?.respiratory_rate), resp30, 1),
    recovery: buildBaselineMetric(toNum(latest?.recovery_score), rec30, 0),
    strain: buildBaselineMetric(toNum(latest?.strain), strain30, 1),
  };

  // 2. Acute:Chronic Workload Ratio (7d / 28d Strain)
  const acuteStrains = allMetrics
    .filter((m) => m.day_date >= cutoff7Date)
    .map((m) => toNum(m.strain))
    .filter((v): v is number => v != null);
  const chronicStrains = allMetrics
    .filter((m) => m.day_date >= cutoff28Date)
    .map((m) => toNum(m.strain))
    .filter((v): v is number => v != null);

  const acute7d = mean(acuteStrains, 1);
  const chronic28d = mean(chronicStrains, 1);
  let acwr: ACWRMetrics;
  if (
    acute7d != null &&
    chronic28d != null &&
    chronic28d > 0 &&
    acuteStrains.length >= 3 &&
    chronicStrains.length >= 7
  ) {
    const ratio = Math.round((acute7d / chronic28d) * 100) / 100;
    let status: ACWRMetrics['status'] = 'optimal';
    let label = 'Optimal build';
    if (ratio < 0.8) {
      status = 'undertraining';
      label = 'Recovery / Taper';
    } else if (ratio <= 1.3) {
      status = 'optimal';
      label = 'Optimal build';
    } else if (ratio <= 1.5) {
      status = 'caution';
      label = 'Elevated load';
    } else {
      status = 'overreaching';
      label = 'Overreaching risk';
    }
    acwr = {
      acute7d,
      chronic28d,
      ratio,
      acuteDays: acuteStrains.length,
      chronicDays: chronicStrains.length,
      status,
      label,
    };
  } else {
    acwr = {
      acute7d,
      chronic28d,
      ratio: null,
      acuteDays: acuteStrains.length,
      chronicDays: chronicStrains.length,
      status: 'insufficient',
      label: `Need 7+ synced days (${chronicStrains.length}/7)`,
    };
  }

  // 3. Sleep Architecture & Cumulative Debt
  const sleepDurations = rangeMetrics.map((m) => toNum(m.sleep_duration_min)).filter((v): v is number => v != null);
  const deepList = rangeMetrics.map((m) => toNum(m.deep_min)).filter((v): v is number => v != null);
  const remList = rangeMetrics.map((m) => toNum(m.rem_min)).filter((v): v is number => v != null);
  const lightList = rangeMetrics.map((m) => toNum(m.light_min)).filter((v): v is number => v != null);
  const awakeList = rangeMetrics.map((m) => toNum(m.awake_min)).filter((v): v is number => v != null);
  const effList = rangeMetrics.map((m) => toNum(m.sleep_efficiency)).filter((v): v is number => v != null);
  const consList = rangeMetrics.map((m) => toNum(m.sleep_consistency)).filter((v): v is number => v != null);
  const debtList = rangeMetrics.map((m) => toNum(m.sleep_debt_min)).filter((v): v is number => v != null);
  const cyclesList = rangeMetrics.map((m) => toNum(m.sleep_cycles)).filter((v): v is number => v != null);
  const distList = rangeMetrics.map((m) => toNum(m.sleep_disturbances)).filter((v): v is number => v != null);

  const debt7d = allMetrics
    .filter((m) => m.day_date >= cutoff7Date)
    .map((m) => toNum(m.sleep_debt_min))
    .filter((v): v is number => v != null);

  const sleep: SleepArchitectureSummary = {
    avgDurationMin: mean(sleepDurations, 0),
    avgDeepMin: mean(deepList, 0),
    avgRemMin: mean(remList, 0),
    avgLightMin: mean(lightList, 0),
    avgAwakeMin: mean(awakeList, 0),
    avgEfficiency: mean(effList, 0),
    avgConsistency: mean(consList, 0),
    avgDebtMin: mean(debtList, 0),
    latestDebtMin: toNum(latest?.sleep_debt_min),
    cumulativeDebt7dMin: debt7d.length > 0 ? Math.round(debt7d.reduce((a, b) => a + b, 0)) : null,
    avgCycles: mean(cyclesList, 1),
    avgDisturbances: mean(distList, 1),
    sampleDays: sleepDurations.length,
  };

  // 4. Workout Timing Analysis (Morning / Afternoon / Evening / Night -> Next-Day Recovery & That Night's Sleep)
  const rangeWorkouts = whoopWorkouts.filter((w) => getWorkoutLocalDayDate(w) >= cutoffDate);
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

  for (const w of rangeWorkouts) {
    const tod = getWorkoutTimeOfDay(w);
    const acc = timingAccum.get(tod)!;
    acc.count += 1;
    const s = toNum(w.strain);
    if (s != null) acc.strains.push(s);

    const workoutDay = getWorkoutLocalDayDate(w);
    const nextDay = shiftDayDate(workoutDay, 1);
    const nextMetrics = metricsByDate.get(nextDay);
    if (nextMetrics && !acc.pairedDates.has(workoutDay)) {
      acc.pairedDates.add(workoutDay);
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

  const qualifyingBuckets = timingBuckets.filter(
    (b) => b.pairedDays >= 2 && b.avgNextDayRecovery != null,
  );
  let bestTimingBucket: TimeOfDay | null = null;
  let timingSummary =
    rangeWorkouts.length === 0
      ? 'No WHOOP workouts synced in this window yet.'
      : `Logged ${rangeWorkouts.length} workout${rangeWorkouts.length === 1 ? '' : 's'} — need at least 2 paired days across multiple time windows to compare next-day recovery.`;

  if (qualifyingBuckets.length >= 2) {
    const sorted = [...qualifyingBuckets].sort(
      (a, b) => (b.avgNextDayRecovery ?? 0) - (a.avgNextDayRecovery ?? 0),
    );
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    bestTimingBucket = best.bucket;
    const diff = Math.round((best.avgNextDayRecovery ?? 0) - (worst.avgNextDayRecovery ?? 0));
    timingSummary = `${best.label} workouts precede ${best.avgNextDayRecovery}% avg next-day recovery (n=${best.pairedDays}), ${diff >= 0 ? `+${diff}%` : `${diff}%`} vs ${worst.label.toLowerCase()} workouts (n=${worst.pairedDays}).`;
  } else if (qualifyingBuckets.length === 1) {
    const only = qualifyingBuckets[0];
    bestTimingBucket = only.bucket;
    timingSummary = `${only.label} sessions average ${only.avgNextDayRecovery}% next-day recovery across n=${only.pairedDays} days. Sync sessions in another time window to compare.`;
  }

  // 5. Sleep -> Study & Cognitive Output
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
          : toLocalDateAndHour(s.started_at, null).timeOfDay;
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

  const subjectMap = new Map<string, { count: number; mins: number; focus: number[] }>();
  for (const s of rangeStudies) {
    const key = s.subject.trim() || 'General';
    const curr = subjectMap.get(key) ?? { count: 0, mins: 0, focus: [] };
    curr.count += 1;
    curr.mins += s.duration_min;
    if (s.focus_rating != null) curr.focus.push(s.focus_rating);
    subjectMap.set(key, curr);
  }
  const bySubject: StudySubjectStat[] = Array.from(subjectMap.entries())
    .map(([subject, stat]) => ({
      subject,
      sessionCount: stat.count,
      totalMinutes: stat.mins,
      avgFocus: mean(stat.focus, 1),
    }))
    .sort((a, b) => b.totalMinutes - a.totalMinutes)
    .slice(0, 6);

  const qualifyingStudyWindows = studyByTod.filter((w) => w.sessionCount >= 2 && w.avgFocus != null);
  const bestStudyWindow =
    qualifyingStudyWindows.length > 0
      ? [...qualifyingStudyWindows].sort((a, b) => (b.avgFocus ?? 0) - (a.avgFocus ?? 0))[0].bucket
      : null;

  const allStudyFocus = rangeStudies.map((s) => s.focus_rating).filter((v): v is number => v != null);
  const highSleepAvgFocus = mean(highSleepFocus, 1);
  const lowSleepAvgFocus = mean(lowSleepFocus, 1);

  let sleepStudySummary =
    rangeStudies.length === 0
      ? 'Log study sessions in Journal or Home to unlock sleep-to-focus insights.'
      : `${rangeStudies.length} study session${rangeStudies.length === 1 ? '' : 's'} logged (${Math.round(rangeStudies.reduce((a, s) => a + s.duration_min, 0) / 60 * 10) / 10}h total). Need synced sleep days on both 7.5h+ and <7h nights to compare focus.`;

  if (highSleepAvgFocus != null && lowSleepAvgFocus != null) {
    const diff = Math.round((highSleepAvgFocus - lowSleepAvgFocus) * 10) / 10;
    sleepStudySummary = `7.5h+ sleep averages ${highSleepAvgFocus}/5 study focus (n=${highSleepFocus.length}) vs ${lowSleepAvgFocus}/5 under 7h (n=${lowSleepFocus.length}, ${diff >= 0 ? `+${diff}` : diff}).`;
  } else if (bestStudyWindow) {
    const bestWin = studyByTod.find((w) => w.bucket === bestStudyWindow)!;
    sleepStudySummary = `Peak study focus occurs in the ${bestWin.label.toLowerCase()} (${bestWin.avgFocus}/5 across n=${bestWin.sessionCount} sessions).`;
  }

  const sleepToStudy: SleepStudyCorrelation = {
    highSleepDays,
    lowSleepDays,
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

  // 6. Hydration Correlation -> Next-Day Recovery & RHR
  const waterByDay = new Map<string, number>();
  for (const h of hydrationLogs) {
    if (h.day_date < cutoffDate) continue;
    waterByDay.set(h.day_date, (waterByDay.get(h.day_date) ?? 0) + h.amount_ml);
  }

  const highHydRec: number[] = [];
  const lowHydRec: number[] = [];
  const highHydRhr: number[] = [];
  const lowHydRhr: number[] = [];
  const thresholdMl = baseWaterGoalMl * 0.9;

  for (const [dayDate, ml] of waterByDay.entries()) {
    if (ml <= 0) continue;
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

  const highHydNextRec = mean(highHydRec, 0);
  const lowHydNextRec = mean(lowHydRec, 0);
  let hydrationSummary =
    waterByDay.size === 0
      ? 'Log daily water intake to measure hydration impact on next-day recovery and RHR.'
      : `Logged hydration on ${waterByDay.size} day${waterByDay.size === 1 ? '' : 's'} — need paired next-day WHOOP recoveries on both ≥90% goal and lower-intake days.`;

  if (highHydNextRec != null && lowHydNextRec != null) {
    const diff = Math.round(highHydNextRec - lowHydNextRec);
    hydrationSummary = `Days hitting ≥90% water goal precede ${highHydNextRec}% next-day recovery (n=${highHydRec.length}) vs ${lowHydNextRec}% on lower-intake days (n=${lowHydRec.length}, ${diff >= 0 ? `+${diff}%` : `${diff}%`}).`;
  }

  const hydrationImpact: HydrationCorrelation = {
    highHydrationDays: highHydRec.length,
    lowHydrationDays: lowHydRec.length,
    highHydrationNextRecovery: highHydNextRec,
    lowHydrationNextRecovery: lowHydNextRec,
    highHydrationNextRhr: mean(highHydRhr, 1),
    lowHydrationNextRhr: mean(lowHydRhr, 1),
    summary: hydrationSummary,
  };

  const rangeHrvs = rangeMetrics.map((m) => toNum(m.hrv_rmssd_milli)).filter((v): v is number => v != null);
  const rangeRhrs = rangeMetrics.map((m) => toNum(m.resting_heart_rate)).filter((v): v is number => v != null);

  return {
    range,
    syncedDaysInRange: rangeMetrics.length,
    baselines,
    acwr,
    sleep,
    workoutTiming: {
      buckets: timingBuckets,
      totalWorkouts: rangeWorkouts.length,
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
    const day = s.started_at.slice(0, 10);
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
