import type { LoadType, TimeOfDay } from '@/types/os';

export function getClientTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  } catch {
    return 'America/New_York';
  }
}

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz || tz.length > 64) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function formatDateInTimeZone(date: Date | string, timeZone: string): string {
  const dt = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: isValidTimeZone(timeZone) ? timeZone : 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

export function getHourInTimeZone(date: Date | string, timeZone: string): number {
  const dt = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(dt.getTime())) return 12;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: isValidTimeZone(timeZone) ? timeZone : 'UTC',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const raw = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
    return raw === 24 ? 0 : raw;
  } catch {
    return dt.getUTCHours();
  }
}

export function getClientTodayDate(timeZone?: string | null): string {
  return formatDateInTimeZone(new Date(), timeZone || getClientTimeZone());
}

/** Milliseconds until the next local midnight (00:00:00) in the given IANA timezone. */
export function msUntilNextMidnight(timeZone?: string | null, now = new Date()): number {
  const tz = isValidTimeZone(timeZone) ? timeZone : getClientTimeZone();
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const rawHour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
    const second = Number(parts.find((part) => part.type === "second")?.value ?? "0");
    const elapsedSec = hour * 3600 + minute * 60 + second;
    const remainingSec = Math.max(5, 86_400 - elapsedSec);
    return remainingSec * 1000 - now.getMilliseconds() + 1500;
  } catch {
    return 60 * 60_000;
  }
}

/** Morning 05:00-11:59, Afternoon 12:00-16:59, Evening 17:00-19:59, Night 20:00-04:59 */
export function getTimeOfDayFromHour(hour: number): TimeOfDay {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 20) return 'evening';
  return 'night';
}

export function getTimeOfDayNow(timeZone?: string | null): TimeOfDay {
  return getTimeOfDayFromHour(getHourInTimeZone(new Date(), timeZone || getClientTimeZone()));
}

export function formatMinutes(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '—';
  const rounded = Math.round(min);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function formatLiters(ml: number | null | undefined): string {
  if (ml == null || !Number.isFinite(ml) || ml <= 0) return '0 L';
  const liters = ml / 1000;
  const rounded = Math.round(liters * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(rounded * 10 === Math.round(rounded * 10) ? 1 : 2)} L`;
}

export function formatBottleCount(ml: number, bottleSizeMl = 500): string {
  const safeBottle = bottleSizeMl > 0 ? bottleSizeMl : 500;
  const raw = Math.max(0, ml) / safeBottle;
  const snappedHalf = Math.round(raw * 2) / 2;
  const whole = Math.floor(snappedHalf);
  const hasHalf = snappedHalf - whole >= 0.49;
  if (whole === 0 && hasHalf) return '½';
  if (hasHalf) return `${whole}½`;
  return String(whole);
}

export function formatBottlesLabel(ml: number, goalBottles: number, bottleSizeMl = 500): string {
  const countStr = formatBottleCount(ml, bottleSizeMl);
  return `${countStr} / ${goalBottles} ${goalBottles === 1 ? 'bottle' : 'bottles'}`;
}

export function formatBottleAmount(ml: number, bottleSizeMl = 500): string {
  const safeBottle = bottleSizeMl > 0 ? bottleSizeMl : 500;
  const ratio = ml / safeBottle;
  if (Math.abs(ratio - 1) < 0.05) return '1 bottle';
  if (Math.abs(ratio - 0.5) < 0.05) return '½ bottle';
  if (ratio > 1 && Math.abs(ratio - Math.round(ratio)) < 0.05) {
    return `${Math.round(ratio)} bottles`;
  }
  return `${ml} ml`;
}

export function formatHeightFeetInches(inches: number | null | undefined): string {
  if (inches == null || !Number.isFinite(inches)) return '—';
  const rounded = Math.round(inches);
  const feet = Math.floor(rounded / 12);
  const rem = rounded % 12;
  return `${feet}' ${rem}"`;
}

export function formatDateShort(dayDate: string): string {
  const dt = new Date(`${dayDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dayDate;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatDateLong(dayDate: string): string {
  const dt = new Date(`${dayDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dayDate;
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatDateRelative(dayDate: string, todayDate: string): string {
  if (dayDate === todayDate) return 'Today';
  const diffMs = Date.parse(`${todayDate}T12:00:00Z`) - Date.parse(`${dayDate}T12:00:00Z`);
  const diffDays = Math.round(diffMs / 86_400_000);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays === -1) return 'Tomorrow';
  return formatDateShort(dayDate);
}

export function formatTimeShort(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: isValidTimeZone(timeZone) ? timeZone : undefined,
  })
    .format(dt)
    .replace(' AM', 'a')
    .replace(' PM', 'p');
}

export function formatTime24(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: isValidTimeZone(timeZone) ? timeZone : undefined,
  }).format(dt);
}

export function formatLastSyncedCompact(iso: string | null | undefined): string {
  if (!iso) return 'Not synced';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Not synced';
  const diffMin = Math.max(0, Math.round((Date.now() - dt.getTime()) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

export function formatLastSynced(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return 'Not synced yet';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Not synced yet';
  const compact = formatLastSyncedCompact(iso);
  const clock = formatTimeShort(iso, timeZone);
  return `${clock} · ${compact}`;
}

export function getRecoveryColorClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return 'text-on-surface-muted';
  if (score >= 67) return 'text-recovery-green';
  if (score >= 34) return 'text-recovery-amber';
  return 'text-recovery-red';
}

export function getRecoveryBgClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return 'bg-outline';
  if (score >= 67) return 'bg-recovery-green';
  if (score >= 34) return 'bg-recovery-amber';
  return 'bg-recovery-red';
}

export function getRecoveryStatusLabel(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return 'No score yet';
  if (score >= 67) return 'Green · Primed';
  if (score >= 34) return 'Amber · Steady';
  return 'Red · Recover';
}

export function getLoadTypeUnitLabel(loadType: LoadType): string {
  if (loadType === 'added') return '+ lb';
  if (loadType === 'per_hand') return 'lb / hand';
  if (loadType === 'total') return 'lb';
  return 'BW';
}

export function extractZoneMinutes(zoneDurations: unknown): {
  z1: number;
  z2: number;
  z3: number;
  z4: number;
  z5: number;
  total: number;
} {
  if (!zoneDurations || typeof zoneDurations !== 'object') {
    return { z1: 0, z2: 0, z3: 0, z4: 0, z5: 0, total: 0 };
  }
  const obj = zoneDurations as Record<string, unknown>;
  const toMin = (key: string) => {
    const val = Number(obj[key]);
    return Number.isFinite(val) && val > 0 ? Math.round(val / 60000) : 0;
  };
  const z1 = toMin('zone_one_milli') + toMin('zone_zero_milli');
  const z2 = toMin('zone_two_milli');
  const z3 = toMin('zone_three_milli');
  const z4 = toMin('zone_four_milli');
  const z5 = toMin('zone_five_milli');
  return { z1, z2, z3, z4, z5, total: z1 + z2 + z3 + z4 + z5 };
}

const INLINE_TAG_RE = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]{0,31})\b/g;

/** Extracts deduplicated lowercase inline #tags from quick bullets or journal notes. */
export function extractInlineTags(text: string | null | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(INLINE_TAG_RE)) {
    const raw = match[1];
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export type InlineTagSegment =
  | { kind: 'text'; value: string }
  | { kind: 'tag'; value: string; tag: string };

/** Splits a short note into plain text and inline #tag tokens for clean UI rendering. */
export function splitInlineTags(text: string): InlineTagSegment[] {
  const segments: InlineTagSegment[] = [];
  const pattern = /(^|\s)(#[a-zA-Z][a-zA-Z0-9_-]{0,31})\b/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const prefix = match[1] ?? '';
    const token = match[2] ?? '';
    const tagStart = match.index + prefix.length;
    if (tagStart > last) {
      segments.push({ kind: 'text', value: text.slice(last, tagStart) });
    }
    segments.push({ kind: 'tag', value: token, tag: token.slice(1).toLowerCase() });
    last = tagStart + token.length;
  }
  if (last < text.length) {
    segments.push({ kind: 'text', value: text.slice(last) });
  }
  return segments;
}
