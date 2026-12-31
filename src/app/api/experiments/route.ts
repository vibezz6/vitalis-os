import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const ExperimentStatusSchema = z.enum(['active', 'completed', 'abandoned']);

const CreateExperimentSchema = z.object({
  id: UuidString.optional(),
  title: z.string().trim().min(1).max(120),
  hypothesis: z.string().max(600).nullable().optional(),
  protocol: z.string().max(600).nullable().optional(),
  start_date: DateString,
  duration_days: z.number().int().min(7).max(90).optional().default(14),
  baseline_days: z.number().int().min(3).max(30).optional().default(7),
  washout_days: z.number().int().min(0).max(30).optional().default(7),
});

const PatchExperimentSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update'),
    id: UuidString,
    title: z.string().trim().min(1).max(120).optional(),
    hypothesis: z.string().max(600).nullable().optional(),
    protocol: z.string().max(600).nullable().optional(),
    status: ExperimentStatusSchema.optional(),
    conclusion: z.string().max(2000).nullable().optional(),
  }),
  z.object({
    action: z.literal('log_day'),
    experiment_id: UuidString,
    day_date: DateString,
    adhered: z.boolean(),
    notes: z.string().max(500).nullable().optional(),
  }),
]);

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  return 500;
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const [experimentsRes, daysRes] = await Promise.all([
    supabase
      .from('experiments')
      .select('*')
      .eq('user_id', user.id)
      .order('start_date', { ascending: false })
      .limit(50),
    supabase
      .from('experiment_days')
      .select('*')
      .eq('user_id', user.id)
      .order('day_date', { ascending: false })
      .limit(1000),
  ]);

  if (experimentsRes.error) {
    return NextResponse.json({ error: experimentsRes.error.message }, { status: 500 });
  }
  if (daysRes.error) {
    return NextResponse.json({ error: daysRes.error.message }, { status: 500 });
  }

  return NextResponse.json({
    experiments: experimentsRes.data ?? [],
    experimentDays: daysRes.data ?? [],
  });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateExperimentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid experiment fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('experiments')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ experiment: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('experiments')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      title: parsed.data.title,
      hypothesis: parsed.data.hypothesis ?? null,
      protocol: parsed.data.protocol ?? null,
      start_date: parsed.data.start_date,
      duration_days: parsed.data.duration_days,
      baseline_days: parsed.data.baseline_days,
      washout_days: parsed.data.washout_days,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('experiments')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ experiment: raced }, { status: 200 });
      }
    }
    metric('experiments.created', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  metric('experiments.created', 1, { outcome: 'success' });
  return NextResponse.json({ experiment: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchExperimentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid experiment patch payload' }, { status: 400 });
  }

  const payload = parsed.data;

  if (payload.action === 'update') {
    const { action: _action, id, ...fields } = payload;
    void _action;

    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );

    const { data, error } = await supabase
      .from('experiments')
      .update({
        ...patch,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .select('*')
      .maybeSingle();

    if (error) {
      metric('experiments.updated', 1, { outcome: 'error' });
      return NextResponse.json(
        { error: error.message },
        { status: statusForDbError(error.code) },
      );
    }
    if (!data) {
      metric('experiments.updated', 1, { outcome: 'error' });
      return NextResponse.json({ error: 'Experiment not found' }, { status: 404 });
    }

    metric('experiments.updated', 1, { outcome: 'success' });
    return NextResponse.json({ experiment: data });
  }

  const { data, error } = await supabase.rpc('log_experiment_day', {
    p_experiment_id: payload.experiment_id,
    p_day_date: payload.day_date,
    p_adhered: payload.adhered,
    p_notes: payload.notes ?? (null as unknown as string),
  });

  if (error || !data) {
    metric('experiments.day_logged', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error?.message || 'Could not log experiment day' },
      { status: statusForDbError(error?.code) },
    );
  }

  metric('experiments.day_logged', 1, { outcome: 'success' });
  return NextResponse.json({ day: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('experiments')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) {
    metric('experiments.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    metric('experiments.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Experiment not found' }, { status: 404 });
  }

  metric('experiments.deleted', 1, { outcome: 'success' });
  return NextResponse.json({ deleted: true, id });
}
