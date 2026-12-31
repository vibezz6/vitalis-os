import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const UuidString = z.string().uuid();
const CadenceSchema = z.enum(['daily', 'weekly']);
const TimeOfDaySchema = z.enum(['morning', 'afternoon', 'evening', 'night', 'anytime']);

const CreateHabitSchema = z.object({
  id: UuidString.optional(),
  name: z.string().trim().min(1).max(80),
  cadence: CadenceSchema.optional().default('daily'),
  target_days_per_week: z.number().int().min(1).max(7).optional().default(7),
  time_of_day: TimeOfDaySchema.nullable().optional().default('anytime'),
  sort_order: z.number().int().optional(),
});

const PatchHabitSchema = z.object({
  id: UuidString,
  name: z.string().trim().min(1).max(80).optional(),
  cadence: CadenceSchema.optional(),
  target_days_per_week: z.number().int().min(1).max(7).optional(),
  time_of_day: TimeOfDaySchema.nullable().optional(),
  archived: z.boolean().optional(),
  sort_order: z.number().int().optional(),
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
    .from('habits')
    .select('*')
    .eq('user_id', user.id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(80);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ habits: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateHabitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid habit fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('habits')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ habit: existing }, { status: 200 });
    }
  }

  const cadence = parsed.data.cadence;
  const targetDays = cadence === 'daily' ? 7 : parsed.data.target_days_per_week;

  const { data, error } = await supabase
    .from('habits')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      name: parsed.data.name,
      cadence,
      target_days_per_week: targetDays,
      time_of_day: parsed.data.time_of_day ?? 'anytime',
      sort_order: parsed.data.sort_order ?? 0,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('habits')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ habit: raced }, { status: 200 });
      }
    }
    metric('habits.created', 1, { outcome: 'error' });
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'An active habit with that name already exists.' },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  metric('habits.created', 1, { outcome: 'success' });
  return NextResponse.json({ habit: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchHabitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid habit update' }, { status: 400 });
  }

  const { data: existing, error: existingError } = await supabase
    .from('habits')
    .select('*')
    .eq('id', parsed.data.id)
    .eq('user_id', user.id)
    .maybeSingle();

  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500 });
  }
  if (!existing) return NextResponse.json({ error: 'Habit not found' }, { status: 404 });

  const nextCadence = parsed.data.cadence ?? existing.cadence;
  let nextTarget = parsed.data.target_days_per_week ?? existing.target_days_per_week;
  if (nextCadence === 'daily') nextTarget = 7;

  const patch: {
    updated_at: string;
    target_days_per_week: number;
    name?: string;
    cadence?: 'daily' | 'weekly';
    time_of_day?: 'morning' | 'afternoon' | 'evening' | 'night' | 'anytime' | null;
    archived?: boolean;
    sort_order?: number;
  } = {
    updated_at: new Date().toISOString(),
    target_days_per_week: nextTarget,
  };
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.cadence !== undefined) patch.cadence = parsed.data.cadence;
  if (parsed.data.time_of_day !== undefined) patch.time_of_day = parsed.data.time_of_day;
  if (parsed.data.archived !== undefined) patch.archived = parsed.data.archived;
  if (parsed.data.sort_order !== undefined) patch.sort_order = parsed.data.sort_order;

  const { data, error } = await supabase
    .from('habits')
    .update(patch)
    .eq('id', parsed.data.id)
    .eq('user_id', user.id)
    .select('*')
    .maybeSingle();

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'An active habit with that name already exists.' },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }
  if (!data) return NextResponse.json({ error: 'Habit not found' }, { status: 404 });
  return NextResponse.json({ habit: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const hard = url.searchParams.get('hard') === '1';

  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  if (hard) {
    const { data, error } = await supabase
      .from('habits')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Habit not found' }, { status: 404 });
    return NextResponse.json({ deleted: true, id });
  }

  const { data, error } = await supabase
    .from('habits')
    .update({ archived: true, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Habit not found' }, { status: 404 });
  return NextResponse.json({ habit: data });
}
