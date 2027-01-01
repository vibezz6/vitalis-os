import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  syncWhoopDataForUser,
  WhoopSyncError,
  type WhoopSyncMode,
} from '@/lib/whoop/client';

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
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const queryMode = url.searchParams.get('mode');
  const body = (await request.json().catch(() => ({}))) as { mode?: string };
  const rawMode = queryMode || body?.mode || 'incremental';
  const mode: WhoopSyncMode = rawMode === 'backfill' ? 'backfill' : 'incremental';

  try {
    const result = await syncWhoopDataForUser(supabase, user.id, mode);
    metric('whoop.sync.completed', 1, { outcome: 'success', mode });
    return json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof WhoopSyncError) {
      metric('whoop.sync.completed', 1, { outcome: err.code, mode });
      return json(
        {
          ok: false,
          code: err.code,
          error: err.message,
        },
        STATUS_BY_CODE[err.code] ?? 500,
      );
    }
    metric('whoop.sync.completed', 1, { outcome: 'error', mode });
    return json({ ok: false, code: 'unknown', error: 'WHOOP sync could not complete.' }, 500);
  } finally {
    metric('whoop.sync.duration_ms', performance.now() - startedAt, { mode });
  }
}
