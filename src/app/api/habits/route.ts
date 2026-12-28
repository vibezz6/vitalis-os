import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const ToggleHabitSchema = z.object({
  habit_key: z.string().trim().min(1).max(48),
  day_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = ToggleHabitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid habit toggle' }, { status: 400 });
  }

  const dayDate = parsed.data.day_date || new Date().toISOString().slice(0, 10);
  const { data: existing } = await supabase
    .from('habit_logs')
    .select('*')
    .eq('user_id', user.id)
    .eq('day_date', dayDate)
    .eq('habit_key', parsed.data.habit_key)
    .maybeSingle();

  if (existing) {
    const nextCompleted = !existing.completed;
    const { data, error } = await supabase
      .from('habit_logs')
      .update({ completed: nextCompleted, logged_at: new Date().toISOString() })
      .eq('id', existing.id)
      .eq('user_id', user.id)
      .select('*')
      .single();
    if (error) {
      metric('habits.toggled', 1, { outcome: 'error' });
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    metric('habits.toggled', 1, { outcome: 'success' });
    return NextResponse.json({ habit: data });
  }

  const { data, error } = await supabase
    .from('habit_logs')
    .insert({
      user_id: user.id,
      day_date: dayDate,
      habit_key: parsed.data.habit_key,
      completed: true,
    })
    .select('*')
    .single();

  if (error) {
    metric('habits.toggled', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  metric('habits.toggled', 1, { outcome: 'success' });
  return NextResponse.json({ habit: data }, { status: 201 });
}
