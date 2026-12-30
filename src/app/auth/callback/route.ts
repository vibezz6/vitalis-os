import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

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
  const next = safeNextPath(url.searchParams.get('next'), url.origin);

  if (code) {
    const supabase = await createClient();
    await supabase.auth.exchangeCodeForSession(code);
  }

  return NextResponse.redirect(new URL(next, url.origin));
}
