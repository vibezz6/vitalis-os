import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';

const CreateHydrationSchema = z.object({
  id: z.string().uuid().optional(),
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

  let dayDate = parsed.data.day_date;
  if (!dayDate) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('timezone')
      .eq('id', user.id)
      .maybeSingle();
    const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
    dayDate = formatDateInTimeZone(new Date(), tz);
  }

  // Idempotent insert when client supplies a UUID
  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('hydration_logs')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ log: existing }, { status: 200 });
    }
  }

  const insertPayload = {
    ...(parsed.data.id ? { id: parsed.data.id } : {}),
    user_id: user.id,
    day_date: dayDate,
    amount_ml: parsed.data.amount_ml,
    drink_type: parsed.data.drink_type,
  };

  const { data, error } = await supabase
    .from('hydration_logs')
    .insert(insertPayload)
    .select('*')
    .single();

  if (error?.code === '23505' && parsed.data.id) {
    const { data: raced } = await supabase
      .from('hydration_logs')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (raced) {
      metric('hydration.logged', 1, { outcome: 'idempotent' });
      return NextResponse.json({ log: raced }, { status: 200 });
    }
  }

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
  let dayDate = url.searchParams.get('day_date');

  if (!id) {
    if (!dayDate) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('timezone')
        .eq('id', user.id)
        .maybeSingle();
      const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
      dayDate = formatDateInTimeZone(new Date(), tz);
    }

    const { data: latest, error: latestError } = await supabase
      .from('hydration_logs')
      .select('id')
      .eq('user_id', user.id)
      .eq('day_date', dayDate)
      .order('logged_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latestError) return NextResponse.json({ error: latestError.message }, { status: 500 });
    if (!latest) return NextResponse.json({ deleted: false });
    const { error: deleteError } = await supabase
      .from('hydration_logs')
      .delete()
      .eq('id', latest.id)
      .eq('user_id', user.id);
    if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 });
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
