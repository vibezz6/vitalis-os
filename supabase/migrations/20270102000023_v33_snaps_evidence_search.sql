-- MalexOS v3.3 — Visual Snap OCR boxes + perceptual dHash clustering,
-- deterministic Evidence-Backed Evening Shutdown RPC, and Tier-2 Postgres hybrid search RPC.

create extension if not exists pg_trgm with schema extensions;

alter table public.desktop_snaps
  add column if not exists ocr_boxes jsonb,
  add column if not exists dhash text,
  add column if not exists cluster_id text;

create index if not exists desktop_snaps_user_cluster_idx
  on public.desktop_snaps (user_id, day_date, cluster_id)
  where cluster_id is not null;

create index if not exists desktop_snaps_user_dhash_idx
  on public.desktop_snaps (user_id, dhash)
  where dhash is not null;

-- Deterministic Evidence-Backed Evening Shutdown bundle (zero LLM hallucination surface)
create or replace function public.get_daily_evidence_bundle(p_date date)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tasks jsonb;
  v_focus jsonb;
  v_snaps jsonb;
  v_workouts jsonb;
  v_whoop jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'title', t.title,
    'is_priority', t.is_priority,
    'priority_slot', t.priority_slot
  ) order by t.is_priority desc, t.completed_at asc), '[]'::jsonb)
  into v_tasks
  from public.tasks t
  where t.user_id = v_uid
    and t.status = 'done'
    and t.completed_day_date = p_date;

  select jsonb_build_object(
    'session_count', count(*),
    'total_min', coalesce(sum(s.duration_min), 0),
    'lock_in_min', coalesce(sum(case when s.is_lock_in then s.duration_min else 0 end), 0),
    'subjects', coalesce(jsonb_agg(distinct s.subject) filter (where s.subject is not null), '[]'::jsonb)
  )
  into v_focus
  from public.study_sessions s
  where s.user_id = v_uid
    and s.day_date = p_date;

  select coalesce(jsonb_agg(row_to_json(sub)), '[]'::jsonb)
  into v_snaps
  from (
    select ds.id, ds.source_app, ds.domain, left(coalesce(nullif(ds.note, ''), ds.ocr_excerpt, ''), 160) as heading, ds.captured_at
    from public.desktop_snaps ds
    where ds.user_id = v_uid
      and ds.day_date = p_date
    order by ds.captured_at desc
    limit 12
  ) sub;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id,
    'title', w.title,
    'focus', w.focus
  )), '[]'::jsonb)
  into v_workouts
  from public.workout_sessions w
  where w.user_id = v_uid
    and w.day_date = p_date
    and w.deleted_at is null;

  select jsonb_build_object(
    'recovery_score', m.recovery_score,
    'hrv_rmssd_milli', m.hrv_rmssd_milli,
    'sleep_duration_min', m.sleep_duration_min,
    'sleep_debt_min', m.sleep_debt_min,
    'strain', m.strain
  )
  into v_whoop
  from public.whoop_daily_metrics m
  where m.user_id = v_uid
    and m.day_date = p_date
  limit 1;

  return jsonb_build_object(
    'day_date', p_date,
    'completed_tasks', v_tasks,
    'focus', coalesce(v_focus, '{}'::jsonb),
    'snaps', v_snaps,
    'workouts', v_workouts,
    'whoop', coalesce(v_whoop, 'null'::jsonb)
  );
end;
$$;

-- Tier-2 Hybrid Archive Search (tsvector + pg_trgm RRF across RLS-protected personal tables)
create or replace function public.hybrid_search_archive(
  p_query text,
  p_limit int default 20
)
returns table (
  kind text,
  source_id uuid,
  title text,
  snippet text,
  day_date date,
  href text,
  score double precision
)
language sql
security invoker
set search_path = ''
as $$
  with q as (
    select
      trim(coalesce(p_query, '')) as raw_q,
      websearch_to_tsquery('english', trim(coalesce(p_query, ''))) as tsq,
      greatest(1, least(50, coalesce(p_limit, 20))) as lim
  ),
  corpus as (
    select
      'task'::text as kind,
      t.id as source_id,
      t.title as title,
      coalesce(t.notes, '') as body,
      coalesce(t.scheduled_date, t.due_date, t.created_at::date) as day_date,
      '/tasks'::text as href
    from public.tasks t
    where t.user_id = (select auth.uid()) and t.status <> 'archived'
    union all
    select
      'journal'::text,
      e.id,
      coalesce(nullif(left(e.journal_markdown, 80), ''), 'Journal ' || e.day_date::text),
      coalesce(e.journal_markdown, ''),
      e.day_date,
      '/journal?date=' || e.day_date::text
    from public.daily_entries e
    where e.user_id = (select auth.uid())
      and e.deleted_at is null
    union all
    select
      'vault'::text,
      v.id,
      v.title,
      coalesce(v.notes, '') || ' ' || coalesce(v.url, ''),
      v.created_at::date,
      '/vault'::text
    from public.vault_items v
    where v.user_id = (select auth.uid())
      and v.deleted_at is null
    union all
    select
      'decision'::text,
      d.id,
      d.title,
      coalesce(d.choice, '') || ' ' || coalesce(d.expected_outcome, ''),
      d.decided_date,
      '/journal?view=decisions'::text
    from public.decisions d
    where d.user_id = (select auth.uid())
    union all
    select
      'snap'::text,
      s.id,
      coalesce(nullif(left(s.note, 80), ''), s.source_app || ' snap'),
      coalesce(s.ocr_excerpt, '') || ' ' || coalesce(s.note, '') || ' ' || coalesce(s.domain, ''),
      s.day_date,
      '/snaps?date=' || s.day_date::text || '&snap=' || s.id::text
    from public.desktop_snaps s
    where s.user_id = (select auth.uid())
  ),
  fts_hits as (
    select
      c.kind, c.source_id, c.title, c.body, c.day_date, c.href,
      row_number() over (
        order by ts_rank_cd(
          setweight(to_tsvector('english', coalesce(c.title, '')), 'A') ||
          setweight(to_tsvector('english', coalesce(c.body, '')), 'B'),
          q.tsq
        ) desc
      ) as rnk
    from corpus c, q
    where q.raw_q <> ''
      and (
        setweight(to_tsvector('english', coalesce(c.title, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(c.body, '')), 'B')
      ) @@ q.tsq
    limit 40
  ),
  trgm_hits as (
    select
      c.kind, c.source_id, c.title, c.body, c.day_date, c.href,
      row_number() over (
        order by extensions.similarity(coalesce(c.title, '') || ' ' || left(coalesce(c.body, ''), 200), q.raw_q) desc
      ) as rnk
    from corpus c, q
    where q.raw_q <> ''
      and extensions.similarity(coalesce(c.title, '') || ' ' || left(coalesce(c.body, ''), 200), q.raw_q) > 0.14
    limit 40
  ),
  fused as (
    select
      coalesce(f.kind, t.kind) as kind,
      coalesce(f.source_id, t.source_id) as source_id,
      coalesce(f.title, t.title) as title,
      left(coalesce(f.body, t.body), 180) as snippet,
      coalesce(f.day_date, t.day_date) as day_date,
      coalesce(f.href, t.href) as href,
      coalesce(1.0 / (60.0 + f.rnk), 0.0) * 1.3 +
      coalesce(1.0 / (60.0 + t.rnk), 0.0) * 0.9 as score
    from fts_hits f
    full outer join trgm_hits t
      on f.kind = t.kind and f.source_id = t.source_id
  )
  select kind, source_id, title, snippet, day_date, href, score
  from fused
  order by score desc, day_date desc nulls last
  limit (select lim from q);
$$;
