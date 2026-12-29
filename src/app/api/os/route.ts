import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  BUILTIN_TEMPLATES,
  computeEffectiveWaterGoal,
  computeExerciseGhosts,
  computeMuscleReadiness,
} from '@/lib/gym/catalog';
import {
  buildDayArchive,
  computePersonalInsights,
  normalizeDailyEntry,
  shiftDayDate,
} from '@/lib/analytics/insights';
import { syncWhoopDataForUser } from '@/lib/whoop/client';
import type {
  OSPayload,
  OSRange,
  TemplateExerciseItem,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/os';

const STALE_SYNC_MS = 30 * 60_000;

function parseRange(raw: string | null): OSRange {
  if (raw === '14') return 14;
  if (raw === '90') return 90;
  return 30;
}

function parseToday(raw: string | null): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  return new Date().toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    const range = parseRange(url.searchParams.get('range'));
    const todayDate = parseToday(url.searchParams.get('today'));
    const allowAutoSync = url.searchParams.get('autoSync') !== '0';

    const ninetyFiveDaysAgo = shiftDayDate(todayDate, -95);

    // Check WHOOP connection first to support stale-while-revalidate incremental auto-sync
    let { data: conn } = await supabase
      .from('whoop_connections')
      .select('whoop_user_id, last_synced_at')
      .eq('user_id', user.id)
      .maybeSingle();

    let autoSynced = false;
    let syncError: string | null = null;

    if (allowAutoSync && conn) {
      const lastSyncMs = conn.last_synced_at ? Date.parse(conn.last_synced_at) : 0;
      const isStale = !lastSyncMs || Date.now() - lastSyncMs > STALE_SYNC_MS;
      if (isStale) {
        try {
          await syncWhoopDataForUser(supabase, user.id, 'incremental');
          autoSynced = true;
          const { data: refreshedConn } = await supabase
            .from('whoop_connections')
            .select('whoop_user_id, last_synced_at')
            .eq('user_id', user.id)
            .maybeSingle();
          conn = refreshedConn ?? conn;
        } catch (err) {
          syncError = err instanceof Error ? err.message : 'Background WHOOP sync failed';
          console.warn('Auto WHOOP sync skipped:', syncError);
        }
      }
    }

    let { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile) {
      const { data: created } = await supabase
        .from('profiles')
        .upsert(
          {
            id: user.id,
            display_name: 'Alex',
          },
          { onConflict: 'id' },
        )
        .select('*')
        .single();
      profile = created;
    }

    const [
      dailyRes,
      whoopWorkoutsRes,
      sessionsRes,
      setsRes,
      templatesRes,
      customExercisesRes,
      prsRes,
      hydrationRes,
      entriesRes,
      studyRes,
    ] = await Promise.all([
      supabase
        .from('whoop_daily_metrics')
        .select('*')
        .eq('user_id', user.id)
        .gte('day_date', ninetyFiveDaysAgo)
        .order('day_date', { ascending: false })
        .limit(100),
      supabase
        .from('whoop_workouts')
        .select('*')
        .eq('user_id', user.id)
        .order('start_time', { ascending: false })
        .limit(150),
      supabase
        .from('workout_sessions')
        .select('*')
        .eq('user_id', user.id)
        .order('started_at', { ascending: false })
        .limit(60),
      supabase
        .from('workout_sets')
        .select('*')
        .eq('user_id', user.id)
        .order('completed_at', { ascending: false })
        .limit(600),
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
        .order('logged_at', { ascending: false }),
      supabase
        .from('daily_entries')
        .select('*')
        .eq('user_id', user.id)
        .order('day_date', { ascending: false })
        .limit(180),
      supabase
        .from('study_sessions')
        .select('*')
        .eq('user_id', user.id)
        .gte('day_date', ninetyFiveDaysAgo)
        .order('started_at', { ascending: false })
        .limit(300),
    ]);

    const allMetrics = dailyRes.data ?? [];
    const rangeCutoff = shiftDayDate(todayDate, -(range - 1));
    const historyMetrics = allMetrics.filter((m) => m.day_date >= rangeCutoff);
    const latestMetrics = allMetrics[0] ?? null;
    const whoopWorkouts = whoopWorkoutsRes.data ?? [];

    const allSets = setsRes.data ?? [];
    const setsBySession = new Map<string, WorkoutSet[]>();
    for (const s of allSets) {
      const list = setsBySession.get(s.session_id) ?? [];
      list.push(s);
      setsBySession.set(s.session_id, list);
    }

    const workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }> = (
      sessionsRes.data ?? []
    ).map((session) => ({
      ...session,
      sets: (setsBySession.get(session.id) ?? []).sort((a, b) => a.set_number - b.set_number),
    }));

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

    const muscleReadiness = computeMuscleReadiness(workoutSessions);
    const exerciseGhosts = computeExerciseGhosts(workoutSessions);

    const allHydrationLogs = hydrationRes.data ?? [];
    const hydrationByDay: Record<string, number> = {};
    for (const row of allHydrationLogs) {
      hydrationByDay[row.day_date] = (hydrationByDay[row.day_date] ?? 0) + row.amount_ml;
    }
    const todayHydrationLogs = allHydrationLogs.filter((h) => h.day_date === todayDate);
    const todayMl = hydrationByDay[todayDate] ?? 0;
    const waterGoal = computeEffectiveWaterGoal(
      profile?.daily_water_goal_ml ?? 3000,
      latestMetrics?.strain,
    );

    const dailyEntries = (entriesRes.data ?? []).map(normalizeDailyEntry);
    const studySessions = studyRes.data ?? [];
    const personalRecords = prsRes.data ?? [];

    const insights = computePersonalInsights({
      range,
      todayDate,
      allMetrics,
      whoopWorkouts,
      dailyEntries,
      studySessions,
      hydrationLogs: allHydrationLogs,
      baseWaterGoalMl: profile?.daily_water_goal_ml ?? 3000,
    });

    const dayArchive = buildDayArchive({
      todayDate,
      historyMetrics: allMetrics,
      whoopWorkouts,
      workoutSessions,
      hydrationByDay,
      dailyEntries,
      studySessions,
    });

    const sevenDaysAgoMs = Date.now() - 7 * 86_400_000;
    const sevenDaysAgoDate = shiftDayDate(todayDate, -6);
    const weeklyVolumeLb = Math.round(
      workoutSessions
        .filter((s) => Date.parse(s.started_at) >= sevenDaysAgoMs)
        .reduce((acc, s) => acc + Number(s.total_volume_lb || 0), 0),
    );

    const weeklyStudyMinutes = studySessions
      .filter((s) => s.day_date >= sevenDaysAgoDate)
      .reduce((acc, s) => acc + s.duration_min, 0);

    const uniqueWorkoutDays = Array.from(
      new Set([
        ...workoutSessions.map((s) => s.started_at.slice(0, 10)),
        ...whoopWorkouts.map((w) => w.start_time.slice(0, 10)),
      ]),
    ).sort((a, b) => (a < b ? 1 : -1));

    let workoutStreakDays = 0;
    if (uniqueWorkoutDays.length > 0) {
      let prevMs = Date.parse(`${todayDate}T12:00:00Z`);
      for (const d of uniqueWorkoutDays) {
        const dt = Date.parse(`${d}T12:00:00Z`);
        const diffDays = Math.round((prevMs - dt) / 86_400_000);
        if (diffDays <= 2) {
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
      range,
      profile: profile!,
      whoop: {
        connected: Boolean(conn),
        lastSyncedAt: conn?.last_synced_at ?? null,
        whoopUserId: conn?.whoop_user_id ?? null,
        autoSynced,
        syncError,
      },
      latestMetrics,
      historyMetrics,
      whoopWorkouts,
      workoutSessions,
      workoutTemplates,
      customExercises: customExercisesRes.data ?? [],
      personalRecords,
      exerciseGhosts,
      muscleReadiness,
      hydration: {
        todayMl,
        ...waterGoal,
        todayLogs: todayHydrationLogs,
        byDay: hydrationByDay,
      },
      dailyEntries,
      studySessions,
      dayArchive,
      insights,
      stats: {
        workoutStreakDays,
        weeklyVolumeLb,
        totalSessions: workoutSessions.length,
        totalPrs: personalRecords.length,
        weeklyStudyMinutes,
      },
    };

    metric('os.loaded', 1, { outcome: 'success', range: String(range) });
    return NextResponse.json(payload);
  } catch (err) {
    console.error('OS GET error:', err);
    metric('os.loaded', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Failed to load MalexOS state' }, { status: 500 });
  } finally {
    metric('os.duration_ms', performance.now() - startedAt);
  }
}
