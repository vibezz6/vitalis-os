import { z } from 'zod';
import { formatDateInTimeZone, getHourInTimeZone } from '@/lib/format';
import type { DesktopActivityCategory, DesktopEngagementMode } from '@/types/os';

export const PRIVACY_FORBIDDEN_KEYS = [
  'screenshot',
  'image',
  'ocr',
  'ocr_text',
  'window_title',
  'windowTitle',
  'url',
  'href',
  'password',
  'clipboard',
  'path',
  'file_path',
] as const;

const PRIVACY_FORBIDDEN_KEY_SET = new Set<string>(PRIVACY_FORBIDDEN_KEYS);

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const UuidString = z.string().uuid();
const OptionalUuid = UuidString.optional();
const OptionalIdempotencyKey = z.string().trim().min(1).max(128).optional();
const IsoTimestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)), {
  message: 'Invalid timestamp',
});
const OptionalSourceApp = z.string().trim().min(1).max(64).optional();
const OptionalHttpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => /^https?:\/\//i.test(value), {
    message: 'URL must start with http:// or https://',
  })
  .optional();
const VaultKind = z.enum(['article', 'video', 'book', 'tool', 'reference']);

const DESKTOP_CATEGORIES = [
  'deep_work',
  'shallow',
  'comms',
  'call',
  'distraction',
  'idle',
  'private',
] as const;

const DESKTOP_ENGAGEMENT_MODES = [
  'active_creation',
  'active_reading',
  'passive_media',
  'active_call',
  'true_afk',
  'locked',
] as const;

const HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export type NormalizedDesktopBlock = {
  day_date: string;
  started_at: string;
  ended_at: string;
  duration_sec: number;
  category: DesktopActivityCategory;
  app_name: string;
  domain: string | null;
  context_switches: number;
  is_late_night: boolean;
  is_lock_in: boolean;
  engagement_mode: DesktopEngagementMode | null;
  micro_glances: number;
  focus_quality: number | null;
  input_cadence_score: number | null;
  project_label: string | null;
};

export class DesktopTelemetryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopTelemetryError';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function hasForbiddenPrivacyKey(obj: unknown): string | null {
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = hasForbiddenPrivacyKey(item);
      if (hit) return hit;
    }
    return null;
  }

  if (!isPlainObject(obj)) return null;

  for (const [key, value] of Object.entries(obj)) {
    if (PRIVACY_FORBIDDEN_KEY_SET.has(key)) return key;
    const nested = hasForbiddenPrivacyKey(value);
    if (nested) return nested;
  }

  return null;
}

export function sanitizeAppName(raw: string): string | null {
  const cleaned = raw.replace(/[/\\]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, 64);
}

export function sanitizeProjectLabel(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const cleaned = raw.replace(/[/\\]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('~')) return null;
  return cleaned.slice(0, 64);
}

export function sanitizeDomain(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  let host = trimmed;
  try {
    if (trimmed.includes('://')) {
      host = new URL(trimmed).hostname;
    } else {
      host = trimmed.split('/')[0]?.split('?')[0]?.split('#')[0] ?? '';
      if (host.includes(':') && !host.startsWith('[')) {
        host = host.split(':')[0] ?? '';
      }
    }
  } catch {
    return null;
  }

  host = host.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host || host.length > 253 || !HOSTNAME_RE.test(host)) return null;
  return host;
}

const DesktopTelemetryBlockSchema = z
  .object({
    started_at: IsoTimestamp,
    ended_at: IsoTimestamp,
    category: z.enum(DESKTOP_CATEGORIES),
    app_name: z.string().min(1).max(128),
    domain: z.string().max(253).nullable().optional(),
    context_switches: z.number().int().min(0).max(500).optional().default(0),
    duration_sec: z.number().int().optional(),
    day_date: DateString.optional(),
    is_late_night: z.boolean().optional(),
    is_lock_in: z.boolean().optional(),
    engagement_mode: z.enum(DESKTOP_ENGAGEMENT_MODES).nullable().optional(),
    micro_glances: z.number().int().min(0).max(500).nullable().optional(),
    focus_quality: z.number().int().min(0).max(100).nullable().optional(),
    input_cadence_score: z.number().int().min(0).max(100).nullable().optional(),
    project_label: z.string().max(96).nullable().optional(),
  })
  .strict();

export const DesktopTelemetrySchema = z
  .object({
    blocks: z.array(DesktopTelemetryBlockSchema).min(1).max(288),
    deviceId: UuidString.optional(),
    sentAt: IsoTimestamp.optional(),
    isLockIn: z.boolean().optional(),
  })
  .strict();

export type DesktopTelemetryBlockInput = z.infer<typeof DesktopTelemetryBlockSchema>;

/**
 * Enforces the v2 tracking pause boundary:
 * - When passive tracking is active (`trackingPaused = false`), all blocks are allowed.
 * - When passive tracking is paused (`trackingPaused = true`), active Lock-In blocks
 *   (explicit `block.is_lock_in = true`, request-level `isLockIn = true`, or blocks
 *   overlapping a currently running Lock-In session unless explicitly tagged `is_lock_in = false`)
 *   upload cleanly, while passive background blocks are skipped or rejected with 423.
 */
export function filterTelemetryBlocksForPauseState<
  T extends { started_at: string; ended_at: string; is_lock_in?: boolean },
>(input: {
  blocks: readonly T[];
  trackingPaused: boolean;
  requestIsLockIn?: boolean;
  activeLockInSession?: { startedAt: string; pausedAt: string | null; isLockIn?: boolean } | null;
}): { allowed: T[]; skippedPassive: number; rejectPaused: boolean } {
  const { blocks, trackingPaused, requestIsLockIn, activeLockInSession } = input;
  if (!trackingPaused) {
    return { allowed: [...blocks], skippedPassive: 0, rejectPaused: false };
  }

  const activeRunningLockIn = Boolean(
    activeLockInSession?.isLockIn === true && !activeLockInSession.pausedAt,
  );
  const activeStartMs =
    activeRunningLockIn && activeLockInSession
      ? Date.parse(activeLockInSession.startedAt) - 5 * 60_000
      : Number.POSITIVE_INFINITY;

  const allowed: T[] = [];
  for (const block of blocks) {
    if (block.is_lock_in === false) {
      continue;
    }
    if (block.is_lock_in === true || requestIsLockIn === true) {
      allowed.push({ ...block, is_lock_in: true });
      continue;
    }
    if (activeRunningLockIn && Number.isFinite(activeStartMs)) {
      const endedMs = Date.parse(block.ended_at);
      if (Number.isFinite(endedMs) && endedMs >= activeStartMs) {
        allowed.push({ ...block, is_lock_in: true });
      }
    }
  }

  return {
    allowed,
    skippedPassive: blocks.length - allowed.length,
    rejectPaused: allowed.length === 0,
  };
}

export const DesktopQuickActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('hydrate_bottle'),
      id: OptionalUuid,
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('hydrate_half'),
      id: OptionalUuid,
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('hydrate_undo'),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('focus_start'),
      subject: z.string().trim().min(1).max(80),
      kind: z.enum(['study', 'deep_work', 'reading', 'building']).optional().default('deep_work'),
      mode: z.enum(['stopwatch', 'pomodoro', 'countdown']).optional().default('stopwatch'),
      plannedMin: z.number().int().min(1).max(720).nullable().optional(),
      taskId: UuidString.nullable().optional(),
      goalId: UuidString.nullable().optional(),
      isLockIn: z.boolean().optional(),
      presetKey: z.string().trim().min(1).max(48).nullable().optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z.object({ action: z.literal('focus_pause'), idempotencyKey: OptionalIdempotencyKey }).strict(),
  z.object({ action: z.literal('focus_resume'), idempotencyKey: OptionalIdempotencyKey }).strict(),
  z
    .object({
      action: z.literal('focus_stop'),
      notes: z.string().trim().max(1000).nullable().optional(),
      focusRating: z.number().int().min(1).max(5).nullable().optional(),
      isLockIn: z.boolean().optional(),
      verifiedSec: z.number().int().min(0).max(86_400).nullable().optional(),
      trimmedIdleSec: z.number().int().min(0).max(86_400).optional(),
      idlePauses: z.number().int().min(0).max(100).optional(),
      presetKey: z.string().trim().min(1).max(48).nullable().optional(),
      appBreakdown: z
        .array(
          z
            .object({
              app: z.string().trim().min(1).max(64),
              domain: z.string().trim().min(1).max(253).nullable().optional(),
              sec: z.number().int().min(1).max(86_400),
            })
            .strict(),
        )
        .max(24)
        .optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('capture_note'),
      id: OptionalUuid,
      text: z.string().trim().min(1).max(600),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('capture_task'),
      id: OptionalUuid,
      title: z.string().trim().min(1).max(200),
      isPriority: z.boolean().optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('focus_extend'),
      minutes: z.union([z.literal(5), z.literal(10), z.literal(15)]),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('vault_ocr'),
      id: OptionalUuid,
      title: z.string().trim().min(1).max(200),
      notes: z.string().max(4000).nullable().optional(),
      url: OptionalHttpUrl,
      source_app: OptionalSourceApp,
      kind: VaultKind.optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('journal_ocr'),
      id: OptionalUuid,
      text: z.string().trim().min(1).max(600),
      source_app: OptionalSourceApp,
      day_date: DateString.optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_habit'),
      habitId: UuidString.optional(),
      habit_id: UuidString.optional(),
      completed: z.boolean().optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('complete_task'),
      taskId: UuidString,
      done: z.boolean().optional().default(true),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('promote_task_mit'),
      taskId: UuidString,
      isPriority: z.boolean(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('delete_task'),
      taskId: UuidString,
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('whoop_sync'),
      mode: z.literal('incremental').optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('pause_tracking'),
      paused: z.boolean(),
      deviceId: UuidString.optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('save_ritual'),
      phase: z.enum(['morning', 'evening']),
      eveningWins: z.string().trim().max(1000).nullable().optional(),
      eveningOpenLoops: z.string().trim().max(1000).nullable().optional(),
      tomorrowMitDrafts: z.array(z.string().trim().max(160)).max(3).optional(),
      promoteYesterdayDrafts: z.boolean().optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('save_day_checkin'),
      dayRating: z.number().int().min(1).max(5).nullable().optional(),
      energyLevel: z.number().int().min(1).max(5).nullable().optional(),
      mood: z.string().trim().max(60).nullable().optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('append_scratchpad'),
      text: z.string().trim().min(1).max(2000),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('log_untracked_focus'),
      id: OptionalUuid,
      durationMin: z.number().int().min(5).max(720),
      subject: z.string().trim().min(1).max(80).optional().default('Mac deep work'),
      notes: z.string().trim().max(500).nullable().optional(),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
  z
    .object({
      action: z.literal('trim_mits_to_slot_1'),
      idempotencyKey: OptionalIdempotencyKey,
    })
    .strict(),
]).superRefine((value, ctx) => {
  if (value.action !== 'toggle_habit') return;
  if (value.habitId || value.habit_id) return;
  ctx.addIssue({
    code: 'custom',
    message: 'habitId is required',
    path: ['habitId'],
  });
});

export type DesktopQuickAction = z.infer<typeof DesktopQuickActionSchema>;

/** daily_entries columns written by save_day_checkin. */
export const SAVE_DAY_CHECKIN_COLUMNS = {
  dayRating: 'day_rating',
  energyLevel: 'energy_level',
  mood: 'mood',
} as const;

export const DesktopPairSchema = z
  .object({
    label: z.string().trim().min(1).max(40).optional().default('Mac'),
    deviceId: UuidString.optional(),
    appVersion: z.string().trim().min(1).max(32).optional(),
  })
  .strict();

export const DesktopRefreshSchema = z
  .object({
    refreshToken: z.string().min(10).max(4096),
    deviceId: UuidString,
  })
  .strict();

export const DesktopDevicePatchSchema = z
  .object({
    id: UuidString,
    tracking_paused: z.boolean().optional(),
    label: z.string().trim().min(1).max(40).optional(),
  })
  .strict()
  .refine((value) => value.tracking_paused !== undefined || value.label !== undefined, {
    message: 'Provide tracking_paused or label',
  });

function clampDurationSec(startedAt: string, endedAt: string): number {
  const elapsedMs = Date.parse(endedAt) - Date.parse(startedAt);
  const rawSec = Math.round(elapsedMs / 1000);
  return Math.min(300, Math.max(1, rawSec));
}

export function normalizeTelemetryBlocks(
  blocks: unknown,
  timezone: string,
  now: Date = new Date(),
  options?: { requestIsLockIn?: boolean },
): NormalizedDesktopBlock[] {
  const parsed = z.array(DesktopTelemetryBlockSchema).min(1).max(288).safeParse(blocks);
  if (!parsed.success) {
    throw new DesktopTelemetryError('Invalid telemetry blocks');
  }

  const nowMs = now.getTime();
  const futureLimit = nowMs + 36 * 60 * 60 * 1000;
  const pastLimit = nowMs - 90 * 24 * 60 * 60 * 1000;
  const byStartedAt = new Map<string, NormalizedDesktopBlock>();

  for (const block of parsed.data) {
    const startedMs = Date.parse(block.started_at);
    const endedMs = Date.parse(block.ended_at);
    if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs) || endedMs <= startedMs) {
      throw new DesktopTelemetryError('Invalid block timestamps');
    }
    if (startedMs > futureLimit || endedMs > futureLimit) {
      throw new DesktopTelemetryError('Telemetry timestamp is too far in the future');
    }
    if (startedMs < pastLimit || endedMs < pastLimit) {
      throw new DesktopTelemetryError('Telemetry timestamp is too far in the past');
    }

    const sanitizedApp = sanitizeAppName(block.app_name);
    if (!sanitizedApp) {
      throw new DesktopTelemetryError('Invalid app name');
    }

    const isPrivate = block.category === 'private';
    const localHour = getHourInTimeZone(block.started_at, timezone);
    const isLockIn =
      block.is_lock_in === true || (block.is_lock_in !== false && options?.requestIsLockIn === true);
    const normalized: NormalizedDesktopBlock = {
      day_date: formatDateInTimeZone(block.started_at, timezone),
      started_at: new Date(startedMs).toISOString(),
      ended_at: new Date(endedMs).toISOString(),
      duration_sec: clampDurationSec(block.started_at, block.ended_at),
      category: block.category,
      app_name: isPrivate ? 'Private' : sanitizedApp,
      domain: isPrivate ? null : sanitizeDomain(block.domain),
      context_switches: block.context_switches ?? 0,
      is_late_night: localHour >= 22 || localHour < 5,
      is_lock_in: isLockIn,
      engagement_mode: block.engagement_mode ?? null,
      micro_glances: Math.max(0, Math.min(500, block.micro_glances ?? 0)),
      focus_quality: isPrivate || block.focus_quality == null ? null : Math.max(0, Math.min(100, block.focus_quality)),
      input_cadence_score:
        isPrivate || block.input_cadence_score == null
          ? null
          : Math.max(0, Math.min(100, block.input_cadence_score)),
      project_label: isPrivate ? null : sanitizeProjectLabel(block.project_label),
    };

    byStartedAt.set(normalized.started_at, normalized);
  }

  return Array.from(byStartedAt.values());
}
