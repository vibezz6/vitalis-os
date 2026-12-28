import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const CreateNoteSchema = z.object({
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(10000),
  mood: z.string().trim().max(32).optional().nullable(),
  energy_level: z.number().int().min(1).max(5).optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).default([]),
  pinned: z.boolean().default(false),
  recovery_snapshot: z.number().optional().nullable(),
  sleep_snapshot: z.number().optional().nullable(),
  hydration_snapshot_ml: z.number().int().optional().nullable(),
});

const UpdateNoteSchema = CreateNoteSchema.partial().extend({
  id: z.string().uuid(),
});

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid note fields' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('personal_notes')
    .insert({
      user_id: user.id,
      ...parsed.data,
    })
    .select('*')
    .single();

  if (error) {
    metric('notes.created', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  metric('notes.created', 1, { outcome: 'success' });
  return NextResponse.json({ note: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = UpdateNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid update payload' }, { status: 400 });
  }

  const { id, ...patch } = parsed.data;
  const { data, error } = await supabase
    .from('personal_notes')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ note: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  const { error } = await supabase
    .from('personal_notes')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: true, id });
}
