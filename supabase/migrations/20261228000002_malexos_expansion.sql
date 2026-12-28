-- MalexOS v2 expansion: live HR set metrics, templates, custom exercises, habits, PRs, coach settings

alter table public.profiles
  add column if not exists rest_target_pct integer not null default 65 check (rest_target_pct between 50 and 85),
  add column if not exists voice_coach_enabled boolean not null default true,
  add column if not exists audio_chime_enabled boolean not null default true,
  add column if not exists manifesto text not null default '';

alter table public.workout_sets
  add column if not exists peak_hr integer check (peak_hr is null or (peak_hr between 40 and 240)),
  add column if not exists recovery_hr integer check (recovery_hr is null or (recovery_hr between 40 and 240)),
  add column if not exists rest_seconds integer check (rest_seconds is null or (rest_seconds between 0 and 1800)),
  add column if not exists is_pr boolean not null default false;

create table if not exists public.workout_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text,
  focus text,
  exercises jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.custom_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null,
  name text not null,
  equipment text not null default 'dumbbells',
  primary_muscle text not null,
  default_sets integer not null default 3 check (default_sets between 1 and 20),
  default_reps text not null default '8-12',
  weighted boolean not null default true,
  cue text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, slug)
);

create table if not exists public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_date date not null default current_date,
  habit_key text not null,
  completed boolean not null default true,
  logged_at timestamptz not null default now(),
  unique (user_id, day_date, habit_key)
);

create table if not exists public.personal_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_slug text not null,
  exercise_name text not null,
  max_weight_lb numeric(6,1) not null default 0,
  max_reps integer not null default 0,
  best_est_1rm numeric(7,1) not null default 0,
  best_set_volume numeric(8,1) not null default 0,
  achieved_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, exercise_slug)
);

create index if not exists idx_workout_templates_user on public.workout_templates (user_id, updated_at desc);
create index if not exists idx_custom_exercises_user on public.custom_exercises (user_id, created_at desc);
create index if not exists idx_habit_logs_user_date on public.habit_logs (user_id, day_date desc);
create index if not exists idx_personal_records_user on public.personal_records (user_id, best_est_1rm desc);

alter table public.workout_templates enable row level security;
alter table public.custom_exercises enable row level security;
alter table public.habit_logs enable row level security;
alter table public.personal_records enable row level security;

create policy "workout_templates_select_own" on public.workout_templates for select to authenticated using ((select auth.uid()) = user_id);
create policy "workout_templates_insert_own" on public.workout_templates for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "workout_templates_update_own" on public.workout_templates for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "workout_templates_delete_own" on public.workout_templates for delete to authenticated using ((select auth.uid()) = user_id);

create policy "custom_exercises_select_own" on public.custom_exercises for select to authenticated using ((select auth.uid()) = user_id);
create policy "custom_exercises_insert_own" on public.custom_exercises for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "custom_exercises_update_own" on public.custom_exercises for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "custom_exercises_delete_own" on public.custom_exercises for delete to authenticated using ((select auth.uid()) = user_id);

create policy "habit_logs_select_own" on public.habit_logs for select to authenticated using ((select auth.uid()) = user_id);
create policy "habit_logs_insert_own" on public.habit_logs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "habit_logs_update_own" on public.habit_logs for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "habit_logs_delete_own" on public.habit_logs for delete to authenticated using ((select auth.uid()) = user_id);

create policy "personal_records_select_own" on public.personal_records for select to authenticated using ((select auth.uid()) = user_id);
create policy "personal_records_insert_own" on public.personal_records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "personal_records_update_own" on public.personal_records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "personal_records_delete_own" on public.personal_records for delete to authenticated using ((select auth.uid()) = user_id);
