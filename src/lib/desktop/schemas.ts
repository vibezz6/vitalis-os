import { z } from 'zod';
import { formatDateInTimeZone, getHourInTimeZone } from '@/lib/format';
import type { DesktopActivityCategory } from '@/types/os';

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
  })
  .strict();

export const DesktopTelemetrySchema = z
  .object({
    blocks: z.array(DesktopTelemetryBlockSchema).min(1).max(288),
    deviceId: UuidString.optional(),
    sentAt: IsoTimestamp.optional(),
  })
  .strict();

export const DesktopQuickActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('hydrate_bottle'), id: OptionalUuid }).strict(),
  z.object({ action: z.literal('hydrate_half'), id: OptionalUuid }).strict(),
  z.object({ action: z.literal('hydrate_undo') }).strict(),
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
    })
    .strict(),
  z.object({ action: z.literal('focus_pause') }).strict(),
  z.object({ action: z.literal('focus_resume') }).strict(),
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
    })
    .strict(),
  z
    .object({
      action: z.literal('capture_note'),
      id: OptionalUuid,
      text: z.string().trim().min(1).max(600),
    })
    .strict(),
  z
    .object({
      action: z.literal('capture_task'),
      id: OptionalUuid,
      title: z.string().trim().min(1).max(200),
      isPriority: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('focus_extend'),
      minutes: z.union([z.literal(5), z.literal(10), z.literal(15)]),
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
    })
    .strict(),
  z
    .object({
      action: z.literal('journal_ocr'),
      id: OptionalUuid,
      text: z.string().trim().min(1).max(600),
      source_app: OptionalSourceApp,
      day_date: DateString.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_habit'),
      habitId: UuidString.optional(),
      habit_id: UuidString.optional(),
      completed: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('complete_task'),
      taskId: UuidString,
      done: z.boolean().optional().default(true),
    })
    .strict(),
  z.object({ action: z.literal('whoop_sync'), mode: z.literal('incremental').optional() }).strict(),
  z
    .object({
      action: z.literal('pause_tracking'),
      paused: z.boolean(),
      deviceId: UuidString.optional(),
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
    })
    .strict(),
  z
    .object({
      action: z.literal('save_day_checkin'),
      dayRating: z.number().int().min(1).max(5).nullable().optional(),
      energyLevel: z.number().int().min(1).max(5).nullable().optional(),
      mood: z.string().trim().max(60).nullable().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('append_scratchpad'),
      text: z.string().trim().min(1).max(2000),
    })
    .strict(),
  z
    .object({
      action: z.literal('log_untracked_focus'),
      id: OptionalUuid,
      durationMin: z.number().int().min(5).max(720),
      subject: z.string().trim().min(1).max(80).optional().default('Mac deep work'),
      notes: z.string().trim().max(500).nullable().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('trim_mits_to_slot_1'),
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
    };

    byStartedAt.set(normalized.started_at, normalized);
  }

  return Array.from(byStartedAt.values());
}
