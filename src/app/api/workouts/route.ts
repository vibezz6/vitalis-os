import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const SetInputSchema = z.object({
  exercise_slug: z.string().min(1).max(64),
  exercise_name: z.string().min(1).max(120),
  equipment: z.string().min(1).max(64),
  muscle_group: z.enum(['chest', 'back', 'shoulders', 'arms', 'core', 'legs']),
  set_number: z.number().int().min(1),
  reps: z.number().int().min(1).max(500),
  weight_lb: z.number().min(0).max(2000),
  rpe: z.number().min(1).max(10).optional().nullable(),
});

const CreateWorkoutSchema = z.object({
  title: z.string().trim().min(1).max(120),
  focus: z.string().trim().max(120).optional().nullable(),
  duration_min: z.number().int().min(1).max(360).optional().nullable(),
  recovery_at_start: z.number().optional().nullable(),
  avg_live_hr: z.number().int().min(40).max(230).optional().nullable(),
  max_live_hr: z.number().int().min(40).max(230).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  sets: z.array(SetInputSchema).min(1).max(150),
});

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateWorkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Please log at least one valid set before saving.' },
      { status: 400 },
    );
  }

  const { sets, ...meta } = parsed.data;
  const musclesWorked = Array.from(new Set(sets.map((s) => s.muscle_group)));
  // Bodyweight sets still count modest effective load for progress metrics
  const totalVolumeLb = Math.round(
    sets.reduce((acc, s) => acc + s.reps * (s.weight_lb > 0 ? s.weight_lb : 1), 0),
  );

  const nowIso = new Date().toISOString();
  const { data: session, error: sessionErr } = await supabase
    .from('workout_sessions')
    .insert({
      user_id: user.id,
      title: meta.title,
      focus: meta.focus ?? null,
      started_at: nowIso,
      ended_at: nowIso,
      duration_min: meta.duration_min ?? null,
      recovery_at_start: meta.recovery_at_start ?? null,
      avg_live_hr: meta.avg_live_hr ?? null,
      max_live_hr: meta.max_live_hr ?? null,
      total_volume_lb: totalVolumeLb,
      muscles_worked: musclesWorked,
      notes: meta.notes ?? null,
    })
    .select('*')
    .single();

  if (sessionErr || !session) {
    metric('workouts.saved', 1, { outcome: 'error' });
    return NextResponse.json({ error: sessionErr?.message || 'Failed to save session' }, { status: 500 });
  }

  const { data: insertedSets, error: setsErr } = await supabase
    .from('workout_sets')
    .insert(
      sets.map((s) => ({
        user_id: user.id,
        session_id: session.id,
        ...s,
      })),
    )
    .select('*');

  if (setsErr) {
    metric('workouts.saved', 1, { outcome: 'error' });
    return NextResponse.json({ error: setsErr.message }, { status: 500 });
  }

  metric('workouts.saved', 1, { outcome: 'success' });
  return NextResponse.json({ session: { ...session, sets: insertedSets ?? [] } }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  const { error } = await supabase
    .from('workout_sessions')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: true, id });
}
