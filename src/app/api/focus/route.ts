import { NextResponse } from 'next/server';
import { z } from 'zod';
import { parseActiveFocus } from '@/lib/analytics/insights';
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
  expectedId: z.string().uuid().nullable().optional(),
});

const FOCUS_CONFLICT = { error: 'Active focus changed on another device' } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readCurrentFocusId(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase']>,
  userId: string,
): Promise<{ currentId: string | null; error: string | null }> {
  const { data: current, error: currentError } = await supabase
    .from('profiles')
    .select('active_focus')
    .eq('id', userId)
    .maybeSingle();
  if (currentError) return { currentId: null, error: currentError.message };
  return {
    currentId: parseActiveFocus(current?.active_focus ?? null)?.id ?? null,
    error: null,
  };
}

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

  if (parsed.data.expectedId !== undefined) {
    const { currentId, error: currentError } = await readCurrentFocusId(supabase, user.id);
    if (currentError) return NextResponse.json({ error: currentError }, { status: 500 });
    if (currentId !== parsed.data.expectedId) {
      return NextResponse.json(FOCUS_CONFLICT, { status: 409 });
    }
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

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const expectedId = new URL(request.url).searchParams.get('expectedId');
  if (expectedId != null && expectedId !== '') {
    if (!UUID_RE.test(expectedId)) {
      return NextResponse.json({ error: 'Invalid expectedId' }, { status: 400 });
    }
    const { currentId, error: currentError } = await readCurrentFocusId(supabase, user.id);
    if (currentError) return NextResponse.json({ error: currentError }, { status: 500 });
    if (currentId !== null && currentId !== expectedId) {
      return NextResponse.json(FOCUS_CONFLICT, { status: 409 });
    }
  }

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
