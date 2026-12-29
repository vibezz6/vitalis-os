import type { TimeOfDay } from '@/types/os';

export function getClientTodayDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function getTimeOfDayNow(): TimeOfDay {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  if (h < 20) return 'evening';
  return 'night';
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
  if (ml == null || !Number.isFinite(ml)) return '0.0L';
  return `${(ml / 1000).toFixed(1)}L`;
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
  return formatDateShort(dayDate);
}

export function formatTimeClock(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

export function formatTime24(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
}

export function formatLastSynced(iso: string | null | undefined): string {
  if (!iso) return 'Not synced yet';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Not synced yet';
  const diffMin = Math.max(0, Math.round((Date.now() - dt.getTime()) / 60_000));
  const clock = formatTimeClock(iso);
  if (diffMin < 1) return `Just now · ${clock}`;
  if (diffMin < 60) return `${clock} · ${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${clock} · ${diffHrs}h ago`;
  const dayLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(dt);
  return `${dayLabel}, ${clock}`;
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
  if (score == null || !Number.isFinite(score)) return 'Awaiting sync';
  if (score >= 67) return 'Green · Primed';
  if (score >= 34) return 'Amber · Steady';
  return 'Red · Recover';
}

export function getStrainTarget(recoveryScore: number | null | undefined): string {
  if (recoveryScore == null || !Number.isFinite(recoveryScore)) return 'Target —';
  if (recoveryScore >= 67) return 'Target 13.0–16.5';
  if (recoveryScore >= 34) return 'Target 9.5–13.0';
  return 'Target 4.0–8.5';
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
