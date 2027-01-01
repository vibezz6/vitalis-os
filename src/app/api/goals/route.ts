import { GOAL_COLUMNS, GOAL_MILESTONE_COLUMNS } from '@/lib/api/columns';
import { statusForDbError, noStoreJson, safeApiError } from '@/lib/api/http';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const DomainSchema = z.enum(['health', 'work', 'learning', 'finance', 'personal']);
const StatusSchema = z.enum(['active', 'completed', 'paused']);

const CreateMilestoneSchema = z.object({
  action: z.literal('create_milestone'),
  id: UuidString.optional(),
  goal_id: UuidString,
  title: z.string().trim().min(1).max(160),
  target_date: DateString.nullable().optional(),
  sort_order: z.number().int().optional(),
});

const CreateGoalSchema = z.object({
  action: z.literal('create_goal').optional(),
  id: UuidString.optional(),
  title: z.string().trim().min(1).max(120),
  domain: DomainSchema.optional(),
  target_date: DateString.nullable().optional(),
  metric_label: z.string().trim().max(40).nullable().optional(),
  current_value: z.number().optional(),
  target_value: z.number().nullable().optional(),
  unit: z.string().trim().max(16).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  sort_order: z.number().int().optional(),
});

const PatchGoalSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_goal'),
    id: UuidString,
    title: z.string().trim().min(1).max(120).optional(),
    domain: DomainSchema.optional(),
    target_date: DateString.nullable().optional(),
    metric_label: z.string().trim().max(40).nullable().optional(),
    current_value: z.number().optional(),
    target_value: z.number().nullable().optional(),
    unit: z.string().trim().max(16).nullable().optional(),
    status: StatusSchema.optional(),
    notes: z.string().max(4000).nullable().optional(),
    sort_order: z.number().int().optional(),
  }),
  z.object({
    action: z.literal('increment_goal'),
    id: UuidString,
    delta: z.number(),
  }),
  z.object({
    action: z.literal('toggle_milestone'),
    id: UuidString,
    done: z.boolean(),
    done_day_date: DateString,
  }),
  z.object({
    action: z.literal('update_milestone'),
    id: UuidString,
    title: z.string().trim().min(1).max(160).optional(),
    target_date: DateString.nullable().optional(),
    sort_order: z.number().int().optional(),
  }),
]);


export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const [goalsRes, milestonesRes] = await Promise.all([
    supabase
      .from('goals')
      .select(GOAL_COLUMNS)
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('goal_milestones')
      .select(GOAL_MILESTONE_COLUMNS)
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(200),
  ]);

  if (goalsRes.error) {
    return safeApiError(goalsRes.error, 'Could not load goals.', { context: 'goals:GET' });
  }
  if (milestonesRes.error) {
    return safeApiError(milestonesRes.error, 'Could not load milestones.', { context: 'goals:GET' });
  }

  return noStoreJson({
    goals: goalsRes.data ?? [],
    milestones: milestonesRes.data ?? [],
  });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);

  if (body && typeof body === 'object' && 'action' in body && body.action === 'create_milestone') {
    const parsed = CreateMilestoneSchema.safeParse(body);
    if (!parsed.success) {
      return noStoreJson({ error: 'Invalid milestone fields' }, { status: 400 });
    }

    if (parsed.data.id) {
      const { data: existing } = await supabase
        .from('goal_milestones')
        .select(GOAL_MILESTONE_COLUMNS)
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (existing) {
        return noStoreJson({ milestone: existing }, { status: 200 });
      }
    }

    const { data, error } = await supabase
      .from('goal_milestones')
      .insert({
        ...(parsed.data.id ? { id: parsed.data.id } : {}),
        user_id: user.id,
        goal_id: parsed.data.goal_id,
        title: parsed.data.title,
        target_date: parsed.data.target_date ?? null,
        sort_order: parsed.data.sort_order ?? 0,
      })
      .select(GOAL_MILESTONE_COLUMNS)
      .single();

    if (error) {
      if (error.code === '23505' && parsed.data.id) {
        const { data: raced } = await supabase
          .from('goal_milestones')
          .select(GOAL_MILESTONE_COLUMNS)
          .eq('id', parsed.data.id)
          .eq('user_id', user.id)
          .maybeSingle();
        if (raced) {
          return noStoreJson({ milestone: raced }, { status: 200 });
        }
      }
      return safeApiError(error, 'Could not create milestone.', {
        status: statusForDbError(error.code),
        context: 'goals:POST:milestone',
      });
    }

    return noStoreJson({ milestone: data }, { status: 201 });
  }

  const parsed = CreateGoalSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid goal fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('goals')
      .select(GOAL_COLUMNS)
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return noStoreJson({ goal: existing }, { status: 200 });
    }
  }

  const { data, error } = await supabase
    .from('goals')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      title: parsed.data.title,
      domain: parsed.data.domain ?? 'personal',
      target_date: parsed.data.target_date ?? null,
      metric_label: parsed.data.metric_label ?? null,
      current_value: parsed.data.current_value ?? 0,
      target_value: parsed.data.target_value ?? null,
      unit: parsed.data.unit ?? null,
      notes: parsed.data.notes ?? null,
      sort_order: parsed.data.sort_order ?? 0,
    })
    .select(GOAL_COLUMNS)
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('goals')
        .select(GOAL_COLUMNS)
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return noStoreJson({ goal: raced }, { status: 200 });
      }
    }
    metric('goals.created', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not create goal.', {
      status: statusForDbError(error.code),
      context: 'goals:POST',
    });
  }

  metric('goals.created', 1, { outcome: 'success' });
  return noStoreJson({ goal: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchGoalSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid goal patch payload' }, { status: 400 });
  }

  const payload = parsed.data;
  const nowIso = new Date().toISOString();

  if (payload.action === 'update_goal') {
    const { action: _action, id, status, ...fields } = payload;
    void _action;

    const { data, error } = await supabase
      .from('goals')
      .update({
        ...fields,
        updated_at: nowIso,
        ...(status !== undefined
          ? {
              status,
              completed_at: status === 'completed' ? nowIso : null,
            }
          : {}),
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .select(GOAL_COLUMNS)
      .maybeSingle();

    if (error) {
      metric('goals.updated', 1, { outcome: 'error' });
      return safeApiError(error, 'Could not update goal.', {
        status: statusForDbError(error.code),
        context: 'goals:PATCH:update_goal',
      });
    }
    if (!data) {
      metric('goals.updated', 1, { outcome: 'error' });
      return noStoreJson({ error: 'Goal not found' }, { status: 404 });
    }

    metric('goals.updated', 1, { outcome: 'success' });
    return noStoreJson({ goal: data });
  }

  if (payload.action === 'increment_goal') {
    const { data, error } = await supabase.rpc('increment_goal_value', {
      p_goal_id: payload.id,
      p_delta: payload.delta,
    });

    if (error || !data) {
      metric('goals.updated', 1, { outcome: 'error' });
      return safeApiError(error, 'Could not increment goal.', {
        status: statusForDbError(error?.code),
        context: 'goals:PATCH:increment',
      });
    }

    metric('goals.updated', 1, { outcome: 'success' });
    return noStoreJson({ goal: data });
  }

  if (payload.action === 'toggle_milestone') {
    const { data, error } = await supabase.rpc('set_goal_milestone_done', {
      p_milestone_id: payload.id,
      p_done: payload.done,
      p_done_day_date: payload.done_day_date,
    });

    if (error || !data) {
      return safeApiError(error, 'Could not update milestone.', {
        status: statusForDbError(error?.code),
        context: 'goals:PATCH:toggle_milestone',
      });
    }
    return noStoreJson({ milestone: data });
  }

  const { action: _action, id, ...fields } = payload;
  void _action;
  const { data, error } = await supabase
    .from('goal_milestones')
    .update({
      ...fields,
      updated_at: nowIso,
    })
    .eq('id', id)
    .eq('user_id', user.id)
    .select(GOAL_MILESTONE_COLUMNS)
    .maybeSingle();

  if (error) {
    return safeApiError(error, 'Could not update milestone.', {
      status: statusForDbError(error.code),
      context: 'goals:PATCH:update_milestone',
    });
  }
  if (!data) return noStoreJson({ error: 'Milestone not found' }, { status: 404 });
  return noStoreJson({ milestone: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const type = url.searchParams.get('type');

  if (!id || !UuidString.safeParse(id).success) {
    return noStoreJson({ error: 'Missing or invalid id' }, { status: 400 });
  }

  if (type === 'milestone') {
    const { data, error } = await supabase
      .from('goal_milestones')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();

    if (error) return safeApiError(error, 'Could not delete milestone.', { context: 'goals:DELETE:milestone' });
    if (!data) return noStoreJson({ error: 'Milestone not found' }, { status: 404 });
    return noStoreJson({ deleted: true, id });
  }

  const { data, error } = await supabase
    .from('goals')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) return safeApiError(error, 'Could not delete goal.', { context: 'goals:DELETE' });
  if (!data) return noStoreJson({ error: 'Goal not found' }, { status: 404 });
  return noStoreJson({ deleted: true, id });
}
