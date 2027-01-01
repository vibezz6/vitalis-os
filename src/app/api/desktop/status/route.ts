import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { buildDesktopStatusPayload, readDesktopFallbackTimeZone } from '@/lib/desktop/status';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  try {
    const payload = await buildDesktopStatusPayload(
      auth.supabase,
      auth.user.id,
      auth.deviceId,
      readDesktopFallbackTimeZone(request),
    );
    metric('desktop.status', 1, { outcome: 'success', mode: auth.mode });
    return NextResponse.json(payload, { headers: NO_STORE });
  } catch (err) {
    console.error('Desktop status error:', err instanceof Error ? err.message : 'unknown');
    metric('desktop.status', 1, { outcome: 'error', mode: auth.mode });
    return NextResponse.json(
      { error: 'Failed to load desktop status' },
      { status: 500, headers: NO_STORE },
    );
  } finally {
    metric('desktop.status.duration_ms', performance.now() - startedAt, { mode: auth.mode });
  }
}
