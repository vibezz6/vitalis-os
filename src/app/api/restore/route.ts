import { WORKOUT_SET_COLUMNS } from '@/lib/api/columns';
import { statusForDbError, safeApiError, safeErrorMessage } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { computeSetVolumeLb, estimate1RM } from '@/lib/gym/catalog';
import { fetchAllPages } from '@/lib/os/backup';
import type { Database } from '@/types/database';
import type { ExerciseUnit, LoadType } from '@/types/os';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const THIRTY_DAYS_MS = 30 * 86_400_000;

const RestoreSchema = z.object({
  entity: z.enum(['daily_entry', 'vault_item', 'workout_session']),
  id: z.string().uuid(),
});

type RestoreEntity = z.infer<typeof RestoreSchema>['entity'];

interface RestoreItem {
  entity: RestoreEntity;
  id: string;
  label: string;
  deletedAt: string;
}


async function recomputePrsForSlugs(
  supabase: SupabaseClient<Database>,
  userId: string,
  slugs: string[],
): Promise<string | null> {
  if (slugs.length === 0) return null;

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

  if (setsErr) return safeErrorMessage(setsErr, 'Could not recompute personal records.', 'restore:pr:sets');
  if (sessionsErr) return safeErrorMessage(sessionsErr, 'Could not recompute personal records.', 'restore:pr:sessions');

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
    const { error } = await supabase
      .from('personal_records')
      .delete()
      .eq('user_id', userId)
      .in('exercise_slug', toDelete);
    if (error) return safeErrorMessage(error, 'Could not clean up personal records.', 'restore:pr:delete');
  }

  if (toUpsert.length > 0) {
    const { error } = await supabase
      .from('personal_records')
      .upsert(toUpsert, { onConflict: 'user_id,exercise_slug' });
    if (error) return safeErrorMessage(error, 'Could not update personal records.', 'restore:pr:upsert');
  }

  return null;
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const cutoff = new Date(Date.now() - THIRTY_DAYS_MS).toISOString();

  const [entries, vaultItems, sessions] = await Promise.all([
    supabase
      .from('daily_entries')
      .select('id, day_date, deleted_at')
      .eq('user_id', user.id)
      .not('deleted_at', 'is', null)
      .gte('deleted_at', cutoff)
      .order('deleted_at', { ascending: false }),
    supabase
      .from('vault_items')
      .select('id, title, deleted_at')
      .eq('user_id', user.id)
      .not('deleted_at', 'is', null)
      .gte('deleted_at', cutoff)
      .order('deleted_at', { ascending: false }),
    supabase
      .from('workout_sessions')
      .select('id, title, day_date, deleted_at')
      .eq('user_id', user.id)
      .not('deleted_at', 'is', null)
      .gte('deleted_at', cutoff)
      .order('deleted_at', { ascending: false }),
  ]);

  const queryError = entries.error || vaultItems.error || sessions.error;
  if (queryError) {
    return safeApiError(queryError, 'Could not load deleted items.', { context: 'restore:GET' });
  }

  const items: RestoreItem[] = [
    ...(entries.data ?? []).flatMap((row) =>
      row.deleted_at
        ? [
            {
              entity: 'daily_entry' as const,
              id: row.id,
              label: row.day_date,
              deletedAt: row.deleted_at,
            },
          ]
        : [],
    ),
    ...(vaultItems.data ?? []).flatMap((row) =>
      row.deleted_at
        ? [
            {
              entity: 'vault_item' as const,
              id: row.id,
              label: row.title,
              deletedAt: row.deleted_at,
            },
          ]
        : [],
    ),
    ...(sessions.data ?? []).flatMap((row) =>
      row.deleted_at
        ? [
            {
              entity: 'workout_session' as const,
              id: row.id,
              label: `${row.title} · ${row.day_date}`,
              deletedAt: row.deleted_at,
            },
          ]
        : [],
    ),
  ].sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : 0));

  return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  let outcome: 'success' | 'error' | 'unauthorized' = 'error';
  let entity: RestoreEntity | 'unknown' = 'unknown';

  try {
    const { supabase, user } = await getAuthenticatedOwner();
    if (!user) {
      outcome = 'unauthorized';
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const body = await request.json().catch(() => null);
    const parsed = RestoreSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid restore payload' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    entity = parsed.data.entity;
    const { data, error } = await supabase.rpc('restore_soft_deleted', {
      p_entity: parsed.data.entity,
      p_id: parsed.data.id,
    });

    if (error) {
      return safeApiError(error, 'Could not restore item.', {
        status: statusForDbError(error.code),
        context: 'restore:POST',
      });
    }

    if (data !== true) {
      return NextResponse.json(
        { error: 'Deleted item not found' },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }

    if (parsed.data.entity === 'workout_session') {
      const { data: restoredSets, error: restoredSetsErr } = await supabase
        .from('workout_sets')
        .select('exercise_slug')
        .eq('user_id', user.id)
        .eq('session_id', parsed.data.id);
      if (restoredSetsErr) {
        return safeApiError(restoredSetsErr, 'Could not load restored workout sets.', { context: 'restore:POST:sets' });
      }
      const slugs = Array.from(new Set((restoredSets ?? []).map((row) => row.exercise_slug)));
      const prError = await recomputePrsForSlugs(supabase, user.id, slugs);
      if (prError) {
        return NextResponse.json(
          { error: prError },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }
    }

    outcome = 'success';
    return NextResponse.json({ ok: true, restored: data }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error('OS restore error:', err);
    return NextResponse.json(
      { error: 'Failed to restore item' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  } finally {
    metric('os.restore', 1, { entity, outcome });
  }
}
