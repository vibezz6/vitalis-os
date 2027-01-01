import { WORKOUT_SESSION_COLUMNS, WORKOUT_SET_COLUMNS } from '@/lib/api/columns';
import { noStoreJson, safeApiError } from '@/lib/api/http';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { computeSetVolumeLb, estimate1RM, EXERCISE_CATALOG } from '@/lib/gym/catalog';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import { fetchAllPages } from '@/lib/os/backup';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { ExerciseUnit, LoadType, WorkoutSet } from '@/types/os';

const SetInputFields = {
  exercise_slug: z.string().min(1).max(64),
  exercise_name: z.string().min(1).max(120),
  equipment: z.string().min(1).max(64),
  muscle_group: z.enum(['chest', 'back', 'shoulders', 'arms', 'core', 'legs']),
  load_type: z.enum(['bodyweight', 'added', 'per_hand', 'total']).default('total'),
  unit: z.enum(['reps', 'sec']).default('reps'),
  set_number: z.number().int().min(1),
  reps: z.number().int().min(1).max(1800),
  weight_lb: z.number().min(0).max(2000),
  rpe: z.number().min(1).max(10).optional().nullable(),
};

const SetInputSchema = z.object({
  ...SetInputFields,
  is_warmup: z.boolean().optional().default(false),
});

const PatchSetInputSchema = z.object({
  ...SetInputFields,
  is_warmup: z.boolean().optional(),
});

const CreateWorkoutSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(120),
  focus: z.string().trim().max(120).optional().nullable(),
  day_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  started_at: z.string().optional(),
  duration_min: z.number().int().min(1).max(360).optional().nullable(),
  recovery_at_start: z.number().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  sets: z.array(SetInputSchema).min(1).max(150),
});

const PatchWorkoutSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000).optional().nullable(),
  sets: z.array(PatchSetInputSchema).min(1).max(150),
});

async function recomputePrsForSlugs(
  supabase: SupabaseClient<Database>,
  userId: string,
  slugs: string[],
) {
  if (slugs.length === 0) return;

  const [{ data: remainingSets, error: setsErr }, { data: liveSessions, error: sessionsErr }] =
    await Promise.all([
      fetchAllPages<Database['public']['Tables']['workout_sets']['Row']>(() =>
        supabase
          .from('workout_sets')
          .select(WORKOUT_SET_COLUMNS)
          .eq('user_id', userId)
          .in('exercise_slug', slugs)
          .order('id', { ascending: true }),
      ),
      fetchAllPages<{ id: string }>(() =>
        supabase
          .from('workout_sessions')
          .select('id')
          .eq('user_id', userId)
          .is('deleted_at', null)
          .order('id', { ascending: true }),
      ),
    ]);

  if (setsErr || sessionsErr) return;

  const liveSessionIds = new Set((liveSessions ?? []).map((session) => session.id));
  const bySlug = new Map<string, Database['public']['Tables']['workout_sets']['Row'][]>();
  for (const row of remainingSets ?? []) {
    if (row.is_warmup === true) continue;
    if (!liveSessionIds.has(row.session_id)) continue;
    const arr = bySlug.get(row.exercise_slug) ?? [];
    arr.push(row);
    bySlug.set(row.exercise_slug, arr);
  }

  const toDelete: string[] = [];
  const toUpsert: Database['public']['Tables']['personal_records']['Insert'][] = [];
  const nowIso = new Date().toISOString();

  for (const slug of slugs) {
    const rows = bySlug.get(slug) ?? [];
    if (rows.length === 0) {
      toDelete.push(slug);
      continue;
    }

    let maxWeight = 0;
    let maxReps = 0;
    let best1rm = 0;
    let bestVol = 0;
    let latestName = rows[0].exercise_name;
    let achievedAt = rows[0].completed_at;

    for (const r of rows) {
      const w = Number(r.weight_lb || 0);
      const est = r.unit === 'sec' ? 0 : estimate1RM(w, r.reps);
      const vol = computeSetVolumeLb({
        reps: r.reps,
        weightLb: w,
        loadType: (r.load_type as LoadType) || 'total',
        unit: (r.unit as ExerciseUnit) || 'reps',
      });
      if (w > maxWeight) maxWeight = w;
      if (r.reps > maxReps) maxReps = r.reps;
      if (est > best1rm) best1rm = est;
      if (vol > bestVol) bestVol = vol;
      if (r.completed_at > achievedAt) {
        achievedAt = r.completed_at;
        latestName = r.exercise_name;
      }
    }

    toUpsert.push({
      user_id: userId,
      exercise_slug: slug,
      exercise_name: latestName,
      max_weight_lb: maxWeight,
      max_reps: maxReps,
      best_est_1rm: best1rm,
      best_set_volume: bestVol,
      achieved_at: achievedAt,
      updated_at: nowIso,
    });
  }

  if (toDelete.length > 0) {
    await supabase
      .from('personal_records')
      .delete()
      .eq('user_id', userId)
      .in('exercise_slug', toDelete);
  }

  if (toUpsert.length > 0) {
    await supabase
      .from('personal_records')
      .upsert(toUpsert, { onConflict: 'user_id,exercise_slug' });
  }
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const { data: sessions, error } = await supabase
    .from('workout_sessions')
    .select(WORKOUT_SESSION_COLUMNS)
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .order('started_at', { ascending: false })
    .limit(150);

  if (error) return safeApiError(error, 'Could not load workouts.', { context: 'workouts:GET' });

  const sessionIds = (sessions ?? []).map((session) => session.id);
  let sets: WorkoutSet[] = [];
  if (sessionIds.length > 0) {
    const { data: setRows, error: setsError } = await fetchAllPages<WorkoutSet>(() =>
      supabase
        .from('workout_sets')
        .select(WORKOUT_SET_COLUMNS)
        .eq('user_id', user.id)
        .in('session_id', sessionIds)
        .order('set_number', { ascending: true })
        .order('id', { ascending: true }),
    );
    if (setsError) return safeApiError(setsError, 'Could not load workout sets.', { context: 'workouts:GET:sets' });
    sets = setRows ?? [];
  }

  const setsBySession = new Map<string, WorkoutSet[]>();
  for (const set of sets) {
    const list = setsBySession.get(set.session_id) ?? [];
    list.push(set);
    setsBySession.set(set.session_id, list);
  }

  return noStoreJson({
    sessions: (sessions ?? []).map((session) => ({
      ...session,
      sets: setsBySession.get(session.id) ?? [],
    })),
  });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateWorkoutSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson(
      { error: 'Please complete at least one valid set before finishing.' },
      { status: 400 },
    );
  }

  const { sets, ...meta } = parsed.data;

  // Idempotent session save when client supplies session UUID
  if (meta.id) {
    const { data: existingSession } = await supabase
      .from('workout_sessions')
      .select(WORKOUT_SESSION_COLUMNS)
      .eq('id', meta.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existingSession) {
      const { data: existingSets } = await supabase
        .from('workout_sets')
        .select(WORKOUT_SET_COLUMNS)
        .eq('session_id', existingSession.id)
        .eq('user_id', user.id)
        .order('set_number', { ascending: true });
      return noStoreJson(
        { session: { ...existingSession, sets: existingSets ?? [] }, newPrs: [], baselinesLogged: [] },
        { status: 200 },
      );
    }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', user.id)
    .maybeSingle();
  const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';

  const endedIso = new Date().toISOString();
  const startedIso = meta.started_at || endedIso;
  const dayDate = meta.day_date || formatDateInTimeZone(startedIso, tz);

  const slugs = Array.from(new Set(sets.map((s) => s.exercise_slug)));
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
        hadPrior: true,
        brokePr: false,
        reason: '',
      },
    ]),
  );

  const annotatedSets = sets.map((s) => {
    if (s.is_warmup === true) {
      return { ...s, is_pr: false, is_warmup: true };
    }

    const est1rm = s.unit === 'sec' ? 0 : estimate1RM(s.weight_lb, s.reps);
    const setVol = computeSetVolumeLb({
      reps: s.reps,
      weightLb: s.weight_lb,
      loadType: s.load_type,
      unit: s.unit,
    });
    const prev = prMap.get(s.exercise_slug);
    let isPr = false;

    if (!prev) {
      // First time logging this movement -> save starting baseline without fake PR celebration
      prMap.set(s.exercise_slug, {
        exercise_name: s.exercise_name,
        max_weight_lb: s.weight_lb,
        max_reps: s.reps,
        best_est_1rm: est1rm,
        best_set_volume: setVol,
        dirty: true,
        hadPrior: false,
        brokePr: false,
        reason: '',
      });
    } else if (!prev.hadPrior) {
      // Update first-session baseline silently across multiple sets in the same first session
      if (s.weight_lb > prev.max_weight_lb) prev.max_weight_lb = s.weight_lb;
      if (s.reps > prev.max_reps) prev.max_reps = s.reps;
      if (est1rm > prev.best_est_1rm) prev.best_est_1rm = est1rm;
      if (setVol > prev.best_set_volume) prev.best_set_volume = setVol;
    } else {
      const reasons: string[] = [];
      if (s.weight_lb > prev.max_weight_lb) {
        prev.max_weight_lb = s.weight_lb;
        reasons.push(`Weight PR · ${s.weight_lb} lb`);
      }
      if (est1rm > prev.best_est_1rm && s.weight_lb > 0) {
        prev.best_est_1rm = est1rm;
        reasons.push(`Est 1RM PR · ${est1rm} lb`);
      }
      if (s.weight_lb === 0 && s.reps > prev.max_reps) {
        prev.max_reps = s.reps;
        reasons.push(s.unit === 'sec' ? `Hold PR · ${s.reps}s` : `Rep PR · ${s.reps} reps`);
      } else if (s.reps > prev.max_reps) {
        prev.max_reps = s.reps;
        prev.dirty = true;
      }
      if (setVol > prev.best_set_volume) {
        prev.best_set_volume = setVol;
      }
      if (reasons.length > 0) {
        prev.dirty = true;
        prev.brokePr = true;
        prev.reason = reasons[0];
        isPr = true;
      }
    }

    return { ...s, is_pr: isPr, is_warmup: Boolean(s.is_warmup) };
  });

  // Include both primary and catalog secondary muscles in muscles_worked
  const catalogBySlug = new Map(EXERCISE_CATALOG.map((e) => [e.slug, e]));
  const muscleSet = new Set<string>();
  for (const s of sets) {
    muscleSet.add(s.muscle_group);
    const def = catalogBySlug.get(s.exercise_slug);
    for (const sec of def?.secondaryMuscles ?? []) {
      muscleSet.add(sec);
    }
  }
  const musclesWorked = Array.from(muscleSet);

  // Accurate weighted volume (bodyweight & timed holds contribute 0 lb)
  const totalVolumeLb = Math.round(
    sets.reduce(
      (acc, s) =>
        s.is_warmup === true
          ? acc
          : acc +
            computeSetVolumeLb({
              reps: s.reps,
              weightLb: s.weight_lb,
              loadType: s.load_type,
              unit: s.unit,
            }),
      0,
    ),
  );

  const { data: session, error: sessionErr } = await supabase
    .from('workout_sessions')
    .insert({
      ...(meta.id ? { id: meta.id } : {}),
      user_id: user.id,
      day_date: dayDate,
      title: meta.title,
      focus: meta.focus ?? null,
      started_at: startedIso,
      ended_at: endedIso,
      duration_min: meta.duration_min ?? null,
      recovery_at_start: meta.recovery_at_start ?? null,
      total_volume_lb: totalVolumeLb,
      muscles_worked: musclesWorked,
      notes: meta.notes ?? null,
    })
    .select(WORKOUT_SESSION_COLUMNS)
    .single();

  if (sessionErr || !session) {
    metric('workouts.saved', 1, { outcome: 'error' });
    return safeApiError(sessionErr, 'Failed to save workout session.', { context: 'workouts:POST:session' });
  }

  const { data: insertedSets, error: setsErr } = await supabase
    .from('workout_sets')
    .insert(
      annotatedSets.map((s) => ({
        user_id: user.id,
        session_id: session.id,
        ...s,
        is_warmup: Boolean(s.is_warmup),
      })),
    )
    .select(WORKOUT_SET_COLUMNS);

  if (setsErr) {
    // Clean up orphaned empty session row
    await supabase.from('workout_sessions').delete().eq('id', session.id).eq('user_id', user.id);
    metric('workouts.saved', 1, { outcome: 'error' });
    return safeApiError(setsErr, 'Failed to save workout sets.', { context: 'workouts:POST:sets' });
  }

  const newPrs: Array<{ exerciseSlug: string; exerciseName: string; reason: string }> = [];
  const prUpserts: Database['public']['Tables']['personal_records']['Insert'][] = [];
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
      achieved_at: endedIso,
      updated_at: endedIso,
    });
    if (rec.brokePr) {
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

  return noStoreJson(
    { session: { ...session, sets: insertedSets ?? [] }, newPrs },
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchWorkoutSchema.safeParse(body);
  if (!parsed.success) {
    metric('workouts.updated', 1, { outcome: 'error' });
    return noStoreJson({ error: 'Invalid workout edit payload' }, { status: 400 });
  }

  const { id, title, notes, sets } = parsed.data;

  const { data: existingSession, error: sessionLookupErr } = await supabase
    .from('workout_sessions')
    .select(WORKOUT_SESSION_COLUMNS)
    .eq('id', id)
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (sessionLookupErr) {
    metric('workouts.updated', 1, { outcome: 'error' });
    return safeApiError(sessionLookupErr, 'Could not load workout session.', { context: 'workouts:PATCH:lookup' });
  }
  if (!existingSession) {
    metric('workouts.updated', 1, { outcome: 'error' });
    return noStoreJson({ error: 'Workout session not found' }, { status: 404 });
  }

  const { data: oldSets, error: oldSetsErr } = await supabase
    .from('workout_sets')
    .select(WORKOUT_SET_COLUMNS)
    .eq('session_id', id)
    .eq('user_id', user.id);

  if (oldSetsErr) {
    metric('workouts.updated', 1, { outcome: 'error' });
    return safeApiError(oldSetsErr, 'Could not load workout sets.', { context: 'workouts:PATCH:old_sets' });
  }

  const preservedSets = oldSets ?? [];
  const oldSlugs = preservedSets.map((s) => s.exercise_slug);
  const newSlugs = sets.map((s) => s.exercise_slug);
  const allAffectedSlugs = Array.from(new Set([...oldSlugs, ...newSlugs]));

  const catalogBySlug = new Map(EXERCISE_CATALOG.map((e) => [e.slug, e]));
  const muscleSet = new Set<string>();
  for (const s of sets) {
    muscleSet.add(s.muscle_group);
    const def = catalogBySlug.get(s.exercise_slug);
    for (const sec of def?.secondaryMuscles ?? []) {
      muscleSet.add(sec);
    }
  }
  const musclesWorked = Array.from(muscleSet);

  const totalVolumeLb = Math.round(
    sets.reduce(
      (acc, s) =>
        s.is_warmup === true
          ? acc
          : acc +
            computeSetVolumeLb({
              reps: s.reps,
              weightLb: s.weight_lb,
              loadType: s.load_type,
              unit: s.unit,
            }),
      0,
    ),
  );

  const sessionPatch: Database['public']['Tables']['workout_sessions']['Update'] = {
    title,
    total_volume_lb: totalVolumeLb,
    muscles_worked: musclesWorked,
  };
  if (notes !== undefined) {
    sessionPatch.notes = notes;
  }

  const { data: updatedSession, error: updateErr } = await supabase
    .from('workout_sessions')
    .update(sessionPatch)
    .eq('id', id)
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .select(WORKOUT_SESSION_COLUMNS)
    .maybeSingle();

  if (updateErr || !updatedSession) {
    metric('workouts.updated', 1, { outcome: 'error' });
    return safeApiError(updateErr, 'Failed to update workout session.', { context: 'workouts:PATCH:update' });
  }

  const { error: deleteSetsErr } = await supabase
    .from('workout_sets')
    .delete()
    .eq('session_id', id)
    .eq('user_id', user.id);

  if (deleteSetsErr) {
    metric('workouts.updated', 1, { outcome: 'error' });
    return safeApiError(deleteSetsErr, 'Failed to replace workout sets.', { context: 'workouts:PATCH:delete_sets' });
  }

  const { data: insertedSets, error: insertSetsErr } = await supabase
    .from('workout_sets')
    .insert(
      sets.map((s) => ({
        user_id: user.id,
        session_id: id,
        exercise_slug: s.exercise_slug,
        exercise_name: s.exercise_name,
        equipment: s.equipment,
        muscle_group: s.muscle_group,
        load_type: s.load_type,
        unit: s.unit,
        set_number: s.set_number,
        reps: s.reps,
        weight_lb: s.weight_lb,
        rpe: s.rpe ?? null,
        is_warmup: Boolean(s.is_warmup),
        is_pr: false,
      })),
    )
    .select(WORKOUT_SET_COLUMNS);

  if (insertSetsErr) {
    if (preservedSets.length > 0) {
      await supabase.from('workout_sets').insert(preservedSets);
    }
    metric('workouts.updated', 1, { outcome: 'error' });
    return safeApiError(insertSetsErr, 'Failed to save updated workout sets.', { context: 'workouts:PATCH:insert_sets' });
  }

  await recomputePrsForSlugs(supabase, user.id, allAffectedSlugs);

  metric('workouts.updated', 1, { outcome: 'success' });
  return noStoreJson({
    session: { ...updatedSession, sets: insertedSets ?? [] },
  });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const permanent = url.searchParams.get('permanent') === '1';
  if (!id) return noStoreJson({ error: 'Missing id' }, { status: 400 });

  // Capture affected exercise slugs before delete so PRs stay accurate
  const { data: affectedSets } = await supabase
    .from('workout_sets')
    .select('exercise_slug')
    .eq('session_id', id)
    .eq('user_id', user.id);

  const affectedSlugs = Array.from(new Set((affectedSets ?? []).map((s) => s.exercise_slug)));

  if (permanent) {
    const { error } = await supabase
      .from('workout_sessions')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) return safeApiError(error, 'Could not delete workout set.', { context: 'workouts:DELETE:set' });
  } else {
    const { data, error } = await supabase
      .from('workout_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle();

    if (error) return safeApiError(error, 'Could not delete workout session.', { context: 'workouts:DELETE:session' });
    if (!data) return noStoreJson({ error: 'Workout session not found' }, { status: 404 });
  }

  await recomputePrsForSlugs(supabase, user.id, affectedSlugs);
  return noStoreJson({ deleted: true, id });
}
