import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const SourceSchema = z.enum(['manual', 'whoop']);

const CreateBodyMetricSchema = z
  .object({
    day_date: DateString,
    weight_lb: z.number().gt(40).lt(700).nullable().optional(),
    body_fat_pct: z.number().min(2).max(70).nullable().optional(),
    source: SourceSchema.optional().default('manual'),
    notes: z.string().max(300).nullable().optional(),
  })
  .refine((value) => value.weight_lb != null || value.body_fat_pct != null, {
    message: 'Enter weight or body fat',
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
    .from('body_metrics')
    .select('*')
    .eq('user_id', user.id)
    .order('day_date', { ascending: false })
    .limit(365);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ bodyMetrics: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateBodyMetricSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid body metric fields' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('upsert_body_metric', {
    p_day_date: parsed.data.day_date,
    p_weight_lb: parsed.data.weight_lb ?? (null as unknown as number),
    p_body_fat_pct: parsed.data.body_fat_pct ?? (null as unknown as number),
    p_source: parsed.data.source,
    p_notes: parsed.data.notes ?? (null as unknown as string),
  });

  if (error || !data) {
    metric('body_metrics.upserted', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error?.message || 'Could not save body metric' },
      { status: statusForDbError(error?.code) },
    );
  }

  metric('body_metrics.upserted', 1, { outcome: 'success' });
  return NextResponse.json({ bodyMetric: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('body_metrics')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) {
    metric('body_metrics.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    metric('body_metrics.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Body metric not found' }, { status: 404 });
  }

  metric('body_metrics.deleted', 1, { outcome: 'success' });
  return NextResponse.json({ deleted: true, id });
}
