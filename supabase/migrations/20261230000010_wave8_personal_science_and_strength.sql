-- MalexOS Wave 8: N-of-1 Self-Experiments, Persisted WHOOP Naps & Warm-Up Set Flag
-- Strictly additive migration (zero DROP / DELETE).

alter table public.whoop_daily_metrics
  add column if not exists nap_count smallint not null default 0,
  add column if not exists nap_total_min integer not null default 0,
  add column if not exists sleep_need_nap_min integer;

alter table public.workout_sets
  add column if not exists is_warmup boolean not null default false;

create table if not exists public.experiments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  hypothesis text check (hypothesis is null or length(hypothesis) <= 600),
  protocol text check (protocol is null or length(protocol) <= 600),
  start_date date not null,
  duration_days smallint not null default 14 check (duration_days between 7 and 90),
  baseline_days smallint not null default 7 check (baseline_days between 3 and 30),
  washout_days smallint not null default 7 check (washout_days between 0 and 30),
  status text not null default 'active' check (status in ('active', 'completed', 'abandoned')),
  conclusion text check (conclusion is null or length(conclusion) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create index if not exists idx_experiments_user_status_start
  on public.experiments (user_id, status, start_date desc);

alter table public.experiments enable row level security;

create policy "experiments_select_own"
  on public.experiments for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "experiments_insert_own"
  on public.experiments for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "experiments_update_own"
  on public.experiments for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "experiments_delete_own"
  on public.experiments for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.experiment_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  experiment_id uuid not null,
  day_date date not null,
  adhered boolean not null default true,
  notes text check (notes is null or length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, experiment_id, day_date),
  foreign key (experiment_id, user_id) references public.experiments(id, user_id) on delete cascade
);

create index if not exists idx_experiment_days_user_day
  on public.experiment_days (user_id, day_date desc);

create index if not exists idx_experiment_days_user_exp
  on public.experiment_days (user_id, experiment_id, day_date desc);

alter table public.experiment_days enable row level security;

create policy "experiment_days_select_own"
  on public.experiment_days for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "experiment_days_insert_own"
  on public.experiment_days for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "experiment_days_update_own"
  on public.experiment_days for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "experiment_days_delete_own"
  on public.experiment_days for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.log_experiment_day(
  p_experiment_id uuid,
  p_day_date date,
  p_adhered boolean,
  p_notes text default null
)
returns public.experiment_days
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_exists boolean;
  v_row public.experiment_days;
begin
  if v_uid is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_experiment_id is null or p_day_date is null then
    raise exception 'Missing experiment_id or day_date' using errcode = '22023';
  end if;

  if v_clean_notes is not null and length(v_clean_notes) > 500 then
    raise exception 'Notes too long' using errcode = '22023';
  end if;

  select exists(
    select 1
    from public.experiments e
    where e.id = p_experiment_id
      and e.user_id = v_uid
  ) into v_exists;

  if not v_exists then
    raise exception 'Experiment not found' using errcode = 'P0002';
  end if;

  insert into public.experiment_days (
    user_id,
    experiment_id,
    day_date,
    adhered,
    notes,
    updated_at
  )
  values (
    v_uid,
    p_experiment_id,
    p_day_date,
    coalesce(p_adhered, true),
    v_clean_notes,
    now()
  )
  on conflict (user_id, experiment_id, day_date) do update
  set
    adhered = excluded.adhered,
    notes = case when p_notes is not null then excluded.notes else public.experiment_days.notes end,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.log_experiment_day(uuid, date, boolean, text) from public;
grant execute on function public.log_experiment_day(uuid, date, boolean, text) to authenticated;
