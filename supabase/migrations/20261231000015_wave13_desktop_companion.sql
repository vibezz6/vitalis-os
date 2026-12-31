-- MalexOS Wave 13: Desktop companion devices + privacy-safe 5-minute activity blocks
-- Strictly additive migration (zero DROP / DELETE).

-- ---------------------------------------------------------------------------
-- 1. desktop_devices (paired Macs; instant revocation via revoked_at)
-- ---------------------------------------------------------------------------
create table if not exists public.desktop_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Mac',
  app_version text,
  tracking_paused boolean not null default false,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint desktop_devices_label_len
    check (char_length(btrim(label)) between 1 and 40),
  constraint desktop_devices_app_version_len
    check (app_version is null or char_length(btrim(app_version)) between 1 and 32),
  constraint desktop_devices_revoked_after_created
    check (revoked_at is null or revoked_at >= created_at)
);

create index if not exists idx_desktop_devices_user_created
  on public.desktop_devices (user_id, created_at desc);

create index if not exists idx_desktop_devices_user_active
  on public.desktop_devices (user_id, last_seen_at desc)
  where revoked_at is null;

alter table public.desktop_devices enable row level security;

revoke all on public.desktop_devices from public, anon;
grant select, insert, update on public.desktop_devices to authenticated;
grant all on public.desktop_devices to service_role;

create policy "desktop_devices_select_own"
  on public.desktop_devices for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "desktop_devices_insert_own"
  on public.desktop_devices for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "desktop_devices_update_own"
  on public.desktop_devices for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 2. desktop_activity_blocks (aggregated 5-min categories only; zero screenshots/titles)
-- ---------------------------------------------------------------------------
create table if not exists public.desktop_activity_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.desktop_devices(id) on delete set null,
  day_date date not null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_sec integer not null,
  category text not null,
  app_name text not null,
  domain text,
  context_switches integer not null default 0,
  is_late_night boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint desktop_activity_blocks_duration
    check (duration_sec between 1 and 300),
  constraint desktop_activity_blocks_ended_after_started
    check (ended_at > started_at),
  constraint desktop_activity_blocks_category
    check (category in ('deep_work', 'shallow', 'comms', 'call', 'distraction', 'idle', 'private')),
  constraint desktop_activity_blocks_app_name
    check (char_length(btrim(app_name)) between 1 and 64),
  constraint desktop_activity_blocks_domain
    check (
      domain is null
      or (
        char_length(domain) between 1 and 253
        and domain = lower(domain)
        and domain !~ '[/:?#\s]'
      )
    ),
  constraint desktop_activity_blocks_context_switches
    check (context_switches between 0 and 500),
  constraint desktop_activity_blocks_user_started_key unique (user_id, started_at)
);

create index if not exists idx_desktop_activity_blocks_user_day
  on public.desktop_activity_blocks (user_id, day_date desc, started_at asc);

create index if not exists idx_desktop_activity_blocks_device
  on public.desktop_activity_blocks (device_id);

create index if not exists idx_desktop_activity_blocks_user_late
  on public.desktop_activity_blocks (user_id, day_date desc)
  where is_late_night = true;

alter table public.desktop_activity_blocks enable row level security;

revoke all on public.desktop_activity_blocks from public, anon;
grant select, insert, update, delete on public.desktop_activity_blocks to authenticated;
grant all on public.desktop_activity_blocks to service_role;

create policy "desktop_activity_blocks_select_own"
  on public.desktop_activity_blocks for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "desktop_activity_blocks_insert_own"
  on public.desktop_activity_blocks for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "desktop_activity_blocks_update_own"
  on public.desktop_activity_blocks for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "desktop_activity_blocks_delete_own"
  on public.desktop_activity_blocks for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 3. Atomic batch upsert (SECURITY INVOKER, RLS remains in force)
-- ---------------------------------------------------------------------------
create or replace function public.upsert_desktop_activity_blocks(
  p_blocks jsonb,
  p_device_id uuid default null
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_elem jsonb;
  v_count integer := 0;
  v_started timestamptz;
  v_ended timestamptz;
  v_duration integer;
  v_category text;
  v_app text;
  v_domain text;
  v_switches integer;
  v_day date;
  v_late boolean;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' then
    raise exception 'blocks must be an array' using errcode = '22023';
  end if;

  if jsonb_array_length(p_blocks) < 1 or jsonb_array_length(p_blocks) > 288 then
    raise exception 'blocks length must be 1..288' using errcode = '22023';
  end if;

  for v_elem in select value from jsonb_array_elements(p_blocks)
  loop
    v_started := (v_elem->>'started_at')::timestamptz;
    v_ended := (v_elem->>'ended_at')::timestamptz;
    v_duration := (v_elem->>'duration_sec')::integer;
    v_category := v_elem->>'category';
    v_app := btrim(coalesce(v_elem->>'app_name', ''));
    v_domain := nullif(lower(btrim(coalesce(v_elem->>'domain', ''))), '');
    v_switches := coalesce((v_elem->>'context_switches')::integer, 0);
    v_day := (v_elem->>'day_date')::date;
    v_late := coalesce((v_elem->>'is_late_night')::boolean, false);

    if v_started is null or v_ended is null or v_day is null then
      raise exception 'Invalid block timestamps' using errcode = '22023';
    end if;

    insert into public.desktop_activity_blocks (
      user_id, device_id, day_date, started_at, ended_at, duration_sec,
      category, app_name, domain, context_switches, is_late_night, updated_at
    )
    values (
      v_uid, p_device_id, v_day, v_started, v_ended, v_duration,
      v_category, v_app, v_domain, v_switches, v_late, now()
    )
    on conflict (user_id, started_at) do update
    set
      device_id = coalesce(excluded.device_id, public.desktop_activity_blocks.device_id),
      day_date = excluded.day_date,
      ended_at = excluded.ended_at,
      duration_sec = excluded.duration_sec,
      category = excluded.category,
      app_name = excluded.app_name,
      domain = excluded.domain,
      context_switches = excluded.context_switches,
      is_late_night = excluded.is_late_night,
      updated_at = now();

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.upsert_desktop_activity_blocks(jsonb, uuid) from public;
grant execute on function public.upsert_desktop_activity_blocks(jsonb, uuid) to authenticated;
