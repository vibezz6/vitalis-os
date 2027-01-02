import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeHotHomeInsights,
  normalizeQuickNotes,
  parseActiveFocus,
  resolveCurrentVitals,
  shiftDayDate,
} from '@/lib/analytics/insights';
import {
  computeBedtimeGuidance,
  computeHrPctOfMax,
  computeIllnessEarlyWarning,
  computeStrainBudget,
  computeTotalSleepNeedMin,
} from '@/lib/analytics/physiology';
import {
  normalizeDesktopRollupRows,
  rollupDesktopDays,
  type DesktopRollupRpcRow,
} from '@/lib/analytics/desktop-physiology';
import { DESKTOP_ACTIVITY_BLOCK_COLUMNS } from '@/lib/api/columns';
import { elapsedFocusMs, pad2 } from '@/lib/focus/clock';
import { getRecoveryZone } from '@/lib/gym/catalog';
import { toNum } from '@/lib/math';
import {
  formatDateInTimeZone,
  getHourInTimeZone,
  getTimeOfDayFromHour,
  isValidTimeZone,
} from '@/lib/format';
import type { Database } from '@/types/database';
import type {
  DesktopActivityBlock,
  DesktopDayRollup,
  DesktopStatusApiPayload,
  HabitTimeOfDay,
  WhoopDailyMetric,
  WhoopErrorCode,
} from '@/types/os';

const STALE_SYNC_MS = 30 * 60_000;
const ERROR_BACKOFF_MS = 15 * 60_000;
export const ACTIVE_PRESENCE_MS = 10 * 60_000;
const DESKTOP_BLOCK_PAGE_SIZE = 1000;

export type DesktopStatusPayload = DesktopStatusApiPayload & {
  whoop: DesktopStatusApiPayload['whoop'] & {
    lastSyncError: string | null;
  };
  habits: {
    remaining: number;
    items: Array<DesktopStatusApiPayload['habits']['items'][number] & { exempt: boolean }>;
  };
};

export function readDesktopFallbackTimeZone(request: Request): string | null {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get('tz');
  if (isValidTimeZone(fromQuery)) return fromQuery;
  const fromHeader = request.headers.get('x-malex-timezone');
  if (isValidTimeZone(fromHeader)) return fromHeader;
  return null;
}

export function resolveDesktopTimeZone(
  profileTimeZone: string | null | undefined,
  fallbackTimeZone?: string | null,
): string {
  const profileTz = typeof profileTimeZone === 'string' ? profileTimeZone.trim() : '';
  if (profileTz && isValidTimeZone(profileTz)) return profileTz;
  if (!profileTz && isValidTimeZone(fallbackTimeZone)) return fallbackTimeZone;
  return 'America/New_York';
}

export async function persistDesktopTimeZoneIfEmpty(
  supabase: SupabaseClient<Database>,
  userId: string,
  profileTimeZone: string | null | undefined,
  fallbackTimeZone?: string | null,
): Promise<void> {
  const profileTz = typeof profileTimeZone === 'string' ? profileTimeZone.trim() : '';
  if (profileTz || !isValidTimeZone(fallbackTimeZone)) return;
  const { error } = await supabase
    .from('profiles')
    .update({ timezone: fallbackTimeZone, updated_at: new Date().toISOString() })
    .eq('id', userId);
  if (error) {
    return;
  }
}

export function countOccupiedMitSlots(
  tasks: Array<{
    status: string;
    is_priority: boolean | null;
    scheduled_date?: string | null;
  }>,
  todayDate?: string,
): number {
  return tasks.filter((task) => {
    if (task.is_priority !== true) return false;
    if (task.status !== 'todo' && task.status !== 'done') return false;
    if (todayDate && task.scheduled_date !== todayDate) return false;
    return true;
  }).length;
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42883' || error.code === 'PGRST202') return true;
  return /could not find the function|does not exist/i.test(error.message ?? '');
}

async function loadRecentDesktopRollups(
  supabase: SupabaseClient<Database>,
  userId: string,
  yesterdayDate: string,
  todayDate: string,
  timezone: string,
): Promise<{
  days: DesktopDayRollup[] | null;
  fallbackBlocks: DesktopActivityBlock[] | null;
  error: { message: string } | null;
}> {
  const v2Res = await supabase.rpc(
    'get_desktop_activity_daily_rollups_v2',
    {
      p_start_date: yesterdayDate,
      p_timezone: timezone,
    },
  );
  const { data: rpcData, error: rpcError } =
    v2Res.error && isMissingRpcError(v2Res.error)
      ? await supabase.rpc('get_desktop_activity_daily_rollups', {
          p_start_date: yesterdayDate,
          p_timezone: timezone,
        })
      : v2Res;
  if (!rpcError) {
    return {
      days: normalizeDesktopRollupRows((rpcData ?? []) as DesktopRollupRpcRow[]),
      fallbackBlocks: null,
      error: null,
    };
  }
  if (!isMissingRpcError(rpcError)) {
    return { days: null, fallbackBlocks: null, error: rpcError };
  }
  const { data, error } = await supabase
    .from('desktop_activity_blocks')
    .select(DESKTOP_ACTIVITY_BLOCK_COLUMNS)
    .eq('user_id', userId)
    .gte('day_date', yesterdayDate)
    .lte('day_date', todayDate)
    .order('started_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(DESKTOP_BLOCK_PAGE_SIZE);
  if (error) return { days: null, fallbackBlocks: null, error };
  return {
    days: null,
    fallbackBlocks: [...((data ?? []) as DesktopActivityBlock[])].reverse(),
    error: null,
  };
}

export interface DesktopStatusTaskRow {
  id: string;
  title: string;
  status: string;
  is_priority: boolean | null;
  scheduled_date: string | null;
  completed_day_date: string | null;
  priority_slot: number | null;
}

export function buildDesktopTasksSummary(
  tasks: readonly DesktopStatusTaskRow[],
  todayDate: string,
): DesktopStatusApiPayload['tasks'] {
  const openMits = tasks
    .filter(
      (task) =>
        task.status === 'todo' && task.is_priority === true && task.scheduled_date === todayDate,
    )
    .sort((a, b) => (a.priority_slot ?? 99) - (b.priority_slot ?? 99));

  const mitPlanned = tasks.filter(
    (task) =>
      task.is_priority === true &&
      task.scheduled_date === todayDate &&
      (task.status === 'todo' || task.status === 'done'),
  ).length;

  const mitCompleted = tasks.filter(
    (task) =>
      task.is_priority === true &&
      task.status === 'done' &&
      (task.scheduled_date === todayDate || task.completed_day_date === todayDate),
  ).length;

  const openMitIds = new Set(openMits.map((task) => task.id));
  const regularOpen = tasks
    .filter((task) => task.status === 'todo' && !openMitIds.has(task.id))
    .sort((a, b) => {
      const aToday = a.scheduled_date === todayDate ? 0 : 1;
      const bToday = b.scheduled_date === todayDate ? 0 : 1;
      if (aToday !== bToday) return aToday - bToday;
      const aHasDate = a.scheduled_date ? 0 : 1;
      const bHasDate = b.scheduled_date ? 0 : 1;
      if (aHasDate !== bHasDate) return aHasDate - bHasDate;
      return (b.scheduled_date ?? '').localeCompare(a.scheduled_date ?? '');
    });

  const completedToday = tasks.filter(
    (task) =>
      task.status === 'done' &&
      (task.completed_day_date === todayDate ||
        (task.completed_day_date == null && task.scheduled_date === todayDate)),
  );

  return {
    openMitCount: openMits.length,
    openMitTitles: openMits.map((task) => task.title),
    openMits: openMits.map((task) => ({
      id: task.id,
      title: task.title,
      slot: task.priority_slot ?? null,
    })),
    mitPlanned,
    mitCompleted,
    openTasks: regularOpen.slice(0, 12).map((task) => ({
      id: task.id,
      title: task.title,
      isPriority: task.is_priority === true,
      slot: task.priority_slot ?? null,
      scheduledDate: task.scheduled_date ?? null,
    })),
    completedToday: completedToday.slice(0, 6).map((task) => ({
      id: task.id,
      title: task.title,
      isPriority: task.is_priority === true,
      slot: task.priority_slot ?? null,
    })),
    openTaskCount: openMits.length + regularOpen.length,
    completedTodayCount: completedToday.length,
  };
}

export function sumLoggedFocusMinutesToday(
  sessions: ReadonlyArray<{ duration_min: number | string | null; kind?: string | null }>,
): number {
  return sessions.reduce((sum, row) => {
    const duration = toNum(row.duration_min);
    return duration != null && duration > 0 ? sum + duration : sum;
  }, 0);
}



function resolvedTimeZone(timeZone: string): string {
  return isValidTimeZone(timeZone) ? timeZone : 'UTC';
}

function zonedParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: resolvedTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  const hour = read('hour');
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: hour === 24 ? 0 : hour,
    minute: read('minute'),
    second: read('second'),
  };
}

function wallClockAsUtcMs(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/**
 * Convert a local wall-clock time in `timeZone` to a UTC Date.
 * Two-pass offset convergence keeps US spring-forward and fall-back on the
 * requested hour instead of drifting by the pre-transition offset.
 */
export function zonedLocalToUtc(
  dayDate: string,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const tz = resolvedTimeZone(timeZone);
  const year = Number(dayDate.slice(0, 4));
  const month = Number(dayDate.slice(5, 7));
  const day = Number(dayDate.slice(8, 10));
  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, 0);

  const probe = new Date(targetWallMs);
  let utcMs = targetWallMs - (wallClockAsUtcMs(probe, tz) - probe.getTime());

  for (let pass = 0; pass < 2; pass += 1) {
    const actualWallMs = wallClockAsUtcMs(new Date(utcMs), tz);
    utcMs += targetWallMs - actualWallMs;
  }

  return new Date(utcMs);
}

function localHourMinute(iso: string, timeZone: string): { hour: number; minute: number } {
  const parts = zonedParts(new Date(iso), timeZone);
  return { hour: parts.hour, minute: parts.minute };
}

/** Project last night's wind-down clock onto `todayDate` so the HUD never fires a yesterday timestamp. */
export function suggestedWindDownAt(
  lastSleepStart: string | null,
  sleepNeedMin: number | null,
  todayDate: string,
  timezone: string,
): string | null {
  if (lastSleepStart && Number.isFinite(Date.parse(lastSleepStart))) {
    const windDown = new Date(Date.parse(lastSleepStart) - 90 * 60_000);
    const { hour, minute } = localHourMinute(windDown.toISOString(), timezone);
    return zonedLocalToUtc(todayDate, hour, minute, timezone).toISOString();
  }
  if (sleepNeedMin != null) {
    return zonedLocalToUtc(todayDate, 21, 30, timezone).toISOString();
  }
  return null;
}



function formatElapsedClock(elapsedSec: number): string {
  const total = Math.max(0, Math.floor(elapsedSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours <= 0) return `${pad2(minutes)}:${pad2(seconds)}`;
  return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
}

function habitTimeOfDay(value: string | null | undefined): HabitTimeOfDay {
  if (
    value === 'morning' ||
    value === 'afternoon' ||
    value === 'evening' ||
    value === 'night' ||
    value === 'anytime'
  ) {
    return value;
  }
  return 'anytime';
}

export function recentNotesFromQuickNotes(
  raw: unknown,
  limit = 5,
): Array<{ id: string; text: string; createdAt: string }> {
  const notes = normalizeQuickNotes(raw);
  return notes.slice(-limit).reverse().map((note) => ({
    id: note.id,
    text: note.text.slice(0, 600),
    createdAt: note.created_at,
  }));
}

export function scratchpadPreviewFromBody(
  body: string | null | undefined,
  cap = 300,
): string | null {
  const trimmed = (body ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= cap) return trimmed;
  return `…${trimmed.slice(-(cap - 1))}`;
}

function normalizeMitDrafts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const drafts: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const title = item.trim();
    if (!title) continue;
    drafts.push(title);
    if (drafts.length >= 3) break;
  }
  return drafts;
}

/** Project a local clock minute onto tonight, rolling 00:00–05:59 onto the next calendar day. */
function projectUpcomingClockAt(
  minutes: number,
  todayDate: string,
  timezone: string,
): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const dayDate = wrapped < 360 ? shiftDayDate(todayDate, 1) : todayDate;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return zonedLocalToUtc(dayDate, hour, minute, timezone).toISOString();
}

function whoopIsStale(conn: {
  last_synced_at: string | null;
  last_sync_attempt_at: string | null;
  last_sync_error: string | null;
  last_sync_error_code: string | null;
  sync_locked_until: string | null;
} | null): boolean {
  if (!conn) return false;
  const nowMs = Date.now();
  const lastSyncedMs = conn.last_synced_at ? Date.parse(conn.last_synced_at) : 0;
  const lastAttemptMs = conn.last_sync_attempt_at ? Date.parse(conn.last_sync_attempt_at) : 0;
  const lockUntilMs = conn.sync_locked_until ? Date.parse(conn.sync_locked_until) : 0;
  const locked = Number.isFinite(lockUntilMs) && lockUntilMs > nowMs;
  const inErrorBackoff =
    Boolean(conn.last_sync_error) &&
    Number.isFinite(lastAttemptMs) &&
    nowMs - lastAttemptMs < ERROR_BACKOFF_MS;
  const needsReconnect = conn.last_sync_error_code === 'reconnect_required';
  return (
    !locked &&
    !inErrorBackoff &&
    !needsReconnect &&
    (!lastSyncedMs || nowMs - lastSyncedMs > STALE_SYNC_MS)
  );
}

function buildRecentRecoveries(
  metrics: WhoopDailyMetric[],
  todayDate: string,
): NonNullable<DesktopStatusApiPayload['recentRecoveries']> {
  const byDay = new Map<string, WhoopDailyMetric>();
  for (const row of metrics) {
    byDay.set(row.day_date, row);
  }
  return Array.from({ length: 7 }, (_, index) => {
    const dayDate = shiftDayDate(todayDate, index - 6);
    const score = toNum(byDay.get(dayDate)?.recovery_score);
    return {
      dayDate,
      score,
      zone: getRecoveryZone(score),
    };
  });
}

export async function buildDesktopStatusPayload(
  supabase: SupabaseClient<Database>,
  userId: string,
  activeDeviceId: string | null,
  fallbackTimeZone?: string | null,
): Promise<DesktopStatusPayload> {
  const now = new Date();
  const nowMs = now.getTime();

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select(
      'display_name, timezone, water_bottle_ml, daily_water_goal_bottles, daily_water_goal_ml, active_focus, max_hr, simple_mode',
    )
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    throw new Error(`Profile lookup failed: ${profileError.message}`);
  }

  await persistDesktopTimeZoneIfEmpty(supabase, userId, profile?.timezone, fallbackTimeZone);
  const timezone = resolveDesktopTimeZone(profile?.timezone, fallbackTimeZone);
  const todayDate = formatDateInTimeZone(now, timezone);
  const yesterdayDate = shiftDayDate(todayDate, -1);
  const historyCutoff = shiftDayDate(todayDate, -100);

  const [
    connRes,
    metricsRes,
    hydrationRes,
    tasksRes,
    habitsRes,
    habitLogsRes,
    devicesRes,
    rollupsRes,
    todayMetricRes,
    studySessionsRes,
    dailyEntriesRes,
    scratchpadRes,
  ] = await Promise.all([
    supabase
      .from('whoop_connections')
      .select(
        'last_synced_at, last_sync_attempt_at, last_sync_error, last_sync_error_code, sync_locked_until',
      )
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('whoop_daily_metrics')
      .select('*')
      .eq('user_id', userId)
      .gte('day_date', historyCutoff)
      .order('day_date', { ascending: false })
      .limit(120),
    supabase
      .from('hydration_logs')
      .select('amount_ml')
      .eq('user_id', userId)
      .eq('day_date', todayDate),
    supabase
      .from('tasks')
      .select('id, title, status, is_priority, scheduled_date, completed_day_date, priority_slot')
      .eq('user_id', userId)
      .or(`status.eq.todo,completed_day_date.eq.${todayDate},scheduled_date.eq.${todayDate}`)
      .order('is_priority', { ascending: false })
      .order('scheduled_date', { ascending: false })
      .limit(200),
    supabase
      .from('habits')
      .select('id, name, cadence, archived, sort_order, time_of_day')
      .eq('user_id', userId)
      .eq('archived', false)
      .order('sort_order', { ascending: true })
      .limit(80),
    supabase
      .from('habit_logs')
      .select('habit_id, completed, exempt_reason, day_date')
      .eq('user_id', userId)
      .eq('day_date', todayDate),
    supabase
      .from('desktop_devices')
      .select('id, label, tracking_paused, last_seen_at, revoked_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20),
    loadRecentDesktopRollups(supabase, userId, yesterdayDate, todayDate, timezone),
    supabase
      .from('whoop_daily_metrics')
      .select('day_date, recovery_score, sleep_end')
      .eq('user_id', userId)
      .eq('day_date', todayDate)
      .maybeSingle(),
    supabase
      .from('study_sessions')
      .select('duration_min, kind')
      .eq('user_id', userId)
      .eq('day_date', todayDate),
    supabase
      .from('daily_entries')
      .select(
        'day_date, ritual_morning_done_at, ritual_evening_done_at, evening_wins, evening_open_loops, tomorrow_mit_drafts, day_rating, energy_level, quick_notes',
      )
      .eq('user_id', userId)
      .in('day_date', [yesterdayDate, todayDate])
      .is('deleted_at', null),
    supabase.from('scratchpad').select('body').eq('user_id', userId).maybeSingle(),
  ]);

  const queryError =
    connRes.error ||
    metricsRes.error ||
    hydrationRes.error ||
    tasksRes.error ||
    habitsRes.error ||
    habitLogsRes.error ||
    devicesRes.error ||
    rollupsRes.error ||
    todayMetricRes.error ||
    studySessionsRes.error ||
    dailyEntriesRes.error ||
    scratchpadRes.error;
  if (queryError) {
    throw new Error(queryError.message);
  }

  const metrics = (metricsRes.data ?? []) as WhoopDailyMetric[];
  const currentVitals = resolveCurrentVitals(metrics, todayDate);
  const primary = currentVitals.primary;
  const hotInsights = computeHotHomeInsights({ todayDate, allMetrics: metrics });
  const illness = computeIllnessEarlyWarning(metrics, hotInsights.baselines, todayDate);

  const bottleSizeMl = profile?.water_bottle_ml || 500;
  const goalBottles = profile?.daily_water_goal_bottles || 7;
  const goalMl = bottleSizeMl * goalBottles;
  const todayMl = (hydrationRes.data ?? []).reduce((sum, row) => sum + (row.amount_ml || 0), 0);
  const todayBottles = bottleSizeMl > 0 ? Math.round((todayMl / bottleSizeMl) * 2) / 2 : 0;

  const activeFocus = parseActiveFocus(profile?.active_focus ?? null);
  const elapsedMs = activeFocus ? elapsedFocusMs(activeFocus, nowMs) : 0;
  const elapsedSec = Math.floor(elapsedMs / 1000);

  const taskSummary = buildDesktopTasksSummary(tasksRes.data ?? [], todayDate);

  const habitLogs = habitLogsRes.data ?? [];
  const settledHabitIds = new Set(
    habitLogs
      .filter((log) => log.completed === true || Boolean(log.exempt_reason))
      .map((log) => log.habit_id),
  );
  const completedHabitIds = new Set(
    habitLogs.filter((log) => log.completed === true).map((log) => log.habit_id),
  );
  const exemptHabitIds = new Set(
    habitLogs.filter((log) => Boolean(log.exempt_reason)).map((log) => log.habit_id),
  );
  const dailyHabits = (habitsRes.data ?? []).filter((habit) => habit.cadence === 'daily');
  const habitItems = dailyHabits.map((habit) => ({
    id: habit.id,
    name: habit.name,
    completed: completedHabitIds.has(habit.id),
    exempt: exemptHabitIds.has(habit.id),
    timeOfDay: habitTimeOfDay(habit.time_of_day),
  }));
  const remainingHabits = dailyHabits.filter((habit) => !settledHabitIds.has(habit.id)).length;

  const devices = devicesRes.data ?? [];
  const activeDevices = devices.filter((device) => device.revoked_at == null);
  const selectedDevice =
    (activeDeviceId
      ? activeDevices.find((device) => device.id === activeDeviceId)
      : null) ??
    [...activeDevices].sort((a, b) => {
      const aSeen = a.last_seen_at ? Date.parse(a.last_seen_at) : 0;
      const bSeen = b.last_seen_at ? Date.parse(b.last_seen_at) : 0;
      return bSeen - aSeen;
    })[0] ??
    null;

  const lastSeenAt = selectedDevice?.last_seen_at ?? null;
  const lastSeenMs = lastSeenAt ? Date.parse(lastSeenAt) : 0;
  const presence: DesktopStatusApiPayload['desktop']['presence'] =
    activeDevices.length === 0
      ? 'unpaired'
      : Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= ACTIVE_PRESENCE_MS
        ? 'active'
        : 'idle';

  const rollups =
    rollupsRes.days ??
    rollupDesktopDays((rollupsRes.fallbackBlocks ?? []) as DesktopActivityBlock[], metrics, timezone);
  const todayMac: DesktopDayRollup | null =
    rollups.find((day) => day.dayDate === todayDate) ?? null;
  const yesterdayRollup = rollups.find((day) => day.dayDate === yesterdayDate) ?? null;
  const yesterdayMac: DesktopStatusApiPayload['yesterdayMac'] =
    yesterdayRollup && yesterdayRollup.blockCount > 0
      ? {
          dayDate: yesterdayDate,
          deepWorkMin: yesterdayRollup.deepWorkMin,
          lateNightScreenMin: yesterdayRollup.lateNightScreenMin,
          activeMin: yesterdayRollup.activeMin,
        }
      : null;

  const dailyEntries = dailyEntriesRes.data ?? [];
  const todayEntry = dailyEntries.find((entry) => entry.day_date === todayDate) ?? null;
  const yesterdayEntry = dailyEntries.find((entry) => entry.day_date === yesterdayDate) ?? null;
  const rituals: NonNullable<DesktopStatusApiPayload['rituals']> = {
    morningDoneAt: todayEntry?.ritual_morning_done_at ?? null,
    eveningDoneAt: todayEntry?.ritual_evening_done_at ?? null,
    eveningWins: todayEntry?.evening_wins ?? null,
    eveningOpenLoops: todayEntry?.evening_open_loops ?? null,
    tomorrowMitDrafts: normalizeMitDrafts(todayEntry?.tomorrow_mit_drafts),
    dayRating: todayEntry?.day_rating ?? null,
    energyLevel: todayEntry?.energy_level ?? null,
    yesterdayTomorrowMitDrafts: normalizeMitDrafts(yesterdayEntry?.tomorrow_mit_drafts),
  };

  const localHour = getHourInTimeZone(now, timezone);
  const isLateNight = localHour >= 22 || localHour < 5;
  const needMin = computeTotalSleepNeedMin(primary);
  const lastSleepStart =
    metrics.find((metric) => Boolean(metric.sleep_start))?.sleep_start ?? primary?.sleep_start ?? null;
  const bedtime = computeBedtimeGuidance(metrics, primary, todayDate);
  const windDownAt =
    bedtime.state !== 'locked' && bedtime.windDownMin != null
      ? projectUpcomingClockAt(bedtime.windDownMin, todayDate, timezone)
      : suggestedWindDownAt(lastSleepStart, needMin, todayDate, timezone);
  const targetBedtimeAt =
    bedtime.state !== 'locked' && bedtime.bedMin != null
      ? projectUpcomingClockAt(bedtime.bedMin, todayDate, timezone)
      : null;
  const sleepDebtPayoff = bedtime.payoff
    ? {
        debtMin: bedtime.payoff.debtMin,
        extraPerNight: bedtime.payoff.extraPerNight,
        nights: bedtime.payoff.nights,
        payoffBedtimeAt:
          bedtime.payoff.payoffBedMin != null
            ? projectUpcomingClockAt(bedtime.payoff.payoffBedMin, todayDate, timezone)
            : null,
      }
    : null;

  const pendingCycle = currentVitals.pendingCycle;
  const strainSource =
    pendingCycle?.day_date === todayDate && toNum(pendingCycle.strain) != null
      ? pendingCycle
      : primary;
  const strainLive =
    pendingCycle?.day_date === todayDate && toNum(pendingCycle.strain) != null
      ? toNum(pendingCycle.strain)
      : toNum(primary?.strain);
  const strainBudget = computeStrainBudget(metrics, currentVitals, todayDate);
  const loggedMinToday = sumLoggedFocusMinutesToday(studySessionsRes.data ?? []);
  const remainingSec =
    activeFocus &&
    (activeFocus.mode === 'pomodoro' || activeFocus.mode === 'countdown') &&
    activeFocus.plannedMin != null
      ? activeFocus.plannedMin * 60 - elapsedSec
      : null;

  const exposureNightDate = localHour < 5 ? yesterdayDate : todayDate;
  const lateNightScreenMin =
    rollups.find((day) => day.dayDate === exposureNightDate)?.lateNightScreenMin ?? 0;
  const guard: DesktopStatusApiPayload['circadian']['guard'] =
    isLateNight && lateNightScreenMin >= 15 ? 'watch' : isLateNight ? 'clear' : 'unknown';

  const todayMetric = todayMetricRes.data;
  const wakeReady =
    toNum(todayMetric?.recovery_score) != null || Boolean(todayMetric?.sleep_end);
  const conn = connRes.data;
  const morningCutoff = zonedLocalToUtc(todayDate, 4, 0, timezone).getTime();
  const lastSyncedMs = conn?.last_synced_at ? Date.parse(conn.last_synced_at) : NaN;
  const firstMorningSyncNeeded =
    Boolean(conn) && (!conn?.last_synced_at || !Number.isFinite(lastSyncedMs) || lastSyncedMs < morningCutoff);

  const recoveryScore = toNum(primary?.recovery_score);

  return {
    ok: true,
    serverTime: now.toISOString(),
    todayDate,
    timezone,
    displayName: profile?.display_name?.trim() || 'Alex',
    desktop: {
      connected: activeDevices.length > 0,
      deviceId: selectedDevice?.id ?? activeDeviceId,
      label: selectedDevice?.label ?? null,
      lastSeenAt,
      activeDeviceCount: activeDevices.length,
      trackingPaused: selectedDevice?.tracking_paused ?? false,
      presence,
    },
    whoop: {
      connected: Boolean(conn),
      isStale: whoopIsStale(conn),
      lastSyncedAt: conn?.last_synced_at ?? null,
      lastSyncError: conn?.last_sync_error ?? null,
      lastSyncErrorCode: (conn?.last_sync_error_code as WhoopErrorCode | null) ?? null,
    },
    vitals: {
      dayDate: primary?.day_date ?? null,
      recoveryScore,
      recoveryZone: getRecoveryZone(recoveryScore),
      hrvMs: toNum(primary?.hrv_rmssd_milli),
      rhrBpm: toNum(primary?.resting_heart_rate),
      sleepMin: toNum(primary?.sleep_duration_min),
      sleepNeedMin: needMin,
      sleepNeedNapMin: toNum(primary?.sleep_need_nap_min),
      sleepDebtMin: toNum(primary?.sleep_debt_min),
      deepMin: toNum(primary?.deep_min),
      sleepStart: primary?.sleep_start ?? null,
      sleepEnd: primary?.sleep_end ?? null,
      strain: toNum(primary?.strain),
      strainLive,
      strainTarget: strainBudget.state === 'locked' ? null : strainBudget.target,
      strainRemaining: strainBudget.state === 'locked' ? null : strainBudget.remaining,
      strainTargetState: strainBudget.state,
      strainTargetN: strainBudget.sampleDays,
      maxHrBpm: toNum(profile?.max_hr),
      dayPeakHrPct: computeHrPctOfMax(strainSource?.max_hr, profile?.max_hr),
      illnessActive: illness.active,
      isHistorical: currentVitals.isHistorical,
    },
    hydration: {
      todayMl,
      goalMl,
      bottleSizeMl,
      todayBottles,
      goalBottles,
    },
    focus: {
      active: activeFocus,
      elapsedSec,
      remainingSec,
      displayClock: activeFocus ? formatElapsedClock(elapsedSec) : null,
      loggedMinToday,
    },
    tasks: taskSummary,
    habits: {
      remaining: remainingHabits,
      items: habitItems,
    },
    todayMac,
    circadian: {
      localHour,
      isLateNight,
      sleepNeedMin: needMin,
      suggestedWindDownAt: windDownAt,
      targetBedtimeAt,
      targetBedtimeState: bedtime.state,
      sleepDebtPayoff,
      lateNightScreenMin,
      guard,
    },
    wakeBriefing: {
      ready: wakeReady,
      firstMorningSyncNeeded,
    },
    recentRecoveries: buildRecentRecoveries(metrics, todayDate),
    rituals,
    yesterdayMac,
    recentNotes: recentNotesFromQuickNotes(todayEntry?.quick_notes),
    scratchpadPreview: scratchpadPreviewFromBody(scratchpadRes.data?.body),
    preferences: {
      simpleMode: Boolean(profile?.simple_mode),
    },
  };
}

export function focusTimeOfDay(iso: string, timezone: string) {
  return getTimeOfDayFromHour(getHourInTimeZone(iso, timezone));
}
