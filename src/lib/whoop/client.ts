import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { TimeOfDay } from '@/types/os';

const WHOOP_AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth';
const WHOOP_TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token';
const WHOOP_API_BASE = 'https://api.prod.whoop.com/developer/v2';

export const WHOOP_SCOPES = [
  'read:recovery',
  'read:cycles',
  'read:sleep',
  'read:workout',
  'read:profile',
  'read:body_measurement',
  'offline',
].join(' ');

export type WhoopSyncMode = 'incremental' | 'backfill';

export function getWhoopConfig(origin?: string) {
  const clientId = process.env.WHOOP_CLIENT_ID;
  const clientSecret = process.env.WHOOP_CLIENT_SECRET;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || origin || 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
  const redirectUri = `${appUrl}/api/whoop/callback`;
  return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret) };
}

export function buildWhoopAuthUrl(state: string, origin?: string): string {
  const { clientId, redirectUri } = getWhoopConfig(origin);
  if (!clientId) {
    throw new Error('WHOOP_CLIENT_ID is not configured');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: WHOOP_SCOPES,
    state,
  });
  return `${WHOOP_AUTH_URL}?${params.toString()}`;
}

interface WhoopTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

export async function exchangeWhoopCode(
  code: string,
  origin?: string,
): Promise<WhoopTokenResponse> {
  const { clientId, clientSecret, redirectUri } = getWhoopConfig(origin);
  if (!clientId || !clientSecret) {
    throw new Error('WHOOP OAuth credentials are not configured');
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const res = await fetch(WHOOP_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WHOOP token exchange failed (${res.status}): ${text}`);
  }

  return (await res.json()) as WhoopTokenResponse;
}

export async function refreshWhoopToken(refreshToken: string): Promise<WhoopTokenResponse> {
  const { clientId, clientSecret } = getWhoopConfig();
  if (!clientId || !clientSecret) {
    throw new Error('WHOOP OAuth credentials are not configured');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'offline',
  });

  const res = await fetch(WHOOP_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WHOOP token refresh failed (${res.status}): ${text}`);
  }

  return (await res.json()) as WhoopTokenResponse;
}

export function verifyWhoopWebhookSignature(
  rawBody: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
): boolean {
  const secret = process.env.WHOOP_CLIENT_SECRET;
  if (!secret || !timestampHeader || !signatureHeader) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestampHeader}${rawBody}`)
    .digest('base64');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function whoopGet<T>(accessToken: string, path: string, attempt = 0): Promise<T | null> {
  const res = await fetch(`${WHOOP_API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });

  if (res.status === 404) return null;

  if (res.status === 429 && attempt < 2) {
    const retryAfterSec = Number(res.headers.get('retry-after') || res.headers.get('x-ratelimit-reset') || '2');
    const waitMs = Math.min(4000, Math.max(500, (Number.isFinite(retryAfterSec) ? retryAfterSec : 2) * 1000));
    await sleep(waitMs);
    return whoopGet<T>(accessToken, path, attempt + 1);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WHOOP GET ${path} failed (${res.status}): ${text}`);
  }

  // Respect X-RateLimit-Remaining gently when nearing window cap
  const remaining = Number(res.headers.get('x-ratelimit-remaining'));
  if (Number.isFinite(remaining) && remaining <= 3) {
    await sleep(350);
  }

  return (await res.json()) as T;
}

interface PaginatedResponse<T> {
  records?: T[];
  next_token?: string | null;
}

async function whoopGetPaginated<T>(
  accessToken: string,
  endpoint: string,
  options: { startIso: string; limit: number; maxPages: number },
): Promise<T[]> {
  const all: T[] = [];
  let nextToken: string | null | undefined = undefined;
  let page = 0;

  while (page < options.maxPages) {
    const params = new URLSearchParams({
      limit: String(options.limit),
      start: options.startIso,
    });
    if (nextToken) {
      params.set('nextToken', nextToken);
    }

    const res = await whoopGet<PaginatedResponse<T>>(
      accessToken,
      `${endpoint}?${params.toString()}`,
    );
    const records = res?.records ?? [];
    all.push(...records);
    nextToken = res?.next_token ?? null;
    page += 1;

    if (!nextToken || records.length === 0) {
      break;
    }
  }

  return all;
}

interface WhoopCycleRecord {
  id: number | string;
  start: string;
  end?: string | null;
  timezone_offset?: string | null;
  score_state?: string;
  score?: {
    strain?: number;
    kilojoule?: number;
    kilojoules?: number;
    average_heart_rate?: number;
    max_heart_rate?: number;
    step_count?: number;
  };
}

interface WhoopRecoveryRecord {
  cycle_id: number | string;
  sleep_id?: string;
  created_at?: string;
  updated_at?: string;
  score_state?: string;
  score?: {
    user_calibrating?: boolean;
    recovery_score?: number;
    resting_heart_rate?: number;
    hrv_rmssd_milli?: number;
    spo2_percentage?: number;
    skin_temp_celsius?: number;
  };
}

interface WhoopSleepRecord {
  id: string;
  cycle_id?: number | string;
  start: string;
  end?: string | null;
  timezone_offset?: string | null;
  nap?: boolean;
  score_state?: string;
  score?: {
    sleep_performance_percentage?: number;
    sleep_consistency_percentage?: number;
    sleep_efficiency_percentage?: number;
    respiratory_rate?: number;
    stage_summary?: {
      total_in_bed_time_milli?: number;
      total_awake_time_milli?: number;
      total_no_data_time_milli?: number;
      total_light_sleep_time_milli?: number;
      total_slow_wave_sleep_time_milli?: number;
      total_rem_sleep_time_milli?: number;
      sleep_cycle_count?: number;
      disturbance_count?: number;
    };
    sleep_needed?: {
      baseline_milli?: number;
      need_from_sleep_debt_milli?: number;
      need_from_recent_strain_milli?: number;
      need_from_recent_nap_milli?: number;
    };
  };
}

interface WhoopWorkoutRecord {
  id: string;
  start: string;
  end?: string | null;
  timezone_offset?: string | null;
  sport_name?: string;
  sport_id?: number;
  score_state?: string;
  score?: {
    strain?: number;
    average_heart_rate?: number;
    max_heart_rate?: number;
    kilojoule?: number;
    kilojoules?: number;
    percent_recorded?: number;
    distance_meter?: number;
    altitude_gain_meter?: number;
    zone_durations?: Record<string, number>;
    zone_duration?: Record<string, number>;
  };
}

interface WhoopProfileBasic {
  user_id: number | string;
  first_name?: string;
  last_name?: string;
  email?: string;
}

interface WhoopBodyMeasurement {
  height_meter?: number;
  weight_kilogram?: number;
  max_heart_rate?: number;
}

const SPORT_ID_MAP: Record<number, string> = {
  [-1]: 'Activity',
  0: 'Running',
  1: 'Cycling',
  16: 'Baseball',
  17: 'Basketball',
  18: 'Rowing',
  22: 'Golf',
  33: 'Swimming',
  44: 'Yoga',
  45: 'Weightlifting',
  48: 'Functional Fitness',
  52: 'Hiking',
  63: 'Walking',
  70: 'Meditation',
  71: 'Other',
  82: 'Jump Rope',
  84: 'Core',
  85: 'HIIT',
  96: 'Calisthenics',
  123: 'Strength Trainer',
  126: 'Assault Bike',
  128: 'Stretching',
};

function formatSportName(sportName?: string | null, sportId?: number | null): string {
  if (sportName && sportName.trim().length > 0) {
    return sportName
      .trim()
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  if (typeof sportId === 'number' && SPORT_ID_MAP[sportId]) {
    return SPORT_ID_MAP[sportId];
  }
  return typeof sportId === 'number' ? `Workout #${sportId}` : 'Workout';
}

export function parseTimezoneOffsetMinutes(offset?: string | null): number {
  if (!offset) return 0;
  const trimmed = offset.trim();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number(match[2]);
  const mins = Number(match[3]);
  return sign * (hours * 60 + mins);
}

export function getTimeOfDayBucket(localHour: number): TimeOfDay {
  if (localHour < 12) return 'morning';
  if (localHour < 17) return 'afternoon';
  if (localHour < 20) return 'evening';
  return 'night';
}

export function toLocalDateAndHour(
  iso?: string | null,
  tzOffset?: string | null,
): { dayDate: string; hour: number; timeOfDay: TimeOfDay } {
  const baseMs = iso ? Date.parse(iso) : Date.now();
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const offsetMin = parseTimezoneOffsetMinutes(tzOffset);
  const shifted = new Date(safeMs + offsetMin * 60_000);
  const dayDate = shifted.toISOString().slice(0, 10);
  const hour = shifted.getUTCHours();
  return { dayDate, hour, timeOfDay: getTimeOfDayBucket(hour) };
}

const msToMin = (ms?: number | null) =>
  typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms / 60000) : null;

export async function syncWhoopDataForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
  mode: WhoopSyncMode = 'incremental',
): Promise<{ syncedDays: number; syncedWorkouts: number; mode: WhoopSyncMode }> {
  const { data: conn, error: connErr } = await supabase
    .from('whoop_connections')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (connErr || !conn) {
    throw new Error('No WHOOP connection found for this user');
  }

  let accessToken = conn.access_token;
  const expiresAtMs = new Date(conn.expires_at).getTime();
  if (Date.now() > expiresAtMs - 120_000 && conn.refresh_token) {
    const refreshed = await refreshWhoopToken(conn.refresh_token);
    accessToken = refreshed.access_token;
    const newExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();
    await supabase
      .from('whoop_connections')
      .update({
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token || conn.refresh_token,
        expires_at: newExpiresAt,
        scope: refreshed.scope || conn.scope,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId);
  }

  const daysBack = mode === 'backfill' ? 92 : 4;
  const maxPages = mode === 'backfill' ? 12 : 2;
  const limit = mode === 'backfill' ? 25 : 10;
  const startIso = new Date(Date.now() - daysBack * 86_400_000).toISOString();

  const [cycles, recoveries, sleeps, workouts, profileRes, bodyRes] = await Promise.all([
    whoopGetPaginated<WhoopCycleRecord>(accessToken, '/cycle', { startIso, limit, maxPages }),
    whoopGetPaginated<WhoopRecoveryRecord>(accessToken, '/recovery', { startIso, limit, maxPages }),
    whoopGetPaginated<WhoopSleepRecord>(accessToken, '/activity/sleep', { startIso, limit, maxPages }),
    whoopGetPaginated<WhoopWorkoutRecord>(accessToken, '/activity/workout', { startIso, limit, maxPages }),
    whoopGet<WhoopProfileBasic>(accessToken, '/user/profile/basic').catch(() => null),
    whoopGet<WhoopBodyMeasurement>(accessToken, '/user/measurement/body').catch(() => null),
  ]);

  // 1. Index non-nap sleep records to align sleep, recovery, and cycles onto the user's true local wake day
  const sleepDayById = new Map<string, string>();
  const sleepDayByCycleId = new Map<string, string>();
  const tzByCycleId = new Map<string, string>();

  for (const s of sleeps) {
    if (s.nap) continue;
    const wakeAnchor = s.end || s.start;
    const { dayDate } = toLocalDateAndHour(wakeAnchor, s.timezone_offset);
    sleepDayById.set(String(s.id), dayDate);
    if (s.cycle_id != null) {
      sleepDayByCycleId.set(String(s.cycle_id), dayDate);
      if (s.timezone_offset) tzByCycleId.set(String(s.cycle_id), s.timezone_offset);
    }
  }

  for (const r of recoveries) {
    if (r.sleep_id && sleepDayById.has(String(r.sleep_id))) {
      sleepDayByCycleId.set(String(r.cycle_id), sleepDayById.get(String(r.sleep_id))!);
    }
  }

  const cycleDayMap = new Map<string, string>();
  const dayMap = new Map<
    string,
    Database['public']['Tables']['whoop_daily_metrics']['Insert']
  >();

  const ensureDay = (dayDate: string) => {
    let row = dayMap.get(dayDate);
    if (!row) {
      row = { user_id: userId, day_date: dayDate, updated_at: new Date().toISOString() };
      dayMap.set(dayDate, row);
    }
    return row;
  };

  for (const c of cycles) {
    const cycleKey = String(c.id);
    let dayDate = sleepDayByCycleId.get(cycleKey);
    if (!dayDate) {
      const startLocal = toLocalDateAndHour(c.start, c.timezone_offset);
      if (c.end) {
        dayDate = toLocalDateAndHour(c.end, c.timezone_offset).dayDate;
      } else if (startLocal.hour >= 20) {
        // Open cycle started during evening sleep onset; belongs to the following wake day
        const nextDayMs = Date.parse(`${startLocal.dayDate}T12:00:00Z`) + 86_400_000;
        dayDate = new Date(nextDayMs).toISOString().slice(0, 10);
      } else {
        dayDate = startLocal.dayDate;
      }
    }

    cycleDayMap.set(cycleKey, dayDate);
    if (c.timezone_offset) tzByCycleId.set(cycleKey, c.timezone_offset);

    const row = ensureDay(dayDate);
    row.cycle_id = cycleKey;
    if (c.timezone_offset) row.timezone_offset = c.timezone_offset;
    if (c.score) {
      row.strain = c.score.strain ?? row.strain ?? null;
      row.kilojoule = c.score.kilojoule ?? c.score.kilojoules ?? row.kilojoule ?? null;
      row.avg_hr = c.score.average_heart_rate ?? row.avg_hr ?? null;
      row.max_hr = c.score.max_heart_rate ?? row.max_hr ?? null;
      if (typeof c.score.step_count === 'number') {
        row.step_count = c.score.step_count;
      }
    }
  }

  for (const r of recoveries) {
    const cycleKey = String(r.cycle_id);
    const dayDate =
      cycleDayMap.get(cycleKey) ||
      (r.sleep_id ? sleepDayById.get(String(r.sleep_id)) : undefined) ||
      toLocalDateAndHour(r.created_at || r.updated_at, tzByCycleId.get(cycleKey)).dayDate;

    const row = ensureDay(dayDate);
    row.cycle_id = row.cycle_id ?? cycleKey;
    if (r.score) {
      row.recovery_score = r.score.recovery_score ?? row.recovery_score ?? null;
      row.resting_heart_rate = r.score.resting_heart_rate ?? row.resting_heart_rate ?? null;
      row.hrv_rmssd_milli = r.score.hrv_rmssd_milli ?? row.hrv_rmssd_milli ?? null;
      row.spo2_percentage = r.score.spo2_percentage ?? row.spo2_percentage ?? null;
      row.skin_temp_celsius = r.score.skin_temp_celsius ?? row.skin_temp_celsius ?? null;
      row.user_calibrating = Boolean(r.score.user_calibrating ?? row.user_calibrating ?? false);
    }
  }

  for (const s of sleeps) {
    if (s.nap) continue;
    const dayDate =
      (s.cycle_id != null ? cycleDayMap.get(String(s.cycle_id)) : undefined) ||
      sleepDayById.get(String(s.id)) ||
      toLocalDateAndHour(s.end || s.start, s.timezone_offset).dayDate;

    const row = ensureDay(dayDate);
    row.sleep_start = s.start ?? row.sleep_start ?? null;
    row.sleep_end = s.end ?? row.sleep_end ?? null;
    if (s.timezone_offset) row.timezone_offset = s.timezone_offset;

    if (s.score) {
      row.sleep_performance = s.score.sleep_performance_percentage ?? row.sleep_performance ?? null;
      row.sleep_consistency = s.score.sleep_consistency_percentage ?? row.sleep_consistency ?? null;
      row.sleep_efficiency = s.score.sleep_efficiency_percentage ?? row.sleep_efficiency ?? null;
      row.respiratory_rate = s.score.respiratory_rate ?? row.respiratory_rate ?? null;

      const stages = s.score.stage_summary;
      if (stages) {
        const light = msToMin(stages.total_light_sleep_time_milli) ?? 0;
        const deep = msToMin(stages.total_slow_wave_sleep_time_milli) ?? 0;
        const rem = msToMin(stages.total_rem_sleep_time_milli) ?? 0;
        const awake = msToMin(stages.total_awake_time_milli) ?? 0;
        const inBed = msToMin(stages.total_in_bed_time_milli);
        row.light_min = light;
        row.deep_min = deep;
        row.rem_min = rem;
        row.awake_min = awake;
        row.sleep_duration_min = light + deep + rem;
        row.total_in_bed_min = inBed ?? light + deep + rem + awake;
        if (typeof stages.sleep_cycle_count === 'number') {
          row.sleep_cycles = stages.sleep_cycle_count;
        }
        if (typeof stages.disturbance_count === 'number') {
          row.sleep_disturbances = stages.disturbance_count;
        }
      }

      const needed = s.score.sleep_needed;
      if (needed) {
        if (needed.need_from_sleep_debt_milli != null) {
          row.sleep_debt_min = msToMin(needed.need_from_sleep_debt_milli);
        }
        if (needed.baseline_milli != null) {
          row.sleep_need_baseline_min = msToMin(needed.baseline_milli);
        }
        if (needed.need_from_recent_strain_milli != null) {
          row.sleep_need_strain_min = msToMin(needed.need_from_recent_strain_milli);
        }
      }
    }
  }

  const dailyRows = Array.from(dayMap.values());
  if (dailyRows.length > 0) {
    // Batch upserts in chunks of 50 for clean payload sizing
    for (let i = 0; i < dailyRows.length; i += 50) {
      const chunk = dailyRows.slice(i, i + 50);
      const { error: dailyErr } = await supabase
        .from('whoop_daily_metrics')
        .upsert(chunk, { onConflict: 'user_id,day_date' });
      if (dailyErr) throw new Error(`Failed saving WHOOP daily metrics: ${dailyErr.message}`);
    }
  }

  const workoutRows: Database['public']['Tables']['whoop_workouts']['Insert'][] = workouts.map((w) => {
    const { timeOfDay } = toLocalDateAndHour(w.start, w.timezone_offset);
    const startMs = Date.parse(w.start);
    const endMs = w.end ? Date.parse(w.end) : NaN;
    const durationMin =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
        ? Math.max(1, Math.round((endMs - startMs) / 60000))
        : null;

    const rawZones = w.score?.zone_durations ?? w.score?.zone_duration ?? {};
    const pctRecorded =
      typeof w.score?.percent_recorded === 'number'
        ? w.score.percent_recorded <= 1
          ? Math.round(w.score.percent_recorded * 10000) / 100
          : Math.round(w.score.percent_recorded * 100) / 100
        : null;

    return {
      user_id: userId,
      whoop_workout_id: String(w.id),
      sport_id: typeof w.sport_id === 'number' ? w.sport_id : null,
      sport_name: formatSportName(w.sport_name, w.sport_id),
      start_time: w.start,
      end_time: w.end ?? null,
      timezone_offset: w.timezone_offset ?? null,
      time_of_day: timeOfDay,
      duration_min: durationMin,
      strain: w.score?.strain ?? null,
      avg_hr: w.score?.average_heart_rate ?? null,
      max_hr: w.score?.max_heart_rate ?? null,
      kilojoule: w.score?.kilojoule ?? w.score?.kilojoules ?? null,
      distance_meter:
        typeof w.score?.distance_meter === 'number'
          ? Math.round(w.score.distance_meter * 100) / 100
          : null,
      percent_recorded: pctRecorded,
      zone_durations: rawZones as Database['public']['Tables']['whoop_workouts']['Insert']['zone_durations'],
    };
  });

  if (workoutRows.length > 0) {
    for (let i = 0; i < workoutRows.length; i += 50) {
      const chunk = workoutRows.slice(i, i + 50);
      const { error: wErr } = await supabase
        .from('whoop_workouts')
        .upsert(chunk, { onConflict: 'user_id,whoop_workout_id' });
      if (wErr) throw new Error(`Failed saving WHOOP workouts: ${wErr.message}`);
    }
  }

  const profilePatch: Database['public']['Tables']['profiles']['Update'] = {
    updated_at: new Date().toISOString(),
  };
  if (profileRes?.first_name) {
    profilePatch.display_name = profileRes.first_name;
  }
  if (bodyRes?.weight_kilogram) {
    profilePatch.weight_lb = Math.round(bodyRes.weight_kilogram * 2.20462 * 10) / 10;
  }
  if (bodyRes?.height_meter) {
    profilePatch.height_in = Math.round(bodyRes.height_meter * 39.3701 * 10) / 10;
  }
  if (bodyRes?.max_heart_rate) {
    profilePatch.max_hr = bodyRes.max_heart_rate;
  }

  await supabase.from('profiles').upsert({ id: userId, ...profilePatch }, { onConflict: 'id' });

  await supabase
    .from('whoop_connections')
    .update({
      whoop_user_id: profileRes?.user_id ? String(profileRes.user_id) : conn.whoop_user_id,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId);

  return { syncedDays: dailyRows.length, syncedWorkouts: workoutRows.length, mode };
}
