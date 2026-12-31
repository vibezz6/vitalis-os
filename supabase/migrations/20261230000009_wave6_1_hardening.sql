-- MalexOS Wave 6.1: Always-open freshness, webhook deduplication & atomic journal optimistic concurrency
-- Strictly additive migration (zero DROP / DELETE).

alter table public.whoop_connections
  add column if not exists last_webhook_at timestamptz;

create table if not exists public.whoop_webhook_events (
  event_key text primary key,
  event_type text not null,
  whoop_user_id text,
  synced boolean not null default false,
  received_at timestamptz not null default now()
);

create index if not exists idx_whoop_webhook_events_received_at
  on public.whoop_webhook_events (received_at desc);

alter table public.whoop_webhook_events enable row level security;

revoke all on public.whoop_webhook_events from public, anon, authenticated;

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
    insert into public.daily_entries (
      user_id,
      day_date,
      quick_notes,
      journal_markdown,
      day_rating,
      mood,
      energy_level,
      focus_level,
      tags,
      pinned,
      revision,
      updated_at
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
      quick_notes = case
        when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb)
        else de.quick_notes
      end,
      journal_markdown = case
        when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '')
        else de.journal_markdown
      end,
      day_rating = case
        when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint
        else de.day_rating
      end,
      mood = case
        when v_fields ? 'mood' then nullif(v_fields->>'mood', '')
        else de.mood
      end,
      energy_level = case
        when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint
        else de.energy_level
      end,
      focus_level = case
        when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint
        else de.focus_level
      end,
      tags = case
        when v_has_tags then coalesce(v_tags, '{}'::text[])
        else de.tags
      end,
      pinned = case
        when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false)
        else de.pinned
      end,
      revision = de.revision + 1,
      updated_at = now()
    where de.user_id = v_uid
      and de.day_date = p_day_date
      and de.revision = p_expected_revision
    returning * into v_row;

    if not found then
      raise exception 'Journal revision conflict' using errcode = '40001';
    end if;

    return v_row;
  end if;

  insert into public.daily_entries (
    user_id,
    day_date,
    quick_notes,
    journal_markdown,
    day_rating,
    mood,
    energy_level,
    focus_level,
    tags,
    pinned,
    revision,
    updated_at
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
    1,
    now()
  )
  on conflict (user_id, day_date) do update
  set
    quick_notes = case
      when v_fields ? 'quick_notes' then coalesce(v_fields->'quick_notes', '[]'::jsonb)
      else public.daily_entries.quick_notes
    end,
    journal_markdown = case
      when v_fields ? 'journal_markdown' then coalesce(v_fields->>'journal_markdown', '')
      else public.daily_entries.journal_markdown
    end,
    day_rating = case
      when v_fields ? 'day_rating' then nullif(v_fields->>'day_rating', '')::smallint
      else public.daily_entries.day_rating
    end,
    mood = case
      when v_fields ? 'mood' then nullif(v_fields->>'mood', '')
      else public.daily_entries.mood
    end,
    energy_level = case
      when v_fields ? 'energy_level' then nullif(v_fields->>'energy_level', '')::smallint
      else public.daily_entries.energy_level
    end,
    focus_level = case
      when v_fields ? 'focus_level' then nullif(v_fields->>'focus_level', '')::smallint
      else public.daily_entries.focus_level
    end,
    tags = case
      when v_has_tags then coalesce(v_tags, '{}'::text[])
      else public.daily_entries.tags
    end,
    pinned = case
      when v_fields ? 'pinned' then coalesce((v_fields->>'pinned')::boolean, false)
      else public.daily_entries.pinned
    end,
    revision = public.daily_entries.revision + 1,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.save_daily_entry_checked(date, jsonb, integer) from public;
grant execute on function public.save_daily_entry_checked(date, jsonb, integer) to authenticated;
