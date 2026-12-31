import { formatDateInTimeZone, getHourInTimeZone, getTimeOfDayFromHour } from '@/lib/format';
import type {
  ActiveFocusSession,
  BaselineMetric,
  CalibrationProgress,
  CircadianFocusWindow,
  CurrentVitals,
  DailyEntry,
  DailyEntryRow,
  DaySummary,
  ExecutionConsistency,
  FocusKind,
  FocusMode,
  Goal,
  Habit,
  HabitLog,
  HabitRecoveryImpact,
  HabitRecoveryImpactItem,
  HorizonExecutionSummary,
  HydrationCorrelation,
  HydrationLog,
  InsightReadiness,
  InsightUnlockHint,
  OSRange,
  PersonalBaselines,
  PersonalInsights,
  QuickNoteItem,
  RecoveryZoneExecution,
  RecoveryZoneExecutionRow,
  SleepArchitectureSummary,
  SleepStudyCorrelation,
  StrainLoadSummary,
  StudySession,
  StudySubjectStat,
  StudyTimeOfDayStat,
  Task,
  TimeOfDay,
  VaultItem,
  WeeklyReview,
  WeeklyReviewHorizonSnapshot,
  WeeklyReviewMetrics,
  WeeklyReviewRow,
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
const CIRCADIAN_MIN_REQUIRED = 5;
const CIRCADIAN_MIN_BUCKET_SESSIONS = 2;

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

const FOCUS_MODES: FocusMode[] = ['stopwatch', 'pomodoro', 'countdown'];
const FOCUS_KINDS: FocusKind[] = ['study', 'deep_work', 'reading', 'building'];
const FOCUS_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseOptionalUuid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed && FOCUS_UUID_RE.test(trimmed) ? trimmed : null;
}

function parsePlannedMin(raw: unknown): number | null | undefined {
  if (raw == null) return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return undefined;
  const rounded = Math.round(n);
  if (rounded < 1 || rounded > 720) return undefined;
  return rounded;
}

function asObjectRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

/** Validates `profiles.active_focus` jsonb or a localStorage payload into a live focus session. */
export function parseActiveFocus(raw: unknown): ActiveFocusSession | null {
  if (raw == null) return null;

  let value: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      value = JSON.parse(trimmed) as unknown;
    } catch {
      return null;
    }
  }

  const obj = asObjectRecord(value);
  if (!obj) return null;

  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const startedAtRaw = obj.startedAt ?? obj.started_at;
  const startedAt = typeof startedAtRaw === 'string' ? startedAtRaw : '';
  if (!id || !startedAt || !Number.isFinite(Date.parse(startedAt))) return null;

  const pausedRaw = obj.pausedAt !== undefined ? obj.pausedAt : obj.paused_at;
  let pausedAt: string | null = null;
  if (pausedRaw != null) {
    if (typeof pausedRaw !== 'string' || !Number.isFinite(Date.parse(pausedRaw))) return null;
    pausedAt = pausedRaw;
  }

  const accumulatedRaw = obj.accumulatedMs ?? obj.accumulated_ms ?? 0;
  const accumulatedMs = typeof accumulatedRaw === 'number' ? accumulatedRaw : Number(accumulatedRaw);
  if (!Number.isFinite(accumulatedMs) || accumulatedMs < 0) return null;

  const modeRaw = obj.mode;
  if (typeof modeRaw !== 'string' || !FOCUS_MODES.includes(modeRaw as FocusMode)) return null;

  const plannedRaw = obj.plannedMin !== undefined ? obj.plannedMin : obj.planned_min;
  const plannedMin = parsePlannedMin(plannedRaw);
  if (plannedMin === undefined) return null;

  const kindRaw = obj.kind ?? 'study';
  if (typeof kindRaw !== 'string' || !FOCUS_KINDS.includes(kindRaw as FocusKind)) return null;

  const subject = typeof obj.subject === 'string' ? obj.subject.trim() : '';
  if (!subject) return null;

  const taskRaw = obj.taskId !== undefined ? obj.taskId : obj.task_id;
  let taskId: string | null = null;
  if (taskRaw != null) {
    if (typeof taskRaw !== 'string' || !taskRaw.trim()) return null;
    taskId = taskRaw.trim();
  }

  const goalRaw = obj.goalId !== undefined ? obj.goalId : obj.goal_id;
  const goalId = goalRaw == null ? null : parseOptionalUuid(goalRaw);

  return {
    id,
    startedAt,
    pausedAt,
    accumulatedMs,
    mode: modeRaw as FocusMode,
    plannedMin,
    kind: kindRaw as FocusKind,
    subject,
    taskId,
    goalId,
  };
}

/** ISO Monday (`isodow = 1`) of the week containing `dayDate`, using UTC-noon date math. */
export function isoWeekStartMonday(dayDate: string): string {
  const ms = Date.parse(`${dayDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return dayDate;
  const utcDay = new Date(ms).getUTCDay();
  const isoDow = utcDay === 0 ? 7 : utcDay;
  return shiftDayDate(dayDate, 1 - isoDow);
}

function inInclusiveRange(
  dayDate: string | null | undefined,
  startDate?: string,
  endDate?: string,
): boolean {
  if (!dayDate) return false;
  if (startDate && dayDate < startDate) return false;
  if (endDate && dayDate > endDate) return false;
  return true;
}

function attributeFocusGoalId(
  session: StudySession,
  taskGoalById: Map<string, string | null>,
): string | null {
  if (session.goal_id) return session.goal_id;
  if (session.task_id) return taskGoalById.get(session.task_id) ?? null;
  return null;
}

export function computeHorizonExecution(params: {
  goals: Goal[];
  tasks: Task[];
  studySessions: StudySession[];
  startDate?: string;
  endDate?: string;
}): Record<string, HorizonExecutionSummary> {
  const taskGoalById = new Map<string, string | null>();
  for (const task of params.tasks) {
    taskGoalById.set(task.id, task.goal_id ?? null);
  }

  const summaries: Record<string, HorizonExecutionSummary> = {};
  for (const goal of params.goals) {
    summaries[goal.id] = {
      goalId: goal.id,
      focusMinutes: 0,
      focusSessions: 0,
      tasksDone: 0,
      tasksOpen: 0,
    };
  }

  for (const session of params.studySessions) {
    if (
      (params.startDate || params.endDate) &&
      !inInclusiveRange(session.day_date, params.startDate, params.endDate)
    ) {
      continue;
    }
    const goalId = attributeFocusGoalId(session, taskGoalById);
    if (!goalId || !summaries[goalId]) continue;
    summaries[goalId].focusMinutes += session.duration_min;
    summaries[goalId].focusSessions += 1;
  }

  for (const task of params.tasks) {
    if (!task.goal_id || !summaries[task.goal_id]) continue;
    if (task.status === 'todo') {
      summaries[task.goal_id].tasksOpen += 1;
    }
    if (task.status === 'done' && task.completed_day_date) {
      if (
        (params.startDate || params.endDate) &&
        !inInclusiveRange(task.completed_day_date, params.startDate, params.endDate)
      ) {
        continue;
      }
      summaries[task.goal_id].tasksDone += 1;
    }
  }

  return summaries;
}

function emptyWeeklyReviewMetrics(weekStart: string): WeeklyReviewMetrics {
  return {
    weekStart,
    weekEnd: shiftDayDate(weekStart, 6),
    avgRecovery: null,
    recoveryDays: 0,
    avgSleepMin: null,
    sleepDays: 0,
    avgStrain: null,
    strainDays: 0,
    waterGoalDays: 0,
    waterLoggedDays: 0,
    totalWaterBottles: 0,
    workoutsCount: 0,
    tasksCompleted: 0,
    mitCompleted: 0,
    mitPlanned: 0,
    protocolCompleted: 0,
    protocolEligible: 0,
    protocolRate: null,
    focusMinutes: 0,
    focusSessions: 0,
    vaultCompleted: 0,
    horizons: [],
  };
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function asDayDate(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
}

function normalizeHorizonSnapshots(raw: unknown): WeeklyReviewHorizonSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const items: WeeklyReviewHorizonSnapshot[] = [];
  for (const entry of raw) {
    const obj = asObjectRecord(entry);
    if (!obj) continue;
    const goalId =
      typeof obj.goalId === 'string'
        ? obj.goalId
        : typeof obj.goal_id === 'string'
          ? obj.goal_id
          : '';
    if (!goalId) continue;
    items.push({
      goalId,
      title: typeof obj.title === 'string' ? obj.title : '',
      focusMinutes: asFiniteNumber(obj.focusMinutes ?? obj.focus_minutes, 0),
      tasksDone: asFiniteNumber(obj.tasksDone ?? obj.tasks_done, 0),
      tasksOpen: asFiniteNumber(obj.tasksOpen ?? obj.tasks_open, 0),
    });
  }
  return items.slice(0, 6);
}

function countDedupedWorkouts(params: {
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  startDate: string;
  endDate: string;
}): number {
  const unified: Array<{ dayDate: string; startMs: number }> = [];
  for (const workout of params.whoopWorkouts) {
    const dayDate = getWorkoutLocalDayDate(workout);
    if (!inInclusiveRange(dayDate, params.startDate, params.endDate)) continue;
    unified.push({ dayDate, startMs: Date.parse(workout.start_time) || 0 });
  }
  for (const session of params.workoutSessions) {
    if (!inInclusiveRange(session.day_date, params.startDate, params.endDate)) continue;
    const startMs = Date.parse(session.started_at) || 0;
    const overlapsWhoop = unified.some(
      (row) => row.dayDate === session.day_date && Math.abs(row.startMs - startMs) <= 90 * 60_000,
    );
    if (overlapsWhoop) continue;
    unified.push({ dayDate: session.day_date, startMs });
  }
  return unified.length;
}

export function compileWeeklyReviewMetrics(params: {
  weekStart: string;
  todayDate: string;
  timezone: string;
  allMetrics: WhoopDailyMetric[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  hydrationByDay: Record<string, number>;
  bottleSizeMl: number;
  goalMl: number;
  tasks: Task[];
  habits: Habit[];
  habitLogs: HabitLog[];
  studySessions: StudySession[];
  goals: Goal[];
  vaultItems: VaultItem[];
}): WeeklyReviewMetrics {
  const weekStart = params.weekStart;
  const weekEnd = shiftDayDate(weekStart, 6);
  const protocolEnd = weekEnd < params.todayDate ? weekEnd : params.todayDate;

  const weekMetrics = params.allMetrics.filter(
    (metric) =>
      inInclusiveRange(metric.day_date, weekStart, weekEnd) && isSubstantiveWhoopDay(metric),
  );

  const recoveryVals = weekMetrics
    .map((metric) => toNum(metric.recovery_score))
    .filter((value): value is number => value != null);
  const sleepVals = weekMetrics
    .map((metric) => toNum(metric.sleep_duration_min))
    .filter((value): value is number => value != null);
  const strainVals = weekMetrics
    .filter((metric) => {
      const strain = toNum(metric.strain);
      if (strain == null || strain <= 0) return false;
      if (metric.cycle_start && !metric.cycle_end) return false;
      return true;
    })
    .map((metric) => toNum(metric.strain))
    .filter((value): value is number => value != null);

  let waterGoalDays = 0;
  let waterLoggedDays = 0;
  let totalWaterMl = 0;
  for (const day of eachDayInclusive(weekStart, weekEnd)) {
    const ml = params.hydrationByDay[day] ?? 0;
    totalWaterMl += ml;
    if (ml > 0) waterLoggedDays += 1;
    if (params.goalMl > 0 && ml >= params.goalMl) waterGoalDays += 1;
  }
  const bottleSizeMl = params.bottleSizeMl > 0 ? params.bottleSizeMl : 500;
  const totalWaterBottles = Math.round((totalWaterMl / bottleSizeMl) * 2) / 2;

  const weekTasksDone = params.tasks.filter(
    (task) =>
      task.status === 'done' && inInclusiveRange(task.completed_day_date, weekStart, weekEnd),
  );
  const mitPlanned = params.tasks.filter(
    (task) =>
      task.is_priority === true && inInclusiveRange(task.scheduled_date, weekStart, weekEnd),
  ).length;
  const mitCompleted = params.tasks.filter(
    (task) =>
      task.is_priority === true &&
      task.status === 'done' &&
      inInclusiveRange(task.scheduled_date, weekStart, weekEnd),
  ).length;

  const protocol =
    protocolEnd < weekStart
      ? { completed: 0, eligible: 0, rate: null }
      : computeHabitAdherenceWindow({
          habits: params.habits,
          habitLogs: params.habitLogs,
          startDate: weekStart,
          endDate: protocolEnd,
          timezone: params.timezone,
        });

  const weekFocus = params.studySessions.filter((session) =>
    inInclusiveRange(session.day_date, weekStart, weekEnd),
  );

  const vaultCompleted = params.vaultItems.filter(
    (item) =>
      item.status === 'done' && inInclusiveRange(item.completed_day_date, weekStart, weekEnd),
  ).length;

  const execution = computeHorizonExecution({
    goals: params.goals,
    tasks: params.tasks,
    studySessions: params.studySessions,
    startDate: weekStart,
    endDate: weekEnd,
  });

  const horizons: WeeklyReviewHorizonSnapshot[] = params.goals
    .filter((goal) => {
      const summary = execution[goal.id];
      const worked = Boolean(summary && (summary.focusMinutes > 0 || summary.tasksDone > 0));
      return goal.status === 'active' || worked;
    })
    .map((goal) => {
      const summary = execution[goal.id];
      return {
        goalId: goal.id,
        title: goal.title,
        focusMinutes: summary?.focusMinutes ?? 0,
        tasksDone: summary?.tasksDone ?? 0,
        tasksOpen: summary?.tasksOpen ?? 0,
      };
    })
    .sort((a, b) => b.focusMinutes - a.focusMinutes || b.tasksDone - a.tasksDone)
    .slice(0, 6);

  return {
    weekStart,
    weekEnd,
    avgRecovery: mean(recoveryVals, 0),
    recoveryDays: recoveryVals.length,
    avgSleepMin: mean(sleepVals, 0),
    sleepDays: sleepVals.length,
    avgStrain: mean(strainVals, 1),
    strainDays: strainVals.length,
    waterGoalDays,
    waterLoggedDays,
    totalWaterBottles,
    workoutsCount: countDedupedWorkouts({
      whoopWorkouts: params.whoopWorkouts,
      workoutSessions: params.workoutSessions,
      startDate: weekStart,
      endDate: weekEnd,
    }),
    tasksCompleted: weekTasksDone.length,
    mitCompleted,
    mitPlanned,
    protocolCompleted: protocol.completed,
    protocolEligible: protocol.eligible,
    protocolRate: protocol.rate,
    focusMinutes: weekFocus.reduce((acc, session) => acc + session.duration_min, 0),
    focusSessions: weekFocus.length,
    vaultCompleted,
    horizons,
  };
}

export function normalizeWeeklyReview(row: WeeklyReviewRow): WeeklyReview {
  const fallbackStart = isoWeekStartMonday(row.week_start_date);
  let rawMetrics: unknown = row.metrics;
  if (typeof rawMetrics === 'string') {
    try {
      rawMetrics = JSON.parse(rawMetrics) as unknown;
    } catch {
      rawMetrics = null;
    }
  }
  const obj = asObjectRecord(rawMetrics);
  const defaults = emptyWeeklyReviewMetrics(fallbackStart);
  const metrics: WeeklyReviewMetrics = obj
    ? {
        weekStart: asDayDate(obj.weekStart ?? obj.week_start, defaults.weekStart),
        weekEnd: asDayDate(obj.weekEnd ?? obj.week_end, defaults.weekEnd),
        avgRecovery: asNullableNumber(obj.avgRecovery ?? obj.avg_recovery),
        recoveryDays: asFiniteNumber(obj.recoveryDays ?? obj.recovery_days, 0),
        avgSleepMin: asNullableNumber(obj.avgSleepMin ?? obj.avg_sleep_min),
        sleepDays: asFiniteNumber(obj.sleepDays ?? obj.sleep_days, 0),
        avgStrain: asNullableNumber(obj.avgStrain ?? obj.avg_strain),
        strainDays: asFiniteNumber(obj.strainDays ?? obj.strain_days, 0),
        waterGoalDays: asFiniteNumber(obj.waterGoalDays ?? obj.water_goal_days, 0),
        waterLoggedDays: asFiniteNumber(obj.waterLoggedDays ?? obj.water_logged_days, 0),
        totalWaterBottles: asFiniteNumber(obj.totalWaterBottles ?? obj.total_water_bottles, 0),
        workoutsCount: asFiniteNumber(obj.workoutsCount ?? obj.workouts_count, 0),
        tasksCompleted: asFiniteNumber(obj.tasksCompleted ?? obj.tasks_completed, 0),
        mitCompleted: asFiniteNumber(obj.mitCompleted ?? obj.mit_completed, 0),
        mitPlanned: asFiniteNumber(obj.mitPlanned ?? obj.mit_planned, 0),
        protocolCompleted: asFiniteNumber(obj.protocolCompleted ?? obj.protocol_completed, 0),
        protocolEligible: asFiniteNumber(obj.protocolEligible ?? obj.protocol_eligible, 0),
        protocolRate: asNullableNumber(obj.protocolRate ?? obj.protocol_rate),
        focusMinutes: asFiniteNumber(obj.focusMinutes ?? obj.focus_minutes, 0),
        focusSessions: asFiniteNumber(obj.focusSessions ?? obj.focus_sessions, 0),
        vaultCompleted: asFiniteNumber(obj.vaultCompleted ?? obj.vault_completed, 0),
        horizons: normalizeHorizonSnapshots(obj.horizons),
      }
    : defaults;

  return {
    ...row,
    metrics,
  };
}

function habitCreatedLocalDay(createdAt: string, timezone?: string): string {
  if (timezone) return formatDateInTimeZone(createdAt, timezone);
  const parsed = Date.parse(createdAt);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return createdAt.slice(0, 10);
}

function eachDayInclusive(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    days.push(cursor);
    cursor = shiftDayDate(cursor, 1);
    if (days.length > 400) break;
  }
  return days;
}

function getRecoveryZone(score: number): 'green' | 'amber' | 'red' {
  if (score >= 67) return 'green';
  if (score >= 34) return 'amber';
  return 'red';
}

export function computeHabitAdherenceWindow(params: {
  habits: Habit[];
  habitLogs: HabitLog[];
  startDate: string;
  endDate: string;
  timezone?: string;
}): { completed: number; eligible: number; rate: number | null } {
  const activeDaily = params.habits.filter((h) => !h.archived && h.cadence === 'daily');
  const activeWeekly = params.habits.filter((h) => !h.archived && h.cadence === 'weekly');
  const completedKeys = new Set(
    params.habitLogs
      .filter((log) => log.completed === true)
      .map((log) => `${log.habit_id}:${log.day_date}`),
  );

  let eligible = 0;
  let completed = 0;
  const days = eachDayInclusive(params.startDate, params.endDate);
  const windowDays = days.length;
  for (const habit of activeDaily) {
    const createdDay = habitCreatedLocalDay(habit.created_at, params.timezone);
    for (const day of days) {
      if (createdDay > day || day > params.endDate) continue;
      eligible += 1;
      if (completedKeys.has(`${habit.id}:${day}`)) completed += 1;
    }
  }

  if (windowDays >= 7 && activeWeekly.length > 0) {
    for (const habit of activeWeekly) {
      const createdDay = habitCreatedLocalDay(habit.created_at, params.timezone);
      if (createdDay > params.endDate) continue;
      const target = Math.max(
        1,
        Math.round((windowDays / 7) * Math.max(0, habit.target_days_per_week)),
      );
      let done = 0;
      for (const day of days) {
        if (createdDay > day) continue;
        if (completedKeys.has(`${habit.id}:${day}`)) done += 1;
      }
      eligible += target;
      completed += Math.min(done, target);
    }
  }

  return {
    completed,
    eligible,
    rate: eligible > 0 ? Math.round((completed / eligible) * 100) / 100 : null,
  };
}

function mean(values: number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((acc, v) => acc + v, 0);
  const factor = 10 ** decimals;
  return Math.round((total / values.length) * factor) / factor;
}

function totalSleepNeedMin(metric: WhoopDailyMetric): number | null {
  const baseline = toNum(metric.sleep_need_baseline_min);
  if (baseline == null) return null;
  // WHOOP stores sleep-debt need on sleep_debt_min (need_from_sleep_debt).
  return baseline + (toNum(metric.sleep_debt_min) ?? 0) + (toNum(metric.sleep_need_strain_min) ?? 0);
}

function isStudyKind(session: StudySession): boolean {
  return (session.kind ?? 'study') === 'study';
}

function resolveStudyTimeOfDay(session: StudySession, timezone?: string): TimeOfDay | null {
  if (
    session.time_of_day === 'morning' ||
    session.time_of_day === 'afternoon' ||
    session.time_of_day === 'evening' ||
    session.time_of_day === 'night'
  ) {
    return session.time_of_day;
  }
  if (!session.started_at) return null;
  if (timezone) return getTimeOfDayFromHour(getHourInTimeZone(session.started_at, timezone));
  return localDateAndTimeFromOffset(session.started_at, null).timeOfDay;
}

function computeCircadianFocusWindow(
  sessions: StudySession[],
  timezone?: string,
): CircadianFocusWindow {
  const buckets = new Map<TimeOfDay, { focus: number[]; minutes: number; count: number }>();
  for (const tod of TIME_OF_DAY_ORDER) {
    buckets.set(tod, { focus: [], minutes: 0, count: 0 });
  }

  let ratedSessions = 0;
  for (const session of sessions) {
    if (session.focus_rating == null) continue;
    const tod = resolveStudyTimeOfDay(session, timezone);
    if (!tod) continue;
    const acc = buckets.get(tod);
    if (!acc) continue;
    acc.focus.push(session.focus_rating);
    acc.minutes += session.duration_min;
    acc.count += 1;
    ratedSessions += 1;
  }

  const locked: CircadianFocusWindow = {
    bestBucket: null,
    label: null,
    avgFocus: null,
    ratedSessions,
    totalMinutes: 0,
    minRequired: CIRCADIAN_MIN_REQUIRED,
  };
  if (ratedSessions < CIRCADIAN_MIN_REQUIRED) return locked;

  const candidates = TIME_OF_DAY_ORDER.map((bucket) => {
    const acc = buckets.get(bucket)!;
    return {
      bucket,
      count: acc.count,
      avgFocus: mean(acc.focus, 1),
      totalMinutes: acc.minutes,
    };
  }).filter(
    (row): row is { bucket: TimeOfDay; count: number; avgFocus: number; totalMinutes: number } =>
      row.count >= CIRCADIAN_MIN_BUCKET_SESSIONS && row.avgFocus != null,
  );

  if (candidates.length === 0) return locked;

  candidates.sort(
    (a, b) => b.avgFocus - a.avgFocus || b.totalMinutes - a.totalMinutes,
  );
  const best = candidates[0];
  return {
    bestBucket: best.bucket,
    label: TIME_OF_DAY_LABELS[best.bucket],
    avgFocus: best.avgFocus,
    ratedSessions,
    totalMinutes: best.totalMinutes,
    minRequired: CIRCADIAN_MIN_REQUIRED,
  };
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
  tasks?: Task[];
  habits?: Habit[];
  habitLogs?: HabitLog[];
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
    tasks = [],
    habits = [],
    habitLogs = [],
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
  const needList = rangeMetrics
    .filter((m) => toNum(m.sleep_duration_min) != null)
    .map((m) => totalSleepNeedMin(m))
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
    avgNeedMin: mean(needList, 0),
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

  const studyOnlySessions = rangeStudies.filter(isStudyKind);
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
    studyOnlyMinutes: studyOnlySessions.reduce((acc, s) => acc + s.duration_min, 0),
    studyOnlySessions: studyOnlySessions.length,
    avgStudyFocus: mean(allStudyFocus, 1),
    byTimeOfDay: studyByTod,
    bySubject,
    bestStudyWindow,
    summary: sleepStudySummary,
  };

  const circadianFocusWindow = computeCircadianFocusWindow(rangeStudies, timezone);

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

  // 8. Habit completion -> next-day recovery & sleep (explicit logs only)
  const dailyHabits = habits.filter((h) => !h.archived && h.cadence === 'daily');
  const habitImpactItems: HabitRecoveryImpactItem[] = dailyHabits.map((habit) => {
    const completedRec: number[] = [];
    const skippedRec: number[] = [];
    const completedSleep: number[] = [];
    const skippedSleep: number[] = [];
    let nCompleted = 0;
    let nSkipped = 0;

    for (const log of habitLogs) {
      if (log.habit_id !== habit.id) continue;
      if (log.day_date < cutoffDate || log.day_date > todayDate) continue;
      if (log.completed !== true && log.completed !== false) continue;

      const nextDay = shiftDayDate(log.day_date, 1);
      const nextMetrics = metricsByDate.get(nextDay);
      if (!nextMetrics) continue;
      const nextRecovery = toNum(nextMetrics.recovery_score);
      const nextSleep = toNum(nextMetrics.sleep_duration_min);
      if (nextRecovery == null && nextSleep == null) continue;

      if (log.completed === true) {
        nCompleted += 1;
        if (nextRecovery != null) completedRec.push(nextRecovery);
        if (nextSleep != null) completedSleep.push(nextSleep);
      } else {
        nSkipped += 1;
        if (nextRecovery != null) skippedRec.push(nextRecovery);
        if (nextSleep != null) skippedSleep.push(nextSleep);
      }
    }

    const avgNextRecoveryCompleted = mean(completedRec, 0);
    const avgNextRecoverySkipped = mean(skippedRec, 0);
    const avgNextSleepMinCompleted = mean(completedSleep, 0);
    const avgNextSleepMinSkipped = mean(skippedSleep, 0);
    const deltaRecovery =
      avgNextRecoveryCompleted != null && avgNextRecoverySkipped != null
        ? Math.round(avgNextRecoveryCompleted - avgNextRecoverySkipped)
        : null;
    const deltaSleepMin =
      avgNextSleepMinCompleted != null && avgNextSleepMinSkipped != null
        ? Math.round(avgNextSleepMinCompleted - avgNextSleepMinSkipped)
        : null;

    const hasDelta = deltaRecovery != null || deltaSleepMin != null;
    const state: InsightReadiness =
      nCompleted >= CORRELATION_READY_N && nSkipped >= CORRELATION_READY_N && hasDelta
        ? 'ready'
        : nCompleted >= CORRELATION_PROVISIONAL_N &&
            nSkipped >= CORRELATION_PROVISIONAL_N &&
            hasDelta
          ? 'provisional'
          : 'locked';

    let summary = `Need 5 completed and 5 skipped paired days for ${habit.name} (${nCompleted} completed / ${nSkipped} skipped).`;
    if (state !== 'locked') {
      const prefix = state === 'provisional' ? 'Early signal' : 'Observed difference';
      if (avgNextRecoveryCompleted != null && avgNextRecoverySkipped != null) {
        summary = `${prefix}: ${habit.name} preceded ${avgNextRecoveryCompleted}% recovery (n=${nCompleted}) vs ${avgNextRecoverySkipped}% after skips (n=${nSkipped}).`;
      } else if (avgNextSleepMinCompleted != null && avgNextSleepMinSkipped != null) {
        summary = `${prefix}: ${habit.name} preceded ${avgNextSleepMinCompleted} min sleep (n=${nCompleted}) vs ${avgNextSleepMinSkipped} min after skips (n=${nSkipped}).`;
      }
    }

    return {
      habitId: habit.id,
      name: habit.name,
      state,
      nCompleted,
      nSkipped,
      avgNextRecoveryCompleted,
      avgNextRecoverySkipped,
      deltaRecovery,
      avgNextSleepMinCompleted,
      avgNextSleepMinSkipped,
      deltaSleepMin,
      summary,
    };
  });

  const habitRecoveryImpact: HabitRecoveryImpact = {
    state: habitImpactItems.some((item) => item.state === 'ready')
      ? 'ready'
      : habitImpactItems.some((item) => item.state === 'provisional')
        ? 'provisional'
        : 'locked',
    habits: habitImpactItems,
  };

  // 9. Recovery zone -> same-day execution (focus, tasks, habits)
  const focusMinByDay = new Map<string, number>();
  for (const session of studySessions) {
    focusMinByDay.set(session.day_date, (focusMinByDay.get(session.day_date) ?? 0) + session.duration_min);
  }

  const tasksDoneByDay = new Map<string, number>();
  for (const task of tasks) {
    if (task.status !== 'done' || !task.completed_day_date) continue;
    tasksDoneByDay.set(
      task.completed_day_date,
      (tasksDoneByDay.get(task.completed_day_date) ?? 0) + 1,
    );
  }

  const habitLogsByDay = new Map<string, HabitLog[]>();
  for (const log of habitLogs) {
    const list = habitLogsByDay.get(log.day_date) ?? [];
    list.push(log);
    habitLogsByDay.set(log.day_date, list);
  }

  const zoneDays: Record<'green' | 'amber' | 'red', string[]> = {
    green: [],
    amber: [],
    red: [],
  };
  for (const metric of rangeMetrics) {
    const score = toNum(metric.recovery_score);
    if (score == null) continue;
    zoneDays[getRecoveryZone(score)].push(metric.day_date);
  }

  const zoneRows: RecoveryZoneExecutionRow[] = (['green', 'amber', 'red'] as const).map((zone) => {
    const days = zoneDays[zone];
    const focusVals = days.map((day) => focusMinByDay.get(day) ?? 0);
    const taskVals = days.map((day) => tasksDoneByDay.get(day) ?? 0);
    const habitPcts: number[] = [];
    for (const day of days) {
      const dayLogs = habitLogsByDay.get(day) ?? [];
      if (dayLogs.length === 0) continue;
      const completedCount = dayLogs.filter((log) => log.completed === true).length;
      habitPcts.push(Math.round((completedCount / dayLogs.length) * 100));
    }
    return {
      zone,
      days: days.length,
      avgFocusMin: days.length === 0 ? null : mean(focusVals, 0),
      avgTasksCompleted: days.length === 0 ? null : mean(taskVals, 1),
      avgHabitCompletionPct: mean(habitPcts, 0),
      habitLoggedDays: habitPcts.length,
    };
  });

  const readyZones = zoneRows.filter((row) => row.days >= CORRELATION_READY_N);
  const provisionalZones = zoneRows.filter((row) => row.days >= CORRELATION_PROVISIONAL_N);
  const recoveryZoneState: InsightReadiness =
    readyZones.length >= 2 ? 'ready' : provisionalZones.length >= 2 ? 'provisional' : 'locked';

  const zoneCounts = {
    green: zoneRows.find((row) => row.zone === 'green')?.days ?? 0,
    amber: zoneRows.find((row) => row.zone === 'amber')?.days ?? 0,
    red: zoneRows.find((row) => row.zone === 'red')?.days ?? 0,
  };

  let recoveryZoneSummary = `Need scored recovery days in at least two zones (${zoneCounts.green} green / ${zoneCounts.amber} amber / ${zoneCounts.red} red; ${CORRELATION_READY_N}+ days each) to compare focus, tasks, and habits.`;
  if (recoveryZoneState !== 'locked') {
    const qualifying = (recoveryZoneState === 'ready' ? readyZones : provisionalZones).filter(
      (row) => row.avgFocusMin != null,
    );
    if (qualifying.length >= 2) {
      const sorted = [...qualifying].sort((a, b) => (b.avgFocusMin ?? 0) - (a.avgFocusMin ?? 0));
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      const prefix = recoveryZoneState === 'provisional' ? 'Early signal' : 'Observed difference';
      recoveryZoneSummary = `${prefix}: ${best.zone} recovery days averaged ${best.avgFocusMin} focus min (n=${best.days}) vs ${worst.avgFocusMin} min on ${worst.zone} days (n=${worst.days}).`;
    }
  }

  const recoveryZoneExecution: RecoveryZoneExecution = {
    state: recoveryZoneState,
    zones: zoneRows,
    summary: recoveryZoneSummary,
  };

  // 10. Execution consistency (7d / 30d habit, task, and focus windows)
  const window7Start = shiftDayDate(todayDate, -6);
  const window30Start = shiftDayDate(todayDate, -29);
  const habitAdherence7d = computeHabitAdherenceWindow({
    habits,
    habitLogs,
    startDate: window7Start,
    endDate: todayDate,
    timezone,
  });
  const habitAdherence30d = computeHabitAdherenceWindow({
    habits,
    habitLogs,
    startDate: window30Start,
    endDate: todayDate,
    timezone,
  });

  const tasksCompleted7d = tasks.filter(
    (task) =>
      task.status === 'done' &&
      task.completed_day_date != null &&
      task.completed_day_date >= window7Start &&
      task.completed_day_date <= todayDate,
  ).length;
  const tasksCompleted30d = tasks.filter(
    (task) =>
      task.status === 'done' &&
      task.completed_day_date != null &&
      task.completed_day_date >= window30Start &&
      task.completed_day_date <= todayDate,
  ).length;

  const mitPlanned7d = tasks.filter(
    (task) =>
      task.is_priority &&
      task.scheduled_date != null &&
      task.scheduled_date >= window7Start &&
      task.scheduled_date <= todayDate,
  ).length;
  const mitCompleted7d = tasks.filter(
    (task) =>
      task.is_priority &&
      task.status === 'done' &&
      task.scheduled_date != null &&
      task.scheduled_date >= window7Start &&
      task.scheduled_date <= todayDate,
  ).length;

  const focusMinutes7d = studySessions
    .filter((session) => session.day_date >= window7Start && session.day_date <= todayDate)
    .reduce((acc, session) => acc + session.duration_min, 0);
  const focusMinutes30d = studySessions
    .filter((session) => session.day_date >= window30Start && session.day_date <= todayDate)
    .reduce((acc, session) => acc + session.duration_min, 0);

  const focusByDay7 = new Map<string, number>();
  for (const session of studySessions) {
    if (session.day_date < window7Start || session.day_date > todayDate) continue;
    focusByDay7.set(session.day_date, (focusByDay7.get(session.day_date) ?? 0) + session.duration_min);
  }
  const focusDays7d = Array.from(focusByDay7.values()).filter((mins) => mins >= 25).length;

  const openRolloverCount = tasks.filter(
    (task) =>
      task.status === 'todo' && task.scheduled_date != null && task.scheduled_date < todayDate,
  ).length;

  const activeDays30 = new Set<string>();
  for (const session of studySessions) {
    if (session.day_date >= window30Start && session.day_date <= todayDate && session.duration_min > 0) {
      activeDays30.add(session.day_date);
    }
  }
  for (const task of tasks) {
    if (
      task.status === 'done' &&
      task.completed_day_date != null &&
      task.completed_day_date >= window30Start &&
      task.completed_day_date <= todayDate
    ) {
      activeDays30.add(task.completed_day_date);
    }
  }
  for (const log of habitLogs) {
    if (log.completed === true && log.day_date >= window30Start && log.day_date <= todayDate) {
      activeDays30.add(log.day_date);
    }
  }
  const activeDays30d = activeDays30.size;

  const executionState: InsightReadiness =
    habitAdherence7d.eligible < 7 && tasksCompleted7d === 0 && focusMinutes7d === 0
      ? 'locked'
      : habitAdherence30d.eligible >= 21 || (dailyHabits.length === 0 && activeDays30d >= 14)
        ? 'ready'
        : 'provisional';

  let executionSummary = `Need more execution history: log daily habits, complete tasks, or record focus time.`;
  if (executionState !== 'locked') {
    const habitCopy =
      habitAdherence7d.rate != null
        ? `${habitAdherence7d.completed}/${habitAdherence7d.eligible} habit check-ins`
        : 'no daily habit eligibility yet';
    executionSummary = `Last 7 days: ${habitCopy}, ${tasksCompleted7d} tasks completed, ${focusMinutes7d} focus min across ${focusDays7d} day${focusDays7d === 1 ? '' : 's'}.`;
    if (openRolloverCount > 0) {
      executionSummary += ` ${openRolloverCount} open task${openRolloverCount === 1 ? '' : 's'} still scheduled before today.`;
    }
  }

  const executionConsistency: ExecutionConsistency = {
    state: executionState,
    habitAdherence7d,
    habitAdherence30d,
    tasksCompleted7d,
    tasksCompleted30d,
    mitCompleted7d,
    mitPlanned7d,
    focusMinutes7d,
    focusMinutes30d,
    focusDays7d,
    openRolloverCount,
    summary: executionSummary,
  };

  const rangeHrvs = rangeMetrics
    .map((m) => toNum(m.hrv_rmssd_milli))
    .filter((v): v is number => v != null);
  const rangeRhrs = rangeMetrics
    .map((m) => toNum(m.resting_heart_rate))
    .filter((v): v is number => v != null);

  const nextUnlocks: InsightUnlockHint[] = [];
  if (!calibration.isBaselineReady) {
    nextUnlocks.push({
      id: 'baseline',
      label: '30-day baselines',
      remaining: `${Math.max(1, calibration.baselineTargetDays - calibration.priorBaselineDays)} more synced days`,
    });
  }
  if (timingState === 'locked') {
    nextUnlocks.push({
      id: 'workout-timing',
      label: 'Workout timing impact',
      remaining: `${Math.max(1, CORRELATION_READY_N * 2 - unifiedWorkouts.length)} more workouts across 2 windows`,
    });
  }
  if (habitRecoveryImpact.state === 'locked') {
    nextUnlocks.push({
      id: 'habit-impact',
      label: 'Habit → recovery impact',
      remaining: 'Log both completed & skipped habit days (n ≥ 3 each)',
    });
  }
  if (sleepToStudy.state === 'locked') {
    nextUnlocks.push({
      id: 'sleep-focus',
      label: 'Sleep → focus link',
      remaining: 'Rate 1–5 focus across high & low sleep nights',
    });
  }
  if (hydrationImpact.state === 'locked') {
    nextUnlocks.push({
      id: 'hydration',
      label: 'Hydration → recovery',
      remaining: `${Math.max(1, 6 - hydrationImpact.loggedDays)} more logged water days`,
    });
  }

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
    habitRecoveryImpact,
    recoveryZoneExecution,
    executionConsistency,
    circadianFocusWindow,
    nextUnlocks: nextUnlocks.slice(0, 3),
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
  tasks?: Task[];
  habitLogs?: HabitLog[];
}): DaySummary[] {
  const tasks = params.tasks ?? [];
  const habitLogs = params.habitLogs ?? [];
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

  const tasksByCompletedDay = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.status !== 'done' || !task.completed_day_date) continue;
    dateSet.add(task.completed_day_date);
    const list = tasksByCompletedDay.get(task.completed_day_date) ?? [];
    list.push(task);
    tasksByCompletedDay.set(task.completed_day_date, list);
  }

  const habitLogsByDate = new Map<string, HabitLog[]>();
  for (const log of habitLogs) {
    dateSet.add(log.day_date);
    const list = habitLogsByDate.get(log.day_date) ?? [];
    list.push(log);
    habitLogsByDate.set(log.day_date, list);
  }

  const sortedDates = Array.from(dateSet).sort((a, b) => (a < b ? 1 : -1));

  return sortedDates.map((dayDate) => {
    const studies = studyByDate.get(dayDate) ?? [];
    const focusMinutes = studies.reduce((acc, s) => acc + s.duration_min, 0);
    const tasksCompleted = tasksByCompletedDay.get(dayDate) ?? [];
    const dayHabitLogs = habitLogsByDate.get(dayDate) ?? [];
    const habitCompletedCount = dayHabitLogs.filter((log) => log.completed === true).length;
    const habitLoggedCount = dayHabitLogs.length;
    return {
      dayDate,
      whoop: whoopByDate.get(dayDate) ?? null,
      whoopWorkouts: whoopWorkoutsByDate.get(dayDate) ?? [],
      workoutSessions: sessionsByDate.get(dayDate) ?? [],
      hydrationMl: params.hydrationByDay[dayDate] ?? 0,
      studySessions: studies,
      studyMinutes: focusMinutes,
      focusMinutes,
      tasksCompleted,
      tasksCompletedCount: tasksCompleted.length,
      mitCompletedCount: tasksCompleted.filter((task) => task.is_priority === true).length,
      habitLogs: dayHabitLogs,
      habitCompletedCount,
      habitLoggedCount,
      habitCompletionRate:
        habitLoggedCount > 0
          ? Math.round((habitCompletedCount / habitLoggedCount) * 100) / 100
          : null,
      entry: entryByDate.get(dayDate) ?? null,
    };
  });
}
