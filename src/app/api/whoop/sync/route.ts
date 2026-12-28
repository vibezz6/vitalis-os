import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { syncWhoopDataForUser } from '@/lib/whoop/client';

export async function POST() {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await syncWhoopDataForUser(supabase, user.id);
    metric('whoop.sync.completed', 1, { outcome: 'success' });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'WHOOP sync failed';
    metric('whoop.sync.completed', 1, { outcome: 'error' });
    return NextResponse.json({ error: message }, { status: 400 });
  } finally {
    metric('whoop.sync.duration_ms', performance.now() - startedAt);
  }
}
