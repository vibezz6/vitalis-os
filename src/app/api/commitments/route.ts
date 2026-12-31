import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const CadenceSchema = z.enum(['weekly', 'monthly', 'quarterly', 'yearly']);
const CategorySchema = z.enum(['health', 'tools', 'housing', 'learning', 'domains', 'life']);
const StatusSchema = z.enum(['active', 'paused', 'canceled']);

const CreateCommitmentSchema = z.object({
  id: UuidString.optional(),
  name: z.string().trim().min(1).max(120),
  amount_cents: z.number().int().min(0).max(100000000),
  cadence: CadenceSchema.optional().default('monthly'),
  category: CategorySchema.optional().default('tools'),
  next_due_date: DateString,
  status: StatusSchema.optional().default('active'),
  notes: z.string().max(500).nullable().optional(),
});

const PatchCommitmentSchema = z.object({
  id: UuidString,
  name: z.string().trim().min(1).max(120).optional(),
  amount_cents: z.number().int().min(0).max(100000000).optional(),
  cadence: CadenceSchema.optional(),
  category: CategorySchema.optional(),
  next_due_date: DateString.optional(),
  status: StatusSchema.optional(),
  notes: z.string().max(500).nullable().optional(),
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
    .from('commitments')
    .select('*')
    .eq('user_id', user.id)
    .order('next_due_date', { ascending: true })
    .limit(100);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ commitments: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateCommitmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid commitment fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('commitments')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ commitment: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('commitments')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      name: parsed.data.name,
      amount_cents: parsed.data.amount_cents,
      cadence: parsed.data.cadence,
      category: parsed.data.category,
      next_due_date: parsed.data.next_due_date,
      status: parsed.data.status,
      notes: parsed.data.notes ?? null,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('commitments')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ commitment: raced }, { status: 200 });
      }
    }
    metric('commitments.created', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  metric('commitments.created', 1, { outcome: 'success' });
  return NextResponse.json({ commitment: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchCommitmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid commitment patch payload' }, { status: 400 });
  }

  const { id, ...fields } = parsed.data;
  const patch = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

  const { data, error } = await supabase
    .from('commitments')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .maybeSingle();

  if (error) {
    metric('commitments.updated', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }
  if (!data) {
    metric('commitments.updated', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Commitment not found' }, { status: 404 });
  }

  metric('commitments.updated', 1, { outcome: 'success' });
  return NextResponse.json({ commitment: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('commitments')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) {
    metric('commitments.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    metric('commitments.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Commitment not found' }, { status: 404 });
  }

  metric('commitments.deleted', 1, { outcome: 'success' });
  return NextResponse.json({ deleted: true, id });
}
