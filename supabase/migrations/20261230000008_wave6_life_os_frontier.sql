-- MalexOS Wave 6: Life OS Next Frontier
-- Strictly additive DDL (no DROP / DELETE): study_sessions.goal_id, vault_items, weekly_reviews, non-negative goal clamp, 2 atomic RPCs

-- 1. Attach Focus / Study sessions directly to a Horizon (goal)
alter table public.study_sessions
  add column if not exists goal_id uuid;

alter table public.study_sessions
  add constraint study_sessions_goal_same_user
    foreign key (goal_id, user_id) references public.goals (id, user_id)
    on delete set null (goal_id);

create index if not exists idx_study_sessions_user_goal
  on public.study_sessions (user_id, goal_id, day_date desc)
  where goal_id is not null;

-- 2. Vault / Reading & Links Queue
create table if not exists public.vault_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  url text,
  kind text not null default 'article'
    check (kind in ('article', 'video', 'book', 'tool', 'reference')),
  status text not null default 'queued'
    check (status in ('queued', 'active', 'done')),
  notes text,
  goal_id uuid,
  sort_order integer not null default 0,
  started_at timestamptz,
  completed_at timestamptz,
  completed_day_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_items_title_len check (char_length(btrim(title)) between 1 and 200),
  constraint vault_items_url_len check (url is null or char_length(url) <= 2000),
  constraint vault_items_url_http check (url is null or url ~* '^https?://'),
  constraint vault_items_notes_len check (notes is null or char_length(notes) <= 4000),
  constraint vault_items_status_consistency check (
    (status = 'queued' and started_at is null and completed_at is null and completed_day_date is null)
    or (status = 'active' and started_at is not null and completed_at is null and completed_day_date is null)
    or (status = 'done' and completed_at is not null and completed_day_date is not null)
  ),
  constraint vault_items_goal_same_user
    foreign key (goal_id, user_id) references public.goals (id, user_id)
    on delete set null (goal_id),
  constraint vault_items_id_user_key unique (id, user_id)
);

create index if not exists idx_vault_items_user_status_sort
  on public.vault_items (user_id, status, sort_order, created_at desc);

create index if not exists idx_vault_items_user_goal
  on public.vault_items (user_id, goal_id)
  where goal_id is not null;

create index if not exists idx_vault_items_user_created
  on public.vault_items (user_id, created_at desc);

-- 3. Weekly Reviews (one row per user per ISO Monday week_start_date)
create table if not exists public.weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start_date date not null,
  metrics jsonb not null default '{}'::jsonb,
  biggest_win text,
  friction text,
  next_focus text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint weekly_reviews_week_monday check (extract(isodow from week_start_date) = 1),
  constraint weekly_reviews_metrics_object check (jsonb_typeof(metrics) = 'object'),
  constraint weekly_reviews_biggest_win_len check (biggest_win is null or char_length(biggest_win) <= 2000),
  constraint weekly_reviews_friction_len check (friction is null or char_length(friction) <= 2000),
  constraint weekly_reviews_next_focus_len check (next_focus is null or char_length(next_focus) <= 500),
  constraint weekly_reviews_user_week_key unique (user_id, week_start_date),
  constraint weekly_reviews_id_user_key unique (id, user_id)
);

create index if not exists idx_weekly_reviews_user_week
  on public.weekly_reviews (user_id, week_start_date desc);

-- 4. Row-Level Security (strict TO authenticated per-user policies)
alter table public.vault_items enable row level security;
alter table public.weekly_reviews enable row level security;

create policy "vault_items_select_own" on public.vault_items
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "vault_items_insert_own" on public.vault_items
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "vault_items_update_own" on public.vault_items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "vault_items_delete_own" on public.vault_items
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "weekly_reviews_select_own" on public.weekly_reviews
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "weekly_reviews_insert_own" on public.weekly_reviews
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "weekly_reviews_update_own" on public.weekly_reviews
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "weekly_reviews_delete_own" on public.weekly_reviews
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 5. Atomic SECURITY INVOKER RPCs (search_path locked to '')

create or replace function public.increment_goal_value(
  p_goal_id uuid,
  p_delta numeric
)
returns public.goals
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.goals;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_delta is null or abs(p_delta) > 1000000000 then
    raise exception 'Invalid goal delta' using errcode = '22023';
  end if;

  update public.goals g
  set
    current_value = greatest(0, g.current_value + p_delta),
    updated_at = now()
  where g.id = p_goal_id
    and g.user_id = v_uid
  returning * into v_row;

  if not found then
    raise exception 'Goal not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

create or replace function public.set_vault_item_status(
  p_id uuid,
  p_status text,
  p_day_date date
)
returns public.vault_items
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.vault_items;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_status not in ('queued', 'active', 'done') then
    raise exception 'Invalid vault status' using errcode = '22023';
  end if;

  update public.vault_items v
  set
    status = p_status,
    started_at = case
      when p_status = 'queued' then null
      when p_status = 'active' then coalesce(v.started_at, now())
      else coalesce(v.started_at, now())
    end,
    completed_at = case when p_status = 'done' then now() else null end,
    completed_day_date = case when p_status = 'done' then p_day_date else null end,
    updated_at = now()
  where v.id = p_id
    and v.user_id = v_uid
  returning * into v_row;

  if not found then
    raise exception 'Vault item not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

create or replace function public.upsert_weekly_review(
  p_week_start_date date,
  p_metrics jsonb,
  p_biggest_win text,
  p_friction text,
  p_next_focus text
)
returns public.weekly_reviews
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.weekly_reviews;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_week_start_date is null or extract(isodow from p_week_start_date) <> 1 then
    raise exception 'week_start_date must be a Monday' using errcode = '22023';
  end if;
  if p_metrics is null or jsonb_typeof(p_metrics) <> 'object' then
    raise exception 'Invalid metrics snapshot' using errcode = '22023';
  end if;

  insert into public.weekly_reviews (
    user_id, week_start_date, metrics, biggest_win, friction, next_focus,
    completed_at, created_at, updated_at
  )
  values (
    v_uid,
    p_week_start_date,
    p_metrics,
    nullif(btrim(coalesce(p_biggest_win, '')), ''),
    nullif(btrim(coalesce(p_friction, '')), ''),
    nullif(btrim(coalesce(p_next_focus, '')), ''),
    now(),
    now(),
    now()
  )
  on conflict (user_id, week_start_date)
  do update set
    metrics = excluded.metrics,
    biggest_win = excluded.biggest_win,
    friction = excluded.friction,
    next_focus = excluded.next_focus,
    completed_at = now(),
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.increment_goal_value(uuid, numeric) from public;
grant execute on function public.increment_goal_value(uuid, numeric) to authenticated;

revoke all on function public.set_vault_item_status(uuid, text, date) from public;
grant execute on function public.set_vault_item_status(uuid, text, date) to authenticated;

revoke all on function public.upsert_weekly_review(date, jsonb, text, text, text) from public;
grant execute on function public.upsert_weekly_review(date, jsonb, text, text, text) to authenticated;
