import { DAILY_ENTRY_COLUMNS, GOAL_COLUMNS, GOAL_MILESTONE_COLUMNS, HABIT_COLUMNS, PROFILE_COLUMNS, STUDY_SESSION_COLUMNS, TASK_COLUMNS, VAULT_ITEM_COLUMNS, WHOOP_WORKOUT_COLUMNS, WORKOUT_SESSION_COLUMNS } from '@/lib/api/columns';
import { safeApiError } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import {
  normalizeDailyEntry,
  normalizeWeeklyReview,
  shiftDayDate,
} from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import { searchOS } from '@/lib/os/search';
import type { Database } from '@/types/database';
import type {
  DailyEntryRow,
  OSPayload,
  Profile,
  WeeklyReviewRow,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';
import type { SupabaseClient } from '@supabase/supabase-js';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const QUERY_MAX_CHARS = 120;
const LIMIT_DEFAULT = 10;
const LIMIT_MIN = 1;
const LIMIT_MAX = 20;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function parseLimit(raw: string | null): number {
  if (raw == null || raw.trim() === '') return LIMIT_DEFAULT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return LIMIT_DEFAULT;
  return Math.min(LIMIT_MAX, Math.max(LIMIT_MIN, parsed));
}

function optionalSearchRows<T>(
  table: string,
  result: { data: T[] | null; error: { message?: string } | null },
): T[] {
  if (result.error) {
    console.warn(
      `Desktop search skipped optional ${table}: ${result.error.message || 'query failed'}`,
    );
    return [];
  }
  return result.data ?? [];
}

function emptyMuscleRecency(): OSPayload['muscleRecency'] {
  return {
    chest: {
      group: 'chest',
      label: 'chest',
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    },
    back: {
      group: 'back',
      label: 'back',
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    },
    shoulders: {
      group: 'shoulders',
      label: 'shoulders',
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    },
    arms: {
      group: 'arms',
      label: 'arms',
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    },
    core: {
      group: 'core',
      label: 'core',
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    },
    legs: {
      group: 'legs',
      label: 'legs',
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    },
  };
}

function stubProfile(userId: string, timezone: string): Profile {
  return {
    id: userId,
    display_name: 'Alex',
    daily_water_goal_ml: 3500,
    daily_water_goal_bottles: 7,
    water_bottle_ml: 500,
    weight_lb: null,
    height_in: null,
    max_hr: 195,
    rest_target_pct: 60,
    timezone,
    manifesto: '',
    audio_chime_enabled: true,
    voice_coach_enabled: false,
    active_focus: null,
    travel_from: null,
    travel_until: null,
    simple_mode: false,
    sleep_default_wake_hhmm: '07:00',
    sleep_keep_open_apps: [],
    lock_in_presets: null,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  };
}

async function loadSearchPayload(
  supabase: SupabaseClient<Database>,
  user: { id: string; email: string },
): Promise<OSPayload> {
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);

  const timezone = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  const todayDate = formatDateInTimeZone(new Date(), timezone);
  const ninetyFiveDaysAgo = shiftDayDate(todayDate, -95);

  const [
    whoopWorkoutsRes,
    sessionsRes,
    entriesRes,
    studyRes,
    tasksRes,
    habitsRes,
    goalsRes,
    goalMilestonesRes,
    vaultRes,
    reviewsRes,
    experimentsRes,
    commitmentsRes,
    decisionsRes,
    benchmarksRes,
  ] = await Promise.all([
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
      .from('daily_entries')
      .select(DAILY_ENTRY_COLUMNS)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .gte('day_date', shiftDayDate(todayDate, -365))
      .order('day_date', { ascending: false })
      .limit(400),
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
      .eq('archived', false)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(80),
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
      .from('benchmarks')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false })
      .limit(200),
  ]);

  const queryError =
    whoopWorkoutsRes.error ||
    sessionsRes.error ||
    entriesRes.error ||
    studyRes.error ||
    tasksRes.error ||
    habitsRes.error ||
    goalsRes.error ||
    goalMilestonesRes.error ||
    vaultRes.error ||
    reviewsRes.error;
  if (queryError) throw new Error(queryError.message || 'Database query failed');

  const experiments = optionalSearchRows('experiments', experimentsRes);
  const commitments = optionalSearchRows('commitments', commitmentsRes);
  const decisions = optionalSearchRows('decisions', decisionsRes);
  const benchmarks = optionalSearchRows('benchmarks', benchmarksRes);

  const workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }> = (
    sessionsRes.data ?? []
  ).map((session) => ({
    ...session,
    sets: [],
  }));

  return {
    user: { id: user.id, email: user.email },
    todayDate,
    timezone,
    profile: profile ?? stubProfile(user.id, timezone),
    whoop: {
      connected: false,
      lastSyncedAt: null,
      lastSyncAttemptAt: null,
      lastWebhookAt: null,
      whoopUserId: null,
      isStale: false,
      lastSyncError: null,
      lastSyncErrorCode: null,
    },
    currentVitals: {
      primary: null,
      pendingCycle: null,
      isHistorical: false,
      isOpenCycle: false,
    },
    allHistoryMetrics: [],
    whoopWorkouts: whoopWorkoutsRes.data ?? [],
    workoutSessions,
    workoutTemplates: [],
    customExercises: [],
    personalRecords: [],
    exerciseGhosts: {},
    muscleRecency: emptyMuscleRecency(),
    hydration: {
      bottleSizeMl: 500,
      goalBottles: 7,
      goalMl: 3500,
      todayMl: 0,
      logs: [],
      byDay: {},
    },
    dailyEntries: (entriesRes.data ?? []).map((row) => normalizeDailyEntry(row as DailyEntryRow)),
    studySessions: studyRes.data ?? [],
    tasks: tasksRes.data ?? [],
    habits: habitsRes.data ?? [],
    habitLogs: [],
    goals: goalsRes.data ?? [],
    goalMilestones: goalMilestonesRes.data ?? [],
    scratchpad: null,
    vaultItems: vaultRes.data ?? [],
    weeklyReviews: (reviewsRes.data ?? []).map((row) =>
      normalizeWeeklyReview(row as WeeklyReviewRow),
    ),
    experiments,
    experimentDays: [],
    commitments,
    decisions,
    bodyMetrics: [],
    benchmarks,
    activeFocus: null,
    dayArchive: [],
    stats: {
      workoutStreakDays: 0,
      weeklyVolumeLb: 0,
      totalSessions: workoutSessions.length,
      totalPrs: 0,
      weeklyStudyMinutes: 0,
      weeklyFocusMinutes: 0,
      weeklyTasksCompleted: 0,
      habitAdherence7d: null,
    },
  };
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const params = new URL(request.url).searchParams;
  const query = (params.get('q') ?? '').trim().slice(0, QUERY_MAX_CHARS);
  const limit = parseLimit(params.get('limit'));

  if (!query) {
    metric('desktop.search', 1, { outcome: 'success' });
    metric('desktop.search.duration_ms', performance.now() - startedAt);
    return json({ ok: true, query: '', results: [] });
  }

  try {
    const payload = await loadSearchPayload(auth.supabase, auth.user);
    const results = searchOS(payload, query, limit);
    metric('desktop.search', 1, { outcome: 'success' });
    metric('desktop.search.duration_ms', performance.now() - startedAt);
    return json({
      ok: true,
      query,
      results: results.map(({ id, kind, title, subtitle, href, badge, date }) => ({
        id,
        kind,
        title,
        subtitle,
        href,
        badge: badge ?? null,
        date: date ?? null,
      })),
    });
  } catch (err) {
    metric('desktop.search', 1, { outcome: 'error' });
    metric('desktop.search.duration_ms', performance.now() - startedAt);
    return safeApiError(err, 'Search failed.', { context: 'desktop/search' });
  }
}
