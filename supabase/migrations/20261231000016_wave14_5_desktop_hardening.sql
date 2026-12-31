-- MalexOS Wave 14.5: Harden desktop device revocation immutability + RPC device ownership check
-- Strictly additive migration (zero DROP / DELETE).

create or replace function public.prevent_desktop_device_unrevoke()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.revoked_at is not null and new.revoked_at is null then
    raise exception 'Revoked desktop devices cannot be re-activated' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace trigger trg_desktop_devices_prevent_unrevoke
  before update on public.desktop_devices
  for each row
  execute function public.prevent_desktop_device_unrevoke();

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
