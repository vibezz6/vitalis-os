-- MalexOS v2.12: Optional redundant swapped-column / duplicate unused index cleanup
-- (Keep all Wave 10 FK covering indexes and active query indexes.)
-- Note: Apply via Supabase SQL Editor or `supabase db push` if MCP blocks DROP INDEX.

-- ---------------------------------------------------------------------------
-- 3. Drop strictly redundant swapped-column / duplicate unused indexes
--    (Keep all FK covering indexes and active query indexes.)
-- ---------------------------------------------------------------------------
-- Redundant with unique constraint habit_logs_user_habit_day_key (user_id, habit_id, day_date)
drop index if exists public.idx_habit_logs_user_habit_date;

-- Swapped-column duplicates of Wave 10 FK covering indexes (goal_id/task_id, user_id)
drop index if exists public.idx_tasks_user_goal;
drop index if exists public.idx_vault_items_user_goal;
drop index if exists public.idx_study_sessions_user_task;
drop index if exists public.idx_study_sessions_user_goal;
