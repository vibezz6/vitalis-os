import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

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

async function whoopGet<T>(accessToken: string, path: string): Promise<T | null> {
  const res = await fetch(`${WHOOP_API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WHOOP GET ${path} failed (${res.status}): ${text}`);
  }
  return (await res.json()) as T;
}

interface WhoopCycleRecord {
  id: number | string;
  start: string;
  end?: string | null;
  score_state?: string;
  score?: {
    strain?: number;
    kilojoule?: number;
    kilojoules?: number;
    average_heart_rate?: number;
    max_heart_rate?: number;
  };
}

interface WhoopRecoveryRecord {
  cycle_id: number | string;
  sleep_id?: string;
  created_at?: string;
  updated_at?: string;
  score_state?: string;
  score?: {
    recovery_score?: number;
    resting_heart_rate?: number;
    hrv_rmssd_milli?: number;
    spo2_percentage?: number;
    skin_temp_celsius?: number;
  };
}

interface WhoopSleepRecord {
  id: string;
  start: string;
  end?: string | null;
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
      total_light_sleep_time_milli?: number;
      total_slow_wave_sleep_time_milli?: number;
      total_rem_sleep_time_milli?: number;
    };
    sleep_needed?: {
      need_from_sleep_debt_milli?: number;
    };
  };
}

interface WhoopWorkoutRecord {
  id: string;
  start: string;
  end?: string | null;
  sport_name?: string;
  sport_id?: number;
  score_state?: string;
  score?: {
    strain?: number;
    average_heart_rate?: number;
    max_heart_rate?: number;
    kilojoule?: number;
    kilojoules?: number;
    zone_durations?: Record<string, number>;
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

const msToMin = (ms?: number | null) =>
  typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms / 60000) : null;

const isoToDay = (iso?: string | null) => {
  if (!iso) return new Date().toISOString().slice(0, 10);
  return iso.slice(0, 10);
};

export async function syncWhoopDataForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ syncedDays: number; syncedWorkouts: number }> {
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

  const [cyclesRes, recoveryRes, sleepRes, workoutsRes, profileRes, bodyRes] = await Promise.all([
    whoopGet<{ records?: WhoopCycleRecord[] }>(accessToken, '/cycle?limit=14'),
    whoopGet<{ records?: WhoopRecoveryRecord[] }>(accessToken, '/recovery?limit=14'),
    whoopGet<{ records?: WhoopSleepRecord[] }>(accessToken, '/activity/sleep?limit=14'),
    whoopGet<{ records?: WhoopWorkoutRecord[] }>(accessToken, '/activity/workout?limit=20'),
    whoopGet<WhoopProfileBasic>(accessToken, '/user/profile/basic').catch(() => null),
    whoopGet<WhoopBodyMeasurement>(accessToken, '/user/measurement/body').catch(() => null),
  ]);

  const cycles = cyclesRes?.records ?? [];
  const recoveries = recoveryRes?.records ?? [];
  const sleeps = sleepRes?.records ?? [];
  const workouts = workoutsRes?.records ?? [];

  // Map cycle_id -> day_date so recovery merges cleanly onto the cycle's day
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
    const dayDate = isoToDay(c.start);
    cycleDayMap.set(String(c.id), dayDate);
    const row = ensureDay(dayDate);
    row.cycle_id = String(c.id);
    if (c.score) {
      row.strain = c.score.strain ?? row.strain ?? null;
      row.kilojoule = c.score.kilojoule ?? c.score.kilojoules ?? row.kilojoule ?? null;
      row.avg_hr = c.score.average_heart_rate ?? row.avg_hr ?? null;
      row.max_hr = c.score.max_heart_rate ?? row.max_hr ?? null;
    }
  }

  for (const r of recoveries) {
    const dayDate =
      cycleDayMap.get(String(r.cycle_id)) || isoToDay(r.created_at || r.updated_at);
    const row = ensureDay(dayDate);
    row.cycle_id = row.cycle_id ?? String(r.cycle_id);
    if (r.score) {
      row.recovery_score = r.score.recovery_score ?? row.recovery_score ?? null;
      row.resting_heart_rate = r.score.resting_heart_rate ?? row.resting_heart_rate ?? null;
      row.hrv_rmssd_milli = r.score.hrv_rmssd_milli ?? row.hrv_rmssd_milli ?? null;
      row.spo2_percentage = r.score.spo2_percentage ?? row.spo2_percentage ?? null;
      row.skin_temp_celsius = r.score.skin_temp_celsius ?? row.skin_temp_celsius ?? null;
    }
  }

  for (const s of sleeps) {
    if (s.nap) continue;
    const dayDate = isoToDay(s.end || s.start);
    const row = ensureDay(dayDate);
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
        row.light_min = light;
        row.deep_min = deep;
        row.rem_min = rem;
        row.awake_min = awake;
        row.sleep_duration_min = light + deep + rem;
      }
      if (s.score.sleep_needed?.need_from_sleep_debt_milli != null) {
        row.sleep_debt_min = msToMin(s.score.sleep_needed.need_from_sleep_debt_milli);
      }
    }
  }

  const dailyRows = Array.from(dayMap.values());
  if (dailyRows.length > 0) {
    await supabase
      .from('whoop_daily_metrics')
      .upsert(dailyRows, { onConflict: 'user_id,day_date' });
  }

  const workoutRows: Database['public']['Tables']['whoop_workouts']['Insert'][] = workouts.map(
    (w) => ({
      user_id: userId,
      whoop_workout_id: String(w.id),
      sport_name: w.sport_name || `Sport #${w.sport_id ?? 0}`,
      start_time: w.start,
      end_time: w.end ?? null,
      strain: w.score?.strain ?? null,
      avg_hr: w.score?.average_heart_rate ?? null,
      max_hr: w.score?.max_heart_rate ?? null,
      kilojoule: w.score?.kilojoule ?? w.score?.kilojoules ?? null,
      zone_durations: (w.score?.zone_durations ?? {}) as Database['public']['Tables']['whoop_workouts']['Insert']['zone_durations'],
    }),
  );

  if (workoutRows.length > 0) {
    await supabase
      .from('whoop_workouts')
      .upsert(workoutRows, { onConflict: 'user_id,whoop_workout_id' });
  }

  // Update profile body measurements & display name if returned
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

  return { syncedDays: dailyRows.length, syncedWorkouts: workoutRows.length };
}
