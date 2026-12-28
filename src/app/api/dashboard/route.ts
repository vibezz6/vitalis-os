import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  buildAdaptiveMission,
  computeEffectiveWaterGoal,
  computeMuscleReadiness,
} from '@/lib/gym/catalog';
import { buildDemoWhoopHistory, buildDemoWhoopWorkouts } from '@/lib/demo-data';
import type { DashboardPayload, WorkoutSession, WorkoutSet } from '@/types/vitalis';

export async function GET() {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const todayDate = new Date().toISOString().slice(0, 10);

    // Ensure profile row exists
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
            display_name: user.email?.split('@')[0] || 'Commander',
          },
          { onConflict: 'id' },
        )
        .select('*')
        .single();
      profile = created;
    }

    const [connRes, dailyRes, whoopWorkoutsRes, sessionsRes, setsRes, hydrationRes, notesRes] =
      await Promise.all([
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
          .limit(20),
        supabase
          .from('workout_sets')
          .select('*')
          .eq('user_id', user.id)
          .order('completed_at', { ascending: false })
          .limit(200),
        supabase
          .from('hydration_logs')
          .select('*')
          .eq('user_id', user.id)
          .eq('day_date', todayDate)
          .order('logged_at', { ascending: false }),
        supabase
          .from('personal_notes')
          .select('*')
          .eq('user_id', user.id)
          .order('pinned', { ascending: false })
          .order('updated_at', { ascending: false })
          .limit(50),
      ]);

    const whoopConnected = Boolean(connRes.data);
    const rawHistory = dailyRes.data ?? [];
    const usingDemoTelemetry = !whoopConnected || rawHistory.length === 0 || Boolean(profile?.demo_mode);

    const historyMetrics = usingDemoTelemetry ? buildDemoWhoopHistory(user.id) : rawHistory;
    const todayMetrics = historyMetrics[0];
    const whoopWorkouts =
      usingDemoTelemetry && (whoopWorkoutsRes.data?.length ?? 0) === 0
        ? buildDemoWhoopWorkouts(user.id)
        : (whoopWorkoutsRes.data ?? []);

    const setsBySession = new Map<string, WorkoutSet[]>();
    for (const s of setsRes.data ?? []) {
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

    const muscleReadiness = computeMuscleReadiness(workoutSessions);
    const adaptiveMission = buildAdaptiveMission(todayMetrics?.recovery_score, muscleReadiness);

    const hydrationLogs = hydrationRes.data ?? [];
    const todayMl = hydrationLogs.reduce((acc, row) => acc + row.amount_ml, 0);
    const waterGoal = computeEffectiveWaterGoal(
      profile?.daily_water_goal_ml ?? 3000,
      todayMetrics?.strain,
    );

    const sevenDaysAgo = Date.now() - 7 * 86_400_000;
    const weeklyVolumeLb = Math.round(
      workoutSessions
        .filter((s) => new Date(s.started_at).getTime() >= sevenDaysAgo)
        .reduce((acc, s) => acc + Number(s.total_volume_lb || 0), 0),
    );

    // Calculate active streak of days with workouts (allows 1 rest day gap)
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
      muscleReadiness,
      adaptiveMission,
      hydration: {
        todayMl,
        ...waterGoal,
        logs: hydrationLogs,
      },
      notes: notesRes.data ?? [],
      stats: {
        workoutStreakDays,
        weeklyVolumeLb,
        totalSessions: workoutSessions.length,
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
