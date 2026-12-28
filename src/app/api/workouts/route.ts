import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { estimate1RM } from '@/lib/gym/catalog';

const SetInputSchema = z.object({
  exercise_slug: z.string().min(1).max(64),
  exercise_name: z.string().min(1).max(120),
  equipment: z.string().min(1).max(64),
  muscle_group: z.enum(['chest', 'back', 'shoulders', 'arms', 'core', 'legs']),
  set_number: z.number().int().min(1),
  reps: z.number().int().min(1).max(500),
  weight_lb: z.number().min(0).max(2000),
  rpe: z.number().min(1).max(10).optional().nullable(),
  peak_hr: z.number().int().min(40).max(240).optional().nullable(),
  recovery_hr: z.number().int().min(40).max(240).optional().nullable(),
  rest_seconds: z.number().int().min(0).max(1800).optional().nullable(),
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
  const slugs = Array.from(new Set(sets.map((s) => s.exercise_slug)));

  // Fetch existing PRs for exercises in this workout to flag new PRs automatically
  const { data: existingPrRows } = await supabase
    .from('personal_records')
    .select('*')
    .eq('user_id', user.id)
    .in('exercise_slug', slugs);

  const prMap = new Map(
    (existingPrRows ?? []).map((row) => [
      row.exercise_slug,
      {
        exercise_name: row.exercise_name,
        max_weight_lb: Number(row.max_weight_lb),
        max_reps: row.max_reps,
        best_est_1rm: Number(row.best_est_1rm),
        best_set_volume: Number(row.best_set_volume),
        dirty: false,
        isNewPr: false,
        reason: '',
      },
    ]),
  );

  const annotatedSets = sets.map((s) => {
    const est1rm = estimate1RM(s.weight_lb, s.reps);
    const setVol = s.reps * (s.weight_lb > 0 ? s.weight_lb : 1);
    const prev = prMap.get(s.exercise_slug);
    let isPr = false;

    if (!prev) {
      prMap.set(s.exercise_slug, {
        exercise_name: s.exercise_name,
        max_weight_lb: s.weight_lb,
        max_reps: s.reps,
        best_est_1rm: est1rm,
        best_set_volume: setVol,
        dirty: true,
        isNewPr: true,
        reason: s.weight_lb > 0 ? `First PR (${s.weight_lb} lb × ${s.reps})` : `First PR (${s.reps} reps)`,
      });
      isPr = true;
    } else {
      const reasons: string[] = [];
      if (s.weight_lb > prev.max_weight_lb) {
        prev.max_weight_lb = s.weight_lb;
        reasons.push(`Weight PR: ${s.weight_lb} lb`);
      }
      if (s.reps > prev.max_reps) {
        prev.max_reps = s.reps;
        reasons.push(`Rep PR: ${s.reps} reps`);
      }
      if (est1rm > prev.best_est_1rm) {
        prev.best_est_1rm = est1rm;
        reasons.push(`Est 1RM PR: ${est1rm} lb`);
      }
      if (setVol > prev.best_set_volume) {
        prev.best_set_volume = setVol;
        if (reasons.length === 0) reasons.push(`Volume PR`);
      }
      if (reasons.length > 0) {
        prev.dirty = true;
        prev.isNewPr = true;
        prev.reason = reasons[0];
        isPr = true;
      }
    }

    return { ...s, is_pr: isPr };
  });

  const musclesWorked = Array.from(new Set(sets.map((s) => s.muscle_group)));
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
    return NextResponse.json(
      { error: sessionErr?.message || 'Failed to save session' },
      { status: 500 },
    );
  }

  const { data: insertedSets, error: setsErr } = await supabase
    .from('workout_sets')
    .insert(
      annotatedSets.map((s) => ({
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

  // Upsert newly broken Personal Records
  const newPrs: Array<{ exerciseSlug: string; exerciseName: string; reason: string }> = [];
  const prUpserts = [];
  for (const [slug, rec] of prMap.entries()) {
    if (!rec.dirty) continue;
    prUpserts.push({
      user_id: user.id,
      exercise_slug: slug,
      exercise_name: rec.exercise_name,
      max_weight_lb: rec.max_weight_lb,
      max_reps: rec.max_reps,
      best_est_1rm: rec.best_est_1rm,
      best_set_volume: rec.best_set_volume,
      achieved_at: nowIso,
      updated_at: nowIso,
    });
    if (rec.isNewPr) {
      newPrs.push({ exerciseSlug: slug, exerciseName: rec.exercise_name, reason: rec.reason });
    }
  }

  if (prUpserts.length > 0) {
    await supabase
      .from('personal_records')
      .upsert(prUpserts, { onConflict: 'user_id,exercise_slug' });
  }

  metric('workouts.saved', 1, { outcome: 'success' });
  if (newPrs.length > 0) {
    metric('workouts.pr_achieved', newPrs.length, { outcome: 'success' });
  }

  return NextResponse.json(
    { session: { ...session, sets: insertedSets ?? [] }, newPrs },
    { status: 201 },
  );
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
