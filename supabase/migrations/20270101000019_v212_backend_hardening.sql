-- MalexOS v2.12: Backend Hardening
-- 1. Persist is_lock_in provenance on desktop_activity_blocks so Lock-In telemetry uploads
--    cleanly even while 24/7 passive tracking is paused.
-- 2. Add get_desktop_activity_daily_rollups SECURITY INVOKER RPC so /api/os aggregates
--    90-day Mac telemetry in SQL instead of paginating up to 26 pages of raw blocks.

-- ---------------------------------------------------------------------------
-- 1. desktop_activity_blocks.is_lock_in + updated batch upsert RPC
-- ---------------------------------------------------------------------------
alter table public.desktop_activity_blocks
  add column if not exists is_lock_in boolean not null default false;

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
  v_lock_in boolean;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_device_id is not null then
    if not exists (
      select 1
      from public.desktop_devices d
      where d.id = p_device_id
        and d.user_id = v_uid
        and d.revoked_at is null
    ) then
      raise exception 'Unknown or revoked desktop device' using errcode = '42501';
    end if;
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
    v_lock_in := coalesce((v_elem->>'is_lock_in')::boolean, false);

    if v_started is null or v_ended is null or v_day is null then
      raise exception 'Invalid block timestamps' using errcode = '22023';
    end if;

    insert into public.desktop_activity_blocks (
      user_id, device_id, day_date, started_at, ended_at, duration_sec,
      category, app_name, domain, context_switches, is_late_night, is_lock_in, updated_at
    )
    values (
      v_uid, p_device_id, v_day, v_started, v_ended, v_duration,
      v_category, v_app, v_domain, v_switches, v_late, v_lock_in, now()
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
      is_lock_in = public.desktop_activity_blocks.is_lock_in or excluded.is_lock_in,
      updated_at = now();

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.upsert_desktop_activity_blocks(jsonb, uuid) from public;
grant execute on function public.upsert_desktop_activity_blocks(jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Server-side daily desktop activity rollup RPC (SECURITY INVOKER)
-- ---------------------------------------------------------------------------
create or replace function public.get_desktop_activity_daily_rollups(
  p_start_date date,
  p_timezone text default 'America/New_York'
)
returns table (
  day_date date,
  deep_work_sec integer,
  shallow_sec integer,
  comms_sec integer,
  call_sec integer,
  distraction_sec integer,
  idle_sec integer,
  private_sec integer,
  context_switches integer,
  block_count integer,
  late_night_sec integer,
  top_apps jsonb,
  hourly_buckets jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := 'America/New_York';
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_start_date is null then
    raise exception 'Missing start date' using errcode = '22023';
  end if;

  if p_timezone is not null and btrim(p_timezone) <> '' then
    if exists (
      select 1
      from pg_catalog.pg_timezone_names tz
      where tz.name = btrim(p_timezone)
    ) then
      v_tz := btrim(p_timezone);
    end if;
  end if;

  return query
  with window_blocks as (
    select
      b.id,
      b.day_date,
      b.started_at,
      b.duration_sec,
      b.category,
      btrim(b.app_name) as app_name,
      b.context_switches,
      extract(hour from (b.started_at at time zone v_tz))::integer as local_hour
    from public.desktop_activity_blocks b
    where b.user_id = v_uid
      and b.day_date >= p_start_date
  ),
  day_stats as (
    select
      wb.day_date,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'deep_work'), 0)::integer as deep_work_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'shallow'), 0)::integer as shallow_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'comms'), 0)::integer as comms_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'call'), 0)::integer as call_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'distraction'), 0)::integer as distraction_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'idle'), 0)::integer as idle_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'private'), 0)::integer as private_sec,
      coalesce(sum(wb.context_switches), 0)::integer as context_switches,
      count(*)::integer as block_count
    from window_blocks wb
    group by wb.day_date
  ),
  app_totals as (
    select
      wb.day_date,
      wb.app_name,
      sum(wb.duration_sec)::integer as total_sec,
      row_number() over (
        partition by wb.day_date
        order by sum(wb.duration_sec) desc, wb.app_name asc
      ) as rn
    from window_blocks wb
    where wb.category not in ('idle', 'private')
      and wb.app_name <> ''
    group by wb.day_date, wb.app_name
  ),
  top_apps_by_day as (
    select
      at.day_date,
      jsonb_agg(
        jsonb_build_object(
          'appName', at.app_name,
          'minutes', round((at.total_sec::numeric / 60.0), 1)
        )
        order by at.rn asc
      ) as top_apps
    from app_totals at
    where at.rn <= 5
    group by at.day_date
  ),
  hourly_totals as (
    select
      wb.day_date,
      wb.local_hour,
      coalesce(sum(wb.duration_sec) filter (where wb.category = 'deep_work'), 0)::integer as deep_sec,
      coalesce(sum(wb.duration_sec) filter (where wb.category <> 'idle'), 0)::integer as active_sec
    from window_blocks wb
    where wb.local_hour between 0 and 23
    group by wb.day_date, wb.local_hour
  ),
  hourly_by_day as (
    select
      ht.day_date,
      jsonb_agg(
        jsonb_build_object(
          'hour', ht.local_hour,
          'deepSec', ht.deep_sec,
          'activeSec', ht.active_sec
        )
        order by ht.local_hour asc
      ) as hourly_buckets
    from hourly_totals ht
    where ht.active_sec > 0 or ht.deep_sec > 0
    group by ht.day_date
  ),
  late_night_candidates as (
    -- 1. Non-idle blocks on night D with local hour >= 22
    select d.day_date as night_date, wb.id as block_id, wb.duration_sec
    from day_stats d
    join window_blocks wb
      on wb.day_date = d.day_date
     and wb.category <> 'idle'
     and wb.local_hour >= 22
    union
    -- 2. Non-idle blocks on D + 1 with local hour < 5
    select d.day_date as night_date, wb.id as block_id, wb.duration_sec
    from day_stats d
    join window_blocks wb
      on wb.day_date = (d.day_date + 1)
     and wb.category <> 'idle'
     and wb.local_hour < 5
    union
    -- 3. Non-idle blocks within [sleep_start - 2h, sleep_start) for wake-day D + 1
    select d.day_date as night_date, wb.id as block_id, wb.duration_sec
    from day_stats d
    join public.whoop_daily_metrics w
      on w.user_id = v_uid
     and w.day_date = (d.day_date + 1)
     and w.sleep_start is not null
    join window_blocks wb
      on wb.category <> 'idle'
     and wb.started_at >= (w.sleep_start - interval '2 hours')
     and wb.started_at < w.sleep_start
  ),
  late_night_by_day as (
    select
      lnc.night_date as day_date,
      coalesce(sum(lnc.duration_sec), 0)::integer as late_night_sec
    from late_night_candidates lnc
    group by lnc.night_date
  )
  select
    d.day_date,
    d.deep_work_sec,
    d.shallow_sec,
    d.comms_sec,
    d.call_sec,
    d.distraction_sec,
    d.idle_sec,
    d.private_sec,
    d.context_switches,
    d.block_count,
    coalesce(ln.late_night_sec, 0)::integer as late_night_sec,
    coalesce(ta.top_apps, '[]'::jsonb) as top_apps,
    coalesce(hb.hourly_buckets, '[]'::jsonb) as hourly_buckets
  from day_stats d
  left join late_night_by_day ln on ln.day_date = d.day_date
  left join top_apps_by_day ta on ta.day_date = d.day_date
  left join hourly_by_day hb on hb.day_date = d.day_date
  order by d.day_date asc;
end;
$$;

revoke all on function public.get_desktop_activity_daily_rollups(date, text) from public;
grant execute on function public.get_desktop_activity_daily_rollups(date, text) to authenticated;
