import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const StatusSchema = z.enum(['open', 'reviewed']);

const CreateDecisionSchema = z.object({
  id: UuidString.optional(),
  decided_date: DateString,
  title: z.string().trim().min(1).max(160),
  context: z.string().max(2000).nullable().optional(),
  choice: z.string().trim().min(1).max(1000),
  expected_outcome: z.string().max(1000).nullable().optional(),
  confidence: z.number().int().min(1).max(5).optional().default(3),
  review_date: DateString.nullable().optional(),
  goal_id: UuidString.nullable().optional(),
});

const PatchDecisionSchema = z.object({
  id: UuidString,
  title: z.string().trim().min(1).max(160).optional(),
  context: z.string().max(2000).nullable().optional(),
  choice: z.string().trim().min(1).max(1000).optional(),
  expected_outcome: z.string().max(1000).nullable().optional(),
  confidence: z.number().int().min(1).max(5).optional(),
  review_date: DateString.nullable().optional(),
  status: StatusSchema.optional(),
  actual_outcome: z.string().max(2000).nullable().optional(),
  outcome_score: z.number().int().min(1).max(5).nullable().optional(),
  goal_id: UuidString.nullable().optional(),
});

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  return 500;
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('decisions')
    .select('*')
    .eq('user_id', user.id)
    .order('decided_date', { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ decisions: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid decision fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('decisions')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ decision: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('decisions')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      decided_date: parsed.data.decided_date,
      title: parsed.data.title,
      context: parsed.data.context ?? null,
      choice: parsed.data.choice,
      expected_outcome: parsed.data.expected_outcome ?? null,
      confidence: parsed.data.confidence,
      review_date: parsed.data.review_date ?? null,
      goal_id: parsed.data.goal_id ?? null,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('decisions')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ decision: raced }, { status: 200 });
      }
    }
    metric('decisions.created', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  metric('decisions.created', 1, { outcome: 'success' });
  return NextResponse.json({ decision: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid decision patch payload' }, { status: 400 });
  }

  const { id, ...fields } = parsed.data;
  const patch: Record<string, unknown> = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

  if (parsed.data.status === 'reviewed') {
    patch.reviewed_at = new Date().toISOString();
  } else if (parsed.data.status === 'open') {
    patch.reviewed_at = null;
  }

  const { data, error } = await supabase
    .from('decisions')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .maybeSingle();

  if (error) {
    metric('decisions.updated', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }
  if (!data) {
    metric('decisions.updated', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Decision not found' }, { status: 404 });
  }

  metric('decisions.updated', 1, { outcome: 'success' });
  return NextResponse.json({ decision: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('decisions')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) {
    metric('decisions.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    metric('decisions.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Decision not found' }, { status: 404 });
  }

  metric('decisions.deleted', 1, { outcome: 'success' });
  return NextResponse.json({ deleted: true, id });
}
