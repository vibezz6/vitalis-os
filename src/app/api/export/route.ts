import { NextResponse } from 'next/server';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const [profile, daily, whoopWorkouts, sessions, sets, templates, customExercises, hydration, habits, notes, prs] =
    await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('whoop_daily_metrics').select('*').eq('user_id', user.id).order('day_date', { ascending: false }),
      supabase.from('whoop_workouts').select('*').eq('user_id', user.id).order('start_time', { ascending: false }),
      supabase.from('workout_sessions').select('*').eq('user_id', user.id).order('started_at', { ascending: false }),
      supabase.from('workout_sets').select('*').eq('user_id', user.id).order('completed_at', { ascending: false }),
      supabase.from('workout_templates').select('*').eq('user_id', user.id),
      supabase.from('custom_exercises').select('*').eq('user_id', user.id),
      supabase.from('hydration_logs').select('*').eq('user_id', user.id).order('logged_at', { ascending: false }),
      supabase.from('habit_logs').select('*').eq('user_id', user.id).order('day_date', { ascending: false }),
      supabase.from('personal_notes').select('*').eq('user_id', user.id).order('updated_at', { ascending: false }),
      supabase.from('personal_records').select('*').eq('user_id', user.id),
    ]);

  const exportPayload = {
    app: 'MalexOS',
    exportedAt: new Date().toISOString(),
    profile: profile.data,
    whoopDailyMetrics: daily.data ?? [],
    whoopWorkouts: whoopWorkouts.data ?? [],
    workoutSessions: sessions.data ?? [],
    workoutSets: sets.data ?? [],
    workoutTemplates: templates.data ?? [],
    customExercises: customExercises.data ?? [],
    hydrationLogs: hydration.data ?? [],
    habitLogs: habits.data ?? [],
    personalNotes: notes.data ?? [],
    personalRecords: prs.data ?? [],
  };

  return new NextResponse(JSON.stringify(exportPayload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="malexos-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}
