import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  BUILTIN_TEMPLATES,
  computeExerciseGhosts,
  computeMuscleRecency,
} from '@/lib/gym/catalog';
import {
  buildDayArchive,
  getWorkoutLocalDayDate,
  normalizeDailyEntry,
  resolveCurrentVitals,
  shiftDayDate,
} from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import type {
  OSPayload,
  TemplateExerciseItem,
  WhoopErrorCode,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/os';

const STALE_SYNC_MS = 30 * 60_000;
const ERROR_BACKOFF_MS = 15 * 60_000;

export async function GET(request: Request) {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    const clientTzParam = url.searchParams.get('tz');
    const validClientTz = isValidTimeZone(clientTzParam) ? clientTzParam : null;

    const { data: initialProfile, error: profileErr } = await supabase
      .from('profiles')
      .select('*')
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
        .select('*')
        .single();
      if (createErr || !created) {
        throw new Error(`Profile initialization failed: ${createErr?.message || 'unknown'}`);
      }
      profile = created;
    } else if (!profile.timezone && validClientTz) {
      // Auto-persist browser timezone on first load while still null
      const { data: tzUpdated } = await supabase
        .from('profiles')
        .update({ timezone: validClientTz, updated_at: new Date().toISOString() })
        .eq('id', user.id)
        .select('*')
        .single();
      if (tzUpdated) profile = tzUpdated;
    }

    const timezone = isValidTimeZone(profile.timezone)
      ? profile.timezone
      : validClientTz || 'America/New_York';
    const todayDate = formatDateInTimeZone(new Date(), timezone);
    const ninetyFiveDaysAgo = shiftDayDate(todayDate, -95);

    const [
      connRes,
      dailyRes,
      whoopWorkoutsRes,
      sessionsRes,
      templatesRes,
      customExercisesRes,
      prsRes,
      hydrationRes,
      entriesRes,
      studyRes,
    ] = await Promise.all([
      supabase
        .from('whoop_connections')
        .select('whoop_user_id, last_synced_at, last_sync_attempt_at, last_sync_error, last_sync_error_code, sync_locked_until')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('whoop_daily_metrics')
        .select('*')
        .eq('user_id', user.id)
        .gte('day_date', ninetyFiveDaysAgo)
        .order('day_date', { ascending: false })
        .limit(110),
      supabase
        .from('whoop_workouts')
        .select('*')
        .eq('user_id', user.id)
        .order('start_time', { ascending: false })
        .limit(160),
      supabase
        .from('workout_sessions')
        .select('*')
        .eq('user_id', user.id)
        .order('started_at', { ascending: false })
        .limit(60),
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
      supabase
        .from('hydration_logs')
        .select('*')
        .eq('user_id', user.id)
        .gte('day_date', ninetyFiveDaysAgo)
        .order('logged_at', { ascending: false })
        .limit(1000),
      supabase
        .from('daily_entries')
        .select('*')
        .eq('user_id', user.id)
        .order('day_date', { ascending: false })
        .limit(200),
      supabase
        .from('study_sessions')
        .select('*')
        .eq('user_id', user.id)
        .gte('day_date', ninetyFiveDaysAgo)
        .order('started_at', { ascending: false })
        .limit(400),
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
      entriesRes.error ||
      studyRes.error;
    if (queryError) {
      throw new Error(queryError.message || 'Database query failed');
    }

    const sessionRows = sessionsRes.data ?? [];
    const sessionIds = sessionRows.map((s) => s.id);
    let allSets: WorkoutSet[] = [];
    if (sessionIds.length > 0) {
      const { data: setsData, error: setsErr } = await supabase
        .from('workout_sets')
        .select('*')
        .eq('user_id', user.id)
        .in('session_id', sessionIds)
        .order('set_number', { ascending: true });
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

    const muscleRecency = computeMuscleRecency(workoutSessions, todayDate, nowMs);
    const exerciseGhosts = computeExerciseGhosts(workoutSessions);

    const allHydrationLogs = hydrationRes.data ?? [];
    const hydrationByDay: Record<string, number> = {};
    for (const row of allHydrationLogs) {
      hydrationByDay[row.day_date] = (hydrationByDay[row.day_date] ?? 0) + row.amount_ml;
    }

    const bottleSizeMl = profile.water_bottle_ml || 500;
    const goalBottles = profile.daily_water_goal_bottles || 7;
    const goalMl = bottleSizeMl * goalBottles;
    const todayMl = hydrationByDay[todayDate] ?? 0;

    const dailyEntries = (entriesRes.data ?? []).map(normalizeDailyEntry);
    const studySessions = studyRes.data ?? [];
    const personalRecords = prsRes.data ?? [];

    const dayArchive = buildDayArchive({
      todayDate,
      historyMetrics: allHistoryMetrics,
      whoopWorkouts,
      workoutSessions,
      hydrationByDay,
      dailyEntries,
      studySessions,
    });

    const sevenDaysAgoDate = shiftDayDate(todayDate, -6);
    const weeklyVolumeLb = Math.round(
      workoutSessions
        .filter((s) => s.day_date >= sevenDaysAgoDate)
        .reduce((acc, s) => acc + Number(s.total_volume_lb || 0), 0),
    );

    const weeklyStudyMinutes = studySessions
      .filter((s) => s.day_date >= sevenDaysAgoDate)
      .reduce((acc, s) => acc + s.duration_min, 0);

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

    const payload: OSPayload = {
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
        whoopUserId: conn?.whoop_user_id ?? null,
        isStale,
        lastSyncError: conn?.last_sync_error ?? null,
        lastSyncErrorCode: (conn?.last_sync_error_code as WhoopErrorCode | null) ?? null,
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
      dayArchive,
      stats: {
        workoutStreakDays,
        weeklyVolumeLb,
        totalSessions: workoutSessions.length,
        totalPrs: personalRecords.length,
        weeklyStudyMinutes,
      },
    };

    metric('os.loaded', 1, { outcome: 'success' });
    return NextResponse.json(payload);
  } catch (err) {
    console.error('OS GET error:', err);
    metric('os.loaded', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Failed to load MalexOS state' }, { status: 500 });
  } finally {
    metric('os.duration_ms', performance.now() - startedAt);
  }
}
