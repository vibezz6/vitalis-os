import { NextResponse } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

const VALID_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'invite',
  'magiclink',
  'recovery',
  'email_change',
  'email',
]);

function safeNextPath(raw: string | null, origin: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 32 || code === 127) return '/';
  }
  try {
    const parsed = new URL(raw, origin);
    if (parsed.origin !== origin) return '/';
    const path = parsed.pathname;
    if (path.startsWith('//') || path === '/login' || path.startsWith('/login/')) return '/';
    if (path === '/api' || path.startsWith('/api/') || path.startsWith('/auth/')) return '/';
    return `${path}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const rawType = url.searchParams.get('type') as EmailOtpType | null;
  const fallbackNext = rawType === 'recovery' ? '/reset-password' : '/';
  const next = safeNextPath(url.searchParams.get('next') ?? fallbackNext, url.origin);

  const supabase = await createClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(new URL('/login?error=reset_link_expired', url.origin));
    }
    return NextResponse.redirect(new URL(next, url.origin));
  }

  if (tokenHash && rawType && VALID_OTP_TYPES.has(rawType)) {
    const { error } = await supabase.auth.verifyOtp({
      type: rawType,
      token_hash: tokenHash,
    });
    if (error) {
      return NextResponse.redirect(new URL('/login?error=reset_link_expired', url.origin));
    }
    return NextResponse.redirect(new URL(next, url.origin));
  }

  return NextResponse.redirect(new URL(next, url.origin));
}
