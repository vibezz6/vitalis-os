import { metric } from '@vercel/functions';
import { noStoreJson } from '@/lib/api/http';
import { resolveCurrentVitals, parseActiveFocus, shiftDayDate } from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import { sanitizeLockInPresets } from '@/lib/lockin/presets';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

/**
 * Lightweight Core Shell Snapshot endpoint for v2 App-of-Apps surfaces.
 * Fetches only Cockpit + Lock-In + Sleep Sanctuary essentials (8 bounded queries,
 * zero 26-page passive desktop_activity_blocks scan).
 */
export async function GET(request: Request) {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, 401);

  try {
    const clientTz = new URL(request.url).searchParams.get('tz');
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr || !profile) {
      metric('os.core.fetch', 1, { outcome: 'profile_error' });
      return noStoreJson({ error: profileErr?.message || 'Profile unavailable' }, 500);
    }

    const timezone = isValidTimeZone(profile.timezone)
      ? profile.timezone
      : isValidTimeZone(clientTz)
        ? clientTz
        : 'America/New_York';
    const todayDate = formatDateInTimeZone(new Date(), timezone);
    const weekAgo = shiftDayDate(todayDate, -7);

    const [whoopRes, hydrationRes, tasksRes, habitsRes, habitLogsRes, studyRes, sleepRes] =
      await Promise.all([
        supabase
          .from('whoop_daily_metrics')
          .select('*')
          .eq('user_id', user.id)
          .gte('day_date', shiftDayDate(todayDate, -14))
          .order('day_date', { ascending: false })
          .limit(16),
        supabase
          .from('hydration_logs')
          .select('*')
          .eq('user_id', user.id)
          .eq('day_date', todayDate)
          .order('logged_at', { ascending: false }),
        supabase
          .from('tasks')
          .select('*')
          .eq('user_id', user.id)
          .eq('status', 'todo')
          .order('sort_order', { ascending: true })
          .limit(50),
        supabase
          .from('habits')
          .select('*')
          .eq('user_id', user.id)
          .eq('archived', false)
          .order('sort_order', { ascending: true })
          .limit(40),
        supabase
          .from('habit_logs')
          .select('*')
          .eq('user_id', user.id)
          .eq('day_date', todayDate),
        supabase
          .from('study_sessions')
          .select('*')
          .eq('user_id', user.id)
          .gte('day_date', weekAgo)
          .order('started_at', { ascending: false })
          .limit(100),
        supabase
          .from('sleep_sanctuary_sessions')
          .select('*')
          .eq('user_id', user.id)
          .order('started_at', { ascending: false })
          .limit(7),
      ]);

    const metrics = whoopRes.data ?? [];
    const todayHydrationMl = (hydrationRes.data ?? []).reduce((sum, r) => sum + r.amount_ml, 0);
    const studySessions = studyRes.data ?? [];
    const todayVerifiedLockInSec = studySessions
      .filter((s) => s.day_date === todayDate && s.is_lock_in)
      .reduce((sum, s) => sum + (s.verified_sec ?? s.duration_min * 60), 0);

    metric('os.core.fetch', 1, { outcome: 'success' });
    return noStoreJson({
      ok: true,
      todayDate,
      timezone,
      profile: {
        displayName: profile.display_name,
        simpleMode: Boolean(profile.simple_mode),
        sleepDefaultWakeHhmm: profile.sleep_default_wake_hhmm,
        sleepKeepOpenApps: profile.sleep_keep_open_apps,
        lockInPresets: sanitizeLockInPresets(profile.lock_in_presets),
      },
      currentVitals: resolveCurrentVitals(metrics, todayDate),
      activeFocus: parseActiveFocus(profile.active_focus ?? null),
      hydration: {
        todayMl: todayHydrationMl,
        bottleSizeMl: profile.water_bottle_ml || 500,
        goalBottles: profile.daily_water_goal_bottles || 7,
      },
      openTasks: tasksRes.data ?? [],
      habits: habitsRes.data ?? [],
      todayHabitLogs: habitLogsRes.data ?? [],
      recentStudySessions: studySessions,
      todayVerifiedLockInSec,
      recentSleepSanctuary: sleepRes.data ?? [],
    });
  } finally {
    metric('os.core.duration_ms', performance.now() - startedAt);
  }
}
