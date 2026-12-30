-- MalexOS Wave 3: clean empty WHOOP onboarding stubs, normalize display_name, and add atomic quick-note RPC

-- 1. Remove empty WHOOP onboarding/pre-activation stub cycles (no sleep, no recovery, zero strain)
delete from public.whoop_daily_metrics
where sleep_id is null
  and recovery_score is null
  and sleep_duration_min is null
  and coalesce(strain, 0) = 0;

-- 2. Trim any leading/trailing whitespace on profile display names
update public.profiles
set
  display_name = coalesce(nullif(btrim(display_name), ''), 'Alex'),
  updated_at = now()
where display_name is distinct from coalesce(nullif(btrim(display_name), ''), 'Alex');

-- 3. Atomic, idempotent quick-note append RPC (SECURITY INVOKER so per-user RLS stays strictly enforced)
create or replace function public.append_quick_note(
  p_day_date date,
  p_bullet_id text,
  p_text text,
  p_created_at timestamptz default now()
)
returns public.daily_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_id text := btrim(coalesce(p_bullet_id, ''));
  v_clean_text text := btrim(coalesce(p_text, ''));
  v_item jsonb;
  v_row public.daily_entries;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if v_clean_id = '' or length(v_clean_id) > 64 then
    raise exception 'Invalid bullet_id' using errcode = '22023';
  end if;

  if v_clean_text = '' or length(v_clean_text) > 600 then
    raise exception 'Invalid note text' using errcode = '22023';
  end if;

  v_item := jsonb_build_object(
    'id', v_clean_id,
    'text', v_clean_text,
    'created_at', coalesce(p_created_at, now())
  );

  insert into public.daily_entries (user_id, day_date, quick_notes, revision, updated_at)
  values (v_uid, p_day_date, jsonb_build_array(v_item), 1, now())
  on conflict (user_id, day_date) do update
  set
    quick_notes = case
      when exists (
        select 1
        from jsonb_array_elements(coalesce(public.daily_entries.quick_notes, '[]'::jsonb)) as elem
        where elem->>'id' = v_clean_id
      ) then public.daily_entries.quick_notes
      else coalesce(public.daily_entries.quick_notes, '[]'::jsonb) || jsonb_build_array(v_item)
    end,
    revision = case
      when exists (
        select 1
        from jsonb_array_elements(coalesce(public.daily_entries.quick_notes, '[]'::jsonb)) as elem
        where elem->>'id' = v_clean_id
      ) then public.daily_entries.revision
      else public.daily_entries.revision + 1
    end,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.append_quick_note(date, text, text, timestamptz) from public;
grant execute on function public.append_quick_note(date, text, text, timestamptz) to authenticated;
