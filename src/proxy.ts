import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isDesktopBearerAuthHeader } from '@/lib/supabase/desktop-auth';

const PUBLIC_PATHS = ['/login', '/privacy', '/auth/callback', '/api/whoop/webhook', '/api/auth/setup'];
const METADATA_PATHS = new Set(['/manifest.webmanifest', '/icon', '/apple-icon', '/robots.txt', '/sitemap.xml']);
const SCHEDULE_CE_TYPE = 'com.vercel.schedule.v1beta';
export const DESKTOP_BEARER_PATHS = [
  '/api/desktop/status',
  '/api/desktop/health',
  '/api/desktop/telemetry',
  '/api/desktop/quick-action',
  '/api/desktop/sync-whoop',
  '/api/desktop/day-markdown',
  '/api/desktop/search',
  '/api/desktop/snaps',
  '/api/v3/autopilot',
  '/api/sleep/sanctuary',
  '/api/integrations/malex-math',
  '/api/profile',
  '/api/focus',
] as const;

const DESKTOP_SNAP_ITEM_RE =
  /^\/api\/desktop\/snaps\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:\/image)?$/i;

export function isDesktopAuthBypass(
  pathname: string,
  method: string,
  authorization: string | null,
): boolean {
  if (pathname === '/api/desktop/refresh' && method === 'POST') return true;
  if (!isDesktopBearerAuthHeader(authorization)) return false;
  if ((DESKTOP_BEARER_PATHS as readonly string[]).includes(pathname)) return true;
  return DESKTOP_SNAP_ITEM_RE.test(pathname);
}

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isScheduleReconcile(request: NextRequest, pathname: string): boolean {
  if (pathname !== '/api/whoop/reconcile') return false;
  if (request.headers.get('ce-type') !== SCHEDULE_CE_TYPE) return false;
  return (
    process.env.VERCEL === '1' ||
    process.env.NODE_ENV !== 'production' ||
    (Boolean(process.env.SCHEDULE_INTERNAL_SECRET) &&
      request.headers.get('x-schedule-secret') === process.env.SCHEDULE_INTERNAL_SECRET)
  );
}

function requestHeadersWithPathname(request: NextRequest, pathname: string): Headers {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-malex-pathname', pathname);
  return requestHeaders;
}

function nextWithPathname(request: NextRequest, pathname: string) {
  return NextResponse.next({
    request: {
      headers: requestHeadersWithPathname(request, pathname),
    },
  });
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (METADATA_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  const scheduleReconcile = isScheduleReconcile(request, pathname);
  const desktopBypass = isDesktopAuthBypass(
    pathname,
    request.method,
    request.headers.get('authorization'),
  );
  const bypassesCookieAuth =
    scheduleReconcile ||
    desktopBypass ||
    pathname === '/privacy' ||
    pathname.startsWith('/privacy/') ||
    pathname === '/api/whoop/webhook' ||
    pathname.startsWith('/api/whoop/webhook/') ||
    pathname === '/api/auth/setup' ||
    pathname.startsWith('/api/auth/setup/');

  if (bypassesCookieAuth) {
    return nextWithPathname(request, pathname);
  }

  let supabaseResponse = nextWithPathname(request, pathname);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Authentication service is not configured.' },
        { status: 503 },
      );
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = nextWithPathname(request, pathname);
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const allowedEmail = process.env.ALLOWED_OWNER_EMAIL?.trim().toLowerCase();
  const emailAuthorized = !user
    ? true
    : allowedEmail
      ? user.email?.trim().toLowerCase() === allowedEmail
      : process.env.NODE_ENV !== 'production';

  if (user && !emailAuthorized) {
    await supabase.auth.signOut();
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.searchParams.set('error', 'unauthorized_account');
    return NextResponse.redirect(loginUrl);
  }

  if (!user && !isPublicPath(pathname)) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    const fullTarget = `${pathname}${request.nextUrl.search}`;
    if (fullTarget !== '/') {
      loginUrl.searchParams.set('next', fullTarget);
    }
    return NextResponse.redirect(loginUrl);
  }

  if (user && pathname === '/login') {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = '/';
    return NextResponse.redirect(homeUrl);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
