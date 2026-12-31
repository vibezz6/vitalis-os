import { NextResponse } from 'next/server';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { buildWhoopAuthUrl, getWhoopConfig } from '@/lib/whoop/client';
import { createSignedOAuthState } from '@/lib/whoop/crypto';

export async function GET(request: Request) {
  const { user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  const origin = new URL(request.url).origin;
  const config = getWhoopConfig(origin);
  if (!config.configured) {
    return NextResponse.redirect(new URL('/settings?whoop=error', request.url));
  }

  const state = createSignedOAuthState(user.id);
  const authUrl = buildWhoopAuthUrl(state, origin);

  const response = NextResponse.redirect(authUrl);
  response.cookies.set('whoop_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return response;
}
