-- MalexOS Wave 10: WHOOP webhook reconciliation metadata & covering FK indexes
-- Strictly additive migration (zero DROP / DELETE).

-- 1. Webhook retry & observability fields (BE-10)
alter table public.whoop_webhook_events
  add column if not exists synced_at timestamptz,
  add column if not exists processed_at timestamptz,
  add column if not exists attempts smallint not null default 0 check (attempts >= 0 and attempts <= 20),
  add column if not exists last_error text check (last_error is null or char_length(last_error) <= 500);

create index if not exists idx_whoop_webhook_events_unsynced
  on public.whoop_webhook_events (received_at asc)
  where synced = false and attempts < 5;

-- 2. Covering composite indexes for existing same-user FKs (resolves Supabase Performance Advisor notices)
create index if not exists idx_decisions_goal_user
  on public.decisions (goal_id, user_id)
  where goal_id is not null;

create index if not exists idx_experiment_days_exp_user
  on public.experiment_days (experiment_id, user_id);

create index if not exists idx_goal_milestones_goal_user
  on public.goal_milestones (goal_id, user_id);

create index if not exists idx_habit_logs_habit_user
  on public.habit_logs (habit_id, user_id);

create index if not exists idx_study_sessions_goal_user
  on public.study_sessions (goal_id, user_id)
  where goal_id is not null;

create index if not exists idx_study_sessions_task_user
  on public.study_sessions (task_id, user_id)
  where task_id is not null;

create index if not exists idx_tasks_goal_user
  on public.tasks (goal_id, user_id)
  where goal_id is not null;

create index if not exists idx_vault_items_goal_user
  on public.vault_items (goal_id, user_id)
  where goal_id is not null;
