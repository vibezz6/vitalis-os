-- MalexOS v2: Night Sanctuary (Sleep Mode) + Verified Lock-In Engine columns
-- Strictly additive migration (zero DROP / DELETE).

-- ---------------------------------------------------------------------------
-- 1. sleep_sanctuary_sessions (overnight rest + alarm + WHOOP early-wake log)
-- ---------------------------------------------------------------------------
create table if not exists public.sleep_sanctuary_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null,
  started_at timestamptz not null default now(),
  planned_wake_at timestamptz,
  actual_wake_at timestamptz,
  wake_source text not null default 'active',
  apps_closed_count integer not null default 0,
  apps_kept_open text[] not null default '{}',
  alarm_snoozes integer not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sleep_sanctuary_wake_source_chk
    check (wake_source in ('active', 'alarm', 'whoop_early', 'manual', 'cancelled')),
  constraint sleep_sanctuary_apps_closed_chk
    check (apps_closed_count between 0 and 200),
  constraint sleep_sanctuary_snoozes_chk
    check (alarm_snoozes between 0 and 20),
  constraint sleep_sanctuary_notes_len
    check (notes is null or char_length(notes) <= 600),
  constraint sleep_sanctuary_wake_order_chk
    check (actual_wake_at is null or actual_wake_at >= started_at)
);

create index if not exists idx_sleep_sanctuary_user_day
  on public.sleep_sanctuary_sessions (user_id, day_date desc, started_at desc);

alter table public.sleep_sanctuary_sessions enable row level security;

revoke all on public.sleep_sanctuary_sessions from public, anon;
grant select, insert, update, delete on public.sleep_sanctuary_sessions to authenticated;
grant all on public.sleep_sanctuary_sessions to service_role;

create policy "sleep_sanctuary_select_own"
  on public.sleep_sanctuary_sessions for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "sleep_sanctuary_insert_own"
  on public.sleep_sanctuary_sessions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "sleep_sanctuary_update_own"
  on public.sleep_sanctuary_sessions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "sleep_sanctuary_delete_own"
  on public.sleep_sanctuary_sessions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 2. study_sessions additive Lock-In verification columns
-- ---------------------------------------------------------------------------
alter table public.study_sessions
  add column if not exists is_lock_in boolean not null default false,
  add column if not exists verified_sec integer,
  add column if not exists trimmed_idle_sec integer not null default 0,
  add column if not exists idle_pauses integer not null default 0,
  add column if not exists app_breakdown jsonb,
  add column if not exists preset_key text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'study_sessions_verified_sec_chk'
  ) then
    alter table public.study_sessions
      add constraint study_sessions_verified_sec_chk
      check (verified_sec is null or verified_sec between 0 and 86400);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'study_sessions_trimmed_idle_sec_chk'
  ) then
    alter table public.study_sessions
      add constraint study_sessions_trimmed_idle_sec_chk
      check (trimmed_idle_sec between 0 and 86400);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'study_sessions_idle_pauses_chk'
  ) then
    alter table public.study_sessions
      add constraint study_sessions_idle_pauses_chk
      check (idle_pauses between 0 and 100);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'study_sessions_preset_key_len'
  ) then
    alter table public.study_sessions
      add constraint study_sessions_preset_key_len
      check (preset_key is null or char_length(preset_key) <= 48);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. profiles additive Sleep Mode + Lock-In preference columns
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists sleep_default_wake_hhmm text not null default '07:00',
  add column if not exists sleep_keep_open_apps jsonb not null default '[]'::jsonb,
  add column if not exists lock_in_presets jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_sleep_default_wake_hhmm_chk'
  ) then
    alter table public.profiles
      add constraint profiles_sleep_default_wake_hhmm_chk
      check (sleep_default_wake_hhmm ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Atomic SECURITY INVOKER RPC for Sleep Sanctuary completion / early wake
-- ---------------------------------------------------------------------------
create or replace function public.complete_sleep_sanctuary(
  p_session_id uuid,
  p_actual_wake_at timestamptz,
  p_wake_source text,
  p_alarm_snoozes integer default 0,
  p_notes text default null
)
returns public.sleep_sanctuary_sessions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.sleep_sanctuary_sessions;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_wake_source not in ('alarm', 'whoop_early', 'manual', 'cancelled') then
    raise exception 'Invalid wake_source' using errcode = '22023';
  end if;

  update public.sleep_sanctuary_sessions
  set
    actual_wake_at = coalesce(p_actual_wake_at, now()),
    wake_source = p_wake_source,
    alarm_snoozes = greatest(0, least(20, coalesce(p_alarm_snoozes, 0))),
    notes = case when p_notes is not null then left(btrim(p_notes), 600) else notes end,
    updated_at = now()
  where id = p_session_id
    and user_id = v_uid
  returning * into v_row;

  if v_row.id is null then
    raise exception 'Sleep sanctuary session not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

revoke all on function public.complete_sleep_sanctuary(uuid, timestamptz, text, integer, text) from public;
grant execute on function public.complete_sleep_sanctuary(uuid, timestamptz, text, integer, text) to authenticated;
