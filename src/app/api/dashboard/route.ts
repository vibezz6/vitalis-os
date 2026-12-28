import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  buildAdaptiveMission,
  BUILTIN_ROOM_TEMPLATES,
  computeActivityHeatmap,
  computeEffectiveWaterGoal,
  computeExerciseGhosts,
  computeMoodCorrelations,
  computeMuscleReadiness,
  computeXpAndLevel,
  HABIT_DEFINITIONS,
} from '@/lib/gym/catalog';
import { buildDemoWhoopHistory, buildDemoWhoopWorkouts } from '@/lib/demo-data';
import type {
  DashboardPayload,
  TemplateExerciseItem,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/vitalis';

export async function GET() {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const todayDate = new Date().toISOString().slice(0, 10);
    const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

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
            display_name: user.email?.split('@')[0] || 'Malex',
          },
          { onConflict: 'id' },
        )
        .select('*')
        .single();
      profile = created;
    }

    const [
      connRes,
      dailyRes,
      whoopWorkoutsRes,
      sessionsRes,
      setsRes,
      templatesRes,
      customExercisesRes,
      prsRes,
      hydrationRes,
      habitsRes,
      notesRes,
    ] = await Promise.all([
      supabase
        .from('whoop_connections')
        .select('whoop_user_id, last_synced_at')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('whoop_daily_metrics')
        .select('*')
        .eq('user_id', user.id)
        .order('day_date', { ascending: false })
        .limit(14),
      supabase
        .from('whoop_workouts')
        .select('*')
        .eq('user_id', user.id)
        .order('start_time', { ascending: false })
        .limit(12),
      supabase
        .from('workout_sessions')
        .select('*')
        .eq('user_id', user.id)
        .order('started_at', { ascending: false })
        .limit(40),
      supabase
        .from('workout_sets')
        .select('*')
        .eq('user_id', user.id)
        .order('completed_at', { ascending: false })
        .limit(400),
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
        .gte('day_date', thirtyDaysAgoIso)
        .order('logged_at', { ascending: false }),
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', user.id)
        .gte('day_date', thirtyDaysAgoIso)
        .order('day_date', { ascending: false }),
      supabase
        .from('personal_notes')
        .select('*')
        .eq('user_id', user.id)
        .order('pinned', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(100),
    ]);

    const whoopConnected = Boolean(connRes.data);
    const rawHistory = dailyRes.data ?? [];
    const usingDemoTelemetry =
      !whoopConnected || rawHistory.length === 0 || Boolean(profile?.demo_mode);

    const historyMetrics = usingDemoTelemetry ? buildDemoWhoopHistory(user.id) : rawHistory;
    const todayMetrics = historyMetrics[0];
    const whoopWorkouts =
      usingDemoTelemetry && (whoopWorkoutsRes.data?.length ?? 0) === 0
        ? buildDemoWhoopWorkouts(user.id)
        : (whoopWorkoutsRes.data ?? []);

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
    const workoutTemplates = [...userTemplates, ...BUILTIN_ROOM_TEMPLATES];

    const muscleReadiness = computeMuscleReadiness(workoutSessions);
    const adaptiveMission = buildAdaptiveMission(todayMetrics?.recovery_score, muscleReadiness);
    const exerciseGhosts = computeExerciseGhosts(workoutSessions);

    const allHydrationLogs = hydrationRes.data ?? [];
    const todayHydrationLogs = allHydrationLogs.filter((h) => h.day_date === todayDate);
    const todayMl = todayHydrationLogs.reduce((acc, row) => acc + row.amount_ml, 0);
    const waterGoal = computeEffectiveWaterGoal(
      profile?.daily_water_goal_ml ?? 3000,
      todayMetrics?.strain,
    );

    const recentHabits = habitsRes.data ?? [];
    const todayHabitKeys = recentHabits
      .filter((h) => h.day_date === todayDate && h.completed)
      .map((h) => h.habit_key);

    const habitStreaks: Record<string, number> = {};
    for (const def of HABIT_DEFINITIONS) {
      const completedDates = new Set(
        recentHabits.filter((h) => h.habit_key === def.key && h.completed).map((h) => h.day_date),
      );
      let streak = 0;
      const d = new Date();
      // If not checked today yet, allow streak continuing from yesterday
      if (!completedDates.has(todayDate)) {
        d.setDate(d.getDate() - 1);
      }
      while (streak < 30) {
        const key = d.toISOString().slice(0, 10);
        if (completedDates.has(key)) {
          streak += 1;
          d.setDate(d.getDate() - 1);
        } else {
          break;
        }
      }
      habitStreaks[def.key] = streak;
    }

    const notes = notesRes.data ?? [];
    const moodCorrelations = computeMoodCorrelations(notes);
    const personalRecords = prsRes.data ?? [];

    const sevenDaysAgo = Date.now() - 7 * 86_400_000;
    const weeklyVolumeLb = Math.round(
      workoutSessions
        .filter((s) => new Date(s.started_at).getTime() >= sevenDaysAgo)
        .reduce((acc, s) => acc + Number(s.total_volume_lb || 0), 0),
    );

    const uniqueDays = Array.from(
      new Set(workoutSessions.map((s) => s.started_at.slice(0, 10))),
    ).sort((a, b) => (a < b ? 1 : -1));
    let workoutStreakDays = 0;
    if (uniqueDays.length > 0) {
      let prev = new Date().setHours(0, 0, 0, 0);
      for (const d of uniqueDays) {
        const dt = new Date(`${d}T00:00:00`).getTime();
        const diffDays = Math.round((prev - dt) / 86_400_000);
        if (diffDays <= 2) {
          workoutStreakDays += 1;
          prev = dt;
        } else {
          break;
        }
      }
    }

    const levelInfo = computeXpAndLevel({
      totalSessions: workoutSessions.length,
      totalSets: allSets.length,
      totalPrs: personalRecords.length,
      totalNotes: notes.length,
      totalHabits: recentHabits.filter((h) => h.completed).length,
    });

    const activityHeatmap = computeActivityHeatmap({
      sessions: workoutSessions,
      notes,
      habits: recentHabits,
      hydrationLogs: allHydrationLogs,
      baseWaterGoalMl: profile?.daily_water_goal_ml ?? 3000,
    });

    const payload: DashboardPayload = {
      user: {
        id: user.id,
        email: user.email || '',
      },
      profile: profile!,
      whoopConnected,
      whoopLastSyncedAt: connRes.data?.last_synced_at ?? null,
      usingDemoTelemetry,
      todayMetrics,
      historyMetrics,
      whoopWorkouts,
      workoutSessions,
      workoutTemplates,
      customExercises: customExercisesRes.data ?? [],
      personalRecords,
      exerciseGhosts,
      muscleReadiness,
      adaptiveMission,
      hydration: {
        todayMl,
        ...waterGoal,
        logs: todayHydrationLogs,
      },
      habits: {
        todayKeys: todayHabitKeys,
        recentLogs: recentHabits,
        streaks: habitStreaks,
      },
      notes,
      moodCorrelations,
      levelInfo,
      activityHeatmap,
      stats: {
        workoutStreakDays,
        weeklyVolumeLb,
        totalSessions: workoutSessions.length,
        totalPrs: personalRecords.length,
      },
    };

    metric('dashboard.loaded', 1, { outcome: 'success' });
    return NextResponse.json(payload);
  } catch (err) {
    console.error('Dashboard GET error:', err);
    metric('dashboard.loaded', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Failed to load dashboard' }, { status: 500 });
  } finally {
    metric('dashboard.duration_ms', performance.now() - startedAt);
  }
}
