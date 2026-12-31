-- MalexOS Wave 5: Always-Open Life OS Core
-- Purely additive DDL (no destructive statements): goals, goal_milestones, habits, evolved habit_logs, tasks, evolved study_sessions, scratchpad, profiles.active_focus

-- 0. Server-synced active focus session on profiles
alter table public.profiles
  add column if not exists active_focus jsonb;

-- 1. Goals (Active Horizons)
create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  domain text not null default 'personal'
    check (domain in ('health', 'work', 'learning', 'finance', 'personal')),
  target_date date,
  metric_label text,
  current_value numeric(12,2) not null default 0,
  target_value numeric(12,2),
  unit text,
  status text not null default 'active'
    check (status in ('active', 'completed', 'paused')),
  notes text,
  sort_order integer not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goals_title_len check (char_length(btrim(title)) between 1 and 120),
  constraint goals_metric_label_len check (metric_label is null or char_length(metric_label) <= 40),
  constraint goals_unit_len check (unit is null or char_length(unit) <= 16),
  constraint goals_notes_len check (notes is null or char_length(notes) <= 4000),
  constraint goals_completed_consistency check (
    (status = 'completed' and completed_at is not null)
    or (status <> 'completed' and completed_at is null)
  ),
  constraint goals_id_user_key unique (id, user_id)
);

create index if not exists idx_goals_user_status_sort
  on public.goals (user_id, status, sort_order, created_at desc);

-- 2. Goal Milestones
create table if not exists public.goal_milestones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid not null,
  title text not null,
  target_date date,
  done boolean not null default false,
  done_at timestamptz,
  done_day_date date,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goal_milestones_title_len check (char_length(btrim(title)) between 1 and 160),
  constraint goal_milestones_done_consistency check (
    (done = true and done_at is not null and done_day_date is not null)
    or (done = false and done_at is null and done_day_date is null)
  ),
  constraint goal_milestones_goal_same_user
    foreign key (goal_id, user_id) references public.goals (id, user_id) on delete cascade,
  constraint goal_milestones_id_user_key unique (id, user_id)
);

create index if not exists idx_goal_milestones_user_goal
  on public.goal_milestones (user_id, goal_id, sort_order, created_at);

-- 3. Habits (Daily Protocol Catalog)
create table if not exists public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  cadence text not null default 'daily'
    check (cadence in ('daily', 'weekly')),
  target_days_per_week smallint not null default 7
    check (target_days_per_week between 1 and 7),
  time_of_day text
    check (time_of_day is null or time_of_day in ('morning', 'afternoon', 'evening', 'night', 'anytime')),
  archived boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint habits_name_len check (char_length(btrim(name)) between 1 and 80),
  constraint habits_daily_target check (
    (cadence = 'daily' and target_days_per_week = 7)
    or (cadence = 'weekly')
  ),
  constraint habits_id_user_key unique (id, user_id)
);

create unique index if not exists idx_habits_user_name_active
  on public.habits (user_id, lower(name))
  where archived = false;

create index if not exists idx_habits_user_archived_sort
  on public.habits (user_id, archived, sort_order, created_at);

-- 4. Evolve existing habit_logs table in place (additive; habit_key kept populated as habit_id::text for full compatibility)
alter table public.habit_logs
  add column if not exists habit_id uuid,
  add column if not exists note text check (note is null or char_length(note) <= 280),
  add column if not exists updated_at timestamptz not null default now();

alter table public.habit_logs
  alter column habit_id set not null;

alter table public.habit_logs
  add constraint habit_logs_habit_same_user
    foreign key (habit_id, user_id) references public.habits (id, user_id) on delete cascade;

alter table public.habit_logs
  add constraint habit_logs_user_habit_day_key unique (user_id, habit_id, day_date);

create index if not exists idx_habit_logs_user_habit_date
  on public.habit_logs (user_id, habit_id, day_date desc);

-- 5. Tasks (Today's Three MITs + Inbox)
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  notes text,
  status text not null default 'todo'
    check (status in ('todo', 'done', 'archived')),
  is_priority boolean not null default false,
  priority_slot smallint
    check (priority_slot is null or priority_slot between 1 and 3),
  due_date date,
  scheduled_date date,
  completed_at timestamptz,
  completed_day_date date,
  goal_id uuid,
  category text,
  tags text[] not null default '{}',
  sort_order integer not null default 0,
  estimate_min integer
    check (estimate_min is null or (estimate_min between 1 and 720)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_title_len check (char_length(btrim(title)) between 1 and 200),
  constraint tasks_notes_len check (notes is null or char_length(notes) <= 4000),
  constraint tasks_category_len check (category is null or char_length(category) <= 40),
  constraint tasks_tags_len check (coalesce(array_length(tags, 1), 0) <= 12),
  constraint tasks_priority_slot_consistency check (
    (is_priority = false and priority_slot is null)
    or (is_priority = true and priority_slot between 1 and 3)
  ),
  constraint tasks_done_consistency check (
    (status = 'done' and completed_at is not null and completed_day_date is not null)
    or (status <> 'done' and completed_at is null and completed_day_date is null)
  ),
  constraint tasks_goal_same_user
    foreign key (goal_id, user_id) references public.goals (id, user_id)
    on delete set null (goal_id),
  constraint tasks_id_user_key unique (id, user_id)
);

create unique index if not exists idx_tasks_open_priority_slot_day
  on public.tasks (user_id, scheduled_date, priority_slot)
  where status = 'todo'
    and is_priority = true
    and priority_slot is not null
    and scheduled_date is not null;

create unique index if not exists idx_tasks_open_priority_slot_inbox
  on public.tasks (user_id, priority_slot)
  where status = 'todo'
    and is_priority = true
    and priority_slot is not null
    and scheduled_date is null;

create index if not exists idx_tasks_user_status_sort
  on public.tasks (user_id, status, sort_order, created_at desc);

create index if not exists idx_tasks_user_scheduled
  on public.tasks (user_id, scheduled_date, status, sort_order);

create index if not exists idx_tasks_user_completed_day
  on public.tasks (user_id, completed_day_date desc)
  where status = 'done';

create index if not exists idx_tasks_user_goal
  on public.tasks (user_id, goal_id)
  where goal_id is not null;

-- 6. Evolve study_sessions into unified Focus / Deep Work log
alter table public.study_sessions
  add column if not exists kind text not null default 'study'
    check (kind in ('study', 'deep_work', 'reading', 'building')),
  add column if not exists task_id uuid,
  add column if not exists mode text
    check (mode is null or mode in ('stopwatch', 'pomodoro', 'countdown')),
  add column if not exists planned_min integer
    check (planned_min is null or (planned_min between 1 and 720));

alter table public.study_sessions
  add constraint study_sessions_task_same_user
    foreign key (task_id, user_id) references public.tasks (id, user_id)
    on delete set null (task_id);

create index if not exists idx_study_sessions_user_kind_date
  on public.study_sessions (user_id, kind, day_date desc, started_at desc);

create index if not exists idx_study_sessions_user_task
  on public.study_sessions (user_id, task_id)
  where task_id is not null;

-- 7. Persistent Undated Scratchpad (1 row per user, survives midnight)
create table if not exists public.scratchpad (
  user_id uuid primary key references auth.users(id) on delete cascade,
  body text not null default '',
  updated_at timestamptz not null default now(),
  constraint scratchpad_body_len check (char_length(body) <= 20000)
);

-- 8. Row-Level Security (strict TO authenticated per-user policies)
alter table public.goals enable row level security;
alter table public.goal_milestones enable row level security;
alter table public.habits enable row level security;
alter table public.tasks enable row level security;
alter table public.scratchpad enable row level security;

create policy "goals_select_own" on public.goals
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "goals_insert_own" on public.goals
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "goals_update_own" on public.goals
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "goals_delete_own" on public.goals
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "goal_milestones_select_own" on public.goal_milestones
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "goal_milestones_insert_own" on public.goal_milestones
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "goal_milestones_update_own" on public.goal_milestones
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "goal_milestones_delete_own" on public.goal_milestones
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "habits_select_own" on public.habits
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "habits_insert_own" on public.habits
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "habits_update_own" on public.habits
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "habits_delete_own" on public.habits
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "tasks_select_own" on public.tasks
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "tasks_insert_own" on public.tasks
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "tasks_update_own" on public.tasks
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "tasks_delete_own" on public.tasks
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "scratchpad_select_own" on public.scratchpad
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "scratchpad_insert_own" on public.scratchpad
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "scratchpad_update_own" on public.scratchpad
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "scratchpad_delete_own" on public.scratchpad
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 9. Atomic SECURITY INVOKER RPCs (search_path locked to '')

create or replace function public.toggle_habit_log(
  p_id uuid,
  p_habit_id uuid,
  p_day_date date,
  p_completed boolean
)
returns public.habit_logs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.habit_logs;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.habits h
    where h.id = p_habit_id
      and h.user_id = v_uid
      and h.archived = false
  ) then
    raise exception 'Habit not found' using errcode = 'P0002';
  end if;

  insert into public.habit_logs (id, user_id, habit_id, habit_key, day_date, completed, logged_at, updated_at)
  values (
    coalesce(p_id, gen_random_uuid()),
    v_uid,
    p_habit_id,
    p_habit_id::text,
    p_day_date,
    p_completed,
    now(),
    now()
  )
  on conflict (user_id, habit_id, day_date)
  do update set
    completed = excluded.completed,
    logged_at = now(),
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.complete_task(
  p_task_id uuid,
  p_done boolean,
  p_completed_day_date date
)
returns public.tasks
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.tasks;
  v_keep_priority boolean;
  v_row public.tasks;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  select * into v_existing
  from public.tasks t
  where t.id = p_task_id
    and t.user_id = v_uid
  for update;

  if not found then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;

  if p_done then
    update public.tasks
    set
      status = 'done',
      completed_at = now(),
      completed_day_date = p_completed_day_date,
      updated_at = now()
    where id = v_existing.id
      and user_id = v_uid
    returning * into v_row;
  else
    v_keep_priority := v_existing.is_priority;
    if v_keep_priority and v_existing.priority_slot is not null then
      if exists (
        select 1
        from public.tasks other
        where other.user_id = v_uid
          and other.id <> v_existing.id
          and other.status = 'todo'
          and other.is_priority = true
          and other.priority_slot = v_existing.priority_slot
          and other.scheduled_date is not distinct from v_existing.scheduled_date
      ) then
        v_keep_priority := false;
      end if;
    end if;

    update public.tasks
    set
      status = 'todo',
      completed_at = null,
      completed_day_date = null,
      is_priority = v_keep_priority,
      priority_slot = case when v_keep_priority then v_existing.priority_slot else null end,
      updated_at = now()
    where id = v_existing.id
      and user_id = v_uid
    returning * into v_row;
  end if;

  return v_row;
end;
$$;

create or replace function public.set_task_priority(
  p_task_id uuid,
  p_slot smallint,
  p_scheduled_date date
)
returns public.tasks
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.tasks;
  v_row public.tasks;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_slot is not null and (p_slot < 1 or p_slot > 3) then
    raise exception 'Invalid priority slot' using errcode = '22023';
  end if;

  select * into v_existing
  from public.tasks t
  where t.id = p_task_id
    and t.user_id = v_uid
  for update;

  if not found then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;

  if p_slot is not null then
    update public.tasks other
    set
      is_priority = false,
      priority_slot = null,
      updated_at = now()
    where other.user_id = v_uid
      and other.id <> v_existing.id
      and other.status = 'todo'
      and other.is_priority = true
      and other.priority_slot = p_slot
      and other.scheduled_date is not distinct from p_scheduled_date;
  end if;

  update public.tasks
  set
    is_priority = (p_slot is not null),
    priority_slot = p_slot,
    scheduled_date = p_scheduled_date,
    updated_at = now()
  where id = v_existing.id
    and user_id = v_uid
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.reorder_tasks(
  p_ids uuid[]
)
returns setof public.tasks
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_len integer := coalesce(array_length(p_ids, 1), 0);
  v_owned integer;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if v_len < 1 or v_len > 200 then
    raise exception 'Invalid task id list' using errcode = '22023';
  end if;

  select count(*) into v_owned
  from public.tasks t
  where t.user_id = v_uid
    and t.id = any(p_ids);

  if v_owned <> (select count(distinct x) from unnest(p_ids) as x) then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;

  return query
  with ord as (
    select u.id, (u.pos - 1)::integer as next_order
    from unnest(p_ids) with ordinality as u(id, pos)
  )
  update public.tasks t
  set
    sort_order = ord.next_order,
    updated_at = now()
  from ord
  where t.id = ord.id
    and t.user_id = v_uid
  returning t.*;
end;
$$;

create or replace function public.rollover_open_tasks(
  p_today date
)
returns setof public.tasks
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rec record;
  v_slot smallint;
  v_used_slots smallint[];
  v_updated public.tasks;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  select coalesce(array_agg(t.priority_slot), '{}'::smallint[])
  into v_used_slots
  from public.tasks t
  where t.user_id = v_uid
    and t.status = 'todo'
    and t.scheduled_date = p_today
    and t.is_priority = true
    and t.priority_slot is not null;

  for v_rec in
    select *
    from public.tasks t
    where t.user_id = v_uid
      and t.status = 'todo'
      and t.scheduled_date < p_today
    order by t.scheduled_date desc, t.is_priority desc, t.priority_slot asc nulls last, t.sort_order asc
    for update
  loop
    v_slot := null;
    if v_rec.is_priority and v_rec.priority_slot is not null then
      if not (v_rec.priority_slot = any(v_used_slots)) then
        v_slot := v_rec.priority_slot;
        v_used_slots := array_append(v_used_slots, v_slot);
      end if;
    end if;

    update public.tasks
    set
      scheduled_date = p_today,
      is_priority = (v_slot is not null),
      priority_slot = v_slot,
      updated_at = now()
    where id = v_rec.id
      and user_id = v_uid
    returning * into v_updated;

    return next v_updated;
  end loop;

  return;
end;
$$;

create or replace function public.increment_goal_value(
  p_goal_id uuid,
  p_delta numeric
)
returns public.goals
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.goals;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_delta is null or abs(p_delta) > 1000000000 then
    raise exception 'Invalid goal delta' using errcode = '22023';
  end if;

  update public.goals g
  set
    current_value = g.current_value + p_delta,
    updated_at = now()
  where g.id = p_goal_id
    and g.user_id = v_uid
  returning * into v_row;

  if not found then
    raise exception 'Goal not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

create or replace function public.set_goal_milestone_done(
  p_milestone_id uuid,
  p_done boolean,
  p_done_day_date date
)
returns public.goal_milestones
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.goal_milestones;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  update public.goal_milestones m
  set
    done = p_done,
    done_at = case when p_done then now() else null end,
    done_day_date = case when p_done then p_done_day_date else null end,
    updated_at = now()
  where m.id = p_milestone_id
    and m.user_id = v_uid
  returning * into v_row;

  if not found then
    raise exception 'Milestone not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

revoke all on function public.toggle_habit_log(uuid, uuid, date, boolean) from public;
grant execute on function public.toggle_habit_log(uuid, uuid, date, boolean) to authenticated;

revoke all on function public.complete_task(uuid, boolean, date) from public;
grant execute on function public.complete_task(uuid, boolean, date) to authenticated;

revoke all on function public.set_task_priority(uuid, smallint, date) from public;
grant execute on function public.set_task_priority(uuid, smallint, date) to authenticated;

revoke all on function public.reorder_tasks(uuid[]) from public;
grant execute on function public.reorder_tasks(uuid[]) to authenticated;

revoke all on function public.rollover_open_tasks(date) from public;
grant execute on function public.rollover_open_tasks(date) to authenticated;

revoke all on function public.increment_goal_value(uuid, numeric) from public;
grant execute on function public.increment_goal_value(uuid, numeric) to authenticated;

revoke all on function public.set_goal_milestone_done(uuid, boolean, date) from public;
grant execute on function public.set_goal_milestone_done(uuid, boolean, date) to authenticated;
