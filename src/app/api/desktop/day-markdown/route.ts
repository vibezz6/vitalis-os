import { DAILY_ENTRY_COLUMNS, HABIT_LOG_COLUMNS, STUDY_SESSION_COLUMNS, TASK_COLUMNS, WHOOP_DAILY_METRIC_COLUMNS, WHOOP_WORKOUT_COLUMNS, WORKOUT_SESSION_COLUMNS, WORKOUT_SET_COLUMNS } from '@/lib/api/columns';
import { safeApiError } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import {
  getWorkoutLocalDayDate,
  normalizeDailyEntry,
} from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import { formatDayAsObsidianMarkdown } from '@/lib/os/markdown-export';
import type { DailyEntryRow, DaySummary, WorkoutSession, WorkoutSet } from '@/types/os';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const { data: profile } = await auth.supabase
    .from('profiles')
    .select('timezone')
    .eq('id', auth.user.id)
    .maybeSingle();
  const timezone = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  const todayDate = formatDateInTimeZone(new Date(), timezone);

  const requested = new URL(request.url).searchParams.get('date');
  const dayDate = requested && requested.trim() !== '' ? requested.trim() : todayDate;
  if (!DATE_RE.test(dayDate)) {
    return json({ error: 'Invalid date' }, 400);
  }

  const [
    metricRes,
    entryRes,
    hydrationRes,
    whoopWorkoutsRes,
    sessionsRes,
    studyRes,
    tasksRes,
    habitLogsRes,
  ] = await Promise.all([
    auth.supabase
      .from('whoop_daily_metrics')
      .select(WHOOP_DAILY_METRIC_COLUMNS)
      .eq('user_id', auth.user.id)
      .eq('day_date', dayDate)
      .maybeSingle(),
    auth.supabase
      .from('daily_entries')
      .select(DAILY_ENTRY_COLUMNS)
      .eq('user_id', auth.user.id)
      .eq('day_date', dayDate)
      .is('deleted_at', null)
      .maybeSingle(),
    auth.supabase
      .from('hydration_logs')
      .select('amount_ml')
      .eq('user_id', auth.user.id)
      .eq('day_date', dayDate),
    auth.supabase
      .from('whoop_workouts')
      .select(WHOOP_WORKOUT_COLUMNS)
      .eq('user_id', auth.user.id)
      .gte('start_time', new Date(Date.parse(`${dayDate}T00:00:00.000Z`) - 86_400_000).toISOString())
      .lte('start_time', new Date(Date.parse(`${dayDate}T23:59:59.999Z`) + 86_400_000).toISOString())
      .limit(80),
    auth.supabase
      .from('workout_sessions')
      .select(WORKOUT_SESSION_COLUMNS)
      .eq('user_id', auth.user.id)
      .eq('day_date', dayDate)
      .is('deleted_at', null),
    auth.supabase
      .from('study_sessions')
      .select(STUDY_SESSION_COLUMNS)
      .eq('user_id', auth.user.id)
      .eq('day_date', dayDate),
    auth.supabase
      .from('tasks')
      .select(TASK_COLUMNS)
      .eq('user_id', auth.user.id)
      .eq('status', 'done')
      .eq('completed_day_date', dayDate),
    auth.supabase
      .from('habit_logs')
      .select(HABIT_LOG_COLUMNS)
      .eq('user_id', auth.user.id)
      .eq('day_date', dayDate),
  ]);

  const queryError =
    metricRes.error ||
    entryRes.error ||
    hydrationRes.error ||
    whoopWorkoutsRes.error ||
    sessionsRes.error ||
    studyRes.error ||
    tasksRes.error ||
    habitLogsRes.error;
  if (queryError) {
    metric('desktop.day_markdown', 1, { outcome: 'error' });
    return safeApiError(queryError, 'Could not load day summary.', { context: 'desktop/day-markdown:query' });
  }

  const sessions = (sessionsRes.data ?? []) as WorkoutSession[];
  const sessionIds = sessions.map((session) => session.id);
  let sets: WorkoutSet[] = [];
  if (sessionIds.length > 0) {
    const { data: setsData, error: setsError } = await auth.supabase
      .from('workout_sets')
      .select(WORKOUT_SET_COLUMNS)
      .eq('user_id', auth.user.id)
      .in('session_id', sessionIds)
      .order('set_number', { ascending: true });
    if (setsError) {
      metric('desktop.day_markdown', 1, { outcome: 'error' });
      return safeApiError(setsError, 'Could not load workout sets.', { context: 'desktop/day-markdown:sets' });
    }
    sets = (setsData ?? []) as WorkoutSet[];
  }

  const setsBySession = new Map<string, WorkoutSet[]>();
  for (const set of sets) {
    const list = setsBySession.get(set.session_id) ?? [];
    list.push(set);
    setsBySession.set(set.session_id, list);
  }

  const hydrationMl = (hydrationRes.data ?? []).reduce((sum, row) => sum + (row.amount_ml || 0), 0);
  const studySessions = studyRes.data ?? [];
  const focusMinutes = studySessions.reduce((sum, session) => sum + session.duration_min, 0);
  const tasksCompleted = tasksRes.data ?? [];
  const habitLogs = habitLogsRes.data ?? [];
  const habitCompletedCount = habitLogs.filter((log) => log.completed === true).length;
  const whoopWorkouts = (whoopWorkoutsRes.data ?? []).filter(
    (workout) => getWorkoutLocalDayDate(workout) === dayDate,
  );

  const day: DaySummary = {
    dayDate,
    whoop: metricRes.data,
    whoopWorkouts,
    workoutSessions: sessions.map((session) => ({
      ...session,
      sets: setsBySession.get(session.id) ?? [],
    })),
    hydrationMl,
    studySessions,
    studyMinutes: focusMinutes,
    focusMinutes,
    tasksCompleted,
    tasksCompletedCount: tasksCompleted.length,
    mitCompletedCount: tasksCompleted.filter((task) => task.is_priority === true).length,
    habitLogs,
    habitCompletedCount,
    habitLoggedCount: habitLogs.length,
    habitCompletionRate:
      habitLogs.length > 0 ? Math.round((habitCompletedCount / habitLogs.length) * 100) / 100 : null,
    entry: entryRes.data ? normalizeDailyEntry(entryRes.data as DailyEntryRow) : null,
  };

  metric('desktop.day_markdown', 1, { outcome: 'success' });
  metric('desktop.day_markdown.duration_ms', performance.now() - startedAt);
  return json({
    ok: true,
    dayDate,
    markdown: formatDayAsObsidianMarkdown(day),
  });
}
