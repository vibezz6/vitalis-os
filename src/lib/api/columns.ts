/**
 * Explicit Supabase column projections for heavy & core tables.
 * Avoids `select('*')` drift and eliminates unnecessary over-the-wire payloads.
 */

export const PROFILE_COLUMNS =
  'id, display_name, water_bottle_ml, daily_water_goal_bottles, daily_water_goal_ml, timezone, weight_lb, height_in, max_hr, manifesto, travel_from, travel_until, active_focus, simple_mode, sleep_default_wake_hhmm, sleep_keep_open_apps, lock_in_presets, audio_chime_enabled, voice_coach_enabled, rest_target_pct, created_at, updated_at' as const;

export const WHOOP_DAILY_METRIC_COLUMNS =
  'id, user_id, day_date, cycle_id, cycle_start, cycle_end, cycle_score_state, recovery_score, recovery_score_state, user_calibrating, hrv_rmssd_milli, resting_heart_rate, spo2_percentage, skin_temp_celsius, sleep_id, sleep_start, sleep_end, sleep_score_state, sleep_performance, sleep_consistency, sleep_efficiency, sleep_duration_min, total_in_bed_min, awake_min, light_min, deep_min, rem_min, sleep_cycles, sleep_disturbances, respiratory_rate, sleep_need_baseline_min, sleep_debt_min, sleep_need_strain_min, sleep_need_nap_min, nap_count, nap_total_min, strain, kilojoule, avg_hr, max_hr, step_count, timezone_offset, updated_at' as const;

export const WHOOP_WORKOUT_COLUMNS =
  'id, user_id, whoop_workout_id, sport_id, sport_name, start_time, end_time, timezone_offset, duration_min, strain, avg_hr, max_hr, kilojoule, distance_meter, percent_recorded, zone_durations, time_of_day, created_at' as const;

export const DESKTOP_ACTIVITY_BLOCK_COLUMNS =
  'id, user_id, device_id, day_date, started_at, ended_at, duration_sec, app_name, domain, category, context_switches, is_late_night, is_lock_in, engagement_mode, micro_glances, focus_quality, input_cadence_score, project_label, created_at, updated_at' as const;

export const DAILY_ENTRY_COLUMNS =
  'id, user_id, day_date, quick_notes, journal_markdown, day_rating, mood, energy_level, focus_level, tags, pinned, revision, ritual_morning_done_at, ritual_evening_done_at, evening_wins, evening_open_loops, tomorrow_mit_drafts, deleted_at, created_at, updated_at' as const;

/**
 * Projection for older journal days (> 90d) where full `journal_markdown` is hydrated on demand.
 * Prevents pulling megabytes of long-form text over Postgres wire only to discard it.
 */
export const DAILY_ENTRY_SUMMARY_COLUMNS =
  'id, user_id, day_date, quick_notes, day_rating, mood, energy_level, focus_level, tags, pinned, revision, ritual_morning_done_at, ritual_evening_done_at, evening_wins, evening_open_loops, tomorrow_mit_drafts, deleted_at, created_at, updated_at' as const;

export const HYDRATION_LOG_COLUMNS =
  'id, user_id, day_date, amount_ml, drink_type, logged_at' as const;

export const STUDY_SESSION_COLUMNS =
  'id, user_id, day_date, subject, topic, duration_min, started_at, time_of_day, focus_rating, notes, kind, task_id, goal_id, mode, planned_min, is_lock_in, verified_sec, trimmed_idle_sec, idle_pauses, app_breakdown, preset_key, created_at' as const;

export const TASK_COLUMNS =
  'id, user_id, title, notes, status, is_priority, priority_slot, due_date, scheduled_date, completed_at, completed_day_date, goal_id, category, tags, sort_order, estimate_min, recur_rule, recur_weekday, recur_parent_id, created_at, updated_at' as const;

export const HABIT_COLUMNS =
  'id, user_id, name, cadence, target_days_per_week, time_of_day, archived, sort_order, created_at, updated_at' as const;

export const HABIT_LOG_COLUMNS =
  'id, user_id, habit_id, habit_key, day_date, completed, exempt_reason, logged_at, note, updated_at' as const;

export const GOAL_COLUMNS =
  'id, user_id, title, domain, status, current_value, target_value, unit, metric_label, target_date, notes, sort_order, completed_at, created_at, updated_at' as const;

export const GOAL_MILESTONE_COLUMNS =
  'id, user_id, goal_id, title, target_date, done, done_at, done_day_date, sort_order, created_at, updated_at' as const;

export const VAULT_ITEM_COLUMNS =
  'id, user_id, title, url, kind, status, notes, goal_id, sort_order, started_at, completed_at, completed_day_date, takeaway, review_stage, next_review_date, deleted_at, created_at, updated_at' as const;

export const WORKOUT_SESSION_COLUMNS =
  'id, user_id, title, day_date, started_at, ended_at, duration_min, focus, notes, muscles_worked, recovery_at_start, avg_live_hr, max_live_hr, total_volume_lb, deleted_at, created_at' as const;

export const WORKOUT_SET_COLUMNS =
  'id, user_id, session_id, exercise_slug, exercise_name, equipment, muscle_group, load_type, unit, set_number, reps, weight_lb, rpe, is_warmup, is_pr, rest_seconds, peak_hr, recovery_hr, completed_at' as const;

export const SLEEP_SANCTUARY_COLUMNS =
  'id, user_id, day_date, started_at, planned_wake_at, actual_wake_at, wake_source, alarm_snoozes, apps_closed_count, apps_kept_open, notes, created_at, updated_at' as const;
