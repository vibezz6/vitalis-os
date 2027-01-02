import crypto from 'node:crypto';
import { parseActiveFocus, shiftDayDate } from '@/lib/analytics/insights';
import {
  countOccupiedMitSlots,
  persistDesktopTimeZoneIfEmpty,
  resolveDesktopTimeZone,
} from '@/lib/desktop/status';
import { formatDateInTimeZone } from '@/lib/format';
import type { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import type { Json } from '@/types/database';
import type { ActiveFocusSession } from '@/types/os';

export type QuickActionSupabase = NonNullable<
  Extract<Awaited<ReturnType<typeof getDesktopOrSessionOwner>>, { user: { id: string } }>['supabase']
>;

export interface QuickActionProfileContext {
  timezone: string;
  todayDate: string;
  yesterdayDate: string;
  bottleSizeMl: number;
  activeFocus: ActiveFocusSession | null;
}

export interface QuickActionContext {
  supabase: QuickActionSupabase;
  userId: string;
  deviceId: string | null;
  profile: QuickActionProfileContext;
  idempotencyKey: string | null;
}

export type QuickActionOutcome =
  | { ok: true; result: unknown; deduplicated?: boolean }
  | {
      ok: false;
      status: number;
      body: Record<string, unknown>;
      metricOutcome?: string;
    };

export function okResult(result: unknown, deduplicated = false): QuickActionOutcome {
  return deduplicated ? { ok: true, result, deduplicated: true } : { ok: true, result };
}

export function errorResult(
  status: number,
  body: Record<string, unknown>,
  metricOutcome?: string,
): QuickActionOutcome {
  return { ok: false, status, body, metricOutcome };
}

const MAX_IDEMPOTENCY_KEY_LEN = 128;

export function readIdempotencyKeyHeader(request: Request): string | null {
  const raw = request.headers.get('idempotency-key');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_IDEMPOTENCY_KEY_LEN) return null;
  return trimmed;
}

export function resolveIdempotencyKey(
  bodyKey: string | undefined,
  headerKey: string | null,
): string | null {
  const candidate = bodyKey?.trim() || headerKey?.trim() || '';
  if (!candidate || candidate.length > MAX_IDEMPOTENCY_KEY_LEN) return null;
  return candidate;
}

/**
 * Deterministically maps `(userId, scope, idempotencyKey)` to an RFC 4122 UUID
 * so retries across serverless instances / Mac Wi-Fi drops hit the same Postgres PK
 * or bullet ID and never create duplicate records.
 */
export function deriveIdempotencyUuid(
  userId: string,
  scope: string,
  idempotencyKey: string,
): string {
  const hash = crypto
    .createHash('sha256')
    .update(`malexos:idempotency:v1:${userId}:${scope}:${idempotencyKey}`)
    .digest();
  const bytes = Uint8Array.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function resolveMutationId(input: {
  explicitId?: string;
  idempotencyKey: string | null;
  userId: string;
  scope: string;
}): string | undefined {
  if (input.explicitId) return input.explicitId;
  if (!input.idempotencyKey) return undefined;
  return deriveIdempotencyUuid(input.userId, input.scope, input.idempotencyKey);
}

export async function loadProfileContext(
  supabase: QuickActionSupabase,
  userId: string,
  fallbackTimeZone?: string | null,
): Promise<QuickActionProfileContext> {
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('timezone, water_bottle_ml, active_focus')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) {
    throw new Error(`Profile lookup failed: ${profileError.message}`);
  }
  await persistDesktopTimeZoneIfEmpty(supabase, userId, profile?.timezone, fallbackTimeZone);
  const timezone = resolveDesktopTimeZone(profile?.timezone, fallbackTimeZone);
  const todayDate = formatDateInTimeZone(new Date(), timezone);
  return {
    timezone,
    todayDate,
    yesterdayDate: shiftDayDate(todayDate, -1),
    bottleSizeMl: profile?.water_bottle_ml || 500,
    activeFocus: parseActiveFocus(profile?.active_focus ?? null),
  };
}

export async function persistFocus(
  supabase: QuickActionSupabase,
  userId: string,
  activeFocus: ActiveFocusSession | null,
): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({
      active_focus: activeFocus as unknown as Json,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);
  if (error) throw new Error(error.message);
}

export interface OpenTodayTask {
  id: string;
  title: string;
  status: string;
  is_priority: boolean | null;
  scheduled_date: string | null;
  priority_slot: number | null;
}

export function normalizeMitDrafts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const drafts: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const title = item.trim();
    if (!title) continue;
    drafts.push(title.slice(0, 160));
    if (drafts.length >= 3) break;
  }
  return drafts;
}

export function nextOpenMitSlot(occupied: Set<number>): 1 | 2 | 3 | null {
  if (!occupied.has(1)) return 1;
  if (!occupied.has(2)) return 2;
  if (!occupied.has(3)) return 3;
  return null;
}

export function summarizeOpenTodayTasks(todayTasks: OpenTodayTask[], todayDate: string) {
  const openTitles = new Set(
    todayTasks.map((task) => task.title.trim().toLowerCase()).filter(Boolean),
  );
  const occupiedMits = todayTasks.filter(
    (task) => task.is_priority === true && (task.status === 'todo' || task.status === 'done'),
  );
  const occupiedSlots = new Set(
    occupiedMits
      .map((task) => task.priority_slot)
      .filter((slot): slot is number => slot != null),
  );
  return {
    openTitles,
    occupiedSlots,
    openMitCount: countOccupiedMitSlots(todayTasks, todayDate),
  };
}

export function compareMitOrder(
  a: { priority_slot: number | null; created_at: string },
  b: { priority_slot: number | null; created_at: string },
): number {
  const slotA = a.priority_slot;
  const slotB = b.priority_slot;
  if (slotA == null && slotB == null) return a.created_at.localeCompare(b.created_at);
  if (slotA == null) return 1;
  if (slotB == null) return -1;
  if (slotA !== slotB) return slotA - slotB;
  return a.created_at.localeCompare(b.created_at);
}
