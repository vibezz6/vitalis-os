import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();

const ToggleHabitLogSchema = z.object({
  id: UuidString,
  habit_id: UuidString,
  day_date: DateString,
  completed: z.boolean(),
});

const SetHabitExemptSchema = z.object({
  action: z.literal('set_exempt'),
  habit_id: UuidString,
  day_date: DateString,
  exempt_reason: z.enum(['planned_rest', 'travel']).nullable(),
});

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  return 500;
}

export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const limitRaw = url.searchParams.get('limit');

  if (from && !DateString.safeParse(from).success) {
    return NextResponse.json({ error: 'Invalid from date' }, { status: 400 });
  }
  if (to && !DateString.safeParse(to).success) {
    return NextResponse.json({ error: 'Invalid to date' }, { status: 400 });
  }
  if (from && to && from > to) {
    return NextResponse.json({ error: 'from must be on or before to' }, { status: 400 });
  }

  let limit = 500;
  if (limitRaw != null) {
    const parsedLimit = Number(limitRaw);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      return NextResponse.json({ error: 'Invalid limit' }, { status: 400 });
    }
    limit = Math.min(parsedLimit, 2500);
  }

  let query = supabase
    .from('habit_logs')
    .select('*')
    .eq('user_id', user.id)
    .order('day_date', { ascending: false })
    .limit(limit);

  if (from) query = query.gte('day_date', from);
  if (to) query = query.lte('day_date', to);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ logs: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);

  if (body && typeof body === 'object' && 'action' in body && body.action === 'set_exempt') {
    const exemptParsed = SetHabitExemptSchema.safeParse(body);
    if (!exemptParsed.success) {
      metric('habits.exempt.saved', 1, { outcome: 'error' });
      return NextResponse.json({ error: 'Invalid habit exemption fields' }, { status: 400 });
    }

    if (exemptParsed.data.exempt_reason === null) {
      const { error: clearErr } = await supabase
        .from('habit_logs')
        .delete()
        .eq('user_id', user.id)
        .eq('habit_id', exemptParsed.data.habit_id)
        .eq('day_date', exemptParsed.data.day_date)
        .eq('completed', false);

      if (clearErr) {
        metric('habits.exempt.saved', 1, { outcome: 'error' });
        return NextResponse.json(
          { error: clearErr.message || 'Could not clear habit exemption' },
          { status: statusForDbError(clearErr.code) },
        );
      }

      metric('habits.exempt.saved', 1, { outcome: 'success' });
      return NextResponse.json({ log: null, cleared: true });
    }

    const { data, error } = await supabase.rpc('set_habit_log_exempt', {
      p_habit_id: exemptParsed.data.habit_id,
      p_day_date: exemptParsed.data.day_date,
      p_exempt_reason: exemptParsed.data.exempt_reason,
    });

    if (error || !data) {
      metric('habits.exempt.saved', 1, { outcome: 'error' });
      return NextResponse.json(
        { error: error?.message || 'Could not save habit exemption' },
        { status: statusForDbError(error?.code) },
      );
    }

    metric('habits.exempt.saved', 1, { outcome: 'success' });
    return NextResponse.json({ log: data });
  }

  const parsed = ToggleHabitLogSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid habit log fields' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('toggle_habit_log', {
    p_id: parsed.data.id,
    p_habit_id: parsed.data.habit_id,
    p_day_date: parsed.data.day_date,
    p_completed: parsed.data.completed,
  });

  if (error || !data) {
    metric('habits.toggled', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error?.message || 'Could not toggle habit log' },
      { status: statusForDbError(error?.code) },
    );
  }

  metric('habits.toggled', 1, { outcome: 'success' });
  return NextResponse.json({ log: data });
}
