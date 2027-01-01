import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

const BEARER_HEADER_RE = /^Bearer [A-Za-z0-9._-]{20,8192}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEVICE_REQUIRED_ERROR = 'Device required or revoked.';
export const DESKTOP_LAST_SEEN_MIN_INTERVAL_MS = 90_000;

export function shouldWriteDesktopLastSeen(input: {
  lastSeenAt: string | null | undefined;
  storedAppVersion: string | null | undefined;
  incomingAppVersion: string | null | undefined;
  nowMs?: number;
  minIntervalMs?: number;
}): boolean {
  const incoming = input.incomingAppVersion?.trim().slice(0, 32) ?? '';
  const stored = input.storedAppVersion?.trim() ?? '';
  if (incoming.length >= 1 && incoming !== stored) return true;
  if (!input.lastSeenAt) return true;
  const lastSeenMs = Date.parse(input.lastSeenAt);
  if (!Number.isFinite(lastSeenMs)) return true;
  const nowMs = input.nowMs ?? Date.now();
  const minIntervalMs = input.minIntervalMs ?? DESKTOP_LAST_SEEN_MIN_INTERVAL_MS;
  return nowMs - lastSeenMs >= minIntervalMs;
}

export type DesktopAuthUser = {
  id: string;
  email: string;
};

export type DesktopAuthSuccess = {
  supabase: SupabaseClient<Database>;
  user: DesktopAuthUser;
  mode: 'session' | 'desktop';
  deviceId: string | null;
  trackingPaused: boolean;
};

export type DesktopOwner = DesktopAuthSuccess;

export type DesktopAuthFailure = {
  user: null;
  status: 400 | 401 | 403;
  error: string;
};

export type DesktopAuthResult = DesktopAuthSuccess | DesktopAuthFailure;

export function isDesktopBearerAuthHeader(header: string | null): boolean {
  return typeof header === 'string' && BEARER_HEADER_RE.test(header);
}

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_RE.test(value));
}

function supabaseEnv(): { url: string; key: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  }
  return { url, key };
}

export function createBearerSupabaseClient(accessToken: string): SupabaseClient<Database> {
  const { url, key } = supabaseEnv();
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export function createAnonSupabaseClient(): SupabaseClient<Database> {
  const { url, key } = supabaseEnv();
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function parseBearerJwt(header: string | null): string | null {
  if (!isDesktopBearerAuthHeader(header) || !header) return null;
  return header.slice('Bearer '.length);
}

function deviceRequiredFailure(): DesktopAuthFailure {
  return { user: null, status: 401, error: DEVICE_REQUIRED_ERROR };
}

async function touchDesktopDevice(
  supabase: SupabaseClient<Database>,
  userId: string,
  deviceId: string,
  appVersionHeader: string | null,
  lastSeenAt: string | null,
  storedAppVersion: string | null,
): Promise<void> {
  if (
    !shouldWriteDesktopLastSeen({
      lastSeenAt,
      storedAppVersion,
      incomingAppVersion: appVersionHeader,
    })
  ) {
    return;
  }

  const patch: {
    last_seen_at: string;
    updated_at: string;
    app_version?: string;
  } = {
    last_seen_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const trimmedVersion = appVersionHeader?.trim().slice(0, 32) ?? '';
  if (trimmedVersion.length >= 1) {
    patch.app_version = trimmedVersion;
  }

  try {
    await supabase.from('desktop_devices').update(patch).eq('id', deviceId).eq('user_id', userId);
  } catch {
    // Best-effort presence ping; never fail the request on last_seen updates.
  }
}

export async function getDesktopOrSessionOwner(request: Request): Promise<DesktopAuthResult> {
  const { getAuthenticatedOwner, isAllowedOwnerEmail } = await import('@/lib/supabase/auth');
  const sessionAuth = await getAuthenticatedOwner();
  if (sessionAuth.user) {
    return {
      supabase: sessionAuth.supabase,
      user: { id: sessionAuth.user.id, email: sessionAuth.user.email ?? '' },
      mode: 'session',
      deviceId: null,
      trackingPaused: false,
    };
  }

  const jwt = parseBearerJwt(request.headers.get('authorization'));
  if (!jwt) {
    return { user: null, status: 401, error: 'Unauthorized' };
  }

  let client: SupabaseClient<Database>;
  try {
    client = createBearerSupabaseClient(jwt);
  } catch {
    return { user: null, status: 401, error: 'Unauthorized' };
  }

  const {
    data: { user },
    error,
  } = await client.auth.getUser(jwt);

  if (error || !user) {
    return { user: null, status: 401, error: 'Unauthorized' };
  }

  if (!isAllowedOwnerEmail(user.email)) {
    return { user: null, status: 403, error: 'Forbidden' };
  }

  const deviceHeader = request.headers.get('x-malex-device-id');
  const candidate = deviceHeader?.trim() ?? '';
  if (!candidate || !isUuid(candidate)) {
    return deviceRequiredFailure();
  }

  const { data: device, error: deviceError } = await client
    .from('desktop_devices')
    .select('id, label, tracking_paused, revoked_at, last_seen_at, app_version')
    .eq('id', candidate)
    .eq('user_id', user.id)
    .maybeSingle();

  if (deviceError || !device || device.revoked_at !== null) {
    return deviceRequiredFailure();
  }

  await touchDesktopDevice(
    client,
    user.id,
    device.id,
    request.headers.get('x-malex-desktop-version'),
    device.last_seen_at,
    device.app_version,
  );

  return {
    supabase: client,
    user: { id: user.id, email: user.email ?? '' },
    mode: 'desktop',
    deviceId: device.id,
    trackingPaused: device.tracking_paused === true,
  };
}
