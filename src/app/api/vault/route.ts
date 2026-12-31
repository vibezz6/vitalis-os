import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const VaultKindSchema = z.enum(['article', 'video', 'book', 'tool', 'reference']);
const VaultStatusSchema = z.enum(['queued', 'active', 'done']);
const HttpUrlPattern = /^https?:\/\//i;

function normalizeVaultUrl(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const VaultUrlSchema = z
  .union([z.string().max(2000), z.null()])
  .optional()
  .transform(normalizeVaultUrl)
  .refine((value) => value == null || HttpUrlPattern.test(value), {
    message: 'URL must start with http:// or https://',
  });

const CreateVaultSchema = z.object({
  id: UuidString.optional(),
  title: z.string().trim().min(1).max(200),
  url: VaultUrlSchema,
  kind: VaultKindSchema.optional().default('article'),
  notes: z.string().max(4000).nullable().optional(),
  goal_id: UuidString.nullable().optional(),
  sort_order: z.number().int().optional(),
});

const PatchVaultSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update'),
    id: UuidString,
    title: z.string().trim().min(1).max(200).optional(),
    url: VaultUrlSchema,
    kind: VaultKindSchema.optional(),
    notes: z.string().max(4000).nullable().optional(),
    goal_id: UuidString.nullable().optional(),
    sort_order: z.number().int().optional(),
    takeaway: z.string().max(1000).nullable().optional(),
  }),
  z.object({
    action: z.literal('status'),
    id: UuidString,
    status: VaultStatusSchema,
    day_date: DateString,
  }),
  z.object({
    action: z.literal('review'),
    id: UuidString,
    review_action: z.enum(['schedule', 'keep', 'later', 'dismiss']),
    day_date: DateString,
    takeaway: z.string().max(1000).nullable().optional(),
  }),
]);

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  return 500;
}

export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (id) {
    if (!UuidString.safeParse(id).success) {
      return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
    }
    const { data, error } = await supabase
      .from('vault_items')
      .select('*')
      .eq('id', id)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Vault item not found' }, { status: 404 });
    return NextResponse.json({ item: data });
  }

  const { data, error } = await supabase
    .from('vault_items')
    .select('*')
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateVaultSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid vault item fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('vault_items')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ item: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('vault_items')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      title: parsed.data.title,
      url: parsed.data.url ?? null,
      kind: parsed.data.kind,
      notes: parsed.data.notes ?? null,
      goal_id: parsed.data.goal_id ?? null,
      sort_order: parsed.data.sort_order ?? 0,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('vault_items')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .is('deleted_at', null)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ item: raced }, { status: 200 });
      }
    }
    metric('vault.created', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  metric('vault.created', 1, { outcome: 'success' });
  return NextResponse.json({ item: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchVaultSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid vault patch payload' }, { status: 400 });
  }

  const payload = parsed.data;

  if (payload.action === 'update') {
    const { action: _action, id, ...fields } = payload;
    void _action;

    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );

    const { data, error } = await supabase
      .from('vault_items')
      .update({
        ...patch,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .select('*')
      .maybeSingle();

    if (error) {
      metric('vault.updated', 1, { outcome: 'error' });
      return NextResponse.json(
        { error: error.message },
        { status: statusForDbError(error.code) },
      );
    }
    if (!data) {
      metric('vault.updated', 1, { outcome: 'error' });
      return NextResponse.json({ error: 'Vault item not found' }, { status: 404 });
    }

    metric('vault.updated', 1, { outcome: 'success' });
    return NextResponse.json({ item: data });
  }

  if (payload.action === 'review') {
    const { data, error } = await supabase.rpc('advance_vault_review', {
      p_id: payload.id,
      p_action: payload.review_action,
      p_day_date: payload.day_date,
      p_takeaway:
        payload.takeaway !== undefined
          ? (payload.takeaway ?? '')
          : (null as unknown as string),
    });

    if (error || !data) {
      metric('vault.reviewed', 1, { outcome: 'error' });
      return NextResponse.json(
        { error: error?.message || 'Could not advance vault review' },
        { status: statusForDbError(error?.code) },
      );
    }

    metric('vault.reviewed', 1, { outcome: 'success' });
    return NextResponse.json({ item: data });
  }

  const { data, error } = await supabase.rpc('set_vault_item_status', {
    p_id: payload.id,
    p_status: payload.status,
    p_day_date: payload.day_date,
  });

  if (error || !data) {
    metric('vault.status', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error?.message || 'Could not update vault item status' },
      { status: statusForDbError(error?.code) },
    );
  }

  metric('vault.status', 1, { outcome: 'success' });
  return NextResponse.json({ item: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const permanent = url.searchParams.get('permanent') === '1';
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = permanent
    ? await supabase
        .from('vault_items')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id)
        .select('id')
        .maybeSingle()
    : await supabase
        .from('vault_items')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', user.id)
        .is('deleted_at', null)
        .select('id')
        .maybeSingle();

  if (error) {
    metric('vault.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    metric('vault.deleted', 1, { outcome: 'error' });
    return NextResponse.json({ error: 'Vault item not found' }, { status: 404 });
  }

  metric('vault.deleted', 1, { outcome: 'success' });
  return NextResponse.json({ deleted: true, id });
}
