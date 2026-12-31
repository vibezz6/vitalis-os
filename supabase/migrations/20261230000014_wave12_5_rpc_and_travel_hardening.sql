-- MalexOS Wave 12.5: Hardening RPC fixes (habit_key NOT NULL, toggle clears exempt_reason, soft-deleted journal revive, travel_from range)
-- Strictly additive migration (zero DROP / DELETE).

-- 1. Travel start date so Travel Mode applies strictly to [travel_from, travel_until]
alter table public.profiles
  add column if not exists travel_from date;

-- 2. Fix set_habit_log_exempt: include required habit_key = p_habit_id::text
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

  insert into public.habit_logs (user_id, habit_id, habit_key, day_date, completed, exempt_reason, logged_at, updated_at)
  values (v_uid, p_habit_id, p_habit_id::text, p_day_date, false, p_exempt_reason, now(), now())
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

-- 3. Fix toggle_habit_log: clear exempt_reason = null whenever a habit is toggled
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

  insert into public.habit_logs (id, user_id, habit_id, habit_key, day_date, completed, exempt_reason, logged_at, updated_at)
  values (
    coalesce(p_id, gen_random_uuid()),
    v_uid,
    p_habit_id,
    p_habit_id::text,
    p_day_date,
    p_completed,
    null,
    now(),
    now()
  )
  on conflict (user_id, habit_id, day_date)
  do update set
    completed = excluded.completed,
    exempt_reason = null,
    logged_at = now(),
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.toggle_habit_log(uuid, uuid, date, boolean) from public;
grant execute on function public.toggle_habit_log(uuid, uuid, date, boolean) to authenticated;

-- 4. Fix append_quick_note: revive soft-deleted daily_entries cleanly instead of writing to a hidden tombstone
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

  insert into public.daily_entries (user_id, day_date, quick_notes, revision, deleted_at, updated_at)
  values (v_uid, p_day_date, jsonb_build_array(v_item), 1, null, now())
  on conflict (user_id, day_date) do update
  set
    quick_notes = case
      when public.daily_entries.deleted_at is not null then jsonb_build_array(v_item)
      when exists (
        select 1
        from jsonb_array_elements(coalesce(public.daily_entries.quick_notes, '[]'::jsonb)) as elem
        where elem->>'id' = v_clean_id
      ) then public.daily_entries.quick_notes
      else coalesce(public.daily_entries.quick_notes, '[]'::jsonb) || jsonb_build_array(v_item)
    end,
    journal_markdown = case
      when public.daily_entries.deleted_at is not null then ''
      else public.daily_entries.journal_markdown
    end,
    deleted_at = null,
    revision = case
      when public.daily_entries.deleted_at is not null then 1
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

-- 5. Fix save_daily_entry_checked: allow rewriting a soft-deleted date cleanly without false 409 conflict
create or replace function public.save_daily_entry_checked(
  p_day_date date,
  p_fields jsonb,
  p_expected_revision integer default null
)
returns public.daily_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_fields jsonb := coalesce(p_fields, '{}'::jsonb);
  v_tags text[] := null;
  v_has_tags boolean := v_fields ? 'tags';
  v_row public.daily_entries;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_day_date is null then
    raise exception 'Missing day_date' using errcode = '22023';
  end if;

  if v_has_tags then
    if jsonb_typeof(v_fields->'tags') <> 'array' then
      raise exception 'tags must be an array' using errcode = '22023';
    end if;
    select coalesce(array_agg(elem), '{}'::text[])
    into v_tags
    from jsonb_array_elements_text(v_fields->'tags') as elem;
  end if;

  if p_expected_revision = 0 then
    update public.daily_entries de
    set
      quick_notes = case when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb) else '[]'::jsonb end,
      journal_markdown = case when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '') else '' end,
      day_rating = case when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint else null end,
      mood = case when v_fields ? 'mood' then nullif(v_fields->>'mood', '') else null end,
      energy_level = case when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint else null end,
      focus_level = case when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint else null end,
      tags = coalesce(v_tags, '{}'::text[]),
      pinned = case when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false) else false end,
      deleted_at = null,
      revision = 1,
      updated_at = now()
    where de.user_id = v_uid
      and de.day_date = p_day_date
      and de.deleted_at is not null
    returning * into v_row;

    if found then
      return v_row;
    end if;

    insert into public.daily_entries (
      user_id, day_date, quick_notes, journal_markdown, day_rating, mood,
      energy_level, focus_level, tags, pinned, deleted_at, revision, updated_at
    )
    values (
      v_uid,
      p_day_date,
      case when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb) else '[]'::jsonb end,
      case when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '') else '' end,
      case when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint else null end,
      case when v_fields ? 'mood' then nullif(v_fields->>'mood', '') else null end,
      case when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint else null end,
      case when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint else null end,
      coalesce(v_tags, '{}'::text[]),
      case when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false) else false end,
      null,
      1,
      now()
    )
    on conflict (user_id, day_date) do nothing
    returning * into v_row;

    if not found then
      raise exception 'Journal revision conflict' using errcode = '40001';
    end if;

    return v_row;
  end if;

  if p_expected_revision is not null and p_expected_revision > 0 then
    update public.daily_entries de
    set
      quick_notes = case when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb) else de.quick_notes end,
      journal_markdown = case when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '') else de.journal_markdown end,
      day_rating = case when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint else de.day_rating end,
      mood = case when v_fields ? 'mood' then nullif(v_fields->>'mood', '') else de.mood end,
      energy_level = case when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint else de.energy_level end,
      focus_level = case when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint else de.focus_level end,
      tags = case when v_has_tags then coalesce(v_tags, '{}'::text[]) else de.tags end,
      pinned = case when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false) else de.pinned end,
      revision = de.revision + 1,
      updated_at = now()
    where de.user_id = v_uid
      and de.day_date = p_day_date
      and de.deleted_at is null
      and de.revision = p_expected_revision
    returning * into v_row;

    if not found then
      raise exception 'Journal revision conflict' using errcode = '40001';
    end if;

    return v_row;
  end if;

  insert into public.daily_entries (
    user_id, day_date, quick_notes, journal_markdown, day_rating, mood,
    energy_level, focus_level, tags, pinned, deleted_at, revision, updated_at
  )
  values (
    v_uid,
    p_day_date,
    case when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb) else '[]'::jsonb end,
    case when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '') else '' end,
    case when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint else null end,
    case when v_fields ? 'mood' then nullif(v_fields->>'mood', '') else null end,
    case when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint else null end,
    case when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint else null end,
    coalesce(v_tags, '{}'::text[]),
    case when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false) else false end,
    null,
    1,
    now()
  )
  on conflict (user_id, day_date) do update
  set
    quick_notes = case when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb) else public.daily_entries.quick_notes end,
    journal_markdown = case when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '') else public.daily_entries.journal_markdown end,
    day_rating = case when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint else public.daily_entries.day_rating end,
    mood = case when v_fields ? 'mood' then nullif(v_fields->>'mood', '') else public.daily_entries.mood end,
    energy_level = case when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint else public.daily_entries.energy_level end,
    focus_level = case when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint else public.daily_entries.focus_level end,
    tags = case when v_has_tags then coalesce(v_tags, '{}'::text[]) else public.daily_entries.tags end,
    pinned = case when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false) else public.daily_entries.pinned end,
    deleted_at = null,
    revision = public.daily_entries.revision + 1,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.save_daily_entry_checked(date, jsonb, integer) from public;
grant execute on function public.save_daily_entry_checked(date, jsonb, integer) to authenticated;
