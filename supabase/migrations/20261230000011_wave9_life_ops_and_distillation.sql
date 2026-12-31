-- MalexOS Wave 9: Life Operations (Commitments, Decisions), Body Metrics, Benchmarks & Vault Spaced Review
-- Strictly additive migration (zero DROP / DELETE).

-- 1. Recurring Commitments & Burn Ledger
create table if not exists public.commitments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  amount_cents integer not null check (amount_cents >= 0 and amount_cents <= 100000000),
  cadence text not null default 'monthly' check (cadence in ('weekly', 'monthly', 'quarterly', 'yearly')),
  category text not null default 'tools' check (category in ('health', 'tools', 'housing', 'learning', 'domains', 'life')),
  next_due_date date not null,
  status text not null default 'active' check (status in ('active', 'paused', 'canceled')),
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_commitments_user_status_due
  on public.commitments (user_id, status, next_due_date asc);

alter table public.commitments enable row level security;

create policy "commitments_select_own"
  on public.commitments for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "commitments_insert_own"
  on public.commitments for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "commitments_update_own"
  on public.commitments for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "commitments_delete_own"
  on public.commitments for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2. Decision Journal
create table if not exists public.decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  decided_date date not null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  context text check (context is null or char_length(context) <= 2000),
  choice text not null check (char_length(btrim(choice)) between 1 and 1000),
  expected_outcome text check (expected_outcome is null or char_length(expected_outcome) <= 1000),
  confidence smallint not null default 3 check (confidence between 1 and 5),
  review_date date,
  status text not null default 'open' check (status in ('open', 'reviewed')),
  actual_outcome text check (actual_outcome is null or char_length(actual_outcome) <= 2000),
  outcome_score smallint check (outcome_score is null or outcome_score between 1 and 5),
  reviewed_at timestamptz,
  goal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint decisions_goal_same_user
    foreign key (goal_id, user_id) references public.goals (id, user_id)
    on delete set null (goal_id)
);

create index if not exists idx_decisions_user_status_review
  on public.decisions (user_id, status, review_date asc);

create index if not exists idx_decisions_user_decided
  on public.decisions (user_id, decided_date desc);

alter table public.decisions enable row level security;

create policy "decisions_select_own"
  on public.decisions for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "decisions_insert_own"
  on public.decisions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "decisions_update_own"
  on public.decisions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "decisions_delete_own"
  on public.decisions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Body-Metric History
create table if not exists public.body_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null,
  weight_lb numeric(6,2) check (weight_lb is null or (weight_lb > 40 and weight_lb < 700)),
  body_fat_pct numeric(4,1) check (body_fat_pct is null or (body_fat_pct >= 2 and body_fat_pct <= 70)),
  source text not null default 'manual' check (source in ('manual', 'whoop')),
  notes text check (notes is null or char_length(notes) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, day_date)
);

create index if not exists idx_body_metrics_user_day
  on public.body_metrics (user_id, day_date desc);

alter table public.body_metrics enable row level security;

create policy "body_metrics_select_own"
  on public.body_metrics for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "body_metrics_insert_own"
  on public.body_metrics for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "body_metrics_update_own"
  on public.body_metrics for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "body_metrics_delete_own"
  on public.body_metrics for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 4. Athletic Benchmarks
create table if not exists public.benchmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  metric_value numeric(10,2) not null check (metric_value > 0),
  unit text not null default 'reps' check (unit in ('reps', 'sec', 'min', 'lb', 'mi', 'km', 'm')),
  higher_is_better boolean not null default true,
  day_date date not null,
  notes text check (notes is null or char_length(notes) <= 400),
  created_at timestamptz not null default now()
);

create index if not exists idx_benchmarks_user_name_day
  on public.benchmarks (user_id, lower(name), day_date desc);

alter table public.benchmarks enable row level security;

create policy "benchmarks_select_own"
  on public.benchmarks for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "benchmarks_insert_own"
  on public.benchmarks for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "benchmarks_update_own"
  on public.benchmarks for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "benchmarks_delete_own"
  on public.benchmarks for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 5. Spaced Review Queue on vault_items
alter table public.vault_items
  add column if not exists takeaway text check (takeaway is null or char_length(takeaway) <= 1000),
  add column if not exists review_stage smallint not null default 0 check (review_stage between 0 and 4),
  add column if not exists next_review_date date;

create index if not exists idx_vault_items_user_next_review
  on public.vault_items (user_id, next_review_date asc)
  where next_review_date is not null;

-- 6. Atomic SECURITY INVOKER RPC: advance_vault_review
create or replace function public.advance_vault_review(
  p_id uuid,
  p_action text,
  p_day_date date,
  p_takeaway text default null
)
returns public.vault_items
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.vault_items;
  v_next_stage smallint;
  v_next_date date;
  v_clean_takeaway text;
  v_row public.vault_items;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_id is null or p_day_date is null or p_action not in ('schedule', 'keep', 'later', 'dismiss') then
    raise exception 'Invalid review parameters' using errcode = '22023';
  end if;

  if p_takeaway is not null then
    v_clean_takeaway := nullif(btrim(p_takeaway), '');
    if v_clean_takeaway is not null and char_length(v_clean_takeaway) > 1000 then
      raise exception 'Takeaway too long' using errcode = '22023';
    end if;
  end if;

  select * into v_existing
  from public.vault_items
  where id = p_id
    and user_id = v_uid
  for update;

  if not found then
    raise exception 'Vault item not found' using errcode = 'P0002';
  end if;

  if p_action = 'schedule' then
    v_next_stage := 1;
    v_next_date := p_day_date + 1;
  elsif p_action = 'later' then
    v_next_stage := greatest(1, v_existing.review_stage);
    v_next_date := p_day_date + 3;
  elsif p_action = 'dismiss' then
    v_next_stage := v_existing.review_stage;
    v_next_date := null;
  else
    -- keep: 0/1 -> stage 2 (+7d), 2 -> stage 3 (+21d), 3 -> stage 4 (+60d), 4 -> mastered (null)
    if v_existing.review_stage <= 1 then
      v_next_stage := 2;
      v_next_date := p_day_date + 7;
    elsif v_existing.review_stage = 2 then
      v_next_stage := 3;
      v_next_date := p_day_date + 21;
    elsif v_existing.review_stage = 3 then
      v_next_stage := 4;
      v_next_date := p_day_date + 60;
    else
      v_next_stage := 4;
      v_next_date := null;
    end if;
  end if;

  update public.vault_items
  set
    takeaway = case when p_takeaway is not null then v_clean_takeaway else takeaway end,
    review_stage = v_next_stage,
    next_review_date = v_next_date,
    updated_at = now()
  where id = p_id
    and user_id = v_uid
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.advance_vault_review(uuid, text, date, text) from public;
grant execute on function public.advance_vault_review(uuid, text, date, text) to authenticated;

-- 7. Atomic SECURITY INVOKER RPC: upsert_body_metric
create or replace function public.upsert_body_metric(
  p_day_date date,
  p_weight_lb numeric,
  p_body_fat_pct numeric default null,
  p_source text default 'manual',
  p_notes text default null
)
returns public.body_metrics
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_source text := case when p_source = 'whoop' then 'whoop' else 'manual' end;
  v_clean_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_row public.body_metrics;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;
  if p_day_date is null then
    raise exception 'Missing day_date' using errcode = '22023';
  end if;
  if p_weight_lb is null and p_body_fat_pct is null then
    raise exception 'Enter weight or body fat' using errcode = '22023';
  end if;

  insert into public.body_metrics (
    user_id,
    day_date,
    weight_lb,
    body_fat_pct,
    source,
    notes,
    updated_at
  )
  values (
    v_uid,
    p_day_date,
    p_weight_lb,
    p_body_fat_pct,
    v_source,
    v_clean_notes,
    now()
  )
  on conflict (user_id, day_date) do update
  set
    weight_lb = coalesce(excluded.weight_lb, public.body_metrics.weight_lb),
    body_fat_pct = coalesce(excluded.body_fat_pct, public.body_metrics.body_fat_pct),
    source = case when public.body_metrics.source = 'manual' and excluded.source = 'whoop' then 'manual' else excluded.source end,
    notes = case when p_notes is not null then excluded.notes else public.body_metrics.notes end,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.upsert_body_metric(date, numeric, numeric, text, text) from public;
grant execute on function public.upsert_body_metric(date, numeric, numeric, text, text) to authenticated;
