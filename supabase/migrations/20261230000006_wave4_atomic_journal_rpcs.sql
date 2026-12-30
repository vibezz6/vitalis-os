-- MalexOS Wave 4: atomic, concurrency-safe quick-note mutations (SECURITY INVOKER + explicit search_path)

create or replace function public.update_quick_note(
  p_day_date date,
  p_bullet_id text,
  p_text text
)
returns public.daily_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_text text := btrim(coalesce(p_text, ''));
  v_row public.daily_entries;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if v_clean_text = '' or length(v_clean_text) > 600 then
    raise exception 'Invalid note text' using errcode = '22023';
  end if;

  update public.daily_entries de
  set
    quick_notes = coalesce(
      (
        select jsonb_agg(
          case
            when elem->>'id' = p_bullet_id
              then jsonb_set(elem, '{text}', to_jsonb(v_clean_text), true)
            else elem
          end
        )
        from jsonb_array_elements(coalesce(de.quick_notes, '[]'::jsonb)) as elem
      ),
      '[]'::jsonb
    ),
    revision = de.revision + 1,
    updated_at = now()
  where de.user_id = v_uid
    and de.day_date = p_day_date
  returning * into v_row;

  if not found then
    raise exception 'Daily entry not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

create or replace function public.delete_quick_note(
  p_day_date date,
  p_bullet_id text
)
returns public.daily_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.daily_entries;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  update public.daily_entries de
  set
    quick_notes = coalesce(
      (
        select jsonb_agg(elem)
        from jsonb_array_elements(coalesce(de.quick_notes, '[]'::jsonb)) as elem
        where elem->>'id' <> p_bullet_id
      ),
      '[]'::jsonb
    ),
    revision = de.revision + 1,
    updated_at = now()
  where de.user_id = v_uid
    and de.day_date = p_day_date
  returning * into v_row;

  if not found then
    raise exception 'Daily entry not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

create or replace function public.promote_quick_note(
  p_day_date date,
  p_bullet_id text,
  p_stamp text,
  p_remove_after boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.daily_entries;
  v_target jsonb;
  v_prev_md text;
  v_next_md text;
  v_block text;
  v_next_notes jsonb;
  v_updated public.daily_entries;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  select * into v_existing
  from public.daily_entries
  where user_id = v_uid
    and day_date = p_day_date
  for update;

  if not found then
    raise exception 'Daily entry not found' using errcode = 'P0002';
  end if;

  select elem into v_target
  from jsonb_array_elements(coalesce(v_existing.quick_notes, '[]'::jsonb)) as elem
  where elem->>'id' = p_bullet_id
  limit 1;

  if v_target is null then
    raise exception 'Quick note not found' using errcode = 'P0002';
  end if;

  v_prev_md := coalesce(v_existing.journal_markdown, '');
  v_block := '### ' || coalesce(nullif(btrim(p_stamp), ''), 'Note') || E'\n' || coalesce(v_target->>'text', '') || E'\n';
  if btrim(v_prev_md) = '' then
    v_next_md := v_block;
  else
    v_next_md := regexp_replace(v_prev_md, E'\\s+$', '') || E'\n\n' || v_block;
  end if;

  if p_remove_after then
    select coalesce(jsonb_agg(elem), '[]'::jsonb) into v_next_notes
    from jsonb_array_elements(coalesce(v_existing.quick_notes, '[]'::jsonb)) as elem
    where elem->>'id' <> p_bullet_id;
  else
    v_next_notes := coalesce(v_existing.quick_notes, '[]'::jsonb);
  end if;

  update public.daily_entries
  set
    journal_markdown = v_next_md,
    quick_notes = v_next_notes,
    revision = v_existing.revision + 1,
    updated_at = now()
  where id = v_existing.id
    and user_id = v_uid
  returning * into v_updated;

  return jsonb_build_object(
    'entry', to_jsonb(v_updated),
    'promotedBullet', v_target,
    'previousMarkdown', v_prev_md
  );
end;
$$;

create or replace function public.restore_quick_note(
  p_day_date date,
  p_bullet_id text,
  p_text text,
  p_created_at timestamptz,
  p_journal_markdown text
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
  if v_clean_id = '' or v_clean_text = '' then
    raise exception 'Invalid bullet payload' using errcode = '22023';
  end if;

  v_item := jsonb_build_object(
    'id', v_clean_id,
    'text', v_clean_text,
    'created_at', coalesce(p_created_at, now())
  );

  update public.daily_entries de
  set
    quick_notes = case
      when exists (
        select 1
        from jsonb_array_elements(coalesce(de.quick_notes, '[]'::jsonb)) as elem
        where elem->>'id' = v_clean_id
      ) then de.quick_notes
      else coalesce(de.quick_notes, '[]'::jsonb) || jsonb_build_array(v_item)
    end,
    journal_markdown = coalesce(p_journal_markdown, de.journal_markdown),
    revision = de.revision + 1,
    updated_at = now()
  where de.user_id = v_uid
    and de.day_date = p_day_date
  returning * into v_row;

  if not found then
    raise exception 'Daily entry not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

revoke all on function public.update_quick_note(date, text, text) from public;
grant execute on function public.update_quick_note(date, text, text) to authenticated;

revoke all on function public.delete_quick_note(date, text) from public;
grant execute on function public.delete_quick_note(date, text) to authenticated;

revoke all on function public.promote_quick_note(date, text, text, boolean) from public;
grant execute on function public.promote_quick_note(date, text, text, boolean) to authenticated;

revoke all on function public.restore_quick_note(date, text, text, timestamptz, text) from public;
grant execute on function public.restore_quick_note(date, text, text, timestamptz, text) to authenticated;
