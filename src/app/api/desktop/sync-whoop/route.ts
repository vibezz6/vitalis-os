import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { syncWhoopDataForUser, WhoopSyncError } from '@/lib/whoop/client';

export const maxDuration = 300;

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

const STATUS_BY_CODE: Record<string, number> = {
  reconnect_required: 401,
  rate_limited: 429,
  sync_in_progress: 409,
  upstream_unavailable: 502,
  save_failed: 500,
  unknown: 500,
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const url = new URL(request.url);
  const queryMode = url.searchParams.get('mode');
  const body = (await request.json().catch(() => ({}))) as { mode?: string };
  const rawMode = queryMode || body?.mode || 'incremental';
  if (rawMode === 'backfill') {
    metric('desktop.whoop.sync', 1, { outcome: 'backfill_rejected' });
    return json({ error: 'Desktop WHOOP sync is incremental only.' }, 400);
  }

  try {
    const result = await syncWhoopDataForUser(auth.supabase, auth.user.id, 'incremental');
    metric('desktop.whoop.sync', 1, { outcome: 'success' });
    return json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof WhoopSyncError) {
      metric('desktop.whoop.sync', 1, { outcome: err.code });
      return json(
        {
          ok: false,
          code: err.code,
          error: err.message,
        },
        STATUS_BY_CODE[err.code] ?? 500,
      );
    }
    metric('desktop.whoop.sync', 1, { outcome: 'error' });
    return json({ ok: false, code: 'unknown', error: 'WHOOP sync could not complete.' }, 500);
  } finally {
    metric('desktop.whoop.sync.duration_ms', performance.now() - startedAt);
  }
}
