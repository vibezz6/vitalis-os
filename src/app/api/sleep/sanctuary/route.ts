import { SLEEP_SANCTUARY_COLUMNS } from '@/lib/api/columns';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { noStoreJson, statusForDbError, safeApiError } from '@/lib/api/http';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { formatDateInTimeZone } from '@/lib/format';
import { resolveDesktopTimeZone } from '@/lib/desktop/status';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const IsoTimestamp = z.string().refine((v) => Number.isFinite(Date.parse(v)), {
  message: 'Invalid ISO timestamp',
});
const WakeHhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);

const StartSanctuarySchema = z.object({
  id: z.string().uuid().optional(),
  day_date: DateString.optional(),
  started_at: IsoTimestamp.optional(),
  planned_wake_at: IsoTimestamp.nullable().optional(),
  apps_closed_count: z.number().int().min(0).max(200).optional().default(0),
  apps_kept_open: z.array(z.string().trim().min(1).max(80)).max(50).optional().default([]),
  notes: z.string().trim().max(600).nullable().optional(),
  default_wake_hhmm: WakeHhmm.optional(),
  keep_open_apps: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
});

const CompleteSanctuarySchema = z.object({
  id: z.string().uuid(),
  actual_wake_at: IsoTimestamp.optional(),
  wake_source: z.enum(['alarm', 'whoop_early', 'manual', 'cancelled']),
  alarm_snoozes: z.number().int().min(0).max(20).optional().default(0),
  notes: z.string().trim().max(600).nullable().optional(),
});

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);

  try {
    const [sessionsRes, profileRes] = await Promise.all([
      auth.supabase
        .from('sleep_sanctuary_sessions')
        .select(SLEEP_SANCTUARY_COLUMNS)
        .eq('user_id', auth.user.id)
        .order('started_at', { ascending: false })
        .limit(30),
      auth.supabase
        .from('profiles')
        .select('sleep_default_wake_hhmm, sleep_keep_open_apps, timezone')
        .eq('id', auth.user.id)
        .maybeSingle(),
    ]);

    if (sessionsRes.error) {
      metric('sleep.sanctuary.request', 1, { method: 'GET', outcome: 'error' });
      return safeApiError(sessionsRes.error, 'Could not load sleep sessions.', { status: statusForDbError(sessionsRes.error.code), context: 'sleep/sanctuary:GET' });
    }

    const sessions = sessionsRes.data ?? [];
    const active = sessions.find((s) => s.wake_source === 'active' && !s.actual_wake_at) ?? null;

    metric('sleep.sanctuary.request', 1, { method: 'GET', outcome: 'success' });
    return noStoreJson({
      ok: true,
      active,
      sessions,
      preferences: {
        defaultWakeHhmm: profileRes.data?.sleep_default_wake_hhmm ?? '07:00',
        keepOpenApps: Array.isArray(profileRes.data?.sleep_keep_open_apps)
          ? profileRes.data.sleep_keep_open_apps
          : [],
      },
    });
  } finally {
    metric('sleep.sanctuary.duration_ms', performance.now() - startedAt, { method: 'GET' });
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);

  const body = await request.json().catch(() => null);
  const parsed = StartSanctuarySchema.safeParse(body);
  if (!parsed.success) {
    metric('sleep.sanctuary.request', 1, { method: 'POST', outcome: 'invalid' });
    return noStoreJson({ error: 'Invalid sleep sanctuary payload' }, 400);
  }

  try {
    const { data: profile } = await auth.supabase
      .from('profiles')
      .select('timezone')
      .eq('id', auth.user.id)
      .maybeSingle();

    const tz = resolveDesktopTimeZone(profile?.timezone);
    const dayDate = parsed.data.day_date ?? formatDateInTimeZone(new Date(), tz);
    const sessionStartedAt = parsed.data.started_at ?? new Date().toISOString();

    if (parsed.data.default_wake_hhmm || parsed.data.keep_open_apps) {
      await auth.supabase
        .from('profiles')
        .update({
          ...(parsed.data.default_wake_hhmm
            ? { sleep_default_wake_hhmm: parsed.data.default_wake_hhmm }
            : {}),
          ...(parsed.data.keep_open_apps
            ? { sleep_keep_open_apps: parsed.data.keep_open_apps }
            : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', auth.user.id);
    }

    const { data, error } = await auth.supabase
      .from('sleep_sanctuary_sessions')
      .insert({
        ...(parsed.data.id ? { id: parsed.data.id } : {}),
        user_id: auth.user.id,
        day_date: dayDate,
        started_at: sessionStartedAt,
        planned_wake_at: parsed.data.planned_wake_at ?? null,
        wake_source: 'active',
        apps_closed_count: parsed.data.apps_closed_count,
        apps_kept_open: parsed.data.apps_kept_open,
        notes: parsed.data.notes ?? null,
      })
      .select(SLEEP_SANCTUARY_COLUMNS)
      .single();

    if (error || !data) {
      metric('sleep.sanctuary.request', 1, { method: 'POST', outcome: 'error' });
      return safeApiError(error, 'Could not start sleep sanctuary.', {
        status: statusForDbError(error?.code),
        context: 'sleep/sanctuary:POST',
      });
    }

    metric('sleep.sanctuary.request', 1, { method: 'POST', outcome: 'success' });
    return noStoreJson({ ok: true, session: data }, 201);
  } finally {
    metric('sleep.sanctuary.duration_ms', performance.now() - startedAt, { method: 'POST' });
  }
}

export async function PATCH(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);

  const body = await request.json().catch(() => null);
  const parsed = CompleteSanctuarySchema.safeParse(body);
  if (!parsed.success) {
    metric('sleep.sanctuary.request', 1, { method: 'PATCH', outcome: 'invalid' });
    return noStoreJson({ error: 'Invalid sleep sanctuary completion payload' }, 400);
  }

  try {
    const { data, error } = await auth.supabase.rpc('complete_sleep_sanctuary', {
      p_session_id: parsed.data.id,
      p_actual_wake_at: parsed.data.actual_wake_at ?? new Date().toISOString(),
      p_wake_source: parsed.data.wake_source,
      p_alarm_snoozes: parsed.data.alarm_snoozes,
      p_notes: parsed.data.notes ?? undefined,
    });

    if (error || !data) {
      metric('sleep.sanctuary.request', 1, { method: 'PATCH', outcome: 'error' });
      return safeApiError(error, 'Could not complete sleep sanctuary.', {
        status: statusForDbError(error?.code),
        context: 'sleep/sanctuary:PATCH',
      });
    }

    metric('sleep.sanctuary.request', 1, {
      method: 'PATCH',
      outcome: 'success',
      wake_source: parsed.data.wake_source,
    });
    return noStoreJson({ ok: true, session: data });
  } finally {
    metric('sleep.sanctuary.duration_ms', performance.now() - startedAt, { method: 'PATCH' });
  }
}
