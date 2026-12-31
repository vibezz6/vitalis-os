import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const UnitSchema = z.enum(['reps', 'sec', 'min', 'lb', 'mi', 'km', 'm']);

const CreateBenchmarkSchema = z.object({
  id: UuidString.optional(),
  name: z.string().trim().min(1).max(80),
  metric_value: z.number().gt(0).max(100000),
  unit: UnitSchema.optional().default('reps'),
  higher_is_better: z.boolean().optional().default(true),
  day_date: DateString,
  notes: z.string().max(400).nullable().optional(),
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
    .from('benchmarks')
    .select('*')
    .eq('user_id', user.id)
    .order('day_date', { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ benchmarks: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateBenchmarkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid benchmark fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('benchmarks')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ benchmark: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('benchmarks')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      name: parsed.data.name,
      metric_value: parsed.data.metric_value,
      unit: parsed.data.unit,
      higher_is_better: parsed.data.higher_is_better,
      day_date: parsed.data.day_date,
      notes: parsed.data.notes ?? null,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('benchmarks')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ benchmark: raced }, { status: 200 });
      }
    }
    metric('benchmarks.logged', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  metric('benchmarks.logged', 1, { outcome: 'success' });
  return NextResponse.json({ benchmark: data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('benchmarks')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) {
    metric('benchmarks.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    metric('benchmarks.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Benchmark not found' }, { status: 404 });
  }

  metric('benchmarks.deleted', 1, { outcome: 'success' });
  return NextResponse.json({ deleted: true, id });
}
