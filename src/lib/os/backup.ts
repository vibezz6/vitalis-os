import { z } from 'zod';

export const BACKUP_PAGE_SIZE = 1000;
export const BACKUP_MAX_PAGES = 50;
export const BACKUP_SCHEMA_VERSION = 1;

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);
const SECRET_KEYS = new Set([
  'whoop_connections',
  'access_token',
  'refresh_token',
  'token_hash',
  'desktop_tokens',
  'plaintext',
]);

const BackupRowSchema = z.record(z.string(), z.unknown());
const BackupObjectSchema = z.record(z.string(), z.unknown());

export type BackupRow = z.infer<typeof BackupRowSchema>;

export type PageError = { message: string };

export type PageResult<T> = {
  data: T[] | null;
  error: PageError | null;
};

export type RangeQuery<T> = {
  range: (from: number, to: number) => PromiseLike<PageResult<T>>;
};

export type FetchAllPagesOptions = {
  maxPages?: number;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Recursively drop WHOOP OAuth secrets and desktop pairing tokens if a backup ever includes them. */
export function stripBackupSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripBackupSecrets);
  }
  if (!isPlainObject(value)) {
    return value;
  }

  const cleaned: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    if (SECRET_KEYS.has(key)) continue;
    cleaned[key] = stripBackupSecrets(nested);
  }
  return cleaned;
}

/**
 * Neutralize spreadsheet formula injection, then apply RFC-4180 quoting.
 * Prefix when the raw or trimmed first character is `=`, `+`, `-`, `@`, tab, or CR.
 */
export function csvEscape(value: string | number | null | undefined): string {
  if (value == null) return '';
  let str = String(value);
  const rawFirst = str.charAt(0);
  const trimmedFirst = str.trimStart().charAt(0);
  if (FORMULA_PREFIXES.has(rawFirst) || FORMULA_PREFIXES.has(trimmedFirst)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Page through a PostgREST query in 1,000-row windows until a short page arrives.
 * Stops with an error if the safety ceiling is reached on a still-full page.
 */
export async function fetchAllPages<T>(
  queryBuilderFactory: () => RangeQuery<T>,
  options?: FetchAllPagesOptions,
): Promise<PageResult<T>> {
  const maxPages = options?.maxPages ?? BACKUP_MAX_PAGES;
  const rows: T[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const from = page * BACKUP_PAGE_SIZE;
    const to = from + BACKUP_PAGE_SIZE - 1;
    const { data, error } = await queryBuilderFactory().range(from, to);
    if (error) {
      return { data: null, error };
    }
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < BACKUP_PAGE_SIZE) {
      return { data: rows, error: null };
    }
  }

  return {
    data: null,
    error: {
      message: `Query exceeded ${maxPages * BACKUP_PAGE_SIZE} row safety ceiling`,
    },
  };
}

const BackupPayloadObjectSchema = z.object({
  app: z.literal('MalexOS'),
  exportedAt: z.string().min(1),
  schemaVersion: z.number().int().positive().optional(),
  profile: BackupObjectSchema.nullable().optional(),
  whoopDailyMetrics: z.array(BackupRowSchema).optional(),
  whoopWorkouts: z.array(BackupRowSchema).optional(),
  workoutSessions: z.array(BackupRowSchema).optional(),
  workoutSets: z.array(BackupRowSchema).optional(),
  workoutTemplates: z.array(BackupRowSchema).optional(),
  customExercises: z.array(BackupRowSchema).optional(),
  hydrationLogs: z.array(BackupRowSchema).optional(),
  dailyEntries: z.array(BackupRowSchema).optional(),
  studySessions: z.array(BackupRowSchema).optional(),
  personalRecords: z.array(BackupRowSchema).optional(),
  tasks: z.array(BackupRowSchema).optional(),
  habits: z.array(BackupRowSchema).optional(),
  habitLogs: z.array(BackupRowSchema).optional(),
  goals: z.array(BackupRowSchema).optional(),
  goalMilestones: z.array(BackupRowSchema).optional(),
  scratchpad: z
    .union([BackupObjectSchema, z.array(BackupRowSchema)])
    .nullable()
    .optional(),
  vaultItems: z.array(BackupRowSchema).optional(),
  weeklyReviews: z.array(BackupRowSchema).optional(),
  experiments: z.array(BackupRowSchema).optional(),
  experimentDays: z.array(BackupRowSchema).optional(),
  commitments: z.array(BackupRowSchema).optional(),
  decisions: z.array(BackupRowSchema).optional(),
  bodyMetrics: z.array(BackupRowSchema).optional(),
  benchmarks: z.array(BackupRowSchema).optional(),
  desktopActivityBlocks: z.array(BackupRowSchema).optional(),
});

export const BackupPayloadSchema = z.preprocess(stripBackupSecrets, BackupPayloadObjectSchema);

export type BackupPayload = z.infer<typeof BackupPayloadSchema>;

export type BackupCounts = {
  profile: number;
  whoopDailyMetrics: number;
  whoopWorkouts: number;
  workoutSessions: number;
  workoutSets: number;
  workoutTemplates: number;
  customExercises: number;
  hydrationLogs: number;
  dailyEntries: number;
  studySessions: number;
  personalRecords: number;
  tasks: number;
  habits: number;
  habitLogs: number;
  goals: number;
  goalMilestones: number;
  scratchpad: number;
  vaultItems: number;
  weeklyReviews: number;
  experiments: number;
  experimentDays: number;
  commitments: number;
  decisions: number;
  bodyMetrics: number;
  benchmarks: number;
  desktopActivityBlocks: number;
};

function arrayCount(value: BackupRow[] | undefined): number {
  return value?.length ?? 0;
}

function scratchpadCount(value: BackupPayload['scratchpad']): number {
  if (value == null) return 0;
  if (Array.isArray(value)) return value.length > 0 ? 1 : 0;
  return 1;
}

export function summarizeBackupCounts(payload: BackupPayload): BackupCounts {
  return {
    profile: payload.profile ? 1 : 0,
    whoopDailyMetrics: arrayCount(payload.whoopDailyMetrics),
    whoopWorkouts: arrayCount(payload.whoopWorkouts),
    workoutSessions: arrayCount(payload.workoutSessions),
    workoutSets: arrayCount(payload.workoutSets),
    workoutTemplates: arrayCount(payload.workoutTemplates),
    customExercises: arrayCount(payload.customExercises),
    hydrationLogs: arrayCount(payload.hydrationLogs),
    dailyEntries: arrayCount(payload.dailyEntries),
    studySessions: arrayCount(payload.studySessions),
    personalRecords: arrayCount(payload.personalRecords),
    tasks: arrayCount(payload.tasks),
    habits: arrayCount(payload.habits),
    habitLogs: arrayCount(payload.habitLogs),
    goals: arrayCount(payload.goals),
    goalMilestones: arrayCount(payload.goalMilestones),
    scratchpad: scratchpadCount(payload.scratchpad),
    vaultItems: arrayCount(payload.vaultItems),
    weeklyReviews: arrayCount(payload.weeklyReviews),
    experiments: arrayCount(payload.experiments),
    experimentDays: arrayCount(payload.experimentDays),
    commitments: arrayCount(payload.commitments),
    decisions: arrayCount(payload.decisions),
    bodyMetrics: arrayCount(payload.bodyMetrics),
    benchmarks: arrayCount(payload.benchmarks),
    desktopActivityBlocks: arrayCount(payload.desktopActivityBlocks),
  };
}

export function totalBackupRows(counts: BackupCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}
