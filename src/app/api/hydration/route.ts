import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const CreateHydrationSchema = z.object({
  amount_ml: z.number().int().min(50).max(5000),
  drink_type: z.enum(['water', 'electrolytes', 'protein', 'tea']).default('water'),
  day_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateHydrationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid hydration amount' }, { status: 400 });
  }

  const dayDate = parsed.data.day_date || new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('hydration_logs')
    .insert({
      user_id: user.id,
      day_date: dayDate,
      amount_ml: parsed.data.amount_ml,
      drink_type: parsed.data.drink_type,
    })
    .select('*')
    .single();

  if (error) {
    metric('hydration.logged', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  metric('hydration.logged', 1, { outcome: 'success' });
  return NextResponse.json({ log: data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const dayDate = url.searchParams.get('day_date') || new Date().toISOString().slice(0, 10);

  if (!id) {
    const { data: latest } = await supabase
      .from('hydration_logs')
      .select('id')
      .eq('user_id', user.id)
      .eq('day_date', dayDate)
      .order('logged_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latest) return NextResponse.json({ deleted: false });
    await supabase.from('hydration_logs').delete().eq('id', latest.id).eq('user_id', user.id);
    return NextResponse.json({ deleted: true, id: latest.id });
  }

  const { error } = await supabase
    .from('hydration_logs')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: true, id });
}
