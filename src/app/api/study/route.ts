import { STUDY_SESSION_COLUMNS } from '@/lib/api/columns';
import { noStoreJson, safeApiError } from '@/lib/api/http';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const FocusKindSchema = z.enum(['study', 'deep_work', 'reading', 'building']);
const FocusModeSchema = z.enum(['stopwatch', 'pomodoro', 'countdown']);

const CreateStudySchema = z.object({
  id: z.string().uuid().optional(),
  day_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  subject: z.string().trim().min(1).max(80),
  topic: z.string().trim().max(160).nullable().optional(),
  duration_min: z.number().int().min(1).max(720),
  started_at: z.string().optional(),
  time_of_day: z.enum(['morning', 'afternoon', 'evening', 'night']).nullable().optional(),
  focus_rating: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  kind: FocusKindSchema.optional().default('study'),
  task_id: z.string().uuid().nullable().optional(),
  goal_id: z.string().uuid().nullable().optional(),
  mode: FocusModeSchema.nullable().optional(),
  planned_min: z.number().int().min(1).max(720).nullable().optional(),
  is_lock_in: z.boolean().optional().default(false),
  verified_sec: z.number().int().min(0).max(86_400).nullable().optional(),
  trimmed_idle_sec: z.number().int().min(0).max(86_400).optional().default(0),
  idle_pauses: z.number().int().min(0).max(100).optional().default(0),
  preset_key: z.string().trim().min(1).max(48).nullable().optional(),
  app_breakdown: z
    .array(
      z
        .object({
          app: z.string().trim().min(1).max(64),
          domain: z.string().trim().min(1).max(253).nullable().optional(),
          sec: z.number().int().min(1).max(86_400),
        })
        .strict(),
    )
    .max(24)
    .nullable()
    .optional(),
});

const PatchStudySchema = CreateStudySchema.omit({ id: true }).partial().extend({
  id: z.string().uuid(),
  kind: FocusKindSchema.optional(),
  task_id: z.string().uuid().nullable().optional(),
  goal_id: z.string().uuid().nullable().optional(),
  mode: FocusModeSchema.nullable().optional(),
  planned_min: z.number().int().min(1).max(720).nullable().optional(),
});

export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const dayDate = new URL(request.url).searchParams.get('day_date');
  let query = supabase
    .from('study_sessions')
    .select(STUDY_SESSION_COLUMNS)
    .eq('user_id', user.id)
    .order('started_at', { ascending: false });

  if (dayDate && /^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
    query = query.eq('day_date', dayDate);
  } else {
    query = query.limit(200);
  }

  const { data, error } = await query;
  if (error) return safeApiError(error, 'Could not load study sessions.', { context: 'study:GET' });
  return noStoreJson({ sessions: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateStudySchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid study session fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('study_sessions')
      .select(STUDY_SESSION_COLUMNS)
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return noStoreJson({ session: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('study_sessions')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      day_date: parsed.data.day_date,
      subject: parsed.data.subject,
      topic: parsed.data.topic ?? null,
      duration_min: parsed.data.duration_min,
      started_at: parsed.data.started_at || new Date().toISOString(),
      time_of_day: parsed.data.time_of_day ?? null,
      focus_rating: parsed.data.focus_rating ?? null,
      notes: parsed.data.notes ?? null,
      kind: parsed.data.kind ?? 'study',
      task_id: parsed.data.task_id ?? null,
      goal_id: parsed.data.goal_id ?? null,
      mode: parsed.data.mode ?? null,
      planned_min: parsed.data.planned_min ?? null,
      is_lock_in: parsed.data.is_lock_in ?? false,
      verified_sec: parsed.data.verified_sec ?? null,
      trimmed_idle_sec: parsed.data.trimmed_idle_sec ?? 0,
      idle_pauses: parsed.data.idle_pauses ?? 0,
      preset_key: parsed.data.preset_key ?? null,
      app_breakdown: parsed.data.app_breakdown ?? null,
    })
    .select(STUDY_SESSION_COLUMNS)
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('study_sessions')
        .select(STUDY_SESSION_COLUMNS)
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return noStoreJson({ session: raced }, { status: 200 });
      }
    }
    metric('study.logged', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not save study session.', { context: 'study:POST' });
  }

  metric('study.logged', 1, { outcome: 'success' });
  return noStoreJson({ session: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchStudySchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid study session update' }, { status: 400 });
  }

  const { id, ...patch } = parsed.data;
  const { data, error } = await supabase
    .from('study_sessions')
    .update(patch)
    .eq('id', id)
    .eq('user_id', user.id)
    .select(STUDY_SESSION_COLUMNS)
    .single();

  if (error) return safeApiError(error, 'Could not update study session.', { context: 'study:PATCH' });
  return noStoreJson({ session: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return noStoreJson({ error: 'Missing id' }, { status: 400 });

  const { error } = await supabase
    .from('study_sessions')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return safeApiError(error, 'Could not delete study session.', { context: 'study:DELETE' });
  return noStoreJson({ deleted: true, id });
}
