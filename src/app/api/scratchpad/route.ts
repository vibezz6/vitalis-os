import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const PatchScratchpadSchema = z.object({
  body: z.string().max(20000),
});

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('scratchpad')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ scratchpad: data ?? null });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchScratchpadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid scratchpad payload' }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('scratchpad')
    .upsert(
      { user_id: user.id, body: parsed.data.body, updated_at: nowIso },
      { onConflict: 'user_id' },
    )
    .select('*')
    .single();

  if (error) {
    metric('scratchpad.saved', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  metric('scratchpad.saved', 1, { outcome: 'success' });
  return NextResponse.json({ scratchpad: data });
}
