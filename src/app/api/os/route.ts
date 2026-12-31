import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { loadOSPayloadForUser } from '@/lib/os/load-os';

const OS_CACHE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: Request) {
  const startedAt = performance.now();
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: OS_CACHE_HEADERS });
  }

  try {
    const url = new URL(request.url);
    const clientTzParam = url.searchParams.get('tz');
    const payload = await loadOSPayloadForUser(supabase, user, clientTzParam);
    metric('os.loaded', 1, { outcome: 'success' });
    return NextResponse.json(payload, { headers: OS_CACHE_HEADERS });
  } catch (err) {
    console.error('OS GET error:', err);
    metric('os.loaded', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: 'Failed to load MalexOS state' },
      { status: 500, headers: OS_CACHE_HEADERS },
    );
  } finally {
    metric('os.duration_ms', performance.now() - startedAt);
  }
}
