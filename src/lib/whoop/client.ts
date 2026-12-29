import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { getTimeOfDayFromHour } from '@/lib/format';
import type { TimeOfDay, WhoopErrorCode } from '@/types/os';

const WHOOP_AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth';
const WHOOP_TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token';
const WHOOP_API_BASE = 'https://api.prod.whoop.com/developer/v2';
const SYNC_LEASE_MS = 90_000;
const REQUEST_TIMEOUT_MS = 15_000;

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

export class WhoopSyncError extends Error {
  code: WhoopErrorCode;
  technicalDetail: string;

  constructor(code: WhoopErrorCode, userMessage: string, technicalDetail?: string) {
    super(userMessage);
    this.name = 'WhoopSyncError';
    this.code = code;
    this.technicalDetail = technicalDetail || userMessage;
  }
}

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
    throw new WhoopSyncError('reconnect_required', 'WHOOP credentials are not configured.');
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new WhoopSyncError(
      'reconnect_required',
      'Could not complete WHOOP sign-in. Try connecting again.',
      `WHOOP token exchange failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }

  return (await res.json()) as WhoopTokenResponse;
}

export async function refreshWhoopToken(refreshToken: string): Promise<WhoopTokenResponse> {
  const { clientId, clientSecret } = getWhoopConfig();
  if (!clientId || !clientSecret) {
    throw new WhoopSyncError('reconnect_required', 'WHOOP credentials are not configured.');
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const text = await res.text();
    throw new WhoopSyncError(
      'reconnect_required',
      'WHOOP session expired. Reconnect WHOOP in Settings.',
      `WHOOP token refresh rejected (${res.status}): ${text.slice(0, 300)}`,
    );
  }

  if (!res.ok) {
    const text = await res.text();
    throw new WhoopSyncError(
      'upstream_unavailable',
      'WHOOP is temporarily unavailable. Try syncing again in a moment.',
      `WHOOP token refresh failed (${res.status}): ${text.slice(0, 300)}`,
    );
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

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function whoopGet<T>(
  accessToken: string,
  path: string,
  attempt = 0,
): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(`${WHOOP_API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    if (attempt < 1) {
      await delay(600);
      return whoopGet<T>(accessToken, path, attempt + 1);
    }
    throw new WhoopSyncError(
      'upstream_unavailable',
      'Could not reach WHOOP. Check your connection and try again.',
      err instanceof Error ? err.message : 'Network error',
    );
  }

  if (res.status === 404) return null;

  if (res.status === 401 || res.status === 403) {
    const text = await res.text();
    throw new WhoopSyncError(
      'reconnect_required',
      'WHOOP authorization expired. Reconnect WHOOP in Settings.',
      `WHOOP GET ${path} rejected (${res.status}): ${text.slice(0, 300)}`,
    );
  }

  if (res.status === 429) {
    if (attempt < 2) {
      const retryRaw = res.headers.get('retry-after');
      const retrySec = retryRaw && retryRaw.trim() !== '' ? Number(retryRaw) : 2;
      const waitMs = Math.min(4000, Math.max(800, (Number.isFinite(retrySec) ? retrySec : 2) * 1000));
      await delay(waitMs);
      return whoopGet<T>(accessToken, path, attempt + 1);
    }
    throw new WhoopSyncError(
      'rate_limited',
      'WHOOP rate limit reached. Try syncing again in a minute.',
      `WHOOP GET ${path} returned 429`,
    );
  }

  if (res.status >= 500) {
    if (attempt < 1) {
      await delay(800);
      return whoopGet<T>(accessToken, path, attempt + 1);
    }
    const text = await res.text();
    throw new WhoopSyncError(
      'upstream_unavailable',
      'WHOOP servers are temporarily unavailable. Try again shortly.',
      `WHOOP GET ${path} failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }

  if (!res.ok) {
    const text = await res.text();
    throw new WhoopSyncError(
      'unknown',
      'WHOOP sync returned an unexpected response.',
      `WHOOP GET ${path} failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }

  // Only pause when header is explicitly present and non-empty
  const remRaw = res.headers.get('x-ratelimit-remaining');
  if (remRaw !== null && remRaw.trim() !== '') {
    const remaining = Number(remRaw);
    if (Number.isFinite(remaining) && remaining <= 3) {
      await delay(300);
    }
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
  updated_at?: string | null;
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
  updated_at?: string | null;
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
  return sign * (Number(match[2]) * 60 + Number(match[3]));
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
  return { dayDate, hour, timeOfDay: getTimeOfDayFromHour(hour) };
}

const msToMin = (ms?: number | null) =>
  typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms / 60000) : null;

type DailyInsert = Database['public']['Tables']['whoop_daily_metrics']['Insert'];
type DailyRow = Database['public']['Tables']['whoop_daily_metrics']['Row'];

function makeBaseDailyRow(userId: string, dayDate: string, existing?: DailyRow): DailyInsert {
  return {
    user_id: userId,
    day_date: dayDate,
    cycle_id: existing?.cycle_id ?? null,
    sleep_id: existing?.sleep_id ?? null,
    cycle_start: existing?.cycle_start ?? null,
    cycle_end: existing?.cycle_end ?? null,
    cycle_score_state: existing?.cycle_score_state ?? null,
    recovery_score_state: existing?.recovery_score_state ?? null,
    sleep_score_state: existing?.sleep_score_state ?? null,
    recovery_score: existing?.recovery_score ?? null,
    hrv_rmssd_milli: existing?.hrv_rmssd_milli ?? null,
    resting_heart_rate: existing?.resting_heart_rate ?? null,
    spo2_percentage: existing?.spo2_percentage ?? null,
    skin_temp_celsius: existing?.skin_temp_celsius ?? null,
    sleep_performance: existing?.sleep_performance ?? null,
    sleep_consistency: existing?.sleep_consistency ?? null,
    sleep_efficiency: existing?.sleep_efficiency ?? null,
    sleep_duration_min: existing?.sleep_duration_min ?? null,
    rem_min: existing?.rem_min ?? null,
    deep_min: existing?.deep_min ?? null,
    light_min: existing?.light_min ?? null,
    awake_min: existing?.awake_min ?? null,
    sleep_debt_min: existing?.sleep_debt_min ?? null,
    sleep_cycles: existing?.sleep_cycles ?? null,
    sleep_disturbances: existing?.sleep_disturbances ?? null,
    total_in_bed_min: existing?.total_in_bed_min ?? null,
    sleep_need_baseline_min: existing?.sleep_need_baseline_min ?? null,
    sleep_need_strain_min: existing?.sleep_need_strain_min ?? null,
    step_count: existing?.step_count ?? null,
    respiratory_rate: existing?.respiratory_rate ?? null,
    strain: existing?.strain ?? null,
    kilojoule: existing?.kilojoule ?? null,
    avg_hr: existing?.avg_hr ?? null,
    max_hr: existing?.max_hr ?? null,
    user_calibrating: existing?.user_calibrating ?? null,
    sleep_start: existing?.sleep_start ?? null,
    sleep_end: existing?.sleep_end ?? null,
    timezone_offset: existing?.timezone_offset ?? null,
    updated_at: new Date().toISOString(),
  };
}

export async function disconnectWhoopForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<void> {
  const { data: conn } = await supabase
    .from('whoop_connections')
    .select('access_token')
    .eq('user_id', userId)
    .maybeSingle();

  if (conn?.access_token) {
    // Best-effort token revocation on WHOOP v2
    await fetch(`${WHOOP_API_BASE}/user/access`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${conn.access_token}` },
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
  }

  const { error } = await supabase
    .from('whoop_connections')
    .delete()
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Could not disconnect WHOOP: ${error.message}`);
  }
}

export async function syncWhoopDataForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
  mode: WhoopSyncMode = 'incremental',
): Promise<{ syncedDays: number; syncedWorkouts: number; mode: WhoopSyncMode }> {
  const nowIso = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + SYNC_LEASE_MS).toISOString();

  // Acquire atomic server-side sync lease so overlapping tabs never race refresh tokens
  const { data: lockedConn, error: lockErr } = await supabase
    .from('whoop_connections')
    .update({
      sync_locked_until: leaseUntil,
      last_sync_attempt_at: nowIso,
      updated_at: nowIso,
    })
    .eq('user_id', userId)
    .or(`sync_locked_until.is.null,sync_locked_until.lt.${nowIso}`)
    .select('*')
    .maybeSingle();

  if (lockErr) {
    throw new WhoopSyncError('save_failed', 'Could not start WHOOP sync.', lockErr.message);
  }

  if (!lockedConn) {
    // Either no connection exists or another sync is currently holding the lease
    const { data: existingConn } = await supabase
      .from('whoop_connections')
      .select('user_id, sync_locked_until')
      .eq('user_id', userId)
      .maybeSingle();
    if (!existingConn) {
      throw new WhoopSyncError('reconnect_required', 'Connect WHOOP in Settings before syncing.');
    }
    throw new WhoopSyncError('sync_in_progress', 'A WHOOP sync is already running.');
  }

  let conn = lockedConn;

  try {
    let accessToken = conn.access_token;
    const expiresAtMs = Date.parse(conn.expires_at);
    const needsRefresh = !Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs - 120_000;

    if (needsRefresh) {
      if (!conn.refresh_token) {
        throw new WhoopSyncError(
          'reconnect_required',
          'WHOOP session expired. Reconnect WHOOP in Settings.',
        );
      }
      const refreshed = await refreshWhoopToken(conn.refresh_token);
      accessToken = refreshed.access_token;
      const newExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();
      const { data: updatedConn, error: tokenSaveErr } = await supabase
        .from('whoop_connections')
        .update({
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token || conn.refresh_token,
          expires_at: newExpiresAt,
          scope: refreshed.scope || conn.scope,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
        .select('*')
        .single();

      if (tokenSaveErr || !updatedConn) {
        throw new WhoopSyncError(
          'save_failed',
          'Could not save refreshed WHOOP session.',
          tokenSaveErr?.message,
        );
      }
      conn = updatedConn;
    }

    // Dynamic incremental window: if user was away > 4 days, catch up up to 14 days automatically
    let daysBack = 5;
    if (mode === 'backfill') {
      daysBack = 92;
    } else if (conn.last_synced_at) {
      const daysSince = Math.ceil((Date.now() - Date.parse(conn.last_synced_at)) / 86_400_000);
      daysBack = Math.min(16, Math.max(5, daysSince + 2));
    }

    const maxPages = mode === 'backfill' ? 12 : 3;
    const limit = mode === 'backfill' ? 25 : 15;
    const startIso = new Date(Date.now() - daysBack * 86_400_000).toISOString();

    const [cyclesRaw, recoveriesRaw, sleepsRaw, workouts, profileRes, bodyRes] = await Promise.all([
      whoopGetPaginated<WhoopCycleRecord>(accessToken, '/cycle', { startIso, limit, maxPages }),
      whoopGetPaginated<WhoopRecoveryRecord>(accessToken, '/recovery', { startIso, limit, maxPages }),
      whoopGetPaginated<WhoopSleepRecord>(accessToken, '/activity/sleep', { startIso, limit, maxPages }),
      whoopGetPaginated<WhoopWorkoutRecord>(accessToken, '/activity/workout', { startIso, limit, maxPages }),
      whoopGet<WhoopProfileBasic>(accessToken, '/user/profile/basic').catch(() => null),
      whoopGet<WhoopBodyMeasurement>(accessToken, '/user/measurement/body').catch(() => null),
    ]);

    // Sort oldest -> newest so newer records cleanly win on same-day merges
    const sortAsc = <T extends { start?: string; created_at?: string; updated_at?: string | null }>(
      list: T[],
    ) =>
      [...list].sort((a, b) => {
        const ta = Date.parse(a.updated_at || a.start || a.created_at || '') || 0;
        const tb = Date.parse(b.updated_at || b.start || b.created_at || '') || 0;
        return ta - tb;
      });

    const cycles = sortAsc(cyclesRaw);
    const recoveries = sortAsc(recoveriesRaw);
    const primarySleeps = sortAsc(sleepsRaw.filter((s) => !s.nap));

    // Step 1: Link sleeps to cycles in deterministic order:
    // (1) recovery.cycle_id + recovery.sleep_id, (2) sleep.cycle_id, (3) onset proximity <= 8h
    const sleepById = new Map<string, WhoopSleepRecord>();
    const sleepByCycleId = new Map<string, WhoopSleepRecord>();
    const tzByCycleId = new Map<string, string>();

    for (const s of primarySleeps) {
      sleepById.set(String(s.id), s);
      if (s.cycle_id != null) {
        sleepByCycleId.set(String(s.cycle_id), s);
        if (s.timezone_offset) tzByCycleId.set(String(s.cycle_id), s.timezone_offset);
      }
    }

    for (const r of recoveries) {
      const cKey = String(r.cycle_id);
      if (r.sleep_id && sleepById.has(String(r.sleep_id))) {
        const matched = sleepById.get(String(r.sleep_id))!;
        sleepByCycleId.set(cKey, matched);
        if (matched.timezone_offset) tzByCycleId.set(cKey, matched.timezone_offset);
      }
    }

    // Onset proximity fallback for cycles without explicit sleep link
    const claimedSleepIds = new Set(Array.from(sleepByCycleId.values()).map((s) => String(s.id)));
    for (const c of cycles) {
      const cKey = String(c.id);
      if (c.timezone_offset) tzByCycleId.set(cKey, c.timezone_offset);
      if (sleepByCycleId.has(cKey)) continue;
      const cStartMs = Date.parse(c.start);
      if (!Number.isFinite(cStartMs)) continue;

      let bestSleep: WhoopSleepRecord | null = null;
      let bestDelta = 8 * 3_600_000;
      for (const s of primarySleeps) {
        if (claimedSleepIds.has(String(s.id))) continue;
        const sStartMs = Date.parse(s.start);
        if (!Number.isFinite(sStartMs)) continue;
        const delta = Math.abs(sStartMs - cStartMs);
        if (delta <= bestDelta) {
          bestDelta = delta;
          bestSleep = s;
        }
      }
      if (bestSleep) {
        sleepByCycleId.set(cKey, bestSleep);
        claimedSleepIds.add(String(bestSleep.id));
        if (bestSleep.timezone_offset && !tzByCycleId.has(cKey)) {
          tzByCycleId.set(cKey, bestSleep.timezone_offset);
        }
      }
    }

    // Load existing stored daily rows so we merge without ever nulling existing columns
    const fetchedCycleIds = cycles.map((c) => String(c.id));
    const { data: existingRows } = await supabase
      .from('whoop_daily_metrics')
      .select('*')
      .eq('user_id', userId)
      .gte('day_date', new Date(Date.now() - (daysBack + 3) * 86_400_000).toISOString().slice(0, 10));

    const existingByDate = new Map<string, DailyRow>();
    const existingByCycleId = new Map<string, DailyRow>();
    for (const row of existingRows ?? []) {
      existingByDate.set(row.day_date, row);
      if (row.cycle_id) existingByCycleId.set(row.cycle_id, row);
    }

    const cycleDayMap = new Map<string, string>();
    const dayMap = new Map<string, DailyInsert>();
    const staleRowIdsToDelete = new Set<string>();

    const ensureDay = (dayDate: string, cycleId?: string): DailyInsert => {
      let row = dayMap.get(dayDate);
      if (!row) {
        const existing = existingByDate.get(dayDate) ?? (cycleId ? existingByCycleId.get(cycleId) : undefined);
        row = makeBaseDailyRow(userId, dayDate, existing);
        dayMap.set(dayDate, row);
      }
      return row;
    };

    // Determine wake day_date for every cycle
    for (const c of cycles) {
      const cKey = String(c.id);
      const linkedSleep = sleepByCycleId.get(cKey);
      let dayDate: string;
      if (linkedSleep) {
        dayDate = toLocalDateAndHour(
          linkedSleep.end || linkedSleep.start,
          linkedSleep.timezone_offset || c.timezone_offset,
        ).dayDate;
      } else {
        const startLocal = toLocalDateAndHour(c.start, c.timezone_offset);
        dayDate = startLocal.dayDate;
      }

      cycleDayMap.set(cKey, dayDate);

      // If this cycle previously lived on another day_date, mark the stale row for cleanup
      const prevRow = existingByCycleId.get(cKey);
      if (prevRow && prevRow.day_date !== dayDate) {
        staleRowIdsToDelete.add(prevRow.id);
      }

      const row = ensureDay(dayDate, cKey);
      row.cycle_id = cKey;
      row.cycle_start = c.start;
      row.cycle_end = c.end ?? null;
      row.cycle_score_state = c.score_state ?? row.cycle_score_state ?? null;
      if (c.timezone_offset) row.timezone_offset = c.timezone_offset;

      if (c.score_state === 'UNSCORABLE') {
        row.strain = null;
        row.kilojoule = null;
        row.avg_hr = null;
        row.max_hr = null;
      } else if (c.score) {
        if (c.score.strain != null) row.strain = c.score.strain;
        const kj = c.score.kilojoule ?? c.score.kilojoules;
        if (kj != null) row.kilojoule = kj;
        if (c.score.average_heart_rate != null) row.avg_hr = c.score.average_heart_rate;
        if (c.score.max_heart_rate != null) row.max_hr = c.score.max_heart_rate;
        if (typeof c.score.step_count === 'number') row.step_count = c.score.step_count;
      }
    }

    for (const r of recoveries) {
      const cKey = String(r.cycle_id);
      const linkedSleep = (r.sleep_id ? sleepById.get(String(r.sleep_id)) : undefined) ?? sleepByCycleId.get(cKey);
      const dayDate =
        cycleDayMap.get(cKey) ||
        (linkedSleep
          ? toLocalDateAndHour(linkedSleep.end || linkedSleep.start, linkedSleep.timezone_offset).dayDate
          : toLocalDateAndHour(r.created_at || r.updated_at, tzByCycleId.get(cKey)).dayDate);

      const row = ensureDay(dayDate, cKey);
      row.cycle_id = row.cycle_id ?? cKey;
      if (r.sleep_id) row.sleep_id = String(r.sleep_id);
      row.recovery_score_state = r.score_state ?? row.recovery_score_state ?? null;

      if (r.score_state === 'UNSCORABLE') {
        row.recovery_score = null;
        row.resting_heart_rate = null;
        row.hrv_rmssd_milli = null;
        row.spo2_percentage = null;
        row.skin_temp_celsius = null;
      } else if (r.score) {
        if (r.score.recovery_score != null) row.recovery_score = r.score.recovery_score;
        if (r.score.resting_heart_rate != null) row.resting_heart_rate = r.score.resting_heart_rate;
        if (r.score.hrv_rmssd_milli != null) row.hrv_rmssd_milli = r.score.hrv_rmssd_milli;
        if (r.score.spo2_percentage != null) row.spo2_percentage = r.score.spo2_percentage;
        if (r.score.skin_temp_celsius != null) row.skin_temp_celsius = r.score.skin_temp_celsius;
        if (typeof r.score.user_calibrating === 'boolean') {
          row.user_calibrating = r.score.user_calibrating;
        }
      }
    }

    for (const s of primarySleeps) {
      const matchedCycleKey =
        s.cycle_id != null
          ? String(s.cycle_id)
          : Array.from(sleepByCycleId.entries()).find(([, sl]) => String(sl.id) === String(s.id))?.[0];

      const dayDate =
        (matchedCycleKey ? cycleDayMap.get(matchedCycleKey) : undefined) ||
        toLocalDateAndHour(s.end || s.start, s.timezone_offset).dayDate;

      const row = ensureDay(dayDate, matchedCycleKey);
      row.sleep_id = String(s.id);
      row.sleep_start = s.start;
      row.sleep_end = s.end ?? null;
      row.sleep_score_state = s.score_state ?? row.sleep_score_state ?? null;
      if (s.timezone_offset) row.timezone_offset = s.timezone_offset;

      if (s.score_state === 'UNSCORABLE') {
        row.sleep_performance = null;
        row.sleep_consistency = null;
        row.sleep_efficiency = null;
        row.sleep_duration_min = null;
        row.light_min = null;
        row.deep_min = null;
        row.rem_min = null;
        row.awake_min = null;
        row.total_in_bed_min = null;
      } else if (s.score) {
        if (s.score.sleep_performance_percentage != null) {
          row.sleep_performance = s.score.sleep_performance_percentage;
        }
        if (s.score.sleep_consistency_percentage != null) {
          row.sleep_consistency = s.score.sleep_consistency_percentage;
        }
        if (s.score.sleep_efficiency_percentage != null) {
          row.sleep_efficiency = s.score.sleep_efficiency_percentage;
        }
        if (s.score.respiratory_rate != null) {
          row.respiratory_rate = s.score.respiratory_rate;
        }

        const stages = s.score.stage_summary;
        if (stages) {
          const light = msToMin(stages.total_light_sleep_time_milli);
          const deep = msToMin(stages.total_slow_wave_sleep_time_milli);
          const rem = msToMin(stages.total_rem_sleep_time_milli);
          const awake = msToMin(stages.total_awake_time_milli);
          const inBed = msToMin(stages.total_in_bed_time_milli);

          if (light != null || deep != null || rem != null) {
            const l = light ?? 0;
            const d = deep ?? 0;
            const rm = rem ?? 0;
            row.light_min = l;
            row.deep_min = d;
            row.rem_min = rm;
            row.sleep_duration_min = l + d + rm;
          }
          if (awake != null) row.awake_min = awake;
          if (inBed != null) row.total_in_bed_min = inBed;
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

    // Delete any stale rows where a cycle moved day_date before upserting complete normalized rows
    if (staleRowIdsToDelete.size > 0) {
      await supabase
        .from('whoop_daily_metrics')
        .delete()
        .eq('user_id', userId)
        .in('id', Array.from(staleRowIdsToDelete));
    }

    const dailyRows = Array.from(dayMap.values());
    if (dailyRows.length > 0) {
      for (let i = 0; i < dailyRows.length; i += 50) {
        const chunk = dailyRows.slice(i, i + 50);
        const { error: dailyErr } = await supabase
          .from('whoop_daily_metrics')
          .upsert(chunk, { onConflict: 'user_id,day_date' });
        if (dailyErr) {
          throw new WhoopSyncError(
            'save_failed',
            'Could not save synced WHOOP daily metrics.',
            dailyErr.message,
          );
        }
      }
    }

    const workoutRows: Database['public']['Tables']['whoop_workouts']['Insert'][] = workouts.map(
      (w) => {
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
            ? w.score.percent_recorded > 0 && w.score.percent_recorded < 1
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
          zone_durations:
            rawZones as Database['public']['Tables']['whoop_workouts']['Insert']['zone_durations'],
        };
      },
    );

    if (workoutRows.length > 0) {
      for (let i = 0; i < workoutRows.length; i += 50) {
        const chunk = workoutRows.slice(i, i + 50);
        const { error: wErr } = await supabase
          .from('whoop_workouts')
          .upsert(chunk, { onConflict: 'user_id,whoop_workout_id' });
        if (wErr) {
          throw new WhoopSyncError(
            'save_failed',
            'Could not save synced WHOOP workouts.',
            wErr.message,
          );
        }
      }
    }

    // Update profile body measurements safely without clobbering customized display_name or violating checks
    const { data: currentProfile } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', userId)
      .maybeSingle();

    const profilePatch: Database['public']['Tables']['profiles']['Update'] = {
      updated_at: new Date().toISOString(),
    };

    const existingName = currentProfile?.display_name?.trim() || '';
    const whoopFirst = profileRes?.first_name?.trim() || '';
    if (whoopFirst && (!existingName || existingName === 'Commander')) {
      profilePatch.display_name = whoopFirst.slice(0, 60);
    }

    if (bodyRes?.weight_kilogram && bodyRes.weight_kilogram > 20 && bodyRes.weight_kilogram < 300) {
      const lb = Math.round(bodyRes.weight_kilogram * 2.20462 * 10) / 10;
      if (lb >= 50 && lb <= 600) profilePatch.weight_lb = lb;
    }
    if (bodyRes?.height_meter && bodyRes.height_meter > 0.9 && bodyRes.height_meter < 2.5) {
      const inches = Math.round(bodyRes.height_meter * 39.3701 * 10) / 10;
      if (inches >= 36 && inches <= 96) profilePatch.height_in = inches;
    }
    if (bodyRes?.max_heart_rate && bodyRes.max_heart_rate >= 120 && bodyRes.max_heart_rate <= 230) {
      profilePatch.max_hr = Math.round(bodyRes.max_heart_rate);
    }

    await supabase.from('profiles').upsert({ id: userId, ...profilePatch }, { onConflict: 'id' });

    const doneIso = new Date().toISOString();
    await supabase
      .from('whoop_connections')
      .update({
        whoop_user_id: profileRes?.user_id ? String(profileRes.user_id) : conn.whoop_user_id,
        last_synced_at: doneIso,
        last_sync_error: null,
        last_sync_error_code: null,
        sync_locked_until: null,
        updated_at: doneIso,
      })
      .eq('user_id', userId);

    void fetchedCycleIds;
    return { syncedDays: dailyRows.length, syncedWorkouts: workoutRows.length, mode };
  } catch (err) {
    const syncErr =
      err instanceof WhoopSyncError
        ? err
        : new WhoopSyncError(
            'unknown',
            'WHOOP sync could not complete.',
            err instanceof Error ? err.message : String(err),
          );

    console.error('WHOOP sync error:', syncErr.code, syncErr.technicalDetail);

    await supabase
      .from('whoop_connections')
      .update({
        last_sync_error: syncErr.message,
        last_sync_error_code: syncErr.code,
        sync_locked_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId);

    throw syncErr;
  }
}
