import {
  computeHabitAdherenceWindow,
  getWorkoutLocalDayDate,
  shiftDayDate,
} from '@/lib/analytics/insights';
import { formatDateInTimeZone, formatMinutes, getHourInTimeZone } from '@/lib/format';
import { computeSetVolumeLb } from '@/lib/gym/catalog';
import type {
  DesktopActivityBlock,
  DesktopDayRollup,
  ExerciseUnit,
  Habit,
  HabitLog,
  LoadType,
  PersonalRecord,
  WhoopDailyMetric,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';

const NOTES_MAX_CHARS = 2000;
const PEAK_HOUR_MIN_DEEP_WORK_MIN = 15;
const PR_NAME_LIMIT = 4;
const WORKOUT_DEDUP_MS = 90 * 60_000;
const LOAD_TYPES: readonly LoadType[] = ['bodyweight', 'added', 'per_hand', 'total'];

export interface WeeklyDigestInput {
  weekStart: string;
  todayDate: string;
  timezone: string;
  allMetrics: WhoopDailyMetric[];
  desktopDays: DesktopDayRollup[];
  desktopBlocks?: DesktopActivityBlock[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  personalRecords: PersonalRecord[];
  habits: Habit[];
  habitLogs: HabitLog[];
  travelFrom?: string | null;
  travelUntil?: string | null;
}

export interface WeeklyDigest {
  weekStart: string;
  weekEnd: string;
  windowEnd: string;
  avgRecovery: number | null;
  recoveryDays: number;
  avgHrvMs: number | null;
  hrvDays: number;
  avgSleepMin: number | null;
  sleepDays: number;
  avgStrain: number | null;
  strainDays: number;
  macDays: number;
  avgDeepWorkMin: number | null;
  avgLateNightMin: number | null;
  peakHour: number | null;
  gymSessions: number;
  gymVolumeLb: number;
  prCount: number;
  prNames: string[];
  workoutsCount: number;
  habitCompleted: number;
  habitEligible: number;
  habitRate: number | null;
}

function toNum(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function mean(values: number[], decimals: number): number | null {
  if (values.length === 0) return null;
  const avg = values.reduce((acc, value) => acc + value, 0) / values.length;
  return roundTo(avg, decimals);
}

function inWindow(dayDate: string, startDate: string, endDate: string): boolean {
  return dayDate >= startDate && dayDate <= endDate;
}

function asLoadType(value: string): LoadType {
  return (LOAD_TYPES as readonly string[]).includes(value) ? (value as LoadType) : 'total';
}

function asUnit(value: string): ExerciseUnit {
  return value === 'sec' ? 'sec' : 'reps';
}

function uniqueWhoopDays(
  metrics: WhoopDailyMetric[],
  startDate: string,
  endDate: string,
): WhoopDailyMetric[] {
  const byDay = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    if (!inWindow(metric.day_date, startDate, endDate)) continue;
    byDay.set(metric.day_date, metric);
  }
  return Array.from(byDay.values());
}

function uniqueMacDays(
  days: DesktopDayRollup[],
  startDate: string,
  endDate: string,
): DesktopDayRollup[] {
  const byDay = new Map<string, DesktopDayRollup>();
  for (const day of days) {
    if (!inWindow(day.dayDate, startDate, endDate)) continue;
    if (!(day.blockCount > 0)) continue;
    byDay.set(day.dayDate, day);
  }
  return Array.from(byDay.values());
}

function peakHourFromBlocks(
  blocks: DesktopActivityBlock[],
  startDate: string,
  endDate: string,
  timezone: string,
): number | null {
  const deepSec = Array.from({ length: 24 }, () => 0);
  for (const block of blocks) {
    if (!inWindow(block.day_date, startDate, endDate)) continue;
    if (block.category !== 'deep_work') continue;
    const hour = getHourInTimeZone(block.started_at, timezone);
    if (hour < 0 || hour > 23) continue;
    const duration = toNum(block.duration_sec);
    if (duration == null || duration <= 0) continue;
    deepSec[hour] += duration;
  }

  let peakHour: number | null = null;
  let peakMin = 0;
  for (let hour = 0; hour < 24; hour += 1) {
    const deepWorkMin = roundTo((deepSec[hour] ?? 0) / 60, 1);
    if (deepWorkMin < PEAK_HOUR_MIN_DEEP_WORK_MIN) continue;
    if (peakHour == null || deepWorkMin > peakMin) {
      peakHour = hour;
      peakMin = deepWorkMin;
    }
  }
  return peakHour;
}


function peakHourFromDays(days: DesktopDayRollup[]): number | null {
  const deepSec = Array.from({ length: 24 }, () => 0);
  let hasBuckets = false;
  for (const day of days) {
    for (const bucket of day.hourlyBuckets ?? []) {
      if (bucket.hour < 0 || bucket.hour > 23) continue;
      hasBuckets = true;
      deepSec[bucket.hour] += bucket.deepSec;
    }
  }
  if (!hasBuckets) return null;

  let peakHour: number | null = null;
  let peakMin = 0;
  for (let hour = 0; hour < 24; hour += 1) {
    const deepWorkMin = roundTo((deepSec[hour] ?? 0) / 60, 1);
    if (deepWorkMin < PEAK_HOUR_MIN_DEEP_WORK_MIN) continue;
    if (peakHour == null || deepWorkMin > peakMin) {
      peakHour = hour;
      peakMin = deepWorkMin;
    }
  }
  return peakHour;
}

function workingSetVolumeLb(session: WorkoutSession & { sets: WorkoutSet[] }): number {
  let volume = 0;
  for (const set of session.sets ?? []) {
    if (set.is_warmup === true) continue;
    volume += computeSetVolumeLb({
      reps: toNum(set.reps) ?? 0,
      weightLb: toNum(set.weight_lb) ?? 0,
      loadType: asLoadType(set.load_type),
      unit: asUnit(set.unit),
    });
  }
  return volume;
}

function countDedupedWorkouts(
  whoopWorkouts: WhoopWorkout[],
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>,
  startDate: string,
  endDate: string,
): number {
  const unified: Array<{ dayDate: string; startMs: number }> = [];
  for (const workout of whoopWorkouts) {
    const dayDate = getWorkoutLocalDayDate(workout);
    if (!inWindow(dayDate, startDate, endDate)) continue;
    unified.push({ dayDate, startMs: Date.parse(workout.start_time) || 0 });
  }
  for (const session of workoutSessions) {
    if (session.deleted_at) continue;
    if (!inWindow(session.day_date, startDate, endDate)) continue;
    const startMs = Date.parse(session.started_at) || 0;
    const overlapsWhoop = unified.some(
      (row) => row.dayDate === session.day_date && Math.abs(row.startMs - startMs) <= WORKOUT_DEDUP_MS,
    );
    if (overlapsWhoop) continue;
    unified.push({ dayDate: session.day_date, startMs });
  }
  return unified.length;
}

function prsInWindow(
  records: PersonalRecord[],
  startDate: string,
  endDate: string,
  timezone: string,
): PersonalRecord[] {
  return records
    .filter((record) => {
      const achievedMs = Date.parse(record.achieved_at);
      if (!Number.isFinite(achievedMs)) return false;
      const dayDate = formatDateInTimeZone(record.achieved_at, timezone);
      return inWindow(dayDate, startDate, endDate);
    })
    .sort((a, b) => (a.achieved_at < b.achieved_at ? 1 : a.achieved_at > b.achieved_at ? -1 : 0));
}

function emptyDigest(weekStart: string, weekEnd: string, windowEnd: string): WeeklyDigest {
  return {
    weekStart,
    weekEnd,
    windowEnd,
    avgRecovery: null,
    recoveryDays: 0,
    avgHrvMs: null,
    hrvDays: 0,
    avgSleepMin: null,
    sleepDays: 0,
    avgStrain: null,
    strainDays: 0,
    macDays: 0,
    avgDeepWorkMin: null,
    avgLateNightMin: null,
    peakHour: null,
    gymSessions: 0,
    gymVolumeLb: 0,
    prCount: 0,
    prNames: [],
    workoutsCount: 0,
    habitCompleted: 0,
    habitEligible: 0,
    habitRate: null,
  };
}

export function compileWeeklyDigest(input: WeeklyDigestInput): WeeklyDigest {
  const weekStart = input.weekStart;
  const weekEnd = shiftDayDate(weekStart, 6);
  const windowEnd = weekEnd < input.todayDate ? weekEnd : input.todayDate;
  if (windowEnd < weekStart) return emptyDigest(weekStart, weekEnd, windowEnd);

  const whoopDays = uniqueWhoopDays(input.allMetrics, weekStart, windowEnd);
  const recoveryVals = whoopDays
    .map((metric) => toNum(metric.recovery_score))
    .filter((value): value is number => value != null);
  const hrvVals = whoopDays
    .map((metric) => toNum(metric.hrv_rmssd_milli))
    .filter((value): value is number => value != null && value > 0);
  const sleepVals = whoopDays
    .map((metric) => toNum(metric.sleep_duration_min))
    .filter((value): value is number => value != null);
  const strainVals = whoopDays
    .filter((metric) => {
      const strain = toNum(metric.strain);
      if (strain == null || strain <= 0) return false;
      if (Boolean(metric.cycle_start) && !metric.cycle_end) return false;
      return true;
    })
    .map((metric) => toNum(metric.strain))
    .filter((value): value is number => value != null);

  const macDays = uniqueMacDays(input.desktopDays, weekStart, windowEnd);
  const macDayCount = macDays.length;
  const desktopBlocks = input.desktopBlocks ?? [];

  const weekSessions = input.workoutSessions.filter(
    (session) => !session.deleted_at && inWindow(session.day_date, weekStart, windowEnd),
  );
  const gymVolumeLb = roundTo(
    weekSessions.reduce((acc, session) => acc + workingSetVolumeLb(session), 0),
    1,
  );
  const weekPrs = prsInWindow(input.personalRecords, weekStart, windowEnd, input.timezone);

  const habits =
    windowEnd < weekStart
      ? { completed: 0, eligible: 0, rate: null }
      : computeHabitAdherenceWindow({
          habits: input.habits,
          habitLogs: input.habitLogs,
          startDate: weekStart,
          endDate: windowEnd,
          timezone: input.timezone,
          travelFrom: input.travelFrom,
          travelUntil: input.travelUntil,
        });

  return {
    weekStart,
    weekEnd,
    windowEnd,
    avgRecovery: mean(recoveryVals, 0),
    recoveryDays: recoveryVals.length,
    avgHrvMs: mean(hrvVals, 1),
    hrvDays: hrvVals.length,
    avgSleepMin: mean(sleepVals, 0),
    sleepDays: sleepVals.length,
    avgStrain: mean(strainVals, 1),
    strainDays: strainVals.length,
    macDays: macDayCount,
    avgDeepWorkMin: macDayCount === 0 ? null : mean(macDays.map((day) => day.deepWorkMin), 1),
    avgLateNightMin:
      macDayCount === 0 ? null : mean(macDays.map((day) => day.lateNightScreenMin), 1),
    peakHour:
      macDayCount === 0
        ? null
        : peakHourFromBlocks(desktopBlocks, weekStart, windowEnd, input.timezone) ??
          peakHourFromDays(macDays),
    gymSessions: weekSessions.length,
    gymVolumeLb,
    prCount: weekPrs.length,
    prNames: weekPrs.slice(0, PR_NAME_LIMIT).map((record) => record.exercise_name),
    workoutsCount: countDedupedWorkouts(
      input.whoopWorkouts,
      input.workoutSessions,
      weekStart,
      windowEnd,
    ),
    habitCompleted: habits.completed,
    habitEligible: habits.eligible,
    habitRate: habits.rate,
  };
}

function formatHourClock(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function formatWeeklyDigestMarkdown(digest: WeeklyDigest): string {
  const lines = [`7-day telemetry · ${digest.weekStart} → ${digest.windowEnd}`];

  const whoop: string[] = [];
  if (digest.recoveryDays > 0 && digest.avgRecovery != null) {
    whoop.push(`Recovery ${Math.round(digest.avgRecovery)}% (n=${digest.recoveryDays})`);
  }
  if (digest.hrvDays > 0 && digest.avgHrvMs != null) {
    whoop.push(`HRV ${digest.avgHrvMs.toFixed(1)} ms (n=${digest.hrvDays})`);
  }
  if (digest.sleepDays > 0 && digest.avgSleepMin != null) {
    whoop.push(`Sleep ${formatMinutes(digest.avgSleepMin)} (n=${digest.sleepDays})`);
  }
  if (digest.strainDays > 0 && digest.avgStrain != null) {
    whoop.push(`Strain ${digest.avgStrain.toFixed(1)} (n=${digest.strainDays})`);
  }
  if (whoop.length > 0) lines.push(`WHOOP · ${whoop.join(' · ')}`);

  if (digest.macDays > 0) {
    const mac: string[] = [];
    if (digest.avgDeepWorkMin != null) {
      mac.push(`Deep work ${digest.avgDeepWorkMin.toFixed(1)} min`);
    }
    if (digest.avgLateNightMin != null) {
      mac.push(`Late night ${digest.avgLateNightMin.toFixed(1)} min`);
    }
    if (digest.peakHour != null) {
      mac.push(`Peak ${formatHourClock(digest.peakHour)}`);
    }
    mac.push(`n=${digest.macDays}`);
    lines.push(`Mac · ${mac.join(' · ')}`);
  }

  const gym: string[] = [];
  if (digest.gymSessions > 0) {
    gym.push(`${digest.gymSessions} session${digest.gymSessions === 1 ? '' : 's'}`);
    gym.push(`${digest.gymVolumeLb.toFixed(1)} lb`);
  }
  if (digest.prCount > 0) {
    gym.push(`${digest.prCount} PR${digest.prCount === 1 ? '' : 's'}`);
    if (digest.prNames.length > 0) gym.push(digest.prNames.join(', '));
  }
  if (digest.workoutsCount > 0) {
    gym.push(`${digest.workoutsCount} workout${digest.workoutsCount === 1 ? '' : 's'}`);
  }
  if (gym.length > 0) lines.push(`Gym · ${gym.join(' · ')}`);

  if (digest.habitEligible > 0 && digest.habitRate != null) {
    lines.push(
      `Habits · ${Math.round(digest.habitRate * 100)}% (${digest.habitCompleted}/${digest.habitEligible})`,
    );
  }

  return lines.join('\n');
}

export function appendWeeklyDigestToNotes(existing: string, digestMarkdown: string): string {
  if (existing.includes(digestMarkdown)) return existing;
  if (existing.length === 0) return digestMarkdown.slice(0, NOTES_MAX_CHARS);
  return `${existing}\n\n${digestMarkdown}`.slice(0, NOTES_MAX_CHARS);
}
