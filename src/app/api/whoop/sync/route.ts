import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { syncWhoopDataForUser, type WhoopSyncMode } from '@/lib/whoop/client';

export async function POST(request: Request) {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const queryMode = url.searchParams.get('mode');
  const body = (await request.json().catch(() => ({}))) as { mode?: string };
  const rawMode = queryMode || body?.mode || 'incremental';
  const mode: WhoopSyncMode = rawMode === 'backfill' ? 'backfill' : 'incremental';

  try {
    const result = await syncWhoopDataForUser(supabase, user.id, mode);
    metric('whoop.sync.completed', 1, { outcome: 'success', mode });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'WHOOP sync failed';
    metric('whoop.sync.completed', 1, { outcome: 'error', mode });
    return NextResponse.json({ error: message }, { status: 400 });
  } finally {
    metric('whoop.sync.duration_ms', performance.now() - startedAt, { mode });
  }
}
