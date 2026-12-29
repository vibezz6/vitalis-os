-- MalexOS v3: Day-centric Personal OS core (daily_entries, study_sessions, full WHOOP API v2 fields)

alter table public.profiles
  drop column if exists demo_mode;

alter table public.profiles
  alter column display_name set default 'Alex';

alter table public.whoop_daily_metrics
  add column if not exists sleep_cycles integer,
  add column if not exists sleep_disturbances integer,
  add column if not exists total_in_bed_min integer,
  add column if not exists sleep_need_baseline_min integer,
  add column if not exists sleep_need_strain_min integer,
  add column if not exists step_count integer,
  add column if not exists user_calibrating boolean not null default false,
  add column if not exists sleep_start timestamptz,
  add column if not exists sleep_end timestamptz,
  add column if not exists timezone_offset text;

alter table public.whoop_workouts
  add column if not exists sport_id integer,
  add column if not exists timezone_offset text,
  add column if not exists time_of_day text check (time_of_day is null or time_of_day in ('morning', 'afternoon', 'evening', 'night')),
  add column if not exists duration_min integer,
  add column if not exists distance_meter numeric(10,2),
  add column if not exists percent_recorded numeric(5,2);

create table if not exists public.daily_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null,
  quick_notes jsonb not null default '[]'::jsonb,
  journal_markdown text not null default '',
  day_rating integer check (day_rating is null or (day_rating between 1 and 5)),
  mood text,
  energy_level integer check (energy_level is null or (energy_level between 1 and 5)),
  focus_level integer check (focus_level is null or (focus_level between 1 and 5)),
  tags text[] not null default '{}',
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, day_date)
);

create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null,
  subject text not null,
  topic text,
  duration_min integer not null check (duration_min > 0 and duration_min <= 720),
  started_at timestamptz not null default now(),
  time_of_day text check (time_of_day is null or time_of_day in ('morning', 'afternoon', 'evening', 'night')),
  focus_rating integer check (focus_rating is null or (focus_rating between 1 and 5)),
  notes text,
  created_at timestamptz not null default now()
);

-- Migrate any existing personal_notes rows into daily_entries grouped by user_id and UTC day_date
insert into public.daily_entries (
  user_id,
  day_date,
  journal_markdown,
  mood,
  energy_level,
  tags,
  pinned,
  created_at,
  updated_at
)
select
  user_id,
  (created_at at time zone 'UTC')::date as day_date,
  string_agg('## ' || title || E'\n' || content, E'\n\n' order by created_at asc) as journal_markdown,
  (array_agg(mood order by updated_at desc) filter (where mood is not null))[1] as mood,
  (array_agg(energy_level order by updated_at desc) filter (where energy_level is not null))[1] as energy_level,
  coalesce((
    select array_agg(distinct t)
    from unnest(coalesce(array_agg(pn_tags.tag) filter (where pn_tags.tag is not null), '{}'::text[])) as t
  ), '{}'::text[]) as tags,
  bool_or(pinned) as pinned,
  min(created_at) as created_at,
  max(updated_at) as updated_at
from public.personal_notes pn
left join lateral unnest(pn.tags) as pn_tags(tag) on true
group by user_id, (created_at at time zone 'UTC')::date
on conflict (user_id, day_date) do nothing;

create index if not exists idx_daily_entries_user_date
  on public.daily_entries (user_id, day_date desc);

create index if not exists idx_study_sessions_user_date
  on public.study_sessions (user_id, day_date desc, started_at desc);

create index if not exists idx_whoop_workouts_user_tod
  on public.whoop_workouts (user_id, time_of_day, start_time desc);

alter table public.daily_entries enable row level security;
alter table public.study_sessions enable row level security;

create policy "daily_entries_select_own"
  on public.daily_entries for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "daily_entries_insert_own"
  on public.daily_entries for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "daily_entries_update_own"
  on public.daily_entries for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "daily_entries_delete_own"
  on public.daily_entries for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "study_sessions_select_own"
  on public.study_sessions for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "study_sessions_insert_own"
  on public.study_sessions for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "study_sessions_update_own"
  on public.study_sessions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "study_sessions_delete_own"
  on public.study_sessions for delete to authenticated
  using ((select auth.uid()) = user_id);
