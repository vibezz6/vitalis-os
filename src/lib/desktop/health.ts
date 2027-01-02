import type { SupabaseClient } from '@supabase/supabase-js';
import { ACTIVE_PRESENCE_MS } from '@/lib/desktop/status';
import {
  fetchMalexMathBridgeSummary,
  type MalexMathSummary,
} from '@/lib/integrations/malex-math';
import { toNum } from '@/lib/math';
import { createAdminClient } from '@/lib/supabase/admin';
import { getWhoopConfig } from '@/lib/whoop/client';
import { getWhoopEncryptionKeyMode, type WhoopEncryptionKeyMode } from '@/lib/whoop/crypto';
import type { Database } from '@/types/database';

export type MalexMathBridgeStatus = 'connected' | 'unmatched' | 'unconfigured';

export interface DesktopHealthPayload {
  ok: true;
  checkedAt: string;
  authMode: 'session' | 'desktop';
  desktop: {
    connected: boolean;
    activeDeviceCount: number;
    deviceId: string | null;
    label: string | null;
    appVersion: string | null;
    trackingPaused: boolean;
    presence: 'active' | 'idle' | 'unpaired';
    lastSeenAt: string | null;
    lockInTelemetryAllowedWhenPaused: true;
  };
  whoop: {
    connected: boolean;
    whoopUserId: string | null;
    oauthConfigured: boolean;
    encryptionKeyMode: WhoopEncryptionKeyMode;
    lastSyncedAt: string | null;
    lastSyncAttemptAt: string | null;
    lastWebhookAt: string | null;
    lastReconcileAt: string | null;
    unsyncedWebhookCount: number | null;
    lastSyncErrorCode: string | null;
    lastSyncError: string | null;
  };
  malexMath: {
    status: MalexMathBridgeStatus;
    configured: boolean;
    connected: boolean;
    reason: string | null;
    hasStudyData: boolean;
    dataNote: string | null;
    masteredNodes: number;
    dueReviewsCount: number;
    streakDays: number;
    accuracy7dPct: number | null;
    lastStudiedAt: string | null;
  };
  origin: {
    requestOrigin: string | null;
    configuredAppUrl: string | null;
    configuredOrigin: string | null;
    drifted: boolean;
    whoopRedirectUri: string;
  };
}

function normalizeOriginUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function resolveRequestOrigin(request: Request): string | null {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : 'https';
    const candidate = normalizeOriginUrl(`${proto}://${forwardedHost}`);
    if (candidate) return candidate;
  }
  return normalizeOriginUrl(request.url);
}

export function evaluateOriginDrift(requestOrigin: string | null, configuredAppUrl?: string | null) {
  const trimmedConfigured = configuredAppUrl?.trim() || null;
  const configuredOrigin = normalizeOriginUrl(trimmedConfigured);
  const drifted = Boolean(configuredOrigin && requestOrigin && configuredOrigin !== requestOrigin);
  const { redirectUri } = getWhoopConfig(requestOrigin ?? undefined);
  return {
    requestOrigin,
    configuredAppUrl: trimmedConfigured,
    configuredOrigin,
    drifted,
    whoopRedirectUri: redirectUri,
  };
}

export function classifyMalexMathHealth(summary: MalexMathSummary): DesktopHealthPayload['malexMath'] {
  const status: MalexMathBridgeStatus = !summary.configured
    ? 'unconfigured'
    : summary.connected
      ? 'connected'
      : 'unmatched';
  const hasStudyData =
    summary.masteredNodes > 0 ||
    summary.learningNodes > 0 ||
    summary.dueReviewsCount > 0 ||
    summary.recentEvents.length > 0 ||
    summary.completedLabMissions > 0;

  let dataNote: string | null = null;
  if (status === 'connected' && !hasStudyData) {
    dataNote =
      'Matched Malex Math account, but Discrete Math tables (dm_node_mastery, dm_study_events, dm_lab_missions) have 0 rows for this user yet.';
  } else if (status === 'unmatched') {
    dataNote =
      summary.reason === 'user_not_found'
        ? 'Malex Math credentials are set, but no matching email/user ID was found.'
        : `Malex Math bridge unreachable (${summary.reason ?? 'unknown'}).`;
  }

  return {
    status,
    configured: summary.configured,
    connected: summary.connected,
    reason: summary.reason ?? null,
    hasStudyData,
    dataNote,
    masteredNodes: summary.masteredNodes,
    dueReviewsCount: summary.dueReviewsCount,
    streakDays: summary.streakDays,
    accuracy7dPct: summary.accuracy7dPct,
    lastStudiedAt: summary.lastStudiedAt,
  };
}

function newestTimestamp(values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const raw of values) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms) || ms <= bestMs) continue;
    bestMs = ms;
    best = raw;
  }
  return best;
}

export async function buildDesktopHealthPayload(input: {
  supabase: SupabaseClient<Database>;
  user: { id: string; email: string };
  authMode: 'session' | 'desktop';
  activeDeviceId: string | null;
  requestOrigin: string | null;
  nowMs?: number;
  adminClient?: SupabaseClient<Database> | null;
  fetchMalexMath?: (opts: {
    ownerEmail?: string | null;
    recoveryScore?: number | null;
    timeoutMs?: number;
  }) => Promise<MalexMathSummary>;
}): Promise<DesktopHealthPayload> {
  const nowMs = input.nowMs ?? Date.now();
  const admin = input.adminClient !== undefined ? input.adminClient : createAdminClient();
  const fetchMath = input.fetchMalexMath ?? fetchMalexMathBridgeSummary;

  const [devicesRes, connRes, latestWhoopRes] = await Promise.all([
    input.supabase
      .from('desktop_devices')
      .select('id, label, app_version, tracking_paused, last_seen_at, revoked_at, created_at')
      .eq('user_id', input.user.id)
      .order('created_at', { ascending: false })
      .limit(20),
    input.supabase
      .from('whoop_connections')
      .select(
        'whoop_user_id, last_synced_at, last_sync_attempt_at, last_webhook_at, last_sync_error, last_sync_error_code',
      )
      .eq('user_id', input.user.id)
      .maybeSingle(),
    input.supabase
      .from('whoop_daily_metrics')
      .select('recovery_score')
      .eq('user_id', input.user.id)
      .not('recovery_score', 'is', null)
      .order('day_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (devicesRes.error) {
    throw new Error(`Desktop device lookup failed: ${devicesRes.error.message}`);
  }
  if (connRes.error) {
    throw new Error(`WHOOP connection lookup failed: ${connRes.error.message}`);
  }

  const conn = connRes.data;
  const recoveryScore = toNum(latestWhoopRes.data?.recovery_score);

  const [mathSummary, reconcileMeta] = await Promise.all([
    fetchMath({
      ownerEmail: input.user.email,
      recoveryScore,
      timeoutMs: 4_000,
    }),
    (async (): Promise<{ lastReconcileAt: string | null; unsyncedCount: number | null }> => {
      if (!admin) {
        return {
          lastReconcileAt: newestTimestamp([conn?.last_synced_at, conn?.last_webhook_at]),
          unsyncedCount: null,
        };
      }
      const whoopUserId = conn?.whoop_user_id;
      const latestQuery = admin
        .from('whoop_webhook_events')
        .select('processed_at, synced_at')
        .order('processed_at', { ascending: false, nullsFirst: false })
        .limit(1);
      const unsyncedQuery = admin
        .from('whoop_webhook_events')
        .select('event_key', { count: 'exact', head: true })
        .eq('synced', false);

      const [latestEv, unsyncedEv] = await Promise.all([
        whoopUserId ? latestQuery.eq('whoop_user_id', whoopUserId).maybeSingle() : latestQuery.maybeSingle(),
        whoopUserId ? unsyncedQuery.eq('whoop_user_id', whoopUserId) : unsyncedQuery,
      ]);

      return {
        lastReconcileAt: newestTimestamp([
          latestEv.data?.processed_at,
          latestEv.data?.synced_at,
          conn?.last_synced_at,
        ]),
        unsyncedCount: unsyncedEv.error ? null : (unsyncedEv.count ?? 0),
      };
    })(),
  ]);

  const activeDevices = (devicesRes.data ?? []).filter((device) => device.revoked_at == null);
  const selectedDevice =
    (input.activeDeviceId
      ? activeDevices.find((device) => device.id === input.activeDeviceId)
      : null) ??
    [...activeDevices].sort((a, b) => {
      const aSeen = a.last_seen_at ? Date.parse(a.last_seen_at) : 0;
      const bSeen = b.last_seen_at ? Date.parse(b.last_seen_at) : 0;
      return bSeen - aSeen;
    })[0] ??
    null;

  const lastSeenAt = selectedDevice?.last_seen_at ?? null;
  const lastSeenMs = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  const presence: DesktopHealthPayload['desktop']['presence'] =
    activeDevices.length === 0
      ? 'unpaired'
      : Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= ACTIVE_PRESENCE_MS
        ? 'active'
        : 'idle';

  const whoopConfig = getWhoopConfig(input.requestOrigin ?? undefined);
  const origin = evaluateOriginDrift(input.requestOrigin, process.env.NEXT_PUBLIC_APP_URL);

  return {
    ok: true,
    checkedAt: new Date(nowMs).toISOString(),
    authMode: input.authMode,
    desktop: {
      connected: activeDevices.length > 0,
      activeDeviceCount: activeDevices.length,
      deviceId: selectedDevice?.id ?? input.activeDeviceId,
      label: selectedDevice?.label ?? null,
      appVersion: selectedDevice?.app_version ?? null,
      trackingPaused: selectedDevice?.tracking_paused ?? false,
      presence,
      lastSeenAt,
      lockInTelemetryAllowedWhenPaused: true,
    },
    whoop: {
      connected: Boolean(conn),
      whoopUserId: conn?.whoop_user_id ?? null,
      oauthConfigured: whoopConfig.configured,
      encryptionKeyMode: getWhoopEncryptionKeyMode(),
      lastSyncedAt: conn?.last_synced_at ?? null,
      lastSyncAttemptAt: conn?.last_sync_attempt_at ?? null,
      lastWebhookAt: conn?.last_webhook_at ?? null,
      lastReconcileAt: reconcileMeta.lastReconcileAt,
      unsyncedWebhookCount: reconcileMeta.unsyncedCount,
      lastSyncErrorCode: conn?.last_sync_error_code ?? null,
      lastSyncError: conn?.last_sync_error ?? null,
    },
    malexMath: classifyMalexMathHealth(mathSummary),
    origin,
  };
}
