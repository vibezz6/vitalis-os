import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { isAllowedOwnerEmail } from '@/lib/supabase/auth';
import {
  createAnonSupabaseClient,
  createBearerSupabaseClient,
} from '@/lib/supabase/desktop-auth';
import { DesktopRefreshSchema } from '@/lib/desktop/schemas';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const body = await request.json().catch(() => null);
  const parsed = DesktopRefreshSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: 'Invalid refresh payload' }, 400);
  }

  let anon;
  try {
    anon = createAnonSupabaseClient();
  } catch {
    return json({ error: 'Authentication service is not configured.' }, 503);
  }

  const { data, error } = await anon.auth.refreshSession({
    refresh_token: parsed.data.refreshToken,
  });

  const session = data.session;
  const user = data.user ?? session?.user ?? null;
  if (error || !session?.access_token || !session.refresh_token || !user) {
    metric('desktop.refresh', 1, { outcome: 'unauthorized' });
    return json({ error: 'Unauthorized' }, 401);
  }

  if (!isAllowedOwnerEmail(user.email)) {
    metric('desktop.refresh', 1, { outcome: 'forbidden' });
    return json({ error: 'Forbidden' }, 403);
  }

  const client = createBearerSupabaseClient(session.access_token);
  const { data: device, error: deviceError } = await client
    .from('desktop_devices')
    .select('id, revoked_at')
    .eq('id', parsed.data.deviceId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (deviceError || !device || device.revoked_at !== null) {
    metric('desktop.refresh', 1, { outcome: 'revoked' });
    return json({ error: 'Device revoked or unknown.' }, 401);
  }

  const nowIso = new Date().toISOString();
  try {
    await client
      .from('desktop_devices')
      .update({ last_seen_at: nowIso, updated_at: nowIso })
      .eq('id', device.id)
      .eq('user_id', user.id);
  } catch {
    // Best-effort presence ping.
  }

  metric('desktop.refresh', 1, { outcome: 'success' });
  metric('desktop.refresh.duration_ms', performance.now() - startedAt);
  return json({
    ok: true,
    session: {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresAt: session.expires_at ?? null,
    },
  });
}
