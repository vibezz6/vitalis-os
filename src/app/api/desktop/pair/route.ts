import { safeApiError } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { DesktopPairSchema } from '@/lib/desktop/schemas';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const MAX_ACTIVE_DEVICES = 10;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return json({ error: 'Unauthorized' }, 401);

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token || !session.refresh_token) {
    metric('desktop.pair', 1, { outcome: 'unauthorized' });
    return json({ error: 'Unauthorized' }, 401);
  }

  const body = await request.json().catch(() => ({}));
  const parsed = DesktopPairSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return json({ error: 'Invalid pair payload' }, 400);
  }

  const nowIso = new Date().toISOString();
  const label = parsed.data.label || 'Mac';
  const appVersion = parsed.data.appVersion ?? null;

  let device = null as Awaited<ReturnType<typeof loadOwnedDevice>>;

  if (parsed.data.deviceId) {
    device = await loadOwnedDevice(supabase, user.id, parsed.data.deviceId);
    if (device && device.revoked_at == null) {
      const { data: updated, error: updateError } = await supabase
        .from('desktop_devices')
        .update({
          label,
          app_version: appVersion,
          last_seen_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', device.id)
        .eq('user_id', user.id)
        .select('*')
        .maybeSingle();
      if (updateError || !updated) {
        metric('desktop.pair', 1, { outcome: 'error' });
        return safeApiError(updateError, 'Could not update device.', { context: 'desktop/pair:update' });
      }
      device = updated;
    } else {
      device = null;
    }
  }

  if (!device) {
    const { count, error: countError } = await supabase
      .from('desktop_devices')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .is('revoked_at', null);

    if (countError) {
      metric('desktop.pair', 1, { outcome: 'error' });
      return safeApiError(countError, 'Could not verify active device count.', { context: 'desktop/pair:count' });
    }
    if ((count ?? 0) >= MAX_ACTIVE_DEVICES) {
      metric('desktop.pair', 1, { outcome: 'limit' });
      return json({ error: 'Maximum of 10 active desktop devices reached.' }, 409);
    }

    const { data: created, error: insertError } = await supabase
      .from('desktop_devices')
      .insert({
        user_id: user.id,
        label,
        app_version: appVersion,
        last_seen_at: nowIso,
      })
      .select('*')
      .single();

    if (insertError || !created) {
      metric('desktop.pair', 1, { outcome: 'error' });
      return safeApiError(insertError, 'Could not pair device.', { context: 'desktop/pair:insert' });
    }
    device = created;
  }

  metric('desktop.pair', 1, { outcome: 'success' });
  metric('desktop.pair.duration_ms', performance.now() - startedAt);
  return json({
    ok: true,
    device,
    session: {
      accessToken: session.access_token,
      expiresAt: session.expires_at ?? null,
    },
  });
}

async function loadOwnedDevice(
  supabase: Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase'],
  userId: string,
  deviceId: string,
) {
  const { data } = await supabase
    .from('desktop_devices')
    .select('*')
    .eq('id', deviceId)
    .eq('user_id', userId)
    .maybeSingle();
  return data;
}
