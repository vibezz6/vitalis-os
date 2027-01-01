import { DAILY_ENTRY_COLUMNS, DESKTOP_ACTIVITY_BLOCK_COLUMNS, GOAL_COLUMNS, GOAL_MILESTONE_COLUMNS, HABIT_COLUMNS, HABIT_LOG_COLUMNS, HYDRATION_LOG_COLUMNS, PROFILE_COLUMNS, STUDY_SESSION_COLUMNS, TASK_COLUMNS, VAULT_ITEM_COLUMNS, WHOOP_DAILY_METRIC_COLUMNS, WHOOP_WORKOUT_COLUMNS, WORKOUT_SESSION_COLUMNS, WORKOUT_SET_COLUMNS } from '@/lib/api/columns';
import { safeApiError } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  buildDayArchive,
  isSubstantiveWhoopDay,
  normalizeDailyEntry,
} from '@/lib/analytics/insights';
import { rollupDesktopDays } from '@/lib/analytics/desktop-physiology';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import {
  BACKUP_PAGE_SIZE,
  BACKUP_SCHEMA_VERSION,
  csvEscape,
  fetchAllPages,
} from '@/lib/os/backup';
import { buildStoredZip, formatDayAsObsidianMarkdown } from '@/lib/os/markdown-export';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type {
  BodyMetric,
  Benchmark,
  Commitment,
  CustomExerciseRow,
  DailyEntryRow,
  Decision,
  Experiment,
  ExperimentDay,
  Goal,
  GoalMilestone,
  Habit,
  HabitLog,
  HydrationLog,
  PersonalRecord,
  StudySession,
  Task,
  VaultItem,
  WeeklyReviewRow,
  DesktopActivityBlock,
  WhoopDailyMetric,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplateRow,
} from '@/types/os';

export const maxDuration = 60;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const DESKTOP_EXPORT_MAX_BLOCKS = 50_000;

async function fetchDesktopBlocksForExport(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{
  data: DesktopActivityBlock[] | null;
  error: { message: string } | null;
  truncated: boolean;
}> {
  const rows: DesktopActivityBlock[] = [];
  const pageSize = BACKUP_PAGE_SIZE;
  const maxPages = Math.ceil(DESKTOP_EXPORT_MAX_BLOCKS / pageSize);

  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const remaining = DESKTOP_EXPORT_MAX_BLOCKS - rows.length;
    const to = from + Math.min(pageSize, remaining) - 1;
    const { data, error } = await supabase
      .from('desktop_activity_blocks')
      .select(DESKTOP_ACTIVITY_BLOCK_COLUMNS)
      .eq('user_id', userId)
      .order('started_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);
    if (error) return { data: null, error, truncated: false };
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < Math.min(pageSize, remaining) || rows.length >= DESKTOP_EXPORT_MAX_BLOCKS) {
      if (rows.length < DESKTOP_EXPORT_MAX_BLOCKS) {
        return { data: rows, error: null, truncated: false };
      }
      const peekFrom = DESKTOP_EXPORT_MAX_BLOCKS;
      const { data: extra, error: extraError } = await supabase
        .from('desktop_activity_blocks')
        .select('id')
        .eq('user_id', userId)
        .order('started_at', { ascending: false })
        .order('id', { ascending: true })
        .range(peekFrom, peekFrom);
      if (extraError) {
        return { data: rows, error: null, truncated: true };
      }
      return { data: rows, error: null, truncated: (extra ?? []).length > 0 };
    }
  }

  return { data: rows, error: null, truncated: true };
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const formatParam = new URL(request.url).searchParams.get('format');
  const format = formatParam === 'csv' ? 'csv' : formatParam === 'md-zip' ? 'md-zip' : 'json';
  let outcome: 'success' | 'error' | 'unauthorized' = 'error';

  try {
    const { supabase, user } = await getAuthenticatedOwner();
    if (!user) {
      outcome = 'unauthorized';
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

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
      desktopActivityBlocks,
    ] = await Promise.all([
      supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', user.id).maybeSingle(),
      fetchAllPages<WhoopDailyMetric>(() =>
        supabase
          .from('whoop_daily_metrics')
          .select(WHOOP_DAILY_METRIC_COLUMNS)
          .eq('user_id', user.id)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<WhoopWorkout>(() =>
        supabase
          .from('whoop_workouts')
          .select(WHOOP_WORKOUT_COLUMNS)
          .eq('user_id', user.id)
          .order('start_time', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<WorkoutSession>(() =>
        supabase
          .from('workout_sessions')
          .select(WORKOUT_SESSION_COLUMNS)
          .eq('user_id', user.id)
          .order('started_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<WorkoutSet>(() =>
        supabase
          .from('workout_sets')
          .select(WORKOUT_SET_COLUMNS)
          .eq('user_id', user.id)
          .order('completed_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<WorkoutTemplateRow>(() =>
        supabase
          .from('workout_templates')
          .select('*')
          .eq('user_id', user.id)
          .order('updated_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<CustomExerciseRow>(() =>
        supabase
          .from('custom_exercises')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<HydrationLog>(() =>
        supabase
          .from('hydration_logs')
          .select(HYDRATION_LOG_COLUMNS)
          .eq('user_id', user.id)
          .order('logged_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<DailyEntryRow>(() =>
        supabase
          .from('daily_entries')
          .select(DAILY_ENTRY_COLUMNS)
          .eq('user_id', user.id)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<StudySession>(() =>
        supabase
          .from('study_sessions')
          .select(STUDY_SESSION_COLUMNS)
          .eq('user_id', user.id)
          .order('started_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<PersonalRecord>(() =>
        supabase
          .from('personal_records')
          .select('*')
          .eq('user_id', user.id)
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Task>(() =>
        supabase
          .from('tasks')
          .select(TASK_COLUMNS)
          .eq('user_id', user.id)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Habit>(() =>
        supabase
          .from('habits')
          .select(HABIT_COLUMNS)
          .eq('user_id', user.id)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<HabitLog>(() =>
        supabase
          .from('habit_logs')
          .select(HABIT_LOG_COLUMNS)
          .eq('user_id', user.id)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Goal>(() =>
        supabase
          .from('goals')
          .select(GOAL_COLUMNS)
          .eq('user_id', user.id)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<GoalMilestone>(() =>
        supabase
          .from('goal_milestones')
          .select(GOAL_MILESTONE_COLUMNS)
          .eq('user_id', user.id)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
      ),
      supabase.from('scratchpad').select('*').eq('user_id', user.id).maybeSingle(),
      fetchAllPages<VaultItem>(() =>
        supabase
          .from('vault_items')
          .select(VAULT_ITEM_COLUMNS)
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<WeeklyReviewRow>(() =>
        supabase
          .from('weekly_reviews')
          .select('*')
          .eq('user_id', user.id)
          .order('week_start_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Experiment>(() =>
        supabase
          .from('experiments')
          .select('*')
          .eq('user_id', user.id)
          .order('start_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<ExperimentDay>(() =>
        supabase
          .from('experiment_days')
          .select('*')
          .eq('user_id', user.id)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Commitment>(() =>
        supabase
          .from('commitments')
          .select('*')
          .eq('user_id', user.id)
          .order('next_due_date', { ascending: true })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Decision>(() =>
        supabase
          .from('decisions')
          .select('*')
          .eq('user_id', user.id)
          .order('decided_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<BodyMetric>(() =>
        supabase
          .from('body_metrics')
          .select('*')
          .eq('user_id', user.id)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchAllPages<Benchmark>(() =>
        supabase
          .from('benchmarks')
          .select('*')
          .eq('user_id', user.id)
          .order('day_date', { ascending: false })
          .order('id', { ascending: true }),
      ),
      fetchDesktopBlocksForExport(supabase, user.id),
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
      benchmarks.error ||
      desktopActivityBlocks.error;
    if (queryError) {
      return safeApiError(queryError, 'Could not export MalexOS data.', { context: 'export:GET' });
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const liveSessions = (sessions.data ?? []).filter((session) => session.deleted_at == null);
    const liveVaultItems = (vaultItems.data ?? []).filter((item) => item.deleted_at == null);
    const normalizedEntries = (dailyEntries.data ?? [])
      .map(normalizeDailyEntry)
      .filter((entry) => entry.deleted_at == null);
    const exportDesktopBlocks = (desktopActivityBlocks.data ?? []).map((block) => ({
      ...block,
      device_id: null,
    }));
    const exportTimezone = isValidTimeZone(profile.data?.timezone)
      ? profile.data.timezone
      : 'America/New_York';
    const desktopDaysByDate = new Map(
      rollupDesktopDays(desktopActivityBlocks.data ?? [], daily.data ?? [], exportTimezone).map(
        (day) => [day.dayDate, day],
      ),
    );

    if (format === 'md-zip') {
      const liveEntries = normalizedEntries;
      const setsBySession = new Map<string, NonNullable<typeof sets.data>>();
      for (const set of sets.data ?? []) {
        const list = setsBySession.get(set.session_id) ?? [];
        list.push(set);
        setsBySession.set(set.session_id, list);
      }
      const hydrationByDay: Record<string, number> = {};
      for (const log of hydration.data ?? []) {
        hydrationByDay[log.day_date] = (hydrationByDay[log.day_date] ?? 0) + log.amount_ml;
      }
      const tz = isValidTimeZone(profile.data?.timezone) ? profile.data.timezone : 'America/New_York';
      const todayDate = formatDateInTimeZone(new Date(), tz);
      const archive = buildDayArchive({
        todayDate,
        historyMetrics: daily.data ?? [],
        whoopWorkouts: whoopWorkouts.data ?? [],
        workoutSessions: liveSessions.map((session) => ({
          ...session,
          sets: setsBySession.get(session.id) ?? [],
        })),
        hydrationByDay,
        dailyEntries: liveEntries,
        studySessions: studySessions.data ?? [],
        tasks: tasks.data ?? [],
        habitLogs: habitLogs.data ?? [],
      });

      const files = archive
        .filter((day) => {
          const notes = day.entry?.quick_notes.length ?? 0;
          const markdown = (day.entry?.journal_markdown ?? '').trim();
          return notes > 0 || markdown !== '' || isSubstantiveWhoopDay(day.whoop);
        })
        .sort((a, b) => (a.dayDate < b.dayDate ? 1 : -1))
        .map((day) => ({
          name: `${day.dayDate}.md`,
          content: formatDayAsObsidianMarkdown(day),
        }));

      const zip = buildStoredZip(files);
      outcome = 'success';
      return new NextResponse(Buffer.from(zip), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="malexos-journal-${dateStamp}.zip"`,
          ...NO_STORE_HEADERS,
        },
      });
    }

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
      for (const dayDate of desktopDaysByDate.keys()) dateSet.add(dayDate);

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
        'mac_deep_work_min',
        'mac_late_night_min',
        'mac_context_switches',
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
        const macDay = desktopDaysByDate.get(d);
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
            macDay ? macDay.deepWorkMin : '',
            macDay ? macDay.lateNightScreenMin : '',
            macDay ? macDay.contextSwitches : '',
          ]
            .map(csvEscape)
            .join(','),
        );
      }

      outcome = 'success';
      return new NextResponse(lines.join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="malexos-daily-${dateStamp}.csv"`,
          ...NO_STORE_HEADERS,
        },
      });
    }

    const exportPayload = {
      app: 'MalexOS',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      profile: profile.data,
      whoopDailyMetrics: daily.data ?? [],
      whoopWorkouts: whoopWorkouts.data ?? [],
      workoutSessions: liveSessions,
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
      vaultItems: liveVaultItems,
      weeklyReviews: weeklyReviews.data ?? [],
      experiments: experiments.data ?? [],
      experimentDays: experimentDays.data ?? [],
      commitments: commitments.data ?? [],
      decisions: decisions.data ?? [],
      bodyMetrics: bodyMetrics.data ?? [],
      benchmarks: benchmarks.data ?? [],
      desktopActivityBlocks: exportDesktopBlocks,
      desktopBlocksTruncated: desktopActivityBlocks.truncated,
    };

    outcome = 'success';
    return new NextResponse(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="malexos-backup-${dateStamp}.json"`,
        ...NO_STORE_HEADERS,
      },
    });
  } catch (err) {
    console.error('OS export error:', err);
    return NextResponse.json(
      { error: 'Failed to export MalexOS data' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  } finally {
    metric('os.export', 1, { format, outcome });
    metric('os.export.duration_ms', performance.now() - startedAt);
  }
}
