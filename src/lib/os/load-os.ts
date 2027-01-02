import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  BUILTIN_TEMPLATES,
  computeExerciseGhosts,
  computeMuscleRecency,
} from '@/lib/gym/catalog';
import {
  buildDayArchive,
  computeHabitAdherenceWindow,
  getWorkoutLocalDayDate,
  normalizeDailyEntry,
  normalizeWeeklyReview,
  parseActiveFocus,
  resolveCurrentVitals,
  shiftDayDate,
} from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import {
  normalizeDesktopRollupRows,
  rollupDesktopDays,
  type DesktopRollupRpcRow,
} from '@/lib/analytics/desktop-physiology';
import { ACTIVE_PRESENCE_MS } from '@/lib/desktop/status';
import { fetchAllPages } from '@/lib/os/backup';
import {
  DAILY_ENTRY_COLUMNS,
  DAILY_ENTRY_SUMMARY_COLUMNS,
  DESKTOP_ACTIVITY_BLOCK_COLUMNS,
  GOAL_COLUMNS,
  GOAL_MILESTONE_COLUMNS,
  HABIT_COLUMNS,
  HABIT_LOG_COLUMNS,
  HYDRATION_LOG_COLUMNS,
  PROFILE_COLUMNS,
  STUDY_SESSION_COLUMNS,
  TASK_COLUMNS,
  VAULT_ITEM_COLUMNS,
  WHOOP_DAILY_METRIC_COLUMNS,
  WHOOP_WORKOUT_COLUMNS,
  WORKOUT_SESSION_COLUMNS,
  WORKOUT_SET_COLUMNS,
} from '@/lib/api/columns';
import type {
  DesktopActivityBlock,
  DesktopDayRollup,
  DesktopDevice,
  DesktopStatusSummary,
  HabitLog,
  HydrationLog,
  OSPayload,
  TemplateExerciseItem,
  WhoopErrorCode,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/os';

const STALE_SYNC_MS = 30 * 60_000;
const ERROR_BACKOFF_MS = 15 * 60_000;
const TODAY_DESKTOP_BLOCK_LIMIT = 1200;
const FALLBACK_DESKTOP_BLOCK_LIMIT = 1000;

type DesktopDeviceStatusRow = Pick<
  DesktopDevice,
  'id' | 'label' | 'tracking_paused' | 'last_seen_at' | 'revoked_at'
>;

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42883' || error.code === 'PGRST202') return true;
  return /could not find the function|does not exist/i.test(error.message ?? '');
}

async function loadDesktopActivitySummary(
  supabase: SupabaseClient<Database>,
  userId: string,
  todayDate: string,
  timezone: string,
): Promise<{
  blocks: DesktopActivityBlock[];
  days: DesktopDayRollup[] | null;
  truncated: boolean;
  error: { message: string } | null;
}> {
  const windowStart = shiftDayDate(todayDate, -89);
  const [v2RollupRes, todayBlocksRes] = await Promise.all([
    supabase.rpc('get_desktop_activity_daily_rollups_v2', {
      p_start_date: windowStart,
      p_timezone: timezone,
    }),
    supabase
      .from('desktop_activity_blocks')
      .select(DESKTOP_ACTIVITY_BLOCK_COLUMNS)
      .eq('user_id', userId)
      .eq('day_date', todayDate)
      .order('started_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(TODAY_DESKTOP_BLOCK_LIMIT),
  ]);

  const rollupRes =
    v2RollupRes.error && isMissingRpcError(v2RollupRes.error)
      ? await supabase.rpc('get_desktop_activity_daily_rollups', {
          p_start_date: windowStart,
          p_timezone: timezone,
        })
      : v2RollupRes;

  if (!rollupRes.error) {
    if (todayBlocksRes.error) {
      return { blocks: [], days: null, truncated: false, error: todayBlocksRes.error };
    }
    const days = normalizeDesktopRollupRows((rollupRes.data ?? []) as DesktopRollupRpcRow[]);
    return {
      blocks: todayBlocksRes.data ?? [],
      days,
      truncated: false,
      error: null,
    };
  }

  if (!isMissingRpcError(rollupRes.error)) {
    return { blocks: [], days: null, truncated: false, error: rollupRes.error };
  }

  // Bounded fallback if migration 000019 RPC has not been applied yet (single query, never 26 pages).
  const fallbackStart = shiftDayDate(todayDate, -13);
  const { data: fallbackRows, error: fallbackErr } = await supabase
    .from('desktop_activity_blocks')
    .select(DESKTOP_ACTIVITY_BLOCK_COLUMNS)
    .eq('user_id', userId)
    .gte('day_date', fallbackStart)
    .order('started_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(FALLBACK_DESKTOP_BLOCK_LIMIT);

  if (fallbackErr) {
    return { blocks: [], days: null, truncated: true, error: fallbackErr };
  }

  const rows = [...(fallbackRows ?? [])].reverse();
  return {
    blocks: rows,
    days: null,
    truncated: rows.length >= FALLBACK_DESKTOP_BLOCK_LIMIT,
    error: null,
  };
}

function newestLastSeenAt(devices: DesktopDeviceStatusRow[]): string | null {
  let newest: string | null = null;
  let newestMs = Number.NEGATIVE_INFINITY;
  for (const device of devices) {
    if (!device.last_seen_at) continue;
    const ms = Date.parse(device.last_seen_at);
    if (!Number.isFinite(ms) || ms < newestMs) continue;
    newestMs = ms;
    newest = device.last_seen_at;
  }
  return newest;
}

function buildDesktopStatus(
  devices: DesktopDeviceStatusRow[],
  today: DesktopStatusSummary['today'],
  nowMs: number,
): DesktopStatusSummary {
  const activeDevices = devices.filter((device) => !device.revoked_at);
  const connected = activeDevices.length > 0;
  const lastSeenAt = newestLastSeenAt(activeDevices);
  const lastSeenMs = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  const presence: DesktopStatusSummary['presence'] = !connected
    ? 'unpaired'
      : Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= ACTIVE_PRESENCE_MS
      ? 'active'
      : 'idle';

  return {
    connected,
    lastSeenAt,
    activeDeviceCount: activeDevices.length,
    trackingPaused: connected && activeDevices.every((device) => device.tracking_paused === true),
    presence,
    today,
  };
}

/** Prefer working sets for ghosts/recency; if a session only logged warm-ups, keep those sets. */
function sessionsForWorkingSetStats(
  sessions: Array<WorkoutSession & { sets: WorkoutSet[] }>,
): Array<WorkoutSession & { sets: WorkoutSet[] }> {
  return sessions.map((session) => {
    const workingSets = session.sets.filter((set) => set.is_warmup !== true);
    if (workingSets.length === 0) return session;
    return { ...session, sets: workingSets };
  });
}

export async function loadOSPayloadForUser(
  supabase: SupabaseClient<Database>,
  user: { id: string; email?: string | null },
  clientTzParam?: string | null,
): Promise<OSPayload> {
  const validClientTz = isValidTimeZone(clientTzParam) ? clientTzParam : null;

  const { data: initialProfile, error: profileErr } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .maybeSingle();

  let profile = initialProfile;
  if (profileErr) {
    throw new Error(`Profile lookup failed: ${profileErr.message}`);
  }

  if (!profile) {
    const { data: created, error: createErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: user.id,
          display_name: 'Alex',
          water_bottle_ml: 500,
          daily_water_goal_bottles: 7,
          daily_water_goal_ml: 3500,
          timezone: validClientTz,
        },
        { onConflict: 'id' },
      )
      .select(PROFILE_COLUMNS)
      .single();
    if (createErr || !created) {
      throw new Error(`Profile initialization failed: ${createErr?.message || 'unknown'}`);
    }
    profile = created;
  } else if (!profile.timezone && validClientTz) {
    const { data: tzUpdated } = await supabase
      .from('profiles')
      .update({ timezone: validClientTz, updated_at: new Date().toISOString() })
      .eq('id', user.id)
      .select(PROFILE_COLUMNS)
      .single();
    if (tzUpdated) profile = tzUpdated;
  }

  const timezone = isValidTimeZone(profile.timezone)
    ? profile.timezone
    : validClientTz || 'America/New_York';
  const todayDate = formatDateInTimeZone(new Date(), timezone);
  const ninetyFiveDaysAgo = shiftDayDate(todayDate, -95);
  const journalMarkdownCutoff = shiftDayDate(todayDate, -90);

  const [
    connRes,
    dailyRes,
    whoopWorkoutsRes,
    sessionsRes,
    templatesRes,
    customExercisesRes,
    prsRes,
    hydrationRes,
    recentEntriesRes,
    olderEntriesRes,
    studyRes,
    tasksRes,
    habitsRes,
    habitLogsRes,
    goalsRes,
    goalMilestonesRes,
    scratchpadRes,
    vaultRes,
    reviewsRes,
    experimentsRes,
    experimentDaysRes,
    commitmentsRes,
    decisionsRes,
    bodyMetricsRes,
    benchmarksRes,
    desktopDevicesRes,
    desktopBlocksRes,
  ] = await Promise.all([
    supabase
      .from('whoop_connections')
      .select(
        'whoop_user_id, last_synced_at, last_sync_attempt_at, last_sync_error, last_sync_error_code, sync_locked_until, last_webhook_at',
      )
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('whoop_daily_metrics')
      .select(WHOOP_DAILY_METRIC_COLUMNS)
      .eq('user_id', user.id)
      .gte('day_date', ninetyFiveDaysAgo)
      .order('day_date', { ascending: false })
      .limit(110),
    supabase
      .from('whoop_workouts')
      .select(WHOOP_WORKOUT_COLUMNS)
      .eq('user_id', user.id)
      .gte('start_time', new Date(Date.now() - 105 * 86_400_000).toISOString())
      .order('start_time', { ascending: false })
      .limit(350),
    supabase
      .from('workout_sessions')
      .select(WORKOUT_SESSION_COLUMNS)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .gte('day_date', shiftDayDate(todayDate, -120))
      .order('started_at', { ascending: false })
      .limit(150),
    supabase
      .from('workout_templates')
      .select('*')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false }),
    supabase
      .from('custom_exercises')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('personal_records')
      .select('*')
      .eq('user_id', user.id)
      .order('best_est_1rm', { ascending: false }),
    fetchAllPages<HydrationLog>(
      () =>
        supabase
          .from('hydration_logs')
          .select(HYDRATION_LOG_COLUMNS)
          .eq('user_id', user.id)
          .gte('day_date', ninetyFiveDaysAgo)
          .order('logged_at', { ascending: false })
          .order('id', { ascending: true }),
      { maxPages: 10 },
    ),
    supabase
      .from('daily_entries')
      .select(DAILY_ENTRY_COLUMNS)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .gte('day_date', journalMarkdownCutoff)
      .order('day_date', { ascending: false })
      .limit(120),
    supabase
      .from('daily_entries')
      .select(DAILY_ENTRY_SUMMARY_COLUMNS)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .gte('day_date', shiftDayDate(todayDate, -365))
      .lt('day_date', journalMarkdownCutoff)
      .order('day_date', { ascending: false })
      .limit(280),
    supabase
      .from('study_sessions')
      .select(STUDY_SESSION_COLUMNS)
      .eq('user_id', user.id)
      .gte('day_date', ninetyFiveDaysAgo)
      .order('started_at', { ascending: false })
      .limit(600),
    supabase
      .from('tasks')
      .select(TASK_COLUMNS)
      .eq('user_id', user.id)
      .or(
        `status.eq.todo,completed_day_date.gte.${ninetyFiveDaysAgo},goal_id.not.is.null,and(status.eq.archived,updated_at.gte.${ninetyFiveDaysAgo}T00:00:00Z)`,
      )
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(400),
    supabase
      .from('habits')
      .select(HABIT_COLUMNS)
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(160),
    fetchAllPages<HabitLog>(
      () =>
        supabase
          .from('habit_logs')
          .select(HABIT_LOG_COLUMNS)
          .eq('user_id', user.id)
          .gte('day_date', ninetyFiveDaysAgo)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      { maxPages: 10 },
    ),
    supabase
      .from('goals')
      .select(GOAL_COLUMNS)
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('goal_milestones')
      .select(GOAL_MILESTONE_COLUMNS)
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(200),
    supabase.from('scratchpad').select('*').eq('user_id', user.id).maybeSingle(),
    supabase
      .from('vault_items')
      .select(VAULT_ITEM_COLUMNS)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('weekly_reviews')
      .select('*')
      .eq('user_id', user.id)
      .order('week_start_date', { ascending: false })
      .limit(104),
    supabase
      .from('experiments')
      .select('*')
      .eq('user_id', user.id)
      .order('start_date', { ascending: false })
      .limit(50),
    supabase
      .from('experiment_days')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false })
      .limit(1000),
    supabase
      .from('commitments')
      .select('*')
      .eq('user_id', user.id)
      .order('next_due_date', { ascending: true })
      .limit(100),
    supabase
      .from('decisions')
      .select('*')
      .eq('user_id', user.id)
      .order('decided_date', { ascending: false })
      .limit(200),
    supabase
      .from('body_metrics')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false })
      .limit(180),
    supabase
      .from('benchmarks')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false })
      .limit(200),
    supabase
      .from('desktop_devices')
      .select('id, label, tracking_paused, last_seen_at, revoked_at')
      .eq('user_id', user.id),
    loadDesktopActivitySummary(supabase, user.id, todayDate, timezone),
  ]);

  const queryError =
    connRes.error ||
    dailyRes.error ||
    whoopWorkoutsRes.error ||
    sessionsRes.error ||
    templatesRes.error ||
    customExercisesRes.error ||
    prsRes.error ||
    hydrationRes.error ||
    recentEntriesRes.error ||
    olderEntriesRes.error ||
    studyRes.error ||
    tasksRes.error ||
    habitsRes.error ||
    habitLogsRes.error ||
    goalsRes.error ||
    goalMilestonesRes.error ||
    scratchpadRes.error ||
    vaultRes.error ||
    reviewsRes.error ||
    experimentsRes.error ||
    experimentDaysRes.error ||
    commitmentsRes.error ||
    decisionsRes.error ||
    bodyMetricsRes.error ||
    benchmarksRes.error ||
    desktopDevicesRes.error ||
    desktopBlocksRes.error;
  if (queryError) {
    throw new Error(queryError.message || 'Database query failed');
  }

  const sessionRows = sessionsRes.data ?? [];
  const sessionIds = sessionRows.map((s) => s.id);
  let allSets: WorkoutSet[] = [];
  if (sessionIds.length > 0) {
    const { data: setsData, error: setsErr } = await fetchAllPages<WorkoutSet>(() =>
      supabase
        .from('workout_sets')
        .select(WORKOUT_SET_COLUMNS)
        .eq('user_id', user.id)
        .in('session_id', sessionIds)
        .order('set_number', { ascending: true })
        .order('id', { ascending: true }),
    );
    if (setsErr) throw new Error(setsErr.message);
    allSets = setsData ?? [];
  }

  const setsBySession = new Map<string, WorkoutSet[]>();
  for (const s of allSets) {
    const list = setsBySession.get(s.session_id) ?? [];
    list.push(s);
    setsBySession.set(s.session_id, list);
  }

  const workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }> = sessionRows.map(
    (session) => ({
      ...session,
      sets: (setsBySession.get(session.id) ?? []).sort((a, b) => a.set_number - b.set_number),
    }),
  );

  const conn = connRes.data;
  const nowMs = Date.now();
  const lastSyncedMs = conn?.last_synced_at ? Date.parse(conn.last_synced_at) : 0;
  const lastAttemptMs = conn?.last_sync_attempt_at ? Date.parse(conn.last_sync_attempt_at) : 0;
  const lockUntilMs = conn?.sync_locked_until ? Date.parse(conn.sync_locked_until) : 0;
  const locked = Number.isFinite(lockUntilMs) && lockUntilMs > nowMs;
  const inErrorBackoff =
    Boolean(conn?.last_sync_error) &&
    Number.isFinite(lastAttemptMs) &&
    nowMs - lastAttemptMs < ERROR_BACKOFF_MS;
  const needsReconnect = conn?.last_sync_error_code === 'reconnect_required';

  const isStale =
    Boolean(conn) &&
    !locked &&
    !inErrorBackoff &&
    !needsReconnect &&
    (!lastSyncedMs || nowMs - lastSyncedMs > STALE_SYNC_MS);

  const allHistoryMetrics = dailyRes.data ?? [];
  const desktopBlocks = desktopBlocksRes.blocks;
  const desktopDays =
    desktopBlocksRes.days ?? rollupDesktopDays(desktopBlocks, allHistoryMetrics, timezone);
  const desktopToday = desktopDays.find((row) => row.dayDate === todayDate) ?? null;
  const desktopStatus = buildDesktopStatus(
    desktopDevicesRes.data ?? [],
    desktopToday,
    nowMs,
  );
  const currentVitals = resolveCurrentVitals(allHistoryMetrics, todayDate);
  const whoopWorkouts = whoopWorkoutsRes.data ?? [];

  const userTemplates: WorkoutTemplate[] = (templatesRes.data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    focus: row.focus,
    isBuiltIn: false,
    exercises: Array.isArray(row.exercises)
      ? (row.exercises as unknown as TemplateExerciseItem[])
      : [],
  }));
  const workoutTemplates = [...userTemplates, ...BUILTIN_TEMPLATES];

  const workingSetSessions = sessionsForWorkingSetStats(workoutSessions);
  const muscleRecency = computeMuscleRecency(workingSetSessions, todayDate, nowMs);
  const exerciseGhosts = computeExerciseGhosts(workingSetSessions);

  const allHydrationLogs = hydrationRes.data ?? [];
  const hydrationByDay: Record<string, number> = {};
  for (const row of allHydrationLogs) {
    hydrationByDay[row.day_date] = (hydrationByDay[row.day_date] ?? 0) + row.amount_ml;
  }

  const bottleSizeMl = profile.water_bottle_ml || 500;
  const goalBottles = profile.daily_water_goal_bottles || 7;
  const goalMl = bottleSizeMl * goalBottles;
  const todayMl = hydrationByDay[todayDate] ?? 0;

  const dailyEntries = [
    ...(recentEntriesRes.data ?? []).map((row) => normalizeDailyEntry(row)),
    ...(olderEntriesRes.data ?? []).map((row) =>
      normalizeDailyEntry({ ...row, journal_markdown: '' }),
    ),
  ];
  const studySessions = studyRes.data ?? [];
  const personalRecords = prsRes.data ?? [];
  const tasks = tasksRes.data ?? [];
  const habits = habitsRes.data ?? [];
  const habitLogs = habitLogsRes.data ?? [];
  const goals = goalsRes.data ?? [];
  const goalMilestones = goalMilestonesRes.data ?? [];
  const scratchpad = scratchpadRes.data ?? null;
  const vaultItems = vaultRes.data ?? [];
  const weeklyReviews = (reviewsRes.data ?? []).map(normalizeWeeklyReview);
  const activeFocus = parseActiveFocus(profile.active_focus);

  const dayArchive = buildDayArchive({
    todayDate,
    historyMetrics: allHistoryMetrics,
    whoopWorkouts,
    workoutSessions,
    hydrationByDay,
    dailyEntries,
    studySessions,
    tasks,
    habitLogs,
  });

  const sevenDaysAgoDate = shiftDayDate(todayDate, -6);
  const weeklyVolumeLb = Math.round(
    workoutSessions
      .filter((s) => s.day_date >= sevenDaysAgoDate)
      .reduce((acc, s) => acc + Number(s.total_volume_lb || 0), 0),
  );

  const weeklyFocusMinutes = studySessions
    .filter((s) => s.day_date >= sevenDaysAgoDate)
    .reduce((acc, s) => acc + s.duration_min, 0);

  const weeklyStudyMinutes = studySessions
    .filter((s) => s.day_date >= sevenDaysAgoDate && s.kind === 'study')
    .reduce((acc, s) => acc + s.duration_min, 0);

  const weeklyTasksCompleted = tasks.filter(
    (task) =>
      task.status === 'done' &&
      task.completed_day_date != null &&
      task.completed_day_date >= sevenDaysAgoDate,
  ).length;

  const habitAdherence7d = computeHabitAdherenceWindow({
    habits,
    habitLogs,
    startDate: sevenDaysAgoDate,
    endDate: todayDate,
    timezone,
    travelFrom: profile.travel_from,
    travelUntil: profile.travel_until,
  }).rate;

  const uniqueWorkoutDays = Array.from(
    new Set([
      ...workoutSessions.map((s) => s.day_date),
      ...whoopWorkouts.map((w) => getWorkoutLocalDayDate(w)),
    ]),
  )
    .filter((d) => d <= todayDate)
    .sort((a, b) => (a < b ? 1 : -1));

  let workoutStreakDays = 0;
  if (uniqueWorkoutDays.length > 0) {
    let prevMs = Date.parse(`${todayDate}T12:00:00Z`);
    for (const d of uniqueWorkoutDays) {
      const dt = Date.parse(`${d}T12:00:00Z`);
      const diffDays = Math.round((prevMs - dt) / 86_400_000);
      if (diffDays >= 0 && diffDays <= 2) {
        workoutStreakDays += 1;
        prevMs = dt;
      } else {
        break;
      }
    }
  }

  return {
    user: {
      id: user.id,
      email: user.email || '',
    },
    todayDate,
    timezone,
    profile,
    whoop: {
      connected: Boolean(conn),
      lastSyncedAt: conn?.last_synced_at ?? null,
      lastSyncAttemptAt: conn?.last_sync_attempt_at ?? null,
      lastWebhookAt: conn?.last_webhook_at ?? null,
      whoopUserId: conn?.whoop_user_id ?? null,
      isStale,
      lastSyncError: conn?.last_sync_error ?? null,
      lastSyncErrorCode: (conn?.last_sync_error_code as WhoopErrorCode | null) ?? null,
      usingFallbackEncryptionKey:
        !process.env.WHOOP_TOKEN_ENCRYPTION_KEY?.trim() &&
        Boolean(process.env.WHOOP_CLIENT_SECRET?.trim()),
    },
    currentVitals,
    allHistoryMetrics,
    whoopWorkouts,
    workoutSessions,
    workoutTemplates,
    customExercises: customExercisesRes.data ?? [],
    personalRecords,
    exerciseGhosts,
    muscleRecency,
    hydration: {
      bottleSizeMl,
      goalBottles,
      goalMl,
      todayMl,
      logs: allHydrationLogs,
      byDay: hydrationByDay,
    },
    dailyEntries,
    studySessions,
    tasks,
    habits,
    habitLogs,
    goals,
    goalMilestones,
    scratchpad,
    vaultItems,
    weeklyReviews,
    experiments: experimentsRes.data ?? [],
    experimentDays: experimentDaysRes.data ?? [],
    commitments: commitmentsRes.data ?? [],
    decisions: decisionsRes.data ?? [],
    bodyMetrics: bodyMetricsRes.data ?? [],
    benchmarks: benchmarksRes.data ?? [],
    activeFocus,
    dayArchive,
    stats: {
      workoutStreakDays,
      weeklyVolumeLb,
      totalSessions: workoutSessions.length,
      totalPrs: personalRecords.length,
      weeklyStudyMinutes,
      weeklyFocusMinutes,
      weeklyTasksCompleted,
      habitAdherence7d,
    },
    desktopActivity: {
      windowDays: 90,
      truncated: desktopBlocksRes.truncated,
      blocks: desktopBlocks,
      days: desktopDays,
    },
    desktopStatus,
  };
}
