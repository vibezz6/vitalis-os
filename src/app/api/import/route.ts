import { safeErrorMessage } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import {
  BackupPayloadSchema,
  fetchAllPages,
  summarizeBackupCounts,
  totalBackupRows,
  type BackupPayload,
  type BackupRow,
} from '@/lib/os/backup';
import type { Database } from '@/types/database';

export const maxDuration = 300;

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;
const UPSERT_CHUNK = 250;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_ROWS = 150_000;
const DESKTOP_UPSERT_CHUNK = 200;
const DESKTOP_CATEGORIES = new Set([
  'deep_work',
  'shallow',
  'comms',
  'call',
  'distraction',
  'idle',
  'private',
]);
const DESKTOP_DOMAIN_RE = /^[^/:?#\s]{1,253}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const ImportWrapperSchema = z.object({
  dryRun: z.boolean().default(true),
  backup: BackupPayloadSchema,
});

const PROFILE_SAFE_FIELDS = [
  'display_name',
  'water_bottle_ml',
  'daily_water_goal_bottles',
  'daily_water_goal_ml',
  'weight_lb',
  'height_in',
  'max_hr',
  'timezone',
  'manifesto',
  'travel_from',
  'travel_until',
] as const;

type OwnerClient = SupabaseClient<Database>;
type RestorableTable =
  | 'profiles'
  | 'goals'
  | 'habits'
  | 'workout_templates'
  | 'custom_exercises'
  | 'workout_sessions'
  | 'experiments'
  | 'commitments'
  | 'benchmarks'
  | 'body_metrics'
  | 'whoop_daily_metrics'
  | 'whoop_workouts'
  | 'daily_entries'
  | 'weekly_reviews'
  | 'scratchpad'
  | 'personal_records'
  | 'goal_milestones'
  | 'tasks'
  | 'vault_items'
  | 'decisions'
  | 'study_sessions'
  | 'habit_logs'
  | 'hydration_logs'
  | 'workout_sets'
  | 'experiment_days'
  | 'desktop_activity_blocks';

type RestoreStats = {
  restored: Record<string, number>;
  skipped: Record<string, number>;
  warnings: string[];
};

const TABLE_COLUMNS: Record<RestorableTable, readonly string[]> = {
  profiles: [
    'id',
    'display_name',
    'water_bottle_ml',
    'daily_water_goal_bottles',
    'daily_water_goal_ml',
    'weight_lb',
    'height_in',
    'max_hr',
    'timezone',
    'manifesto',
    'travel_from',
    'travel_until',
    'updated_at',
  ],
  goals: [
    'id',
    'user_id',
    'title',
    'domain',
    'status',
    'target_value',
    'current_value',
    'unit',
    'metric_label',
    'target_date',
    'notes',
    'sort_order',
    'completed_at',
    'created_at',
    'updated_at',
  ],
  habits: [
    'id',
    'user_id',
    'name',
    'cadence',
    'target_days_per_week',
    'time_of_day',
    'archived',
    'sort_order',
    'created_at',
    'updated_at',
  ],
  workout_templates: [
    'id',
    'user_id',
    'name',
    'description',
    'focus',
    'exercises',
    'created_at',
    'updated_at',
  ],
  custom_exercises: [
    'id',
    'user_id',
    'slug',
    'name',
    'equipment',
    'primary_muscle',
    'default_sets',
    'default_reps',
    'weighted',
    'cue',
    'created_at',
  ],
  workout_sessions: [
    'id',
    'user_id',
    'title',
    'focus',
    'day_date',
    'started_at',
    'ended_at',
    'duration_min',
    'recovery_at_start',
    'avg_live_hr',
    'max_live_hr',
    'total_volume_lb',
    'muscles_worked',
    'notes',
    'deleted_at',
    'created_at',
  ],
  experiments: [
    'id',
    'user_id',
    'title',
    'hypothesis',
    'protocol',
    'start_date',
    'duration_days',
    'baseline_days',
    'washout_days',
    'status',
    'conclusion',
    'created_at',
    'updated_at',
  ],
  commitments: [
    'id',
    'user_id',
    'name',
    'amount_cents',
    'cadence',
    'category',
    'next_due_date',
    'notes',
    'status',
    'created_at',
    'updated_at',
  ],
  benchmarks: [
    'id',
    'user_id',
    'name',
    'day_date',
    'metric_value',
    'unit',
    'higher_is_better',
    'notes',
    'created_at',
  ],
  body_metrics: [
    'id',
    'user_id',
    'day_date',
    'weight_lb',
    'body_fat_pct',
    'notes',
    'source',
    'created_at',
    'updated_at',
  ],
  whoop_daily_metrics: [
    'id',
    'user_id',
    'day_date',
    'cycle_id',
    'sleep_id',
    'recovery_score',
    'hrv_rmssd_milli',
    'resting_heart_rate',
    'respiratory_rate',
    'spo2_percentage',
    'skin_temp_celsius',
    'sleep_duration_min',
    'sleep_performance',
    'sleep_efficiency',
    'sleep_consistency',
    'deep_min',
    'rem_min',
    'light_min',
    'awake_min',
    'strain',
    'kilojoule',
    'avg_hr',
    'max_hr',
    'cycle_start',
    'cycle_end',
    'cycle_score_state',
    'recovery_score_state',
    'sleep_score_state',
    'sleep_cycles',
    'sleep_disturbances',
    'total_in_bed_min',
    'sleep_need_baseline_min',
    'sleep_need_strain_min',
    'sleep_need_nap_min',
    'sleep_debt_min',
    'step_count',
    'user_calibrating',
    'sleep_start',
    'sleep_end',
    'timezone_offset',
    'nap_count',
    'nap_total_min',
    'updated_at',
  ],
  whoop_workouts: [
    'id',
    'user_id',
    'whoop_workout_id',
    'sport_id',
    'sport_name',
    'start_time',
    'end_time',
    'strain',
    'avg_hr',
    'max_hr',
    'kilojoule',
    'duration_min',
    'distance_meter',
    'percent_recorded',
    'time_of_day',
    'timezone_offset',
    'zone_durations',
    'created_at',
  ],
  daily_entries: [
    'id',
    'user_id',
    'day_date',
    'quick_notes',
    'journal_markdown',
    'day_rating',
    'mood',
    'energy_level',
    'focus_level',
    'tags',
    'pinned',
    'revision',
    'ritual_morning_done_at',
    'ritual_evening_done_at',
    'evening_wins',
    'evening_open_loops',
    'tomorrow_mit_drafts',
    'deleted_at',
    'created_at',
    'updated_at',
  ],
  weekly_reviews: [
    'id',
    'user_id',
    'week_start_date',
    'metrics',
    'biggest_win',
    'friction',
    'next_focus',
    'completed_at',
    'created_at',
    'updated_at',
  ],
  scratchpad: ['user_id', 'body', 'updated_at'],
  personal_records: [
    'id',
    'user_id',
    'exercise_slug',
    'exercise_name',
    'max_weight_lb',
    'max_reps',
    'best_est_1rm',
    'best_set_volume',
    'achieved_at',
    'updated_at',
  ],
  goal_milestones: [
    'id',
    'user_id',
    'goal_id',
    'title',
    'done',
    'done_at',
    'done_day_date',
    'target_date',
    'sort_order',
    'created_at',
    'updated_at',
  ],
  tasks: [
    'id',
    'user_id',
    'title',
    'notes',
    'status',
    'is_priority',
    'priority_slot',
    'due_date',
    'scheduled_date',
    'completed_at',
    'completed_day_date',
    'goal_id',
    'estimate_min',
    'category',
    'tags',
    'sort_order',
    'recur_rule',
    'recur_weekday',
    'recur_parent_id',
    'created_at',
    'updated_at',
  ],
  vault_items: [
    'id',
    'user_id',
    'title',
    'kind',
    'status',
    'url',
    'notes',
    'takeaway',
    'goal_id',
    'review_stage',
    'next_review_date',
    'started_at',
    'completed_at',
    'completed_day_date',
    'sort_order',
    'deleted_at',
    'created_at',
    'updated_at',
  ],
  decisions: [
    'id',
    'user_id',
    'title',
    'choice',
    'context',
    'expected_outcome',
    'actual_outcome',
    'confidence',
    'outcome_score',
    'status',
    'goal_id',
    'decided_date',
    'review_date',
    'reviewed_at',
    'created_at',
    'updated_at',
  ],
  study_sessions: [
    'id',
    'user_id',
    'day_date',
    'subject',
    'topic',
    'duration_min',
    'started_at',
    'time_of_day',
    'focus_rating',
    'notes',
    'kind',
    'mode',
    'planned_min',
    'goal_id',
    'task_id',
    'created_at',
  ],
  habit_logs: [
    'id',
    'user_id',
    'habit_id',
    'habit_key',
    'day_date',
    'completed',
    'note',
    'exempt_reason',
    'logged_at',
    'updated_at',
  ],
  hydration_logs: [
    'id',
    'user_id',
    'day_date',
    'amount_ml',
    'drink_type',
    'logged_at',
  ],
  workout_sets: [
    'id',
    'user_id',
    'session_id',
    'exercise_slug',
    'exercise_name',
    'equipment',
    'muscle_group',
    'set_number',
    'reps',
    'weight_lb',
    'rpe',
    'load_type',
    'unit',
    'is_pr',
    'is_warmup',
    'peak_hr',
    'recovery_hr',
    'rest_seconds',
    'completed_at',
  ],
  experiment_days: [
    'id',
    'user_id',
    'experiment_id',
    'day_date',
    'adhered',
    'notes',
    'created_at',
    'updated_at',
  ],
  desktop_activity_blocks: [
    'id',
    'user_id',
    'device_id',
    'day_date',
    'started_at',
    'ended_at',
    'duration_sec',
    'category',
    'app_name',
    'domain',
    'context_switches',
    'is_late_night',
    'created_at',
    'updated_at',
  ],
};

function jsonResponse(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function conciseSchemaError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid backup payload';
  const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
  return `${path}${issue.message}`;
}

function parseDryRunQuery(url: URL): boolean | null {
  const raw = url.searchParams.get('dryRun');
  if (raw == null) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '0' || normalized === 'false') return false;
  return true;
}

function isWrapperBody(body: unknown): body is { dryRun?: unknown; backup?: unknown } {
  return Boolean(body) && typeof body === 'object' && body !== null && 'backup' in body;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isDayDate(value: unknown): value is string {
  return typeof value === 'string' && DAY_RE.test(value);
}

function bump(map: Record<string, number>, key: string, amount = 1) {
  map[key] = (map[key] ?? 0) + amount;
}

function emptyStats(): RestoreStats {
  return { restored: {}, skipped: {}, warnings: [] };
}

function pickColumns(row: BackupRow, columns: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const column of columns) {
    if (
      column === 'access_token' ||
      column === 'refresh_token' ||
      column === 'whoop_connections' ||
      column === 'token_hash' ||
      column === 'desktop_tokens' ||
      column === 'plaintext'
    ) {
      continue;
    }
    if (column in row && row[column] !== undefined) {
      picked[column] = row[column];
    }
  }
  return picked;
}

function prepareUuidRows(
  table: RestorableTable,
  rows: BackupRow[] | undefined,
  userId: string,
  required: readonly string[],
  stats: RestoreStats,
  options?: { requireId?: boolean },
): Record<string, unknown>[] {
  const requireId = options?.requireId ?? true;
  const prepared: Record<string, unknown>[] = [];
  for (const row of rows ?? []) {
    const picked = pickColumns(row, TABLE_COLUMNS[table]);
    picked.user_id = userId;
    if (picked.id != null && !isUuid(picked.id)) {
      bump(stats.skipped, table);
      stats.warnings.push(`${table} skipped a row with an invalid id`);
      continue;
    }
    const missingRequired = required.some((field) => picked[field] == null || picked[field] === '');
    if ((requireId && !isUuid(picked.id)) || missingRequired) {
      bump(stats.skipped, table);
      stats.warnings.push(`${table} skipped a row with a missing id or required field`);
      continue;
    }
    prepared.push(picked);
  }
  return prepared;
}

function filterOptionalParent(
  table: RestorableTable,
  rows: Record<string, unknown>[],
  field: string,
  parentIds: Set<string>,
  stats: RestoreStats,
): Record<string, unknown>[] {
  const kept: Record<string, unknown>[] = [];
  for (const row of rows) {
    const parentId = row[field];
    if (parentId == null || parentId === '') {
      kept.push(row);
      continue;
    }
    if (typeof parentId === 'string' && parentIds.has(parentId)) {
      kept.push(row);
      continue;
    }
    bump(stats.skipped, table);
    stats.warnings.push(`${table} skipped a row with an unknown ${field}`);
  }
  return kept;
}

function filterRequiredParent(
  table: RestorableTable,
  rows: Record<string, unknown>[],
  field: string,
  parentIds: Set<string>,
  stats: RestoreStats,
): Record<string, unknown>[] {
  const kept: Record<string, unknown>[] = [];
  for (const row of rows) {
    const parentId = row[field];
    if (typeof parentId === 'string' && parentIds.has(parentId)) {
      kept.push(row);
      continue;
    }
    bump(stats.skipped, table);
    stats.warnings.push(`${table} skipped a row with an unknown ${field}`);
  }
  return kept;
}

async function loadIdSet(
  supabase: OwnerClient,
  table: 'goals' | 'habits' | 'workout_sessions' | 'experiments' | 'tasks',
  userId: string,
  stats: RestoreStats,
): Promise<Set<string>> {
  const { data, error } = await fetchAllPages<{ id: string }>(() =>
    supabase.from(table).select('id').eq('user_id', userId).order('id', { ascending: true }),
  );
  if (error) {
    stats.warnings.push(safeErrorMessage(error, `Could not load existing ${table} records.`, `import:${table}:ids`));
    return new Set();
  }
  return new Set((data ?? []).map((row) => row.id));
}

async function upsertChunk(
  supabase: OwnerClient,
  table: RestorableTable,
  chunk: Record<string, unknown>[],
  onConflict: string,
): Promise<{ message: string } | null> {
  const { error } = await supabase.from(table).upsert(chunk as never, { onConflict });
  return error ? { message: error.message } : null;
}

async function upsertRows(
  supabase: OwnerClient,
  table: RestorableTable,
  rows: Record<string, unknown>[],
  onConflict: string,
  stats: RestoreStats,
): Promise<void> {
  if (rows.length === 0) return;

  for (let index = 0; index < rows.length; index += UPSERT_CHUNK) {
    const chunk = rows.slice(index, index + UPSERT_CHUNK);
    const batchError = await upsertChunk(supabase, table, chunk, onConflict);
    if (!batchError) {
      bump(stats.restored, table, chunk.length);
      continue;
    }

    stats.warnings.push(safeErrorMessage(batchError, `${table} batch restore fell back to row-by-row.`, `import:${table}:batch`));
    for (const row of chunk) {
      const singleError = await upsertChunk(supabase, table, [row], onConflict);
      if (!singleError) {
        bump(stats.restored, table);
        continue;
      }

      if (typeof row.id === 'string') {
        const withoutId = { ...row };
        delete withoutId.id;
        const retryError = await upsertChunk(supabase, table, [withoutId], onConflict);
        if (!retryError) {
          bump(stats.restored, table);
          stats.warnings.push(`${table} restored a row without its original id`);
          continue;
        }
      }

      bump(stats.skipped, table);
      stats.warnings.push(safeErrorMessage(singleError, `${table} skipped a row due to a database constraint.`, `import:${table}:row`));
    }
  }
}

function scratchpadFromPayload(payload: BackupPayload): BackupRow | null {
  const value = payload.scratchpad;
  if (value == null) return null;
  if (Array.isArray(value)) {
    const first = value[0];
    return first ?? null;
  }
  return value;
}

async function restoreProfile(
  supabase: OwnerClient,
  payload: BackupPayload,
  userId: string,
  stats: RestoreStats,
): Promise<void> {
  if (!payload.profile) return;

  const patch: Record<string, unknown> = {
    id: userId,
    updated_at: new Date().toISOString(),
  };
  for (const field of PROFILE_SAFE_FIELDS) {
    if (field in payload.profile && payload.profile[field] !== undefined) {
      patch[field] = payload.profile[field];
    }
  }

  const { error } = await supabase.from('profiles').upsert(patch as never, { onConflict: 'id' });
  if (error) {
    bump(stats.skipped, 'profiles');
    stats.warnings.push(safeErrorMessage(error, 'profiles skipped due to a database constraint.', 'import:profiles'));
    return;
  }
  bump(stats.restored, 'profiles');
}

async function restoreBackup(
  supabase: OwnerClient,
  payload: BackupPayload,
  userId: string,
): Promise<RestoreStats> {
  const stats = emptyStats();

  await restoreProfile(supabase, payload, userId, stats);

  await upsertRows(
    supabase,
    'goals',
    prepareUuidRows('goals', payload.goals, userId, ['title'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'habits',
    prepareUuidRows('habits', payload.habits, userId, ['name'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'workout_templates',
    prepareUuidRows('workout_templates', payload.workoutTemplates, userId, ['name'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'custom_exercises',
    prepareUuidRows(
      'custom_exercises',
      payload.customExercises,
      userId,
      ['slug', 'name', 'primary_muscle'],
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'workout_sessions',
    prepareUuidRows('workout_sessions', payload.workoutSessions, userId, ['title', 'day_date'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'experiments',
    prepareUuidRows('experiments', payload.experiments, userId, ['title', 'start_date'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'commitments',
    prepareUuidRows(
      'commitments',
      payload.commitments,
      userId,
      ['name', 'amount_cents', 'next_due_date'],
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'benchmarks',
    prepareUuidRows('benchmarks', payload.benchmarks, userId, ['name', 'day_date', 'metric_value'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'body_metrics',
    prepareUuidRows('body_metrics', payload.bodyMetrics, userId, ['day_date'], stats, {
      requireId: false,
    }).filter((row) => {
      if (isDayDate(row.day_date)) return true;
      bump(stats.skipped, 'body_metrics');
      stats.warnings.push('body_metrics skipped a row with an invalid day_date');
      return false;
    }),
    'user_id,day_date',
    stats,
  );
  await upsertRows(
    supabase,
    'whoop_daily_metrics',
    prepareUuidRows('whoop_daily_metrics', payload.whoopDailyMetrics, userId, ['day_date'], stats, {
      requireId: false,
    }).filter(
      (row) => {
        if (isDayDate(row.day_date)) return true;
        bump(stats.skipped, 'whoop_daily_metrics');
        stats.warnings.push('whoop_daily_metrics skipped a row with an invalid day_date');
        return false;
      },
    ),
    'user_id,day_date',
    stats,
  );
  await upsertRows(
    supabase,
    'whoop_workouts',
    prepareUuidRows(
      'whoop_workouts',
      payload.whoopWorkouts,
      userId,
      ['whoop_workout_id', 'start_time'],
      stats,
      { requireId: false },
    ),
    'user_id,whoop_workout_id',
    stats,
  );
  await upsertRows(
    supabase,
    'daily_entries',
    prepareUuidRows('daily_entries', payload.dailyEntries, userId, ['day_date'], stats, {
      requireId: false,
    }).filter((row) => {
      if (isDayDate(row.day_date)) return true;
      bump(stats.skipped, 'daily_entries');
      stats.warnings.push('daily_entries skipped a row with an invalid day_date');
      return false;
    }),
    'user_id,day_date',
    stats,
  );
  await upsertRows(
    supabase,
    'weekly_reviews',
    prepareUuidRows('weekly_reviews', payload.weeklyReviews, userId, ['week_start_date'], stats, {
      requireId: false,
    }).filter(
      (row) => {
        if (isDayDate(row.week_start_date)) return true;
        bump(stats.skipped, 'weekly_reviews');
        stats.warnings.push('weekly_reviews skipped a row with an invalid week_start_date');
        return false;
      },
    ),
    'user_id,week_start_date',
    stats,
  );

  const scratchpad = scratchpadFromPayload(payload);
  if (scratchpad) {
    const body = typeof scratchpad.body === 'string' ? scratchpad.body : '';
    await upsertRows(
      supabase,
      'scratchpad',
      [
        {
          user_id: userId,
          body,
          updated_at:
            typeof scratchpad.updated_at === 'string'
              ? scratchpad.updated_at
              : new Date().toISOString(),
        },
      ],
      'user_id',
      stats,
    );
  }

  await upsertRows(
    supabase,
    'personal_records',
    prepareUuidRows(
      'personal_records',
      payload.personalRecords,
      userId,
      ['exercise_slug', 'exercise_name'],
      stats,
    ),
    'id',
    stats,
  );

  const goalIds = await loadIdSet(supabase, 'goals', userId, stats);
  const habitIds = await loadIdSet(supabase, 'habits', userId, stats);
  const sessionIds = await loadIdSet(supabase, 'workout_sessions', userId, stats);
  const experimentIds = await loadIdSet(supabase, 'experiments', userId, stats);

  await upsertRows(
    supabase,
    'goal_milestones',
    filterRequiredParent(
      'goal_milestones',
      prepareUuidRows('goal_milestones', payload.goalMilestones, userId, ['goal_id', 'title'], stats),
      'goal_id',
      goalIds,
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'tasks',
    filterOptionalParent(
      'tasks',
      prepareUuidRows('tasks', payload.tasks, userId, ['title'], stats),
      'goal_id',
      goalIds,
      stats,
    ),
    'id',
    stats,
  );

  const taskIds = await loadIdSet(supabase, 'tasks', userId, stats);

  await upsertRows(
    supabase,
    'vault_items',
    filterOptionalParent(
      'vault_items',
      prepareUuidRows('vault_items', payload.vaultItems, userId, ['title'], stats),
      'goal_id',
      goalIds,
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'decisions',
    filterOptionalParent(
      'decisions',
      prepareUuidRows('decisions', payload.decisions, userId, ['title', 'choice', 'decided_date'], stats),
      'goal_id',
      goalIds,
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'study_sessions',
    filterOptionalParent(
      'study_sessions',
      filterOptionalParent(
        'study_sessions',
        prepareUuidRows(
          'study_sessions',
          payload.studySessions,
          userId,
          ['day_date', 'subject', 'duration_min', 'started_at'],
          stats,
        ),
        'goal_id',
        goalIds,
        stats,
      ),
      'task_id',
      taskIds,
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'habit_logs',
    filterRequiredParent(
      'habit_logs',
      prepareUuidRows(
        'habit_logs',
        payload.habitLogs,
        userId,
        ['habit_id', 'habit_key', 'day_date'],
        stats,
        { requireId: false },
      ),
      'habit_id',
      habitIds,
      stats,
    ),
    'user_id,habit_id,day_date',
    stats,
  );
  await upsertRows(
    supabase,
    'hydration_logs',
    prepareUuidRows('hydration_logs', payload.hydrationLogs, userId, ['amount_ml'], stats),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'workout_sets',
    filterRequiredParent(
      'workout_sets',
      prepareUuidRows(
        'workout_sets',
        payload.workoutSets,
        userId,
        ['session_id', 'exercise_slug', 'exercise_name', 'equipment', 'muscle_group', 'set_number', 'reps'],
        stats,
      ),
      'session_id',
      sessionIds,
      stats,
    ),
    'id',
    stats,
  );
  await upsertRows(
    supabase,
    'experiment_days',
    filterRequiredParent(
      'experiment_days',
      prepareUuidRows(
        'experiment_days',
        payload.experimentDays,
        userId,
        ['experiment_id', 'day_date'],
        stats,
        { requireId: false },
      ),
      'experiment_id',
      experimentIds,
      stats,
    ),
    'user_id,experiment_id,day_date',
    stats,
  );

  await restoreDesktopActivityBlocks(supabase, payload.desktopActivityBlocks, userId, stats);

  return stats;
}

function isValidDesktopDomain(value: unknown): boolean {
  if (value == null || value === '') return true;
  if (typeof value !== 'string') return false;
  const domain = value.trim().toLowerCase();
  return domain.length >= 1 && domain.length <= 253 && DESKTOP_DOMAIN_RE.test(domain);
}

function prepareDesktopActivityBlocks(
  rows: BackupRow[] | undefined,
  userId: string,
  stats: RestoreStats,
): Record<string, unknown>[] {
  const prepared: Record<string, unknown>[] = [];
  for (const row of rows ?? []) {
    const picked = pickColumns(row, TABLE_COLUMNS.desktop_activity_blocks);
    picked.user_id = userId;
    picked.device_id = null;

    if (picked.id != null && !isUuid(picked.id)) {
      bump(stats.skipped, 'desktop_activity_blocks');
      stats.warnings.push('desktop_activity_blocks skipped a row with an invalid id');
      continue;
    }

    const category = typeof picked.category === 'string' ? picked.category : '';
    const durationSec = Number(picked.duration_sec);
    const appName = typeof picked.app_name === 'string' ? picked.app_name.trim() : '';
    const startedAt = typeof picked.started_at === 'string' ? picked.started_at : '';
    const endedAt = typeof picked.ended_at === 'string' ? picked.ended_at : '';
    const startedMs = Date.parse(startedAt);
    const endedMs = Date.parse(endedAt);
    const switches =
      picked.context_switches == null || picked.context_switches === ''
        ? 0
        : Number(picked.context_switches);
    const domainRaw =
      picked.domain == null || picked.domain === ''
        ? null
        : typeof picked.domain === 'string'
          ? picked.domain.trim().toLowerCase()
          : picked.domain;

    const valid =
      isDayDate(picked.day_date) &&
      DESKTOP_CATEGORIES.has(category) &&
      Number.isInteger(durationSec) &&
      durationSec >= 1 &&
      durationSec <= 300 &&
      appName.length >= 1 &&
      appName.length <= 64 &&
      Number.isFinite(startedMs) &&
      Number.isFinite(endedMs) &&
      endedMs > startedMs &&
      Number.isInteger(switches) &&
      switches >= 0 &&
      switches <= 500 &&
      isValidDesktopDomain(domainRaw);

    if (!valid) {
      bump(stats.skipped, 'desktop_activity_blocks');
      stats.warnings.push(
        'desktop_activity_blocks skipped a row with an invalid category, duration, domain, or timestamps',
      );
      continue;
    }

    picked.category = category;
    picked.duration_sec = durationSec;
    picked.app_name = appName;
    picked.domain = domainRaw;
    picked.context_switches = switches;
    picked.is_late_night = picked.is_late_night === true;
    prepared.push(picked);
  }
  return prepared;
}

async function restoreDesktopActivityBlocks(
  supabase: OwnerClient,
  rows: BackupRow[] | undefined,
  userId: string,
  stats: RestoreStats,
): Promise<void> {
  const prepared = prepareDesktopActivityBlocks(rows, userId, stats);
  if (prepared.length === 0) return;

  for (let index = 0; index < prepared.length; index += DESKTOP_UPSERT_CHUNK) {
    const chunk = prepared.slice(index, index + DESKTOP_UPSERT_CHUNK);
    const batchError = await upsertChunk(
      supabase,
      'desktop_activity_blocks',
      chunk,
      'user_id,started_at',
    );
    if (!batchError) {
      bump(stats.restored, 'desktop_activity_blocks', chunk.length);
      continue;
    }

    stats.warnings.push(safeErrorMessage(batchError, 'desktop_activity_blocks batch restore fell back to row-by-row.', 'import:desktop_blocks:batch'));
    for (const row of chunk) {
      const singleError = await upsertChunk(
        supabase,
        'desktop_activity_blocks',
        [row],
        'user_id,started_at',
      );
      if (!singleError) {
        bump(stats.restored, 'desktop_activity_blocks');
        continue;
      }

      if (typeof row.id === 'string') {
        const withoutId = { ...row };
        delete withoutId.id;
        const retryError = await upsertChunk(
          supabase,
          'desktop_activity_blocks',
          [withoutId],
          'user_id,started_at',
        );
        if (!retryError) {
          bump(stats.restored, 'desktop_activity_blocks');
          stats.warnings.push('desktop_activity_blocks restored a row without its original id');
          continue;
        }
      }

      bump(stats.skipped, 'desktop_activity_blocks');
      stats.warnings.push(safeErrorMessage(singleError, 'desktop_activity_blocks skipped a row due to a database constraint.', 'import:desktop_blocks:row'));
    }
  }
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    metric('os.import', 1, { dry_run: 'unknown', outcome: 'unauthorized' });
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const url = new URL(request.url);
  let dryRun = true;
  let outcome: 'success' | 'error' | 'invalid' = 'error';

  try {
    const declaredBytes = Number(request.headers.get('content-length') ?? '0');
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_IMPORT_BYTES) {
      outcome = 'invalid';
      metric('os.import', 1, { dry_run: 'unknown', outcome });
      return jsonResponse({ error: 'Backup file exceeds the 25 MB limit.' }, 413);
    }

    const rawText = await request.text().catch(() => null);
    if (rawText == null) {
      outcome = 'invalid';
      metric('os.import', 1, { dry_run: 'unknown', outcome });
      return jsonResponse({ error: 'Invalid JSON body' }, 422);
    }
    if (Buffer.byteLength(rawText, 'utf8') > MAX_IMPORT_BYTES) {
      outcome = 'invalid';
      metric('os.import', 1, { dry_run: 'unknown', outcome });
      return jsonResponse({ error: 'Backup file exceeds the 25 MB limit.' }, 413);
    }
    let body: unknown = null;
    try {
      body = JSON.parse(rawText);
    } catch {
      body = null;
    }
    if (body == null) {
      outcome = 'invalid';
      metric('os.import', 1, { dry_run: 'unknown', outcome });
      return jsonResponse({ error: 'Invalid JSON body' }, 422);
    }

    let backupInput: unknown;
    if (isWrapperBody(body)) {
      const parsedWrapper = ImportWrapperSchema.safeParse(body);
      if (!parsedWrapper.success) {
        outcome = 'invalid';
        dryRun = typeof body.dryRun === 'boolean' ? body.dryRun : true;
        metric('os.import', 1, { dry_run: dryRun ? 'true' : 'false', outcome });
        return jsonResponse({ error: conciseSchemaError(parsedWrapper.error) }, 422);
      }
      dryRun = parsedWrapper.data.dryRun;
      backupInput = parsedWrapper.data.backup;
    } else {
      const queryDryRun = parseDryRunQuery(url);
      dryRun = queryDryRun ?? true;
      backupInput = body;
    }

    const parsedBackup = BackupPayloadSchema.safeParse(backupInput);
    if (!parsedBackup.success) {
      outcome = 'invalid';
      metric('os.import', 1, { dry_run: dryRun ? 'true' : 'false', outcome });
      return jsonResponse({ error: conciseSchemaError(parsedBackup.error) }, 422);
    }

    const backup = parsedBackup.data;
    const counts = summarizeBackupCounts(backup);
    const totalRows = totalBackupRows(counts);
    if (totalRows > MAX_IMPORT_ROWS) {
      outcome = 'invalid';
      metric('os.import', 1, { dry_run: dryRun ? 'true' : 'false', outcome });
      return jsonResponse(
        { error: `Backup exceeds maximum of ${MAX_IMPORT_ROWS.toLocaleString()} rows.` },
        413,
      );
    }

    if (dryRun) {
      outcome = 'success';
      metric('os.import', 1, { dry_run: 'true', outcome });
      return jsonResponse({ ok: true, dryRun: true, counts, totalRows }, 200);
    }

    const stats = await restoreBackup(supabase, backup, user.id);
    outcome = 'success';
    metric('os.import', 1, { dry_run: 'false', outcome });
    return jsonResponse(
      {
        ok: true,
        dryRun: false,
        restored: stats.restored,
        skipped: stats.skipped,
        warnings: stats.warnings,
      },
      200,
    );
  } catch (err) {
    console.error('OS import error:', err);
    metric('os.import', 1, { dry_run: dryRun ? 'true' : 'false', outcome: 'error' });
    return jsonResponse({ error: 'Failed to import MalexOS backup' }, 500);
  }
}
