import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';

const BodySchema = z.object({
  email: z.string().email(),
});

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const SETUP_WINDOW_MS = 60_000;
const SETUP_MAX_REQUESTS = 10;
const setupHits = new Map<string, number[]>();

type SetupOutcome = 'allowed' | 'denied' | 'claimed' | 'rate_limited' | 'invalid' | 'error';

function setupJson(body: Record<string, unknown>, status: number, outcome: SetupOutcome) {
  metric('auth.setup.check', 1, { outcome });
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function clientIpKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}

function isSetupRateLimited(key: string, now: number): boolean {
  for (const [existingKey, stamps] of setupHits) {
    const fresh = stamps.filter((stamp) => now - stamp < SETUP_WINDOW_MS);
    if (fresh.length === 0) setupHits.delete(existingKey);
    else setupHits.set(existingKey, fresh);
  }

  const stamps = setupHits.get(key) ?? [];
  if (stamps.length >= SETUP_MAX_REQUESTS) {
    setupHits.set(key, stamps);
    return true;
  }
  stamps.push(now);
  setupHits.set(key, stamps);
  return false;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function timingSafeEmailEqual(left: string, right: string): boolean {
  const leftDigest = crypto.createHash('sha256').update(left).digest();
  const rightDigest = crypto.createHash('sha256').update(right).digest();
  return crypto.timingSafeEqual(leftDigest, rightDigest);
}

function isUnclaimedOwnerEmail(email: string): boolean {
  const allowed = process.env.ALLOWED_OWNER_EMAIL?.trim().toLowerCase();
  if (!allowed) return process.env.NODE_ENV !== 'production';
  return timingSafeEmailEqual(normalizeEmail(email), allowed);
}

export async function POST(request: Request) {
  if (isSetupRateLimited(clientIpKey(request), Date.now())) {
    return setupJson(
      { allowed: false, error: 'Too many setup checks. Wait a minute and try again.' },
      429,
      'rate_limited',
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return setupJson({ allowed: false, error: 'Enter a valid email address.' }, 400, 'invalid');
  }

  try {
    const admin = createAdminClient();
    if (!admin) {
      return setupJson(
        { allowed: false, error: 'Setup is temporarily unavailable.' },
        503,
        'error',
      );
    }

    const { count, error } = await admin.from('profiles').select('id', { count: 'exact', head: true });
    if (error || count == null) {
      return setupJson(
        { allowed: false, error: 'Setup is temporarily unavailable.' },
        503,
        'error',
      );
    }

    if (count > 0) {
      return setupJson(
        { allowed: false, error: 'This MalexOS instance is already claimed.' },
        403,
        'claimed',
      );
    }

    if (!isUnclaimedOwnerEmail(parsed.data.email)) {
      return setupJson(
        { allowed: false, error: 'This MalexOS instance is locked to its owner email.' },
        403,
        'denied',
      );
    }

    return setupJson({ allowed: true }, 200, 'allowed');
  } catch {
    return setupJson({ allowed: false, error: 'Setup is temporarily unavailable.' }, 503, 'error');
  }
}
