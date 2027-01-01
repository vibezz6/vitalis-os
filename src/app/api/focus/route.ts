import { metric } from '@vercel/functions';
import { z } from 'zod';
import { parseActiveFocus } from '@/lib/analytics/insights';
import { noStoreJson, safeApiError, safeErrorMessage } from '@/lib/api/http';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import type { Json } from '@/types/database';

const ActiveFocusSchema = z.object({
  id: z.string().uuid(),
  startedAt: z.string().min(1),
  pausedAt: z.string().nullable(),
  accumulatedMs: z.number().min(0).max(86_400_000),
  mode: z.enum(['stopwatch', 'pomodoro', 'countdown']),
  plannedMin: z.number().int().min(1).max(720).nullable(),
  kind: z.enum(['study', 'deep_work', 'reading', 'building']),
  subject: z.string().trim().min(1).max(80),
  taskId: z.string().uuid().nullable(),
  goalId: z.string().uuid().nullable().optional().default(null),
  isLockIn: z.boolean().optional(),
  presetKey: z.string().trim().min(1).max(48).nullable().optional(),
});

const PutFocusSchema = z.object({
  activeFocus: ActiveFocusSchema.nullable(),
  expectedId: z.string().uuid().nullable().optional(),
});

const FOCUS_CONFLICT = { error: 'Active focus changed on another device' } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FocusSupabase = NonNullable<
  Extract<Awaited<ReturnType<typeof getDesktopOrSessionOwner>>, { user: NonNullable<unknown> }>['supabase']
>;

async function readCurrentFocusId(
  supabase: FocusSupabase,
  userId: string,
): Promise<{ currentId: string | null; error: string | null }> {
  const { data: current, error: currentError } = await supabase
    .from('profiles')
    .select('active_focus')
    .eq('id', userId)
    .maybeSingle();
  if (currentError) return { currentId: null, error: safeErrorMessage(currentError, 'Could not read focus session.', 'focus:current') };
  return {
    currentId: parseActiveFocus(current?.active_focus ?? null)?.id ?? null,
    error: null,
  };
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);
  const { supabase, user, mode } = auth;

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('active_focus')
      .eq('id', user.id)
      .maybeSingle();

    if (error) {
      metric('focus.request', 1, { method: 'GET', outcome: 'error', mode });
      return safeApiError(error, 'Could not load focus session.', { context: 'focus:GET' });
    }
    metric('focus.request', 1, { method: 'GET', outcome: 'success', mode });
    return noStoreJson({ activeFocus: data?.active_focus ?? null });
  } finally {
    metric('focus.duration_ms', performance.now() - startedAt, { method: 'GET', mode });
  }
}

export async function PUT(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);
  const { supabase, user, mode } = auth;

  try {
    const body = await request.json().catch(() => null);
    const parsed = PutFocusSchema.safeParse(body);
    if (!parsed.success) {
      metric('focus.request', 1, { method: 'PUT', outcome: 'invalid', mode });
      return noStoreJson({ error: 'Invalid active focus payload' }, 400);
    }

    if (parsed.data.expectedId !== undefined) {
      const { currentId, error: currentError } = await readCurrentFocusId(supabase, user.id);
      if (currentError) {
        metric('focus.request', 1, { method: 'PUT', outcome: 'error', mode });
        return noStoreJson({ error: currentError }, 500);
      }
      if (currentId !== parsed.data.expectedId) {
        metric('focus.request', 1, { method: 'PUT', outcome: 'conflict', mode });
        return noStoreJson(FOCUS_CONFLICT, 409);
      }
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('profiles')
      .update({
        active_focus: parsed.data.activeFocus as unknown as Json,
        updated_at: nowIso,
      })
      .eq('id', user.id)
      .select('active_focus')
      .maybeSingle();

    if (error) {
      metric('focus.request', 1, { method: 'PUT', outcome: 'error', mode });
      return safeApiError(error, 'Could not save focus session.', { context: 'focus:PUT' });
    }
    if (!data) {
      metric('focus.request', 1, { method: 'PUT', outcome: 'not_found', mode });
      return noStoreJson({ error: 'Profile not found' }, 404);
    }
    metric('focus.request', 1, { method: 'PUT', outcome: 'success', mode });
    return noStoreJson({ activeFocus: data.active_focus ?? null });
  } finally {
    metric('focus.duration_ms', performance.now() - startedAt, { method: 'PUT', mode });
  }
}

export async function DELETE(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);
  const { supabase, user, mode } = auth;

  try {
    const expectedId = new URL(request.url).searchParams.get('expectedId');
    if (expectedId != null && expectedId !== '') {
      if (!UUID_RE.test(expectedId)) {
        metric('focus.request', 1, { method: 'DELETE', outcome: 'invalid', mode });
        return noStoreJson({ error: 'Invalid expectedId' }, 400);
      }
      const { currentId, error: currentError } = await readCurrentFocusId(supabase, user.id);
      if (currentError) {
        metric('focus.request', 1, { method: 'DELETE', outcome: 'error', mode });
        return noStoreJson({ error: currentError }, 500);
      }
      if (currentId !== null && currentId !== expectedId) {
        metric('focus.request', 1, { method: 'DELETE', outcome: 'conflict', mode });
        return noStoreJson(FOCUS_CONFLICT, 409);
      }
    }

    const { data, error } = await supabase
      .from('profiles')
      .update({
        active_focus: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id)
      .select('id')
      .maybeSingle();

    if (error) {
      metric('focus.request', 1, { method: 'DELETE', outcome: 'error', mode });
      return safeApiError(error, 'Could not clear focus session.', { context: 'focus:DELETE' });
    }
    if (!data) {
      metric('focus.request', 1, { method: 'DELETE', outcome: 'not_found', mode });
      return noStoreJson({ error: 'Profile not found' }, 404);
    }
    metric('focus.request', 1, { method: 'DELETE', outcome: 'success', mode });
    return noStoreJson({ activeFocus: null });
  } finally {
    metric('focus.duration_ms', performance.now() - startedAt, { method: 'DELETE', mode });
  }
}
