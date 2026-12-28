-- Vitalis HUD initial schema with strict per-user RLS

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Commander',
  daily_water_goal_ml integer not null default 3000 check (daily_water_goal_ml between 1000 and 10000),
  weight_lb numeric(5,1),
  height_in numeric(4,1),
  max_hr integer not null default 195 check (max_hr between 120 and 230),
  demo_mode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whoop_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  whoop_user_id text,
  access_token text not null,
  refresh_token text,
  expires_at timestamptz not null,
  scope text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whoop_daily_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null,
  cycle_id text,
  recovery_score numeric(5,2),
  hrv_rmssd_milli numeric(6,2),
  resting_heart_rate numeric(5,2),
  spo2_percentage numeric(5,2),
  skin_temp_celsius numeric(5,2),
  sleep_performance numeric(5,2),
  sleep_consistency numeric(5,2),
  sleep_efficiency numeric(5,2),
  sleep_duration_min integer,
  rem_min integer,
  deep_min integer,
  light_min integer,
  awake_min integer,
  sleep_debt_min integer,
  respiratory_rate numeric(5,2),
  strain numeric(4,2),
  kilojoule numeric(8,2),
  avg_hr integer,
  max_hr integer,
  updated_at timestamptz not null default now(),
  unique (user_id, day_date)
);

create table if not exists public.whoop_workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  whoop_workout_id text not null,
  sport_name text,
  start_time timestamptz not null,
  end_time timestamptz,
  strain numeric(4,2),
  avg_hr integer,
  max_hr integer,
  kilojoule numeric(8,2),
  zone_durations jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, whoop_workout_id)
);

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  focus text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_min integer,
  recovery_at_start numeric(5,2),
  avg_live_hr integer,
  max_live_hr integer,
  total_volume_lb numeric(10,1) not null default 0,
  muscles_worked text[] not null default '{}',
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references public.workout_sessions(id) on delete cascade,
  exercise_slug text not null,
  exercise_name text not null,
  equipment text not null,
  muscle_group text not null,
  set_number integer not null check (set_number > 0),
  reps integer not null check (reps > 0),
  weight_lb numeric(6,1) not null default 0 check (weight_lb >= 0),
  rpe numeric(3,1) check (rpe is null or (rpe >= 1 and rpe <= 10)),
  completed_at timestamptz not null default now()
);

create table if not exists public.hydration_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null default current_date,
  amount_ml integer not null check (amount_ml > 0 and amount_ml <= 5000),
  drink_type text not null default 'water',
  logged_at timestamptz not null default now()
);

create table if not exists public.personal_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  content text not null,
  mood text,
  energy_level integer check (energy_level is null or (energy_level between 1 and 5)),
  tags text[] not null default '{}',
  pinned boolean not null default false,
  recovery_snapshot numeric(5,2),
  sleep_snapshot numeric(5,2),
  hydration_snapshot_ml integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_whoop_daily_user_date on public.whoop_daily_metrics (user_id, day_date desc);
create index if not exists idx_whoop_workouts_user_start on public.whoop_workouts (user_id, start_time desc);
create index if not exists idx_workout_sessions_user_started on public.workout_sessions (user_id, started_at desc);
create index if not exists idx_workout_sets_session on public.workout_sets (session_id, set_number);
create index if not exists idx_workout_sets_user_exercise on public.workout_sets (user_id, exercise_slug, completed_at desc);
create index if not exists idx_hydration_logs_user_date on public.hydration_logs (user_id, day_date desc, logged_at desc);
create index if not exists idx_personal_notes_user_updated on public.personal_notes (user_id, pinned desc, updated_at desc);

alter table public.profiles enable row level security;
alter table public.whoop_connections enable row level security;
alter table public.whoop_daily_metrics enable row level security;
alter table public.whoop_workouts enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.workout_sets enable row level security;
alter table public.hydration_logs enable row level security;
alter table public.personal_notes enable row level security;

create policy "profiles_select_own" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "profiles_delete_own" on public.profiles for delete to authenticated using ((select auth.uid()) = id);

create policy "whoop_connections_select_own" on public.whoop_connections for select to authenticated using ((select auth.uid()) = user_id);
create policy "whoop_connections_insert_own" on public.whoop_connections for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "whoop_connections_update_own" on public.whoop_connections for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "whoop_connections_delete_own" on public.whoop_connections for delete to authenticated using ((select auth.uid()) = user_id);

create policy "whoop_daily_metrics_select_own" on public.whoop_daily_metrics for select to authenticated using ((select auth.uid()) = user_id);
create policy "whoop_daily_metrics_insert_own" on public.whoop_daily_metrics for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "whoop_daily_metrics_update_own" on public.whoop_daily_metrics for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "whoop_daily_metrics_delete_own" on public.whoop_daily_metrics for delete to authenticated using ((select auth.uid()) = user_id);

create policy "whoop_workouts_select_own" on public.whoop_workouts for select to authenticated using ((select auth.uid()) = user_id);
create policy "whoop_workouts_insert_own" on public.whoop_workouts for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "whoop_workouts_update_own" on public.whoop_workouts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "whoop_workouts_delete_own" on public.whoop_workouts for delete to authenticated using ((select auth.uid()) = user_id);

create policy "workout_sessions_select_own" on public.workout_sessions for select to authenticated using ((select auth.uid()) = user_id);
create policy "workout_sessions_insert_own" on public.workout_sessions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "workout_sessions_update_own" on public.workout_sessions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "workout_sessions_delete_own" on public.workout_sessions for delete to authenticated using ((select auth.uid()) = user_id);

create policy "workout_sets_select_own" on public.workout_sets for select to authenticated using ((select auth.uid()) = user_id);
create policy "workout_sets_insert_own" on public.workout_sets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "workout_sets_update_own" on public.workout_sets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "workout_sets_delete_own" on public.workout_sets for delete to authenticated using ((select auth.uid()) = user_id);

create policy "hydration_logs_select_own" on public.hydration_logs for select to authenticated using ((select auth.uid()) = user_id);
create policy "hydration_logs_insert_own" on public.hydration_logs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "hydration_logs_update_own" on public.hydration_logs for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "hydration_logs_delete_own" on public.hydration_logs for delete to authenticated using ((select auth.uid()) = user_id);

create policy "personal_notes_select_own" on public.personal_notes for select to authenticated using ((select auth.uid()) = user_id);
create policy "personal_notes_insert_own" on public.personal_notes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "personal_notes_update_own" on public.personal_notes for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "personal_notes_delete_own" on public.personal_notes for delete to authenticated using ((select auth.uid()) = user_id);
