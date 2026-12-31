-- MalexOS Wave 11 & 12: Daily Rituals, Travel/Rest Exemptions, Scoped Soft-Delete & Weekly Recurrence
-- Strictly additive migration (zero DROP / DELETE).

-- 1. Scoped Soft-Delete on daily_entries, vault_items & workout_sessions (BE-21)
alter table public.daily_entries
  add column if not exists deleted_at timestamptz;

alter table public.vault_items
  add column if not exists deleted_at timestamptz;

alter table public.workout_sessions
  add column if not exists deleted_at timestamptz;

create index if not exists idx_daily_entries_user_deleted
  on public.daily_entries (user_id, deleted_at desc)
  where deleted_at is not null;

create index if not exists idx_vault_items_user_deleted
  on public.vault_items (user_id, deleted_at desc)
  where deleted_at is not null;

create index if not exists idx_workout_sessions_user_deleted
  on public.workout_sessions (user_id, deleted_at desc)
  where deleted_at is not null;

create or replace function public.restore_soft_deleted(
  p_entity text,
  p_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_id is null or p_entity not in ('daily_entry', 'vault_item', 'workout_session') then
    raise exception 'Invalid restore target' using errcode = '22023';
  end if;

  if p_entity = 'daily_entry' then
    update public.daily_entries
    set deleted_at = null, updated_at = now()
    where id = p_id and user_id = v_uid and deleted_at is not null;
    get diagnostics v_count = row_count;
  elsif p_entity = 'vault_item' then
    update public.vault_items
    set deleted_at = null, updated_at = now()
    where id = p_id and user_id = v_uid and deleted_at is not null;
    get diagnostics v_count = row_count;
  elsif p_entity = 'workout_session' then
    update public.workout_sessions
    set deleted_at = null
    where id = p_id and user_id = v_uid and deleted_at is not null;
    get diagnostics v_count = row_count;
  end if;

  return v_count > 0;
end;
$$;

revoke all on function public.restore_soft_deleted(text, uuid) from public;
grant execute on function public.restore_soft_deleted(text, uuid) to authenticated;

-- 2. Completable Morning/Evening Rituals on daily_entries (DOM-12)
alter table public.daily_entries
  add column if not exists ritual_morning_done_at timestamptz,
  add column if not exists ritual_evening_done_at timestamptz,
  add column if not exists evening_wins text check (evening_wins is null or char_length(evening_wins) <= 1000),
  add column if not exists evening_open_loops text check (evening_open_loops is null or char_length(evening_open_loops) <= 1000),
  add column if not exists tomorrow_mit_drafts jsonb not null default '[]'::jsonb check (jsonb_typeof(tomorrow_mit_drafts) = 'array');

create or replace function public.save_daily_ritual(
  p_day_date date,
  p_ritual_morning_done_at timestamptz default null,
  p_ritual_evening_done_at timestamptz default null,
  p_evening_wins text default null,
  p_evening_open_loops text default null,
  p_tomorrow_mit_drafts jsonb default null
)
returns public.daily_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_wins text := case when p_evening_wins is not null then nullif(btrim(p_evening_wins), '') else null end;
  v_clean_loops text := case when p_evening_open_loops is not null then nullif(btrim(p_evening_open_loops), '') else null end;
  v_row public.daily_entries;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_day_date is null then
    raise exception 'Missing day_date' using errcode = '22023';
  end if;
  if p_tomorrow_mit_drafts is not null and jsonb_typeof(p_tomorrow_mit_drafts) <> 'array' then
    raise exception 'tomorrow_mit_drafts must be an array' using errcode = '22023';
  end if;

  insert into public.daily_entries (
    user_id,
    day_date,
    ritual_morning_done_at,
    ritual_evening_done_at,
    evening_wins,
    evening_open_loops,
    tomorrow_mit_drafts,
    updated_at
  )
  values (
    v_uid,
    p_day_date,
    p_ritual_morning_done_at,
    p_ritual_evening_done_at,
    v_clean_wins,
    v_clean_loops,
    coalesce(p_tomorrow_mit_drafts, '[]'::jsonb),
    now()
  )
  on conflict (user_id, day_date) do update
  set
    ritual_morning_done_at = coalesce(p_ritual_morning_done_at, public.daily_entries.ritual_morning_done_at),
    ritual_evening_done_at = coalesce(p_ritual_evening_done_at, public.daily_entries.ritual_evening_done_at),
    evening_wins = case when p_evening_wins is not null then v_clean_wins else public.daily_entries.evening_wins end,
    evening_open_loops = case when p_evening_open_loops is not null then v_clean_loops else public.daily_entries.evening_open_loops end,
    tomorrow_mit_drafts = coalesce(p_tomorrow_mit_drafts, public.daily_entries.tomorrow_mit_drafts),
    deleted_at = null,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.save_daily_ritual(date, timestamptz, timestamptz, text, text, jsonb) from public;
grant execute on function public.save_daily_ritual(date, timestamptz, timestamptz, text, text, jsonb) to authenticated;

-- 3. Travel / Routine Mode on profiles (DOM-25) & Planned Rest exemptions on habit_logs (DOM-31)
alter table public.profiles
  add column if not exists travel_until date;

alter table public.habit_logs
  add column if not exists exempt_reason text check (exempt_reason is null or exempt_reason in ('travel', 'planned_rest'));

create or replace function public.set_habit_log_exempt(
  p_habit_id uuid,
  p_day_date date,
  p_exempt_reason text default null
)
returns public.habit_logs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_exists boolean;
  v_row public.habit_logs;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_habit_id is null or p_day_date is null then
    raise exception 'Missing habit_id or day_date' using errcode = '22023';
  end if;
  if p_exempt_reason is not null and p_exempt_reason not in ('travel', 'planned_rest') then
    raise exception 'Invalid exempt_reason' using errcode = '22023';
  end if;

  select exists(
    select 1 from public.habits h
    where h.id = p_habit_id and h.user_id = v_uid
  ) into v_exists;

  if not v_exists then
    raise exception 'Habit not found' using errcode = 'P0002';
  end if;

  insert into public.habit_logs (user_id, habit_id, day_date, completed, exempt_reason, updated_at)
  values (v_uid, p_habit_id, p_day_date, false, p_exempt_reason, now())
  on conflict (user_id, habit_id, day_date) do update
  set
    exempt_reason = p_exempt_reason,
    completed = case when p_exempt_reason is not null then false else public.habit_logs.completed end,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.set_habit_log_exempt(uuid, date, text) from public;
grant execute on function public.set_habit_log_exempt(uuid, date, text) to authenticated;

-- 4. Lean Weekly Recurring Tasks on tasks (DOM-16)
alter table public.tasks
  add column if not exists recur_rule text check (recur_rule is null or recur_rule in ('weekly')),
  add column if not exists recur_weekday smallint check (recur_weekday is null or recur_weekday between 0 and 6),
  add column if not exists recur_parent_id uuid;

create index if not exists idx_tasks_user_recur
  on public.tasks (user_id, recur_rule)
  where recur_rule is not null;
