import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { disconnectWhoopForUser } from '@/lib/whoop/client';

export async function POST() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await disconnectWhoopForUser(supabase, user.id);
    metric('whoop.disconnected', 1, { outcome: 'success' });
    return NextResponse.json({ ok: true, disconnected: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not disconnect WHOOP';
    metric('whoop.disconnected', 1, { outcome: 'error' });
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
