import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { exchangeWhoopCode, syncWhoopDataForUser } from '@/lib/whoop/client';
import { encryptWhoopToken } from '@/lib/whoop/crypto';

export const maxDuration = 300;

export async function GET(request: Request) {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  if (errorParam || !code || !state) {
    metric('whoop.oauth.completed', 1, { outcome: 'denied' });
    return NextResponse.redirect(new URL('/settings?whoop=denied', request.url));
  }

  const cookieStore = await cookies();
  const savedState = cookieStore.get('whoop_oauth_state')?.value;
  if (!savedState || savedState !== state) {
    metric('whoop.oauth.completed', 1, { outcome: 'invalid_state' });
    return NextResponse.redirect(new URL('/settings?whoop=invalid_state', request.url));
  }

  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  try {
    const tokenData = await exchangeWhoopCode(code, url.origin);
    const expiresAt = new Date(Date.now() + tokenData.expires_in * 1000).toISOString();

    const { error: upsertErr } = await supabase.from('whoop_connections').upsert(
      {
        user_id: user.id,
        access_token: encryptWhoopToken(tokenData.access_token),
        refresh_token: tokenData.refresh_token ? encryptWhoopToken(tokenData.refresh_token) : null,
        expires_at: expiresAt,
        scope: tokenData.scope ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );

    if (upsertErr) {
      throw new Error(upsertErr.message);
    }

    // Attempt full 90-day backfill on initial connect; fall back gracefully to incremental
    try {
      await syncWhoopDataForUser(supabase, user.id, 'backfill');
    } catch {
      await syncWhoopDataForUser(supabase, user.id, 'incremental');
    }

    metric('whoop.oauth.completed', 1, { outcome: 'success' });

    const response = NextResponse.redirect(new URL('/settings?whoop=connected', request.url));
    response.cookies.delete('whoop_oauth_state');
    return response;
  } catch (err) {
    console.error('WHOOP OAuth callback error:', err);
    metric('whoop.oauth.completed', 1, { outcome: 'error' });
    return NextResponse.redirect(new URL('/settings?whoop=error', request.url));
  } finally {
    metric('whoop.oauth.duration_ms', performance.now() - startedAt);
  }
}
