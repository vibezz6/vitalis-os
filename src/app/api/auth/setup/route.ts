import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isAllowedOwnerEmail } from '@/lib/supabase/auth';

const BodySchema = z.object({
  email: z.string().email(),
});

export async function POST(request: Request) {
  const json = await request.json().catch(() => null);
  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ allowed: false, error: 'Enter a valid email address.' }, { status: 400 });
  }

  const allowed = isAllowedOwnerEmail(parsed.data.email);
  if (!allowed) {
    return NextResponse.json(
      { allowed: false, error: 'This Vitalis HUD instance is locked to its owner email.' },
      { status: 403 },
    );
  }

  return NextResponse.json({ allowed: true });
}
