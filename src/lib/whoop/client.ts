import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { metric } from '@vercel/functions';
import type { Database } from '@/types/database';
import { shiftDayDate } from '@/lib/analytics/insights';
import {
  formatDateInTimeZone,
  getHourInTimeZone,
  getTimeOfDayFromHour,
  isValidTimeZone,
} from '@/lib/format';
import {
  decryptWhoopToken,
  decryptWhoopTokenDetailed,
  encryptWhoopToken,
  isUsingFallbackEncryptionKey,
} from '@/lib/whoop/crypto';
import type { TimeOfDay, WhoopErrorCode } from '@/types/os';

const WHOOP_AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth';
const WHOOP_TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token';
const WHOOP_API_BASE = 'https://api.prod.whoop.com/developer/v2';
const INCREMENTAL_LEASE_MS = 90_000;
const BACKFILL_LEASE_MS = 480_000;
const SYNC_HEARTBEAT_MIN_MS = 30_000;

export type WhoopSyncFailedEndpoint = 'cycle' | 'recovery' | 'sleep' | 'workout';

export function existingWhoopRowsCutoffDate(
  now: Date,
  timeZone: string,
  daysBack: number,
): string {
  const todayDate = formatDateInTimeZone(
    now,
    isValidTimeZone(timeZone) ? timeZone : 'America/New_York',
  );
  return shiftDayDate(todayDate, -(daysBack + 3));
}

export function resolvePreservedRefreshToken(
  incomingRefreshToken: string | null | undefined,
  existingEncryptedRefreshToken: string | null | undefined,
): string | null {
  const incoming = incomingRefreshToken?.trim() ?? '';
  if (incoming) return incoming;
  return existingEncryptedRefreshToken ?? null;
}

export function resolveWhoopSyncPersistence(input: {
  previousLastSyncedAt: string | null;
  nowIso: string;
  failedEndpoints: WhoopSyncFailedEndpoint[];
  truncated: boolean;
  truncatedMessage: string;
  partialSyncSummary: string | null;
}): {
  last_synced_at: string | null;
  last_sync_error: string | null;
  last_sync_error_code: string | null;
} {
  const recoveryOrSleepFailed =
    input.failedEndpoints.includes('recovery') || input.failedEndpoints.includes('sleep');
  const lastSyncedAt = recoveryOrSleepFailed ? input.previousLastSyncedAt : input.nowIso;

  if (input.truncated) {
    return {
      last_synced_at: lastSyncedAt,
      last_sync_error: input.truncatedMessage,
      last_sync_error_code: 'truncated',
    };
  }

  if (input.failedEndpoints.length > 0) {
    return {
      last_synced_at: lastSyncedAt,
      last_sync_error: input.partialSyncSummary,
      last_sync_error_code: 'partial_sync',
    };
  }

  return {
    last_synced_at: lastSyncedAt,
    last_sync_error: null,
    last_sync_error_code: null,
  };
}

const REQUEST_TIMEOUT_MS = 15_000;
const WEBHOOK_MAX_AGE_MS = 5 * 60_000;
const WEBHOOK_MAX_FUTURE_MS = 60_000;

const ALLOWED_OAUTH_ORIGINS = new Set<string>([
  'https://malex-os.vercel.app',
  'https://vitalis-hud.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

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

function normalizeOrigin(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function getWhoopConfig(origin?: string) {
  const clientId = process.env.WHOOP_CLIENT_ID;
  const clientSecret = process.env.WHOOP_CLIENT_SECRET;
  const configuredOrigin = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  const requestOrigin = normalizeOrigin(origin);

  const allowedOrigins = new Set(ALLOWED_OAUTH_ORIGINS);
  if (configuredOrigin) allowedOrigins.add(configuredOrigin);

  const resolvedOrigin =
    (requestOrigin && allowedOrigins.has(requestOrigin) ? requestOrigin : null) ||
    configuredOrigin ||
    'http://localhost:3000';

  const redirectUri = `${resolvedOrigin}/api/whoop/callback`;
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

  const trimmedTs = timestampHeader.trim();
  const numericTs = Number(trimmedTs);
  if (Number.isFinite(numericTs)) {
    const tsMs = numericTs < 1e12 ? numericTs * 1000 : numericTs;
    const ageMs = Date.now() - tsMs;
    if (ageMs > WEBHOOK_MAX_AGE_MS || ageMs < -WEBHOOK_MAX_FUTURE_MS) {
      return false;
    }
  } else {
    const parsedMs = Date.parse(trimmedTs);
    if (Number.isFinite(parsedMs)) {
      const ageMs = Date.now() - parsedMs;
      if (ageMs > WEBHOOK_MAX_AGE_MS || ageMs < -WEBHOOK_MAX_FUTURE_MS) {
        return false;
      }
    }
  }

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
  options: { startIso: string; limit: number; maxPages: number; onPage?: () => Promise<void> },
): Promise<{ records: T[]; truncated: boolean }> {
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

    if (options.onPage) {
      await options.onPage();
    }

    if (!nextToken || records.length === 0) {
      break;
    }
  }

  return { records: all, truncated: Boolean(nextToken && page >= options.maxPages) };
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

function parseExplicitOffsetMinutes(offset?: string | null): number | null {
  if (!offset) return null;
  const trimmed = offset.trim();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

export function parseTimezoneOffsetMinutes(offset?: string | null): number {
  return parseExplicitOffsetMinutes(offset) ?? 0;
}

export function toLocalDateAndHour(
  iso?: string | null,
  tzOffset?: string | null,
  fallbackTimeZone = 'America/New_York',
): { dayDate: string; hour: number; timeOfDay: TimeOfDay } {
  const baseMs = iso ? Date.parse(iso) : Date.now();
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const explicitOffset = parseExplicitOffsetMinutes(tzOffset);
  if (explicitOffset !== null) {
    const shifted = new Date(safeMs + explicitOffset * 60_000);
    const dayDate = shifted.toISOString().slice(0, 10);
    const hour = shifted.getUTCHours();
    return { dayDate, hour, timeOfDay: getTimeOfDayFromHour(hour) };
  }

  const safeZone = isValidTimeZone(fallbackTimeZone) ? fallbackTimeZone : 'America/New_York';
  const dt = new Date(safeMs);
  const dayDate = formatDateInTimeZone(dt, safeZone);
  const hour = getHourInTimeZone(dt, safeZone);
  return { dayDate, hour, timeOfDay: getTimeOfDayFromHour(hour) };
}

function dayDateForRecord(
  iso?: string | null,
  tzOffset?: string | null,
  fallbackTimeZone = 'America/New_York',
): string {
  return toLocalDateAndHour(iso, tzOffset, fallbackTimeZone).dayDate;
}

const msToMin = (ms?: number | null) =>
  typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms / 60000) : null;

export interface WhoopNapDurationInput {
  start: string;
  end?: string | null;
  score?: {
    stage_summary?: {
      total_light_sleep_time_milli?: number;
      total_slow_wave_sleep_time_milli?: number;
      total_rem_sleep_time_milli?: number;
      total_awake_time_milli?: number;
    };
  } | null;
}

export function computeNapDurationMin(nap: WhoopNapDurationInput): number | null {
  const stages = nap.score?.stage_summary;
  if (stages) {
    const light = msToMin(stages.total_light_sleep_time_milli) ?? 0;
    const deep = msToMin(stages.total_slow_wave_sleep_time_milli) ?? 0;
    const rem = msToMin(stages.total_rem_sleep_time_milli) ?? 0;
    const asleep = light + deep + rem;
    return asleep >= 1 ? asleep : null;
  }

  const startMs = Date.parse(nap.start);
  const endMs = nap.end ? Date.parse(nap.end) : NaN;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const durationMin = Math.round((endMs - startMs) / 60_000);
  const awakeMin = msToMin(nap.score?.stage_summary?.total_awake_time_milli) ?? 0;
  const asleep = durationMin - awakeMin;
  return asleep >= 1 ? asleep : null;
}

export interface WhoopWakeDayCycleInput {
  start: string;
  end?: string | null;
  timezone_offset?: string | null;
  score_state?: string | null;
  score?: { strain?: number | null } | null;
}

export interface WhoopWakeDaySleepInput {
  end?: string | null;
  timezone_offset?: string | null;
}

export interface WhoopWakeDayRecoveryInput {
  score_state?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  score?: {
    recovery_score?: number | null;
    hrv_rmssd_milli?: number | null;
  } | null;
}

/** Canonical wake-day attribution: never date a cycle by sleep onset (`cycle.start`). */
export function computeWakeDayDate(
  cycle: WhoopWakeDayCycleInput,
  linkedSleep?: WhoopWakeDaySleepInput | null,
  linkedRecovery?: WhoopWakeDayRecoveryInput | null,
  fallbackTimeZone = 'America/New_York',
): string | null {
  const tzOffset = linkedSleep?.timezone_offset || cycle.timezone_offset || null;
  const hasRecoveryScore =
    linkedRecovery?.score_state !== 'UNSCORABLE' &&
    (linkedRecovery?.score?.recovery_score != null ||
      linkedRecovery?.score?.hrv_rmssd_milli != null);

  if (linkedSleep) {
    if (!linkedSleep.end) {
      return null;
    }
    return toLocalDateAndHour(linkedSleep.end, tzOffset, fallbackTimeZone).dayDate;
  }

  if (hasRecoveryScore && linkedRecovery) {
    return toLocalDateAndHour(
      linkedRecovery.created_at ||
        linkedRecovery.updated_at ||
        cycle.end ||
        cycle.start,
      tzOffset,
      fallbackTimeZone,
    ).dayDate;
  }

  if (!cycle.end) {
    return null;
  }

  const strainVal = cycle.score?.strain ?? 0;
  if (cycle.score_state === 'UNSCORABLE' || strainVal <= 0) {
    return null;
  }
  return toLocalDateAndHour(cycle.end, tzOffset, fallbackTimeZone).dayDate;
}

type DailyInsert = Database['public']['Tables']['whoop_daily_metrics']['Insert'];
type DailyRow = Database['public']['Tables']['whoop_daily_metrics']['Row'];
type ConnRow = Database['public']['Tables']['whoop_connections']['Row'];

function finiteNumOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function finiteIntOrNull(value: unknown): number | null {
  const n = finiteNumOrNull(value);
  return n == null ? null : Math.round(n);
}

function clampedNonNegInt(value: unknown, max = 2_147_483_647): number {
  const n = finiteIntOrNull(value);
  if (n == null || n < 0) return 0;
  return Math.min(max, n);
}

function validIsoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : null;
}

function sanitizeZoneDurations(
  raw: unknown,
): Database['public']['Tables']['whoop_workouts']['Insert']['zone_durations'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = finiteNumOrNull(v);
    if (n != null && n >= 0) {
      clean[k] = Math.round(n);
    }
  }
  return clean;
}

/** Resolves a safe ISO expiration timestamp even if WHOOP omits or sends invalid expires_in. */
export function resolveWhoopTokenExpiresAt(
  expiresInSec: unknown,
  nowMs = Date.now(),
): string {
  const parsed = finiteNumOrNull(expiresInSec);
  const safeSec = parsed != null && parsed > 0 ? Math.min(parsed, 365 * 86_400) : 3600;
  return new Date(nowMs + safeSec * 1000).toISOString();
}

export function makeBaseDailyRow(userId: string, dayDate: string, existing?: DailyRow): DailyInsert {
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
    sleep_need_nap_min: existing?.sleep_need_nap_min ?? null,
    nap_count: clampedNonNegInt(existing?.nap_count, 32_767),
    nap_total_min: clampedNonNegInt(existing?.nap_total_min),
    step_count: existing?.step_count ?? null,
    respiratory_rate: existing?.respiratory_rate ?? null,
    strain: existing?.strain ?? null,
    kilojoule: existing?.kilojoule ?? null,
    avg_hr: existing?.avg_hr ?? null,
    max_hr: existing?.max_hr ?? null,
    user_calibrating: typeof existing?.user_calibrating === 'boolean' ? existing.user_calibrating : false,
    sleep_start: existing?.sleep_start ?? null,
    sleep_end: existing?.sleep_end ?? null,
    timezone_offset: existing?.timezone_offset ?? null,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Guarantees every whoop_daily_metrics upsert row respects Postgres NOT NULL,
 * smallint/integer, finite numeric, and timestamptz constraints.
 */
export function sanitizeWhoopDailyRow(row: DailyInsert): DailyInsert {
  return {
    ...row,
    cycle_start: validIsoOrNull(row.cycle_start),
    cycle_end: validIsoOrNull(row.cycle_end),
    sleep_start: validIsoOrNull(row.sleep_start),
    sleep_end: validIsoOrNull(row.sleep_end),
    recovery_score: finiteNumOrNull(row.recovery_score),
    hrv_rmssd_milli: finiteNumOrNull(row.hrv_rmssd_milli),
    resting_heart_rate: finiteNumOrNull(row.resting_heart_rate),
    spo2_percentage: finiteNumOrNull(row.spo2_percentage),
    skin_temp_celsius: finiteNumOrNull(row.skin_temp_celsius),
    sleep_performance: finiteNumOrNull(row.sleep_performance),
    sleep_consistency: finiteNumOrNull(row.sleep_consistency),
    sleep_efficiency: finiteNumOrNull(row.sleep_efficiency),
    sleep_duration_min: finiteIntOrNull(row.sleep_duration_min),
    rem_min: finiteIntOrNull(row.rem_min),
    deep_min: finiteIntOrNull(row.deep_min),
    light_min: finiteIntOrNull(row.light_min),
    awake_min: finiteIntOrNull(row.awake_min),
    sleep_debt_min: finiteIntOrNull(row.sleep_debt_min),
    sleep_cycles: finiteIntOrNull(row.sleep_cycles),
    sleep_disturbances: finiteIntOrNull(row.sleep_disturbances),
    total_in_bed_min: finiteIntOrNull(row.total_in_bed_min),
    sleep_need_baseline_min: finiteIntOrNull(row.sleep_need_baseline_min),
    sleep_need_strain_min: finiteIntOrNull(row.sleep_need_strain_min),
    sleep_need_nap_min: finiteIntOrNull(row.sleep_need_nap_min),
    nap_count: clampedNonNegInt(row.nap_count, 32_767),
    nap_total_min: clampedNonNegInt(row.nap_total_min),
    step_count: finiteIntOrNull(row.step_count),
    respiratory_rate: finiteNumOrNull(row.respiratory_rate),
    strain: finiteNumOrNull(row.strain),
    kilojoule: finiteNumOrNull(row.kilojoule),
    avg_hr: finiteIntOrNull(row.avg_hr),
    max_hr: finiteIntOrNull(row.max_hr),
    user_calibrating: typeof row.user_calibrating === 'boolean' ? row.user_calibrating : false,
    updated_at: validIsoOrNull(row.updated_at) ?? new Date().toISOString(),
  };
}

/**
 * Guarantees every whoop_workouts upsert row respects NOT NULL and type constraints.
 * Returns null if required identifiers/timestamps are malformed so a bad upstream record
 * never crashes the whole sync.
 */
export function sanitizeWhoopWorkoutRow(
  userId: string,
  w: {
    id?: string | number | null;
    start?: string | null;
    end?: string | null;
    timezone_offset?: string | null;
    sport_name?: string | null;
    sport_id?: number | null;
    score?: {
      strain?: number | null;
      average_heart_rate?: number | null;
      max_heart_rate?: number | null;
      kilojoule?: number | null;
      kilojoules?: number | null;
      percent_recorded?: number | null;
      distance_meter?: number | null;
      zone_durations?: unknown;
      zone_duration?: unknown;
    } | null;
  },
  fallbackTimeZone = 'America/New_York',
): Database['public']['Tables']['whoop_workouts']['Insert'] | null {
  const workoutId = w.id != null ? String(w.id).trim() : '';
  const startTime = validIsoOrNull(w.start);
  if (!workoutId || !startTime) return null;

  const endTime = validIsoOrNull(w.end);
  const { timeOfDay } = toLocalDateAndHour(startTime, w.timezone_offset, fallbackTimeZone);
  const startMs = Date.parse(startTime);
  const endMs = endTime ? Date.parse(endTime) : Number.NaN;
  const durationMin =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? Math.max(1, Math.round((endMs - startMs) / 60000))
      : null;

  const rawPct = finiteNumOrNull(w.score?.percent_recorded);
  const pctRecorded =
    rawPct != null
      ? rawPct > 0 && rawPct <= 1
        ? Math.round(rawPct * 10000) / 100
        : Math.round(rawPct * 100) / 100
      : null;
  const rawDistance = finiteNumOrNull(w.score?.distance_meter);
  const sportId = finiteIntOrNull(w.sport_id);

  return {
    user_id: userId,
    whoop_workout_id: workoutId,
    sport_id: sportId,
    sport_name: formatSportName(w.sport_name, sportId),
    start_time: startTime,
    end_time: endTime,
    timezone_offset: w.timezone_offset ?? null,
    time_of_day: timeOfDay,
    duration_min: durationMin,
    strain: finiteNumOrNull(w.score?.strain),
    avg_hr: finiteIntOrNull(w.score?.average_heart_rate),
    max_hr: finiteIntOrNull(w.score?.max_heart_rate),
    kilojoule: finiteNumOrNull(w.score?.kilojoule ?? w.score?.kilojoules),
    distance_meter: rawDistance != null ? Math.round(rawDistance * 100) / 100 : null,
    percent_recorded: pctRecorded,
    zone_durations: sanitizeZoneDurations(w.score?.zone_durations ?? w.score?.zone_duration),
  };
}

async function persistRefreshedTokens(
  supabase: SupabaseClient<Database>,
  userId: string,
  conn: ConnRow,
  refreshed: WhoopTokenResponse,
): Promise<ConnRow> {
  const newExpiresAt = resolveWhoopTokenExpiresAt(refreshed.expires_in);
  const plaintextRefresh = refreshed.refresh_token
    ? refreshed.refresh_token
    : conn.refresh_token
      ? decryptWhoopToken(conn.refresh_token)
      : null;
  const patch = {
    access_token: encryptWhoopToken(refreshed.access_token),
    refresh_token: plaintextRefresh ? encryptWhoopToken(plaintextRefresh) : null,
    expires_at: newExpiresAt,
    scope: refreshed.scope || conn.scope,
    updated_at: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data: updatedConn, error: tokenSaveErr } = await supabase
      .from('whoop_connections')
      .update(patch)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (!tokenSaveErr && updatedConn) {
      return {
        ...updatedConn,
        access_token: refreshed.access_token,
        refresh_token: plaintextRefresh,
      };
    }
    if (attempt === 0) {
      await delay(300);
    } else {
      throw new WhoopSyncError(
        'save_failed',
        'Could not save refreshed WHOOP session.',
        tokenSaveErr?.message,
      );
    }
  }

  throw new WhoopSyncError('save_failed', 'Could not save refreshed WHOOP session.');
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
    let accessToken: string | null = null;
    try {
      accessToken = decryptWhoopToken(conn.access_token);
    } catch {
      accessToken = null;
    }
    if (accessToken) {
      await fetch(`${WHOOP_API_BASE}/user/access`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
    }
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
): Promise<{
  syncedDays: number;
  syncedWorkouts: number;
  mode: WhoopSyncMode;
  truncated: boolean;
}> {
  const nowIso = new Date().toISOString();
  const leaseMs = mode === 'backfill' ? BACKFILL_LEASE_MS : INCREMENTAL_LEASE_MS;
  const leaseUntil = new Date(Date.now() + leaseMs).toISOString();

  // Acquire atomic server-side sync lease so overlapping tabs never race refresh tokens
  const { data: lockedConn, error: lockErr } = await supabase
    .from('whoop_connections')
    .update({
      sync_locked_until: leaseUntil,
      last_sync_attempt_at: nowIso,
      updated_at: nowIso,
    })
    .eq('user_id', userId)
    .or(`sync_locked_until.is.null,sync_locked_until.lt."${nowIso}"`)
    .select('*')
    .maybeSingle();

  if (lockErr) {
    throw new WhoopSyncError('save_failed', 'Could not start WHOOP sync.', lockErr.message);
  }

  if (!lockedConn) {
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
    // Load profile upfront so missing WHOOP offsets fall back to the owner's IANA timezone (never UTC 0)
    const { data: currentProfile } = await supabase
      .from('profiles')
      .select('display_name, timezone')
      .eq('id', userId)
      .maybeSingle();

    const fallbackTimeZone = isValidTimeZone(currentProfile?.timezone)
      ? currentProfile.timezone
      : 'America/New_York';

    if (isUsingFallbackEncryptionKey()) {
      metric('whoop.crypto.key_fallback', 1);
    }

    const accessDetailed = decryptWhoopTokenDetailed(conn.access_token);
    const refreshDetailed = conn.refresh_token
      ? decryptWhoopTokenDetailed(conn.refresh_token)
      : null;
    const needsTokenEncryptionUpgrade =
      accessDetailed.needsReencrypt || Boolean(refreshDetailed?.needsReencrypt);

    conn = {
      ...conn,
      access_token: accessDetailed.plaintext,
      refresh_token: refreshDetailed?.plaintext ?? null,
    };

    let accessToken = conn.access_token;
    let refreshedInThisSync = false;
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
      conn = await persistRefreshedTokens(supabase, userId, conn, refreshed);
      accessToken = conn.access_token;
      refreshedInThisSync = true;
    }

    let daysBack = 5;
    let limit = 15;
    let maxPages = 3;
    if (mode === 'backfill') {
      daysBack = 92;
      limit = 25;
      maxPages = 20;
    } else if (conn.last_synced_at) {
      const daysSince = Math.ceil((Date.now() - Date.parse(conn.last_synced_at)) / 86_400_000);
      daysBack = Math.min(92, Math.max(5, daysSince + 2));
      limit = daysBack > 20 ? 25 : 15;
      maxPages = Math.min(20, Math.max(3, Math.ceil(daysBack / 6)));
    }

    const startIso = new Date(Date.now() - daysBack * 86_400_000).toISOString();

    let pagesFetched = 0;
    let lastLeaseHeartbeatAt = Date.now();
    let heartbeatChain = Promise.resolve();
    const onPage = () => {
      heartbeatChain = heartbeatChain
        .then(async () => {
          pagesFetched += 1;
          if (pagesFetched % 2 !== 0) return;
          const now = Date.now();
          if (now - lastLeaseHeartbeatAt < SYNC_HEARTBEAT_MIN_MS) return;
          lastLeaseHeartbeatAt = now;
          await supabase
            .from('whoop_connections')
            .update({
              sync_locked_until: new Date(Date.now() + leaseMs).toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('user_id', userId);
        })
        .catch(() => undefined);
      return heartbeatChain;
    };

    const fetchBatch = async (token: string) => {
      const [settled, profileRes, bodyRes] = await Promise.all([
        Promise.allSettled([
          whoopGetPaginated<WhoopCycleRecord>(token, '/cycle', { startIso, limit, maxPages, onPage }),
          whoopGetPaginated<WhoopRecoveryRecord>(token, '/recovery', {
            startIso,
            limit,
            maxPages,
            onPage,
          }),
          whoopGetPaginated<WhoopSleepRecord>(token, '/activity/sleep', {
            startIso,
            limit,
            maxPages,
            onPage,
          }),
          whoopGetPaginated<WhoopWorkoutRecord>(token, '/activity/workout', {
            startIso,
            limit,
            maxPages,
            onPage,
          }),
        ]),
        whoopGet<WhoopProfileBasic>(token, '/user/profile/basic').catch(() => null),
        whoopGet<WhoopBodyMeasurement>(token, '/user/measurement/body').catch(() => null),
      ]);

      const emptyCycles = { records: [] as WhoopCycleRecord[], truncated: false };
      const emptyRecoveries = { records: [] as WhoopRecoveryRecord[], truncated: false };
      const emptySleeps = { records: [] as WhoopSleepRecord[], truncated: false };
      const emptyWorkouts = { records: [] as WhoopWorkoutRecord[], truncated: false };
      const failedEndpoints: Array<'cycle' | 'recovery' | 'sleep' | 'workout'> = [];
      const rejectedReasons: unknown[] = [];

      const takePage = <T,>(
        result: PromiseSettledResult<{ records: T[]; truncated: boolean }>,
        endpoint: 'cycle' | 'recovery' | 'sleep' | 'workout',
        empty: { records: T[]; truncated: boolean },
      ): { records: T[]; truncated: boolean } => {
        if (result.status === 'fulfilled') {
          return result.value;
        }
        const reason: unknown = result.reason;
        if (
          reason instanceof WhoopSyncError &&
          (reason.code === 'reconnect_required' || reason.code === 'rate_limited')
        ) {
          throw reason;
        }
        failedEndpoints.push(endpoint);
        rejectedReasons.push(reason);
        return empty;
      };

      const cyclesPage = takePage(settled[0], 'cycle', emptyCycles);
      const recoveriesPage = takePage(settled[1], 'recovery', emptyRecoveries);
      const sleepsPage = takePage(settled[2], 'sleep', emptySleeps);
      const workoutsPage = takePage(settled[3], 'workout', emptyWorkouts);

      if (failedEndpoints.length === 4) {
        const reason = rejectedReasons[0];
        if (reason instanceof Error) {
          throw reason;
        }
        throw new WhoopSyncError(
          'unknown',
          'WHOOP sync could not complete.',
          'All WHOOP endpoints failed.',
        );
      }

      for (const endpoint of failedEndpoints) {
        metric('whoop.sync.partial_failure', 1, { endpoint });
      }

      return {
        cyclesPage,
        recoveriesPage,
        sleepsPage,
        workoutsPage,
        profileRes,
        bodyRes,
        failedEndpoints,
      };
    };

    let batchResult: Awaited<ReturnType<typeof fetchBatch>>;
    try {
      batchResult = await fetchBatch(accessToken);
    } catch (err) {
      if (
        err instanceof WhoopSyncError &&
        err.code === 'reconnect_required' &&
        !refreshedInThisSync &&
        conn.refresh_token
      ) {
        const refreshed = await refreshWhoopToken(conn.refresh_token);
        conn = await persistRefreshedTokens(supabase, userId, conn, refreshed);
        accessToken = conn.access_token;
        refreshedInThisSync = true;
        batchResult = await fetchBatch(accessToken);
      } else {
        throw err;
      }
    }

    const {
      cyclesPage,
      recoveriesPage,
      sleepsPage,
      workoutsPage,
      profileRes,
      bodyRes,
      failedEndpoints,
    } = batchResult;
    const cyclesRaw = cyclesPage.records;
    const recoveriesRaw = recoveriesPage.records;
    const sleepsRaw = sleepsPage.records;
    const workouts = workoutsPage.records;
    const sleepEndpointFailed = failedEndpoints.includes('sleep');
    const partialSyncSummary =
      failedEndpoints.length > 0
        ? `Partial sync: ${failedEndpoints.join(', ')} unavailable`.slice(0, 160)
        : null;

    const truncatedEndpoints: string[] = [];
    if (cyclesPage.truncated) truncatedEndpoints.push('cycle');
    if (recoveriesPage.truncated) truncatedEndpoints.push('recovery');
    if (sleepsPage.truncated) truncatedEndpoints.push('sleep');
    if (workoutsPage.truncated) truncatedEndpoints.push('workout');
    const anyTruncated = truncatedEndpoints.length > 0;
    for (const endpoint of truncatedEndpoints) {
      metric('whoop.sync.truncated', 1, { endpoint, mode });
    }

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
    const naps = sortAsc(sleepsRaw.filter((s) => s.nap === true && Boolean(s.end)));

    // Link main sleeps & recoveries to cycles deterministically
    const sleepById = new Map<string, WhoopSleepRecord>();
    const sleepByCycleId = new Map<string, WhoopSleepRecord>();
    const recoveryByCycleId = new Map<string, WhoopRecoveryRecord>();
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
      recoveryByCycleId.set(cKey, r);
      if (r.sleep_id && sleepById.has(String(r.sleep_id))) {
        const matched = sleepById.get(String(r.sleep_id))!;
        sleepByCycleId.set(cKey, matched);
        if (matched.timezone_offset) tzByCycleId.set(cKey, matched.timezone_offset);
      }
    }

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

    // Load existing stored daily rows so merges never blank columns; abort if read fails
    const { data: existingRows, error: existingErr } = await supabase
      .from('whoop_daily_metrics')
      .select('*')
      .eq('user_id', userId)
      .gte('day_date', existingWhoopRowsCutoffDate(new Date(), fallbackTimeZone, daysBack));

    if (existingErr) {
      throw new WhoopSyncError(
        'save_failed',
        'Could not load existing WHOOP history before syncing.',
        existingErr.message,
      );
    }

    const existingByDate = new Map<string, DailyRow>();
    const existingByCycleId = new Map<string, DailyRow>();
    for (const row of existingRows ?? []) {
      existingByDate.set(row.day_date, row);
      if (row.cycle_id) existingByCycleId.set(row.cycle_id, row);
    }

    const cycleDayMap = new Map<string, string>();
    const dayMap = new Map<string, DailyInsert>();
    const staleRowCandidates = new Map<string, { id: string; oldDayDate: string }>();

    const ensureDay = (dayDate: string, cycleId?: string): DailyInsert => {
      let row = dayMap.get(dayDate);
      if (!row) {
        const existing =
          existingByDate.get(dayDate) ?? (cycleId ? existingByCycleId.get(cycleId) : undefined);
        row = makeBaseDailyRow(userId, dayDate, existing);
        dayMap.set(dayDate, row);
      }
      return row;
    };

    // Canonical wake-day attribution: NEVER date a cycle by sleep onset (cycle.start)!
    for (const c of cycles) {
      const cKey = String(c.id);
      const linkedSleep = sleepByCycleId.get(cKey);
      const linkedRecovery = recoveryByCycleId.get(cKey);
      const dayDate = computeWakeDayDate(c, linkedSleep, linkedRecovery, fallbackTimeZone);

      if (!dayDate) continue;
      cycleDayMap.set(cKey, dayDate);

      const prevRow = existingByCycleId.get(cKey);
      if (prevRow && prevRow.cycle_id === cKey && prevRow.day_date !== dayDate) {
        staleRowCandidates.set(prevRow.id, { id: prevRow.id, oldDayDate: prevRow.day_date });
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
      const linkedSleep =
        (r.sleep_id ? sleepById.get(String(r.sleep_id)) : undefined) ?? sleepByCycleId.get(cKey);
      const hasAnyScore =
        r.score_state === 'UNSCORABLE' ||
        r.score?.recovery_score != null ||
        r.score?.hrv_rmssd_milli != null;

      let dayDate: string | undefined = cycleDayMap.get(cKey);
      if (!dayDate && linkedSleep?.end) {
        dayDate = toLocalDateAndHour(
          linkedSleep.end,
          linkedSleep.timezone_offset || tzByCycleId.get(cKey),
          fallbackTimeZone,
        ).dayDate;
      } else if (!dayDate && hasAnyScore) {
        dayDate = toLocalDateAndHour(
          r.created_at || r.updated_at,
          tzByCycleId.get(cKey),
          fallbackTimeZone,
        ).dayDate;
      }

      if (!dayDate) continue;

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
      if (!s.end) continue;
      const matchedCycleKey =
        s.cycle_id != null
          ? String(s.cycle_id)
          : Array.from(sleepByCycleId.entries()).find(([, sl]) => String(sl.id) === String(s.id))?.[0];

      const dayDate =
        (matchedCycleKey ? cycleDayMap.get(matchedCycleKey) : undefined) ||
        toLocalDateAndHour(s.end, s.timezone_offset, fallbackTimeZone).dayDate;

      const row = ensureDay(dayDate, matchedCycleKey);
      row.sleep_id = String(s.id);
      row.sleep_start = s.start;
      row.sleep_end = s.end;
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
          if (
            typeof needed.need_from_recent_nap_milli === 'number' &&
            Number.isFinite(needed.need_from_recent_nap_milli)
          ) {
            row.sleep_need_nap_min = Math.round(needed.need_from_recent_nap_milli / 60_000);
          }
        }
      }
    }

    const napCountByDay = new Map<string, number>();
    const napTotalMinByDay = new Map<string, number>();
    for (const nap of naps) {
      const asleepMin = computeNapDurationMin(nap);
      if (asleepMin == null) continue;
      const dayDate = dayDateForRecord(nap.end || nap.start, nap.timezone_offset, fallbackTimeZone);
      napCountByDay.set(dayDate, (napCountByDay.get(dayDate) ?? 0) + 1);
      napTotalMinByDay.set(dayDate, (napTotalMinByDay.get(dayDate) ?? 0) + asleepMin);
      ensureDay(dayDate);
    }

    // Overwrite nap totals only for days covered by this sync window so partial
    // syncs never wipe older nap history that was not re-fetched.
    // Skip entirely when the sleep endpoint failed so a partial sync cannot zero naps.
    if (!sleepEndpointFailed) {
      const napOverwriteFromDay = new Date(Date.now() - (daysBack + 1) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      for (const [dayDate, row] of dayMap) {
        if (dayDate >= napOverwriteFromDay || napCountByDay.has(dayDate)) {
          row.nap_count = napCountByDay.get(dayDate) ?? 0;
          row.nap_total_min = napTotalMinByDay.get(dayDate) ?? 0;
        }
      }
    }

    // Delete stale rows only when that old date is NOT claimed by a valid cycle in dayMap
    const safeStaleIds = Array.from(staleRowCandidates.values())
      .filter((item) => !dayMap.has(item.oldDayDate))
      .map((item) => item.id);

    if (safeStaleIds.length > 0) {
      const { error: staleDelErr } = await supabase
        .from('whoop_daily_metrics')
        .delete()
        .eq('user_id', userId)
        .in('id', safeStaleIds);
      if (staleDelErr) {
        throw new WhoopSyncError(
          'save_failed',
          'Could not clean up stale WHOOP daily rows.',
          staleDelErr.message,
        );
      }
    }

    const dailyRows = Array.from(dayMap.values()).map(sanitizeWhoopDailyRow);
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

    // Clean up any leftover pre-activation stub rows (no sleep, no recovery, zero/null strain)
    await supabase
      .from('whoop_daily_metrics')
      .delete()
      .eq('user_id', userId)
      .is('sleep_id', null)
      .is('recovery_score', null)
      .is('sleep_duration_min', null)
      .eq('nap_count', 0)
      .or('strain.is.null,strain.lte.0');

    const workoutRows: Database['public']['Tables']['whoop_workouts']['Insert'][] = workouts
      .map((w) => sanitizeWhoopWorkoutRow(userId, w, fallbackTimeZone))
      .filter((row): row is Database['public']['Tables']['whoop_workouts']['Insert'] => row !== null);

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

    // Update profile body measurements safely; trim any lingering whitespace in display_name
    const profilePatch: Database['public']['Tables']['profiles']['Update'] = {
      updated_at: new Date().toISOString(),
    };

    const rawExistingName = currentProfile?.display_name ?? '';
    const existingName = rawExistingName.trim();
    const whoopFirst = profileRes?.first_name?.trim() || '';
    if (whoopFirst && (!existingName || existingName === 'Commander')) {
      profilePatch.display_name = whoopFirst.slice(0, 60);
    } else if (existingName && rawExistingName !== existingName) {
      profilePatch.display_name = existingName.slice(0, 60);
    }

    if (bodyRes?.weight_kilogram && bodyRes.weight_kilogram > 20 && bodyRes.weight_kilogram < 300) {
      const roundedWeightLb = Math.round(bodyRes.weight_kilogram * 2.20462 * 10) / 10;
      if (roundedWeightLb >= 50 && roundedWeightLb <= 600) profilePatch.weight_lb = roundedWeightLb;
      if (roundedWeightLb > 40 && roundedWeightLb < 700) {
        await supabase.from('body_metrics').upsert(
          {
            user_id: userId,
            day_date: formatDateInTimeZone(new Date(), fallbackTimeZone),
            weight_lb: roundedWeightLb,
            source: 'whoop',
          },
          { onConflict: 'user_id,day_date', ignoreDuplicates: true },
        );
      }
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
    const persistence = resolveWhoopSyncPersistence({
      previousLastSyncedAt: conn.last_synced_at,
      nowIso: doneIso,
      failedEndpoints,
      truncated: anyTruncated,
      truncatedMessage:
        'WHOOP returned more records than one sync window. Run Backfill 90 Days in Settings.',
      partialSyncSummary,
    });
    const successPatch: Database['public']['Tables']['whoop_connections']['Update'] = {
      whoop_user_id: profileRes?.user_id ? String(profileRes.user_id) : conn.whoop_user_id,
      last_synced_at: persistence.last_synced_at,
      last_sync_error: persistence.last_sync_error,
      last_sync_error_code: persistence.last_sync_error_code,
      sync_locked_until: null,
      updated_at: doneIso,
    };

    if (needsTokenEncryptionUpgrade && !refreshedInThisSync) {
      successPatch.access_token = encryptWhoopToken(accessToken);
      if (conn.refresh_token) {
        successPatch.refresh_token = encryptWhoopToken(conn.refresh_token);
      }
    }

    const { error: successErr } = await supabase
      .from('whoop_connections')
      .update(successPatch)
      .eq('user_id', userId);
    if (successErr) {
      console.error('WHOOP sync success patch failed:', successErr.message);
      await supabase
        .from('whoop_connections')
        .update({
          sync_locked_until: null,
          last_sync_error: 'Could not save WHOOP sync status.',
          last_sync_error_code: 'save_failed',
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId);
      throw new WhoopSyncError(
        'save_failed',
        'Could not save WHOOP sync status.',
        successErr.message,
      );
    }

    return {
      syncedDays: dailyRows.length,
      syncedWorkouts: workoutRows.length,
      mode,
      truncated: anyTruncated,
    };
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

const RECONCILE_ATTEMPT_LIMIT = 5;
const DEFAULT_RECONCILE_LIMIT = 20;
const LAST_ERROR_MAX_CHARS = 400;

function truncateWebhookError(message: string): string {
  return message.slice(0, LAST_ERROR_MAX_CHARS);
}

export async function reconcileUnsyncedWhoopWebhooks(
  admin: SupabaseClient<Database>,
  options?: { userId?: string; limit?: number },
): Promise<{ processedUsers: number; syncedEvents: number; failedEvents: number }> {
  const limit = Math.min(100, Math.max(1, options?.limit ?? DEFAULT_RECONCILE_LIMIT));
  const { data: events, error } = await admin
    .from('whoop_webhook_events')
    .select('event_key, whoop_user_id, attempts')
    .eq('synced', false)
    .lt('attempts', RECONCILE_ATTEMPT_LIMIT)
    .order('received_at', { ascending: true })
    .limit(limit);

  if (error || !events || events.length === 0) {
    return { processedUsers: 0, syncedEvents: 0, failedEvents: 0 };
  }

  const grouped = new Map<string, Array<{ event_key: string; attempts: number }>>();
  const orphanKeys: Array<{ event_key: string; attempts: number }> = [];

  for (const event of events) {
    if (!event.whoop_user_id) {
      orphanKeys.push({ event_key: event.event_key, attempts: event.attempts });
      continue;
    }
    const list = grouped.get(event.whoop_user_id) ?? [];
    list.push({ event_key: event.event_key, attempts: event.attempts });
    grouped.set(event.whoop_user_id, list);
  }

  const markFailed = async (
    rows: Array<{ event_key: string; attempts: number }>,
    lastError: string,
  ) => {
    const nowIso = new Date().toISOString();
    for (const row of rows) {
      await admin
        .from('whoop_webhook_events')
        .update({
          attempts: row.attempts + 1,
          processed_at: nowIso,
          last_error: truncateWebhookError(lastError),
        })
        .eq('event_key', row.event_key)
        .eq('synced', false);
    }
  };

  let processedUsers = 0;
  let syncedEvents = 0;
  let failedEvents = 0;

  if (orphanKeys.length > 0) {
    await markFailed(orphanKeys, 'missing_whoop_user_id');
    failedEvents += orphanKeys.length;
  }

  for (const [whoopUserId, pending] of grouped) {
    let connQuery = admin
      .from('whoop_connections')
      .select('user_id, whoop_user_id')
      .eq('whoop_user_id', whoopUserId);
    if (options?.userId) {
      connQuery = connQuery.eq('user_id', options.userId);
    }
    const { data: conn } = await connQuery.maybeSingle();

    if (!conn) {
      if (options?.userId) {
        const { data: otherConn } = await admin
          .from('whoop_connections')
          .select('user_id')
          .eq('whoop_user_id', whoopUserId)
          .maybeSingle();
        if (otherConn && otherConn.user_id !== options.userId) {
          continue;
        }
      }
      await markFailed(pending, 'no_whoop_connection');
      failedEvents += pending.length;
      continue;
    }

    processedUsers += 1;
    const nowIso = new Date().toISOString();

    try {
      await syncWhoopDataForUser(admin, conn.user_id, 'incremental');
      const userEventKeys = pending.map((row) => row.event_key);
      const { data: marked } = await admin
        .from('whoop_webhook_events')
        .update({
          synced: true,
          synced_at: nowIso,
          processed_at: nowIso,
          last_error: null,
        })
        .in('event_key', userEventKeys)
        .eq('synced', false)
        .select('event_key');
      syncedEvents += marked?.length ?? pending.length;
    } catch (err) {
      if (err instanceof WhoopSyncError && err.code === 'sync_in_progress') {
        await admin
          .from('whoop_webhook_events')
          .update({ processed_at: nowIso })
          .eq('whoop_user_id', whoopUserId)
          .eq('synced', false)
          .lt('attempts', RECONCILE_ATTEMPT_LIMIT);
        continue;
      }

      const lastError =
        err instanceof WhoopSyncError
          ? `${err.code}: ${err.technicalDetail || err.message}`
          : err instanceof Error
            ? err.message
            : 'unknown';
      await markFailed(pending, lastError);
      failedEvents += pending.length;
    }
  }

  return { processedUsers, syncedEvents, failedEvents };
}
