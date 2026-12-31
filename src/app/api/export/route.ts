import { NextResponse } from 'next/server';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { normalizeDailyEntry } from '@/lib/analytics/insights';

function csvEscape(value: string | number | null | undefined): string {
  if (value == null) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const format = new URL(request.url).searchParams.get('format') === 'csv' ? 'csv' : 'json';

  const [
    profile,
    daily,
    whoopWorkouts,
    sessions,
    sets,
    templates,
    customExercises,
    hydration,
    dailyEntries,
    studySessions,
    prs,
    tasks,
    habits,
    habitLogs,
    goals,
    goalMilestones,
    scratchpad,
    vaultItems,
    weeklyReviews,
    experiments,
    experimentDays,
    commitments,
    decisions,
    bodyMetrics,
    benchmarks,
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    supabase
      .from('whoop_daily_metrics')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false }),
    supabase
      .from('whoop_workouts')
      .select('*')
      .eq('user_id', user.id)
      .order('start_time', { ascending: false }),
    supabase
      .from('workout_sessions')
      .select('*')
      .eq('user_id', user.id)
      .order('started_at', { ascending: false }),
    supabase
      .from('workout_sets')
      .select('*')
      .eq('user_id', user.id)
      .order('completed_at', { ascending: false }),
    supabase.from('workout_templates').select('*').eq('user_id', user.id),
    supabase.from('custom_exercises').select('*').eq('user_id', user.id),
    supabase
      .from('hydration_logs')
      .select('*')
      .eq('user_id', user.id)
      .order('logged_at', { ascending: false }),
    supabase
      .from('daily_entries')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false }),
    supabase
      .from('study_sessions')
      .select('*')
      .eq('user_id', user.id)
      .order('started_at', { ascending: false }),
    supabase.from('personal_records').select('*').eq('user_id', user.id),
    supabase
      .from('tasks')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false }),
    supabase
      .from('habits')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('habit_logs')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false }),
    supabase
      .from('goals')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false }),
    supabase
      .from('goal_milestones')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase.from('scratchpad').select('*').eq('user_id', user.id).maybeSingle(),
    supabase
      .from('vault_items')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('weekly_reviews')
      .select('*')
      .eq('user_id', user.id)
      .order('week_start_date', { ascending: false }),
    supabase
      .from('experiments')
      .select('*')
      .eq('user_id', user.id)
      .order('start_date', { ascending: false }),
    supabase
      .from('experiment_days')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false }),
    supabase
      .from('commitments')
      .select('*')
      .eq('user_id', user.id)
      .order('next_due_date', { ascending: true }),
    supabase
      .from('decisions')
      .select('*')
      .eq('user_id', user.id)
      .order('decided_date', { ascending: false }),
    supabase
      .from('body_metrics')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false }),
    supabase
      .from('benchmarks')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false }),
  ]);

  const queryError =
    profile.error ||
    daily.error ||
    whoopWorkouts.error ||
    sessions.error ||
    sets.error ||
    templates.error ||
    customExercises.error ||
    hydration.error ||
    dailyEntries.error ||
    studySessions.error ||
    prs.error ||
    tasks.error ||
    habits.error ||
    habitLogs.error ||
    goals.error ||
    goalMilestones.error ||
    scratchpad.error ||
    vaultItems.error ||
    weeklyReviews.error ||
    experiments.error ||
    experimentDays.error ||
    commitments.error ||
    decisions.error ||
    bodyMetrics.error ||
    benchmarks.error;
  if (queryError) {
    return NextResponse.json({ error: queryError.message }, { status: 500 });
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const normalizedEntries = (dailyEntries.data ?? []).map(normalizeDailyEntry);

  if (format === 'csv') {
    const dateSet = new Set<string>();
    const whoopByDate = new Map((daily.data ?? []).map((r) => [r.day_date, r]));
    const entryByDate = new Map(normalizedEntries.map((e) => [e.day_date, e]));
    const waterByDate = new Map<string, number>();
    const studyMinByDate = new Map<string, number>();
    const focusMinByDate = new Map<string, number>();
    const studyFocusByDate = new Map<string, number[]>();
    const tasksCompletedByDate = new Map<string, number>();
    const mitCompletedByDate = new Map<string, number>();
    const habitsCompletedByDate = new Map<string, number>();
    const habitsLoggedByDate = new Map<string, number>();

    for (const r of daily.data ?? []) dateSet.add(r.day_date);
    for (const e of normalizedEntries) dateSet.add(e.day_date);
    for (const h of hydration.data ?? []) {
      dateSet.add(h.day_date);
      waterByDate.set(h.day_date, (waterByDate.get(h.day_date) ?? 0) + h.amount_ml);
    }
    for (const s of studySessions.data ?? []) {
      dateSet.add(s.day_date);
      focusMinByDate.set(s.day_date, (focusMinByDate.get(s.day_date) ?? 0) + s.duration_min);
      if ((s.kind ?? 'study') === 'study') {
        studyMinByDate.set(s.day_date, (studyMinByDate.get(s.day_date) ?? 0) + s.duration_min);
      }
      if (s.focus_rating != null) {
        const arr = studyFocusByDate.get(s.day_date) ?? [];
        arr.push(s.focus_rating);
        studyFocusByDate.set(s.day_date, arr);
      }
    }
    for (const t of tasks.data ?? []) {
      if (t.status !== 'done' || !t.completed_day_date) continue;
      dateSet.add(t.completed_day_date);
      tasksCompletedByDate.set(
        t.completed_day_date,
        (tasksCompletedByDate.get(t.completed_day_date) ?? 0) + 1,
      );
      if (t.is_priority) {
        mitCompletedByDate.set(
          t.completed_day_date,
          (mitCompletedByDate.get(t.completed_day_date) ?? 0) + 1,
        );
      }
    }
    for (const log of habitLogs.data ?? []) {
      dateSet.add(log.day_date);
      habitsLoggedByDate.set(log.day_date, (habitsLoggedByDate.get(log.day_date) ?? 0) + 1);
      if (log.completed) {
        habitsCompletedByDate.set(
          log.day_date,
          (habitsCompletedByDate.get(log.day_date) ?? 0) + 1,
        );
      }
    }

    const headers = [
      'day_date',
      'recovery_score',
      'hrv_rmssd_milli',
      'resting_heart_rate',
      'sleep_duration_min',
      'deep_min',
      'rem_min',
      'sleep_efficiency',
      'sleep_debt_min',
      'strain',
      'hydration_ml',
      'study_minutes',
      'study_avg_focus',
      'focus_minutes',
      'tasks_completed',
      'mit_completed',
      'habits_completed',
      'habits_logged',
      'habit_completion_pct',
      'day_rating',
      'mood',
      'quick_notes_count',
      'journal_markdown',
    ];

    const sortedDates = Array.from(dateSet).sort((a, b) => (a < b ? 1 : -1));
    const lines = [headers.join(',')];

    for (const d of sortedDates) {
      const w = whoopByDate.get(d);
      const e = entryByDate.get(d);
      const focusArr = studyFocusByDate.get(d) ?? [];
      const avgFocus =
        focusArr.length > 0
          ? Math.round((focusArr.reduce((a, b) => a + b, 0) / focusArr.length) * 10) / 10
          : '';
      const habitsLogged = habitsLoggedByDate.get(d) ?? 0;
      const habitsCompleted = habitsCompletedByDate.get(d) ?? 0;
      const habitCompletionPct =
        habitsLogged > 0 ? Math.round((habitsCompleted / habitsLogged) * 1000) / 10 : '';
      lines.push(
        [
          d,
          w?.recovery_score ?? '',
          w?.hrv_rmssd_milli ?? '',
          w?.resting_heart_rate ?? '',
          w?.sleep_duration_min ?? '',
          w?.deep_min ?? '',
          w?.rem_min ?? '',
          w?.sleep_efficiency ?? '',
          w?.sleep_debt_min ?? '',
          w?.strain ?? '',
          waterByDate.get(d) ?? 0,
          studyMinByDate.get(d) ?? 0,
          avgFocus,
          focusMinByDate.get(d) ?? 0,
          tasksCompletedByDate.get(d) ?? 0,
          mitCompletedByDate.get(d) ?? 0,
          habitsCompleted,
          habitsLogged,
          habitCompletionPct,
          e?.day_rating ?? '',
          e?.mood ?? '',
          e?.quick_notes.length ?? 0,
          e?.journal_markdown ?? '',
        ]
          .map(csvEscape)
          .join(','),
      );
    }

    return new NextResponse(lines.join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="malexos-daily-${dateStamp}.csv"`,
      },
    });
  }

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
    dailyEntries: normalizedEntries,
    studySessions: studySessions.data ?? [],
    personalRecords: prs.data ?? [],
    tasks: tasks.data ?? [],
    habits: habits.data ?? [],
    habitLogs: habitLogs.data ?? [],
    goals: goals.data ?? [],
    goalMilestones: goalMilestones.data ?? [],
    scratchpad: scratchpad.data ?? null,
    vaultItems: vaultItems.data ?? [],
    weeklyReviews: weeklyReviews.data ?? [],
    experiments: experiments.data ?? [],
    experimentDays: experimentDays.data ?? [],
    commitments: commitments.data ?? [],
    decisions: decisions.data ?? [],
    bodyMetrics: bodyMetrics.data ?? [],
    benchmarks: benchmarks.data ?? [],
  };

  return new NextResponse(JSON.stringify(exportPayload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="malexos-backup-${dateStamp}.json"`,
    },
  });
}
