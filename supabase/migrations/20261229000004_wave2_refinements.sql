-- MalexOS Wave 2: bottle-native hydration, profile timezone, coherent WHOOP sync locking & state, per-set load/unit, journal revision

-- 1. Profiles: bottle-native hydration (7 x 500ml = 3500ml default) + IANA timezone
alter table public.profiles
  add column if not exists water_bottle_ml integer not null default 500 check (water_bottle_ml between 100 and 2000),
  add column if not exists daily_water_goal_bottles integer not null default 7 check (daily_water_goal_bottles between 1 and 20),
  add column if not exists timezone text;

alter table public.profiles
  drop constraint if exists profiles_daily_water_goal_ml_check;

alter table public.profiles
  add constraint profiles_daily_water_goal_ml_check check (daily_water_goal_ml between 100 and 40000);

alter table public.profiles
  alter column daily_water_goal_ml set default 3500;

update public.profiles
set
  display_name = coalesce(nullif(btrim(display_name), ''), 'Alex'),
  water_bottle_ml = 500,
  daily_water_goal_bottles = case
    when daily_water_goal_ml = 3000 then 7
    else greatest(1, least(20, round(daily_water_goal_ml / 500.0)::integer))
  end,
  daily_water_goal_ml = case
    when daily_water_goal_ml = 3000 then 3500
    else greatest(1, least(20, round(daily_water_goal_ml / 500.0)::integer)) * 500
  end;

-- 2. WHOOP daily metrics: nullable user_calibrating + cycle/sleep identity & score states
alter table public.whoop_daily_metrics
  alter column user_calibrating drop not null,
  alter column user_calibrating drop default;

alter table public.whoop_daily_metrics
  add column if not exists sleep_id text,
  add column if not exists cycle_start timestamptz,
  add column if not exists cycle_end timestamptz,
  add column if not exists cycle_score_state text,
  add column if not exists recovery_score_state text,
  add column if not exists sleep_score_state text;

-- One-time repair of pre-Wave-2 split rows where sleep landed on wake day D (cycle_id is null)
-- and recovery/cycle landed on sleep-onset day D-1 (sleep_duration_min is null)
with pairs as (
  select
    wake.id as wake_id,
    prev.id as prev_id,
    prev.cycle_id,
    prev.recovery_score,
    prev.hrv_rmssd_milli,
    prev.resting_heart_rate,
    prev.spo2_percentage,
    prev.skin_temp_celsius,
    prev.strain,
    prev.kilojoule,
    prev.avg_hr,
    prev.max_hr,
    prev.user_calibrating
  from public.whoop_daily_metrics wake
  join public.whoop_daily_metrics prev
    on prev.user_id = wake.user_id
   and prev.day_date = wake.day_date - interval '1 day'
  where wake.cycle_id is null
    and wake.recovery_score is null
    and wake.sleep_duration_min is not null
    and prev.cycle_id is not null
    and prev.sleep_duration_min is null
),
merged as (
  update public.whoop_daily_metrics target
  set
    cycle_id = pairs.cycle_id,
    recovery_score = coalesce(target.recovery_score, pairs.recovery_score),
    hrv_rmssd_milli = coalesce(target.hrv_rmssd_milli, pairs.hrv_rmssd_milli),
    resting_heart_rate = coalesce(target.resting_heart_rate, pairs.resting_heart_rate),
    spo2_percentage = coalesce(target.spo2_percentage, pairs.spo2_percentage),
    skin_temp_celsius = coalesce(target.skin_temp_celsius, pairs.skin_temp_celsius),
    strain = coalesce(target.strain, pairs.strain),
    kilojoule = coalesce(target.kilojoule, pairs.kilojoule),
    avg_hr = coalesce(target.avg_hr, pairs.avg_hr),
    max_hr = coalesce(target.max_hr, pairs.max_hr),
    user_calibrating = coalesce(target.user_calibrating, pairs.user_calibrating),
    updated_at = now()
  from pairs
  where target.id = pairs.wake_id
  returning pairs.prev_id
)
delete from public.whoop_daily_metrics
where id in (select prev_id from merged);

-- 3. WHOOP connections: server-side sync lease, attempt tracking, and persistent error state
alter table public.whoop_connections
  add column if not exists last_sync_attempt_at timestamptz,
  add column if not exists sync_locked_until timestamptz,
  add column if not exists last_sync_error text,
  add column if not exists last_sync_error_code text;

-- 4. Daily entries: optimistic revision counter for safe draft/autosave reconciliation
alter table public.daily_entries
  add column if not exists revision integer not null default 1;

-- 5. Workout sessions & sets: local calendar day_date + per-set load_type & unit
alter table public.workout_sessions
  add column if not exists day_date date;

update public.workout_sessions
set day_date = (started_at at time zone 'UTC')::date
where day_date is null;

alter table public.workout_sessions
  alter column day_date set not null;

create index if not exists idx_workout_sessions_user_day
  on public.workout_sessions (user_id, day_date desc);

alter table public.workout_sets
  add column if not exists load_type text not null default 'total' check (load_type in ('bodyweight', 'added', 'per_hand', 'total')),
  add column if not exists unit text not null default 'reps' check (unit in ('reps', 'sec'));
