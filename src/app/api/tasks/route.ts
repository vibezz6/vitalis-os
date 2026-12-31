import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import { shiftDayDate } from '@/lib/analytics/insights';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const PrioritySlot = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const RecurRule = z.enum(['weekly']).nullable().optional();
const RecurWeekday = z.number().int().min(0).max(6).nullable().optional();

const CreateTaskSchema = z.object({
  id: UuidString.optional(),
  title: z.string().trim().min(1).max(200),
  notes: z.string().max(4000).nullable().optional(),
  scheduled_date: DateString.nullable().optional(),
  due_date: DateString.nullable().optional(),
  is_priority: z.boolean().optional(),
  priority_slot: PrioritySlot.nullable().optional(),
  goal_id: UuidString.nullable().optional(),
  category: z.string().trim().max(40).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  sort_order: z.number().int().optional(),
  estimate_min: z.number().int().min(1).max(720).nullable().optional(),
  recur_rule: RecurRule,
  recur_weekday: RecurWeekday,
});

const PatchTaskSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update'),
    id: UuidString,
    title: z.string().trim().min(1).max(200).optional(),
    notes: z.string().max(4000).nullable().optional(),
    scheduled_date: DateString.nullable().optional(),
    due_date: DateString.nullable().optional(),
    goal_id: UuidString.nullable().optional(),
    category: z.string().trim().max(40).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
    estimate_min: z.number().int().min(1).max(720).nullable().optional(),
    status: z.enum(['todo', 'archived']).optional(),
    recur_rule: RecurRule,
    recur_weekday: RecurWeekday,
  }),
  z.object({
    action: z.literal('complete'),
    id: UuidString,
    done: z.boolean(),
    completed_day_date: DateString,
  }),
  z.object({
    action: z.literal('priority'),
    id: UuidString,
    slot: PrioritySlot.nullable(),
    scheduled_date: DateString.nullable(),
  }),
  z.object({
    action: z.literal('reorder'),
    ids: z.array(UuidString).min(1).max(200),
  }),
  z.object({
    action: z.literal('rollover'),
    today: DateString,
  }),
]);

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  return 500;
}

function normalizePriority(input: {
  is_priority?: boolean;
  priority_slot?: 1 | 2 | 3 | null;
}): { is_priority: boolean; priority_slot: 1 | 2 | 3 | null } {
  let isPriority = input.is_priority ?? false;
  let slot = input.priority_slot ?? null;
  if (slot != null) isPriority = true;
  if (isPriority && slot == null) slot = 1;
  if (!isPriority) slot = null;
  return { is_priority: isPriority, priority_slot: slot };
}

async function loadPriorityScopeTasks(
  supabase: Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase'],
  userId: string,
  scheduledDate: string | null,
) {
  let query = supabase.from('tasks').select('*').eq('user_id', userId);

  if (scheduledDate) {
    query = query
      .eq('scheduled_date', scheduledDate)
      .or(`status.eq.todo,completed_day_date.eq.${scheduledDate}`);
  } else {
    query = query.is('scheduled_date', null).eq('status', 'todo');
  }

  return query
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(400);
}

function withPrioritizedTask<T extends { id: string }>(rows: T[] | null, prioritized: T): T[] {
  const list = rows ?? [];
  if (list.some((row) => row.id === prioritized.id)) return list;
  return [prioritized, ...list];
}

function weekdayFromDayDate(dayDate: string): number {
  return new Date(`${dayDate}T12:00:00Z`).getUTCDay();
}

type RecurringTaskRow = {
  id: string;
  title: string;
  notes: string | null;
  scheduled_date: string | null;
  due_date: string | null;
  completed_day_date: string | null;
  goal_id: string | null;
  category: string | null;
  tags: string[] | null;
  sort_order: number | null;
  estimate_min: number | null;
  recur_rule: string | null;
  recur_weekday: number | null;
  recur_parent_id: string | null;
};

function maxDayDate(...dates: Array<string | null | undefined>): string | null {
  const present = dates.filter((value): value is string => Boolean(value));
  if (present.length === 0) return null;
  return present.reduce((latest, value) => (value > latest ? value : latest));
}

function nextWeeklyDateAfter(afterDate: string, weekday: number | null): string {
  if (weekday == null) return shiftDayDate(afterDate, 7);
  for (let offset = 1; offset <= 7; offset += 1) {
    const candidate = shiftDayDate(afterDate, offset);
    if (weekdayFromDayDate(candidate) === weekday) return candidate;
  }
  return shiftDayDate(afterDate, 7);
}

function dayDelta(fromDate: string, toDate: string): number {
  return Math.round(
    (Date.parse(`${toDate}T12:00:00Z`) - Date.parse(`${fromDate}T12:00:00Z`)) / 86_400_000,
  );
}

async function loadUserToday(
  supabase: Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase'],
  userId: string,
): Promise<string> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle();
  const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  return formatDateInTimeZone(new Date(), tz);
}

function computeWeeklyNextDate(
  task: RecurringTaskRow,
  today: string,
  completedDayDate?: string | null,
): string {
  const afterDate =
    maxDayDate(task.scheduled_date, completedDayDate ?? task.completed_day_date, today) ?? today;
  return nextWeeklyDateAfter(afterDate, task.recur_weekday);
}

async function spawnNextWeeklyTask(
  supabase: Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase'],
  userId: string,
  task: RecurringTaskRow,
) {
  if (task.recur_rule !== 'weekly') return null;

  const today = await loadUserToday(supabase, userId);
  const nextDate = computeWeeklyNextDate(task, today);
  const parentId = task.recur_parent_id ?? task.id;

  const { data: existing } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', userId)
    .eq('scheduled_date', nextDate)
    .or(`recur_parent_id.eq.${parentId},id.eq.${parentId}`)
    .limit(1)
    .maybeSingle();

  if (existing) return existing;

  const dueShift =
    task.due_date && task.scheduled_date
      ? dayDelta(task.scheduled_date, nextDate)
      : task.due_date
        ? dayDelta(task.completed_day_date || today, nextDate)
        : 0;

  const { data: spawned } = await supabase
    .from('tasks')
    .insert({
      user_id: userId,
      title: task.title,
      notes: task.notes,
      scheduled_date: nextDate,
      due_date: task.due_date ? shiftDayDate(task.due_date, dueShift) : null,
      is_priority: false,
      priority_slot: null,
      goal_id: task.goal_id,
      category: task.category,
      tags: task.tags ?? [],
      sort_order: task.sort_order ?? 0,
      estimate_min: task.estimate_min,
      recur_rule: 'weekly',
      recur_weekday: task.recur_weekday ?? weekdayFromDayDate(nextDate),
      recur_parent_id: parentId,
    })
    .select('*')
    .maybeSingle();

  return spawned;
}

async function removeUntouchedWeeklySpawn(
  supabase: Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase'],
  userId: string,
  task: RecurringTaskRow,
  completedDayDate: string,
): Promise<string | null> {
  if (task.recur_rule !== 'weekly') return null;

  const today = await loadUserToday(supabase, userId);
  const nextDate = computeWeeklyNextDate(task, today, completedDayDate);
  const parentId = task.recur_parent_id ?? task.id;

  const { data: spawned } = await supabase
    .from('tasks')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'todo')
    .eq('recur_parent_id', parentId)
    .eq('scheduled_date', nextDate)
    .neq('id', task.id)
    .limit(1)
    .maybeSingle();

  if (!spawned) return null;

  const { error } = await supabase.from('tasks').delete().eq('id', spawned.id).eq('user_id', userId);
  if (error) return null;
  return spawned.id;
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', user.id)
    .maybeSingle();
  const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  const cutoff = shiftDayDate(formatDateInTimeZone(new Date(), tz), -95);

  const { data, error } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', user.id)
    .or(`status.neq.done,completed_day_date.gte.${cutoff}`)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(400);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ tasks: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid task fields' }, { status: 400 });
  }

  if (parsed.data.id) {
    const { data: existing } = await supabase
      .from('tasks')
      .select('*')
      .eq('id', parsed.data.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ task: existing }, { status: 200 });
    }
  }

  const { is_priority, priority_slot } = normalizePriority(parsed.data);
  const scheduledDate = parsed.data.scheduled_date ?? null;
  const wantsPriority = is_priority && priority_slot != null;
  const recurRule = parsed.data.recur_rule ?? null;
  const recurWeekday =
    parsed.data.recur_weekday ??
    (recurRule === 'weekly' && scheduledDate ? weekdayFromDayDate(scheduledDate) : null);

  const { data, error } = await supabase
    .from('tasks')
    .insert({
      ...(parsed.data.id ? { id: parsed.data.id } : {}),
      user_id: user.id,
      title: parsed.data.title,
      notes: parsed.data.notes ?? null,
      scheduled_date: scheduledDate,
      due_date: parsed.data.due_date ?? null,
      is_priority: wantsPriority ? false : is_priority,
      priority_slot: wantsPriority ? null : priority_slot,
      goal_id: parsed.data.goal_id ?? null,
      category: parsed.data.category ?? null,
      tags: parsed.data.tags ?? [],
      sort_order: parsed.data.sort_order ?? 0,
      estimate_min: parsed.data.estimate_min ?? null,
      recur_rule: recurRule,
      recur_weekday: recurRule === 'weekly' ? recurWeekday : null,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && parsed.data.id) {
      const { data: raced } = await supabase
        .from('tasks')
        .select('*')
        .eq('id', parsed.data.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (raced) {
        return NextResponse.json({ task: raced }, { status: 200 });
      }
    }
    metric('tasks.created', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }

  if (!wantsPriority) {
    metric('tasks.created', 1, { outcome: 'success' });
    return NextResponse.json({ task: data }, { status: 201 });
  }

  const { data: prioritized, error: priorityError } = await supabase.rpc('set_task_priority', {
    p_task_id: data.id,
    p_slot: priority_slot,
    p_scheduled_date: (scheduledDate ?? null) as unknown as string,
  });

  if (priorityError || !prioritized) {
    await supabase.from('tasks').delete().eq('id', data.id).eq('user_id', user.id);
    metric('tasks.created', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: priorityError?.message || 'Could not set task priority' },
      { status: statusForDbError(priorityError?.code) },
    );
  }

  const { data: refreshedScopeTasks, error: scopeError } = await loadPriorityScopeTasks(
    supabase,
    user.id,
    prioritized.scheduled_date,
  );
  if (scopeError) {
    metric('tasks.created', 1, { outcome: 'error' });
    return NextResponse.json({ error: scopeError.message }, { status: 500 });
  }

  metric('tasks.created', 1, { outcome: 'success' });
  return NextResponse.json(
    { task: prioritized, tasks: withPrioritizedTask(refreshedScopeTasks, prioritized) },
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid task patch payload' }, { status: 400 });
  }

  const payload = parsed.data;

  if (payload.action === 'update') {
    const { action: _action, id, ...fields } = payload;
    void _action;

    const patch: typeof fields & { recur_weekday?: number | null } = { ...fields };
    if (patch.recur_rule === null) {
      patch.recur_weekday = null;
    } else if (patch.recur_rule === 'weekly' && patch.recur_weekday == null) {
      const scheduled =
        patch.scheduled_date ??
        (
          await supabase
            .from('tasks')
            .select('scheduled_date')
            .eq('id', id)
            .eq('user_id', user.id)
            .maybeSingle()
        ).data?.scheduled_date ??
        null;
      if (scheduled) patch.recur_weekday = weekdayFromDayDate(scheduled);
    }

    const { data, error } = await supabase
      .from('tasks')
      .update({
        ...patch,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .select('*')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: statusForDbError(error.code) },
      );
    }
    if (!data) return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    return NextResponse.json({ task: data });
  }

  if (payload.action === 'complete') {
    const { data, error } = await supabase.rpc('complete_task', {
      p_task_id: payload.id,
      p_done: payload.done,
      p_completed_day_date: payload.completed_day_date,
    });

    if (error || !data) {
      metric('tasks.completed', 1, { outcome: 'error' });
      return NextResponse.json(
        { error: error?.message || 'Could not update task completion' },
        { status: statusForDbError(error?.code) },
      );
    }

    let spawnedTask = null;
    let removedSpawnId: string | null = null;
    if (data.recur_rule === 'weekly') {
      if (payload.done) {
        spawnedTask = await spawnNextWeeklyTask(supabase, user.id, data);
      } else {
        removedSpawnId = await removeUntouchedWeeklySpawn(
          supabase,
          user.id,
          data,
          payload.completed_day_date,
        );
      }
    }

    metric('tasks.completed', 1, { outcome: 'success' });
    return NextResponse.json({ task: data, spawnedTask, removedSpawnId });
  }

  if (payload.action === 'priority') {
    const { data, error } = await supabase.rpc('set_task_priority', {
      p_task_id: payload.id,
      p_slot: payload.slot as unknown as number,
      p_scheduled_date: payload.scheduled_date as unknown as string,
    });

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || 'Could not set task priority' },
        { status: statusForDbError(error?.code) },
      );
    }

    const { data: refreshedScopeTasks, error: scopeError } = await loadPriorityScopeTasks(
      supabase,
      user.id,
      data.scheduled_date,
    );
    if (scopeError) {
      return NextResponse.json({ error: scopeError.message }, { status: 500 });
    }
    return NextResponse.json({ task: data, tasks: withPrioritizedTask(refreshedScopeTasks, data) });
  }

  if (payload.action === 'reorder') {
    const { data, error } = await supabase.rpc('reorder_tasks', {
      p_ids: payload.ids,
    });

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: statusForDbError(error.code) },
      );
    }
    return NextResponse.json({ tasks: data ?? [] });
  }

  const { data, error } = await supabase.rpc('rollover_open_tasks', {
    p_today: payload.today,
  });

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: statusForDbError(error.code) },
    );
  }
  return NextResponse.json({ tasks: data ?? [] });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UuidString.safeParse(id).success) {
    return NextResponse.json({ error: 'Missing or invalid id' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('tasks')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Task not found' }, { status: 404 });
  return NextResponse.json({ deleted: true, id });
}
