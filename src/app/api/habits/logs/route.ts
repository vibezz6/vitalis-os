import { HABIT_LOG_COLUMNS } from '@/lib/api/columns';
import { statusForDbError, noStoreJson, safeApiError } from '@/lib/api/http';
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


export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const limitRaw = url.searchParams.get('limit');

  if (from && !DateString.safeParse(from).success) {
    return noStoreJson({ error: 'Invalid from date' }, { status: 400 });
  }
  if (to && !DateString.safeParse(to).success) {
    return noStoreJson({ error: 'Invalid to date' }, { status: 400 });
  }
  if (from && to && from > to) {
    return noStoreJson({ error: 'from must be on or before to' }, { status: 400 });
  }

  let limit = 500;
  if (limitRaw != null) {
    const parsedLimit = Number(limitRaw);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      return noStoreJson({ error: 'Invalid limit' }, { status: 400 });
    }
    limit = Math.min(parsedLimit, 2500);
  }

  let query = supabase
    .from('habit_logs')
    .select(HABIT_LOG_COLUMNS)
    .eq('user_id', user.id)
    .order('day_date', { ascending: false })
    .limit(limit);

  if (from) query = query.gte('day_date', from);
  if (to) query = query.lte('day_date', to);

  const { data, error } = await query;
  if (error) return safeApiError(error, 'Could not load habit logs.', { context: 'habits/logs:GET' });
  return noStoreJson({ logs: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);

  if (body && typeof body === 'object' && 'action' in body && body.action === 'set_exempt') {
    const exemptParsed = SetHabitExemptSchema.safeParse(body);
    if (!exemptParsed.success) {
      metric('habits.exempt.saved', 1, { outcome: 'error' });
      return noStoreJson({ error: 'Invalid habit exemption fields' }, { status: 400 });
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
        return safeApiError(clearErr, 'Could not clear habit exemption.', {
          status: statusForDbError(clearErr.code),
          context: 'habits/logs:clear_exempt',
        });
      }

      metric('habits.exempt.saved', 1, { outcome: 'success' });
      return noStoreJson({ log: null, cleared: true });
    }

    const { data, error } = await supabase.rpc('set_habit_log_exempt', {
      p_habit_id: exemptParsed.data.habit_id,
      p_day_date: exemptParsed.data.day_date,
      p_exempt_reason: exemptParsed.data.exempt_reason,
    });

    if (error || !data) {
      metric('habits.exempt.saved', 1, { outcome: 'error' });
      return safeApiError(error, 'Could not save habit exemption.', {
        status: statusForDbError(error?.code),
        context: 'habits/logs:set_exempt',
      });
    }

    metric('habits.exempt.saved', 1, { outcome: 'success' });
    return noStoreJson({ log: data });
  }

  const parsed = ToggleHabitLogSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid habit log fields' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('toggle_habit_log', {
    p_id: parsed.data.id,
    p_habit_id: parsed.data.habit_id,
    p_day_date: parsed.data.day_date,
    p_completed: parsed.data.completed,
  });

  if (error || !data) {
    metric('habits.toggled', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not toggle habit log.', {
      status: statusForDbError(error?.code),
      context: 'habits/logs:POST',
    });
  }

  metric('habits.toggled', 1, { outcome: 'success' });
  return noStoreJson({ log: data });
}
