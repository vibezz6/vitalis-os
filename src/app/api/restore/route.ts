import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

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

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '42501') return 401;
  return 500;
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
    return NextResponse.json(
      { error: queryError.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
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
      return NextResponse.json(
        { error: error.message },
        { status: statusForDbError(error.code), headers: NO_STORE_HEADERS },
      );
    }

    if (data !== true) {
      return NextResponse.json(
        { error: 'Deleted item not found' },
        { status: 404, headers: NO_STORE_HEADERS },
      );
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
