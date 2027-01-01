import { safeApiError } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { isUuid } from '@/lib/supabase/desktop-auth';
import { DesktopDevicePatchSchema } from '@/lib/desktop/schemas';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET() {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return json({ error: 'Unauthorized' }, 401);

  const { data, error } = await supabase
    .from('desktop_devices')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(40);

  if (error) {
    metric('desktop.devices.listed', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not load paired Macs.', { context: 'desktop/devices:GET' });
  }

  const devices = [...(data ?? [])]
    .sort((a, b) => {
      const aActive = a.revoked_at == null ? 0 : 1;
      const bActive = b.revoked_at == null ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return a.created_at < b.created_at ? 1 : -1;
    })
    .slice(0, 20);

  metric('desktop.devices.listed', 1, { outcome: 'success' });
  metric('desktop.devices.duration_ms', performance.now() - startedAt);
  return json({ devices });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return json({ error: 'Unauthorized' }, 401);

  const body = await request.json().catch(() => null);
  const parsed = DesktopDevicePatchSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: 'Invalid device patch payload' }, 400);
  }

  const patch: { tracking_paused?: boolean; label?: string; updated_at: string } = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.tracking_paused !== undefined) patch.tracking_paused = parsed.data.tracking_paused;
  if (parsed.data.label !== undefined) patch.label = parsed.data.label;

  const { data, error } = await supabase
    .from('desktop_devices')
    .update(patch)
    .eq('id', parsed.data.id)
    .eq('user_id', user.id)
    .select('*')
    .maybeSingle();

  if (error) {
    metric('desktop.devices.updated', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not update paired Mac.', { context: 'desktop/devices:PATCH' });
  }
  if (!data) return json({ error: 'Device not found' }, 404);

  metric('desktop.devices.updated', 1, { outcome: 'success' });
  return json({ device: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return json({ error: 'Unauthorized' }, 401);

  const id = new URL(request.url).searchParams.get('id');
  if (!isUuid(id)) {
    return json({ error: 'Missing or invalid id' }, 400);
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('desktop_devices')
    .update({ revoked_at: nowIso, updated_at: nowIso })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id, revoked_at')
    .maybeSingle();

  if (error) {
    metric('desktop.devices.revoked', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not revoke paired Mac.', { context: 'desktop/devices:DELETE' });
  }
  if (!data) return json({ error: 'Device not found' }, 404);

  metric('desktop.devices.revoked', 1, { outcome: 'success' });
  return json({ ok: true, id: data.id, revokedAt: data.revoked_at });
}
