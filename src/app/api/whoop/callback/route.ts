import { cookies } from 'next/headers';
import { after, NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  exchangeWhoopCode,
  resolvePreservedRefreshToken,
  resolveWhoopTokenExpiresAt,
  syncWhoopDataForUser,
  WhoopSyncError,
} from '@/lib/whoop/client';
import { encryptWhoopToken, verifySignedOAuthState } from '@/lib/whoop/crypto';

export const maxDuration = 300;

function clearStateCookie(res: NextResponse): NextResponse {
  res.cookies.delete('whoop_oauth_state');
  return res;
}

function redirectCleared(request: Request, path: string): NextResponse {
  return clearStateCookie(NextResponse.redirect(new URL(path, request.url)));
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  if (errorParam || !code || !state) {
    metric('whoop.oauth.completed', 1, { outcome: 'denied' });
    return redirectCleared(request, '/settings?whoop=denied');
  }

  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return redirectCleared(request, '/login');
  }

  const cookieStore = await cookies();
  const savedState = cookieStore.get('whoop_oauth_state')?.value;
  if (!savedState || !verifySignedOAuthState(savedState, state, user.id)) {
    metric('whoop.oauth.completed', 1, { outcome: 'invalid_state' });
    return redirectCleared(request, '/settings?whoop=invalid_state');
  }

  try {
    const tokenData = await exchangeWhoopCode(code, url.origin);
    const expiresAt = resolveWhoopTokenExpiresAt(tokenData.expires_in);

    const { data: existingConn, error: existingConnErr } = await supabase
      .from('whoop_connections')
      .select('refresh_token')
      .eq('user_id', user.id)
      .maybeSingle();
    if (existingConnErr) {
      throw new Error(existingConnErr.message);
    }

    const incomingRefresh = tokenData.refresh_token?.trim() || null;
    const preservedRefresh = resolvePreservedRefreshToken(
      incomingRefresh,
      existingConn?.refresh_token,
    );
    const refreshTokenToStore = incomingRefresh
      ? encryptWhoopToken(incomingRefresh)
      : preservedRefresh;

    const { error: upsertErr } = await supabase.from('whoop_connections').upsert(
      {
        user_id: user.id,
        access_token: encryptWhoopToken(tokenData.access_token),
        refresh_token: refreshTokenToStore,
        expires_at: expiresAt,
        scope: tokenData.scope ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );

    if (upsertErr) {
      throw new Error(upsertErr.message);
    }

    const admin = createAdminClient();
    if (admin) {
      after(async () => {
        try {
          await syncWhoopDataForUser(admin, user.id, 'backfill');
          metric('whoop.oauth.backfill', 1, { outcome: 'success' });
        } catch (err) {
          const outcome = err instanceof WhoopSyncError ? err.code : 'error';
          metric('whoop.oauth.backfill', 1, { outcome });
        }
      });
    }

    await syncWhoopDataForUser(supabase, user.id, 'incremental');

    metric('whoop.oauth.completed', 1, { outcome: 'success' });
    return redirectCleared(request, '/settings?whoop=connected');
  } catch (err) {
    console.error('WHOOP OAuth callback error:', err);
    metric('whoop.oauth.completed', 1, { outcome: 'error' });
    return redirectCleared(request, '/settings?whoop=error');
  } finally {
    metric('whoop.oauth.duration_ms', performance.now() - startedAt);
  }
}
