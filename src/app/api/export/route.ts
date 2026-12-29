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
  ]);

  const dateStamp = new Date().toISOString().slice(0, 10);
  const normalizedEntries = (dailyEntries.data ?? []).map(normalizeDailyEntry);

  if (format === 'csv') {
    const dateSet = new Set<string>();
    const whoopByDate = new Map((daily.data ?? []).map((r) => [r.day_date, r]));
    const entryByDate = new Map(normalizedEntries.map((e) => [e.day_date, e]));
    const waterByDate = new Map<string, number>();
    const studyMinByDate = new Map<string, number>();
    const studyFocusByDate = new Map<string, number[]>();

    for (const r of daily.data ?? []) dateSet.add(r.day_date);
    for (const e of normalizedEntries) dateSet.add(e.day_date);
    for (const h of hydration.data ?? []) {
      dateSet.add(h.day_date);
      waterByDate.set(h.day_date, (waterByDate.get(h.day_date) ?? 0) + h.amount_ml);
    }
    for (const s of studySessions.data ?? []) {
      dateSet.add(s.day_date);
      studyMinByDate.set(s.day_date, (studyMinByDate.get(s.day_date) ?? 0) + s.duration_min);
      if (s.focus_rating != null) {
        const arr = studyFocusByDate.get(s.day_date) ?? [];
        arr.push(s.focus_rating);
        studyFocusByDate.set(s.day_date, arr);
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
  };

  return new NextResponse(JSON.stringify(exportPayload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="malexos-backup-${dateStamp}.json"`,
    },
  });
}
