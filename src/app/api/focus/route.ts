import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import type { Json } from '@/types/database';

const ActiveFocusSchema = z.object({
  id: z.string().uuid(),
  startedAt: z.string().min(1),
  pausedAt: z.string().nullable(),
  accumulatedMs: z.number().min(0).max(86_400_000),
  mode: z.enum(['stopwatch', 'pomodoro', 'countdown']),
  plannedMin: z.number().int().min(1).max(720).nullable(),
  kind: z.enum(['study', 'deep_work', 'reading', 'building']),
  subject: z.string().trim().min(1).max(80),
  taskId: z.string().uuid().nullable(),
  goalId: z.string().uuid().nullable().optional().default(null),
});

const PutFocusSchema = z.object({
  activeFocus: ActiveFocusSchema.nullable(),
});

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('profiles')
    .select('active_focus')
    .eq('id', user.id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ activeFocus: data?.active_focus ?? null });
}

export async function PUT(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PutFocusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid active focus payload' }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('profiles')
    .update({
      active_focus: parsed.data.activeFocus as unknown as Json,
      updated_at: nowIso,
    })
    .eq('id', user.id)
    .select('active_focus')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
  return NextResponse.json({ activeFocus: data.active_focus ?? null });
}

export async function DELETE() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('profiles')
    .update({
      active_focus: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', user.id)
    .select('id')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
  return NextResponse.json({ activeFocus: null });
}
