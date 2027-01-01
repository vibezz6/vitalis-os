import { HYDRATION_LOG_COLUMNS } from '@/lib/api/columns';
import { noStoreJson, safeApiError } from '@/lib/api/http';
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
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateHydrationSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid hydration amount' }, { status: 400 });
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
      .select(HYDRATION_LOG_COLUMNS)
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return noStoreJson({ log: existing }, { status: 200 });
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
    .select(HYDRATION_LOG_COLUMNS)
    .single();

  if (error?.code === '23505' && parsed.data.id) {
    const { data: raced } = await supabase
      .from('hydration_logs')
      .select(HYDRATION_LOG_COLUMNS)
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (raced) {
      metric('hydration.logged', 1, { outcome: 'idempotent' });
      return noStoreJson({ log: raced }, { status: 200 });
    }
  }

  if (error) {
    metric('hydration.logged', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not log hydration.', { context: 'hydration:POST' });
  }

  metric('hydration.logged', 1, { outcome: 'success' });
  return noStoreJson({ log: data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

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

    if (latestError) return safeApiError(latestError, 'Could not look up hydration log.', { context: 'hydration:DELETE:latest' });
    if (!latest) return noStoreJson({ deleted: false });
    const { error: deleteError } = await supabase
      .from('hydration_logs')
      .delete()
      .eq('id', latest.id)
      .eq('user_id', user.id);
    if (deleteError) return safeApiError(deleteError, 'Could not undo hydration log.', { context: 'hydration:DELETE:undo' });
    return noStoreJson({ deleted: true, id: latest.id });
  }

  const { error } = await supabase
    .from('hydration_logs')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return safeApiError(error, 'Could not delete hydration log.', { context: 'hydration:DELETE' });
  return noStoreJson({ deleted: true, id });
}
