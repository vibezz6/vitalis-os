import { shiftDayDate } from '@/lib/analytics/insights';
import { formatTimeShort } from '@/lib/format';
import type { LockInAppBreakdownEntry } from '@/lib/lockin/presets';
import type {
  DesktopActivityBlock,
  DesktopActivityCategory,
  DesktopDayRollup,
  DesktopEngagementMode,
  DesktopProjectShare,
  StudySession,
} from '@/types/os';

export interface LockInStreakSummary {
  currentDays: number;
  activeToday: boolean;
  totalMinutes7d: number;
  sessionsToday: number;
}

export interface AttentionTimelineSegment {
  id: string;
  startedAt: string;
  endedAt: string;
  timeRangeLabel: string;
  category: DesktopActivityCategory;
  appName: string;
  domain: string | null;
  durationSec: number;
  durationMin: number;
  contextSwitches: number;
  engagementMode: DesktopEngagementMode | null;
  focusQuality: number | null;
  microGlances: number;
  projectLabel: string | null;
}

export interface AttentionTopApp {
  appName: string;
  domain: string | null;
  minutes: number;
  category: DesktopActivityCategory;
  sharePct: number;
}

export interface TodayAttentionSummary {
  hasData: boolean;
  deepWorkMin: number;
  shallowMin: number;
  commsCallMin: number;
  distractionMin: number;
  activeMin: number;
  deepWorkPct: number | null;
  contextSwitchesPerHour: number | null;
  longestDeepRunMin: number;
  unloggedDeepWorkMin: number;
  avgFocusQuality: number | null;
  microGlances: number;
  creationMin: number;
  readingMin: number;
  passiveMediaMin: number;
  topProjects: DesktopProjectShare[];
  segments: AttentionTimelineSegment[];
  topApps: AttentionTopApp[];
}

/**
 * Physiology-aligned daily deep-work target in minutes based on WHOOP recovery.
 * Green >= 67% -> 180m (3h), Amber 34-66% -> 120m (2h), Red < 34% -> 60m (1h).
 */
export function computeDailyLockInTargetMin(recoveryScore: number | null | undefined): number {
  if (recoveryScore == null || !Number.isFinite(recoveryScore)) return 120;
  if (recoveryScore >= 67) return 180;
  if (recoveryScore >= 34) return 120;
  return 60;
}

/**
 * Verified minutes for a single study/Lock-In session, preferring verified_sec when present.
 */
export function sessionVerifiedMinutes(session: StudySession): number {
  if (session.verified_sec != null && session.verified_sec > 0) {
    return Math.max(1, Math.round(session.verified_sec / 60));
  }
  return Math.max(0, Number(session.duration_min ?? 0));
}

/**
 * Honest focus purity percentage: verified active time / (verified + trimmed idle).
 * Returns null if no verified timing exists (never invents synthetic purity).
 */
export function computeSessionPurityPct(session: StudySession): number | null {
  const verified = session.verified_sec != null ? Number(session.verified_sec) : null;
  const trimmed = Math.max(0, Number(session.trimmed_idle_sec ?? 0));
  if (verified == null || !Number.isFinite(verified) || verified <= 0) {
    return null;
  }
  const total = verified + trimmed;
  if (total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((verified / total) * 100)));
}

/**
 * Parses persisted `study_sessions.app_breakdown` JSON cleanly.
 */
export function parseAppBreakdown(raw: unknown): LockInAppBreakdownEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: LockInAppBreakdownEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const app = typeof rec.app === 'string' ? rec.app.trim() : '';
    const sec = typeof rec.sec === 'number' && Number.isFinite(rec.sec) ? Math.round(rec.sec) : 0;
    if (!app || sec <= 0) continue;
    const domain =
      typeof rec.domain === 'string' && rec.domain.trim().length > 0 ? rec.domain.trim() : null;
    entries.push({ app: app.slice(0, 64), domain, sec });
  }
  return entries.sort((a, b) => b.sec - a.sec).slice(0, 8);
}

export function formatAppBreakdownChip(entry: LockInAppBreakdownEntry): string {
  const mins = Math.max(1, Math.round(entry.sec / 60));
  const label = entry.domain ? entry.domain : entry.app;
  return `${label} ${mins}m`;
}

/**
 * Consecutive day streak with >= 1 verified/logged Lock-In or study session.
 * If today has no session yet but yesterday does, the active streak count reflects
 * consecutive days through yesterday with `activeToday: false`.
 */
export function computeLockInStreak(
  studySessions: StudySession[],
  todayDate: string,
): LockInStreakSummary {
  const minutesByDay = new Map<string, number>();
  let sessionsToday = 0;
  for (const s of studySessions) {
    if (!s.day_date || s.day_date > todayDate) continue;
    const mins = sessionVerifiedMinutes(s);
    if (mins <= 0) continue;
    minutesByDay.set(s.day_date, (minutesByDay.get(s.day_date) ?? 0) + mins);
    if (s.day_date === todayDate) sessionsToday += 1;
  }

  const activeToday = (minutesByDay.get(todayDate) ?? 0) > 0;
  let cursor = activeToday ? todayDate : shiftDayDate(todayDate, -1);
  let currentDays = 0;
  while ((minutesByDay.get(cursor) ?? 0) > 0 && currentDays < 365) {
    currentDays += 1;
    cursor = shiftDayDate(cursor, -1);
  }

  const sevenDayFloor = shiftDayDate(todayDate, -6);
  let totalMinutes7d = 0;
  for (const [day, mins] of minutesByDay) {
    if (day >= sevenDayFloor && day <= todayDate) {
      totalMinutes7d += mins;
    }
  }

  return {
    currentDays,
    activeToday,
    totalMinutes7d,
    sessionsToday,
  };
}

const VALID_CATEGORIES = new Set<DesktopActivityCategory>([
  'deep_work',
  'shallow',
  'comms',
  'call',
  'distraction',
  'idle',
  'private',
]);

function normalizeDesktopCategory(raw: string): DesktopActivityCategory {
  return VALID_CATEGORIES.has(raw as DesktopActivityCategory)
    ? (raw as DesktopActivityCategory)
    : 'shallow';
}

function formatShortClock(iso: string, timezone: string): string {
  const formatted = formatTimeShort(iso, timezone);
  if (formatted === '—') return '';
  return formatted.replace(/\s*AM$/i, 'a').replace(/\s*PM$/i, 'p');
}

/**
 * Builds today's live Mac attention summary directly from real 5-minute activity blocks.
 */
export function buildTodayAttentionSummary(params: {
  blocks: DesktopActivityBlock[];
  todayRollup: DesktopDayRollup | null;
  loggedStudyMinToday: number;
  todayDate: string;
  timezone: string;
}): TodayAttentionSummary {
  const { blocks, todayRollup, loggedStudyMinToday, todayDate, timezone } = params;
  const todayBlocks = blocks
    .filter((b) => b.day_date === todayDate && b.duration_sec > 0)
    .slice()
    .sort((a, b) => a.started_at.localeCompare(b.started_at));

  if (todayBlocks.length === 0 && !todayRollup) {
    return {
      hasData: false,
      deepWorkMin: 0,
      shallowMin: 0,
      commsCallMin: 0,
      distractionMin: 0,
      activeMin: 0,
      deepWorkPct: null,
      contextSwitchesPerHour: null,
      longestDeepRunMin: 0,
      unloggedDeepWorkMin: 0,
      avgFocusQuality: null,
      microGlances: 0,
      creationMin: 0,
      readingMin: 0,
      passiveMediaMin: 0,
      topProjects: [],
      segments: [],
      topApps: [],
    };
  }

  const VALID_ENGAGEMENT = new Set<DesktopEngagementMode>([
    'active_creation',
    'active_reading',
    'passive_media',
    'active_call',
    'true_afk',
    'locked',
  ]);
  const segments: AttentionTimelineSegment[] = todayBlocks.map((b) => {
    const startLabel = formatShortClock(b.started_at, timezone);
    const endLabel = formatShortClock(b.ended_at, timezone);
    const timeRangeLabel = startLabel && endLabel ? `${startLabel}–${endLabel}` : startLabel || '';
    const isPrivate = b.category === 'private';
    const rawMode = typeof b.engagement_mode === 'string' ? b.engagement_mode : null;
    const engagementMode =
      rawMode && VALID_ENGAGEMENT.has(rawMode as DesktopEngagementMode)
        ? (rawMode as DesktopEngagementMode)
        : null;
    return {
      id: b.id,
      startedAt: b.started_at,
      endedAt: b.ended_at,
      timeRangeLabel,
      category: normalizeDesktopCategory(b.category),
      appName: isPrivate ? 'Private' : b.app_name,
      domain: isPrivate ? null : b.domain,
      durationSec: b.duration_sec,
      durationMin: Math.max(1, Math.round(b.duration_sec / 60)),
      contextSwitches: b.context_switches,
      engagementMode,
      focusQuality: isPrivate || b.focus_quality == null ? null : b.focus_quality,
      microGlances: Math.max(0, b.micro_glances ?? 0),
      projectLabel: isPrivate ? null : (b.project_label ?? null),
    };
  });

  // Compute longest contiguous deep_work stretch (allowing <= 90s gap between adjacent 5m buckets)
  let longestDeepSec = 0;
  let currentDeepSec = 0;
  let prevDeepEndMs: number | null = null;
  for (const b of todayBlocks) {
    if (b.category === 'deep_work') {
      const startMs = Date.parse(b.started_at);
      const endMs = Date.parse(b.ended_at);
      const contiguous =
        prevDeepEndMs != null &&
        Number.isFinite(startMs) &&
        startMs - prevDeepEndMs <= 90_000;
      currentDeepSec = contiguous ? currentDeepSec + b.duration_sec : b.duration_sec;
      if (currentDeepSec > longestDeepSec) longestDeepSec = currentDeepSec;
      prevDeepEndMs = Number.isFinite(endMs) ? endMs : null;
    } else {
      currentDeepSec = 0;
      prevDeepEndMs = null;
    }
  }

  // Build top apps with dominant category
  const appAgg = new Map<
    string,
    { sec: number; domain: string | null; catSec: Map<DesktopActivityCategory, number> }
  >();
  let nonIdleSec = 0;
  for (const b of todayBlocks) {
    if (b.category === 'idle' || b.category === 'private') continue;
    const name = b.app_name.trim();
    if (!name) continue;
    nonIdleSec += b.duration_sec;
    const rec = appAgg.get(name) ?? {
      sec: 0,
      domain: b.domain ?? null,
      catSec: new Map<DesktopActivityCategory, number>(),
    };
    rec.sec += b.duration_sec;
    if (!rec.domain && b.domain) rec.domain = b.domain;
    const cat = normalizeDesktopCategory(b.category);
    rec.catSec.set(cat, (rec.catSec.get(cat) ?? 0) + b.duration_sec);
    appAgg.set(name, rec);
  }

  const topApps: AttentionTopApp[] = Array.from(appAgg.entries())
    .map(([appName, info]) => {
      let dominantCategory: DesktopActivityCategory = 'shallow';
      let maxCatSec = -1;
      for (const [cat, s] of info.catSec) {
        if (s > maxCatSec) {
          maxCatSec = s;
          dominantCategory = cat;
        }
      }
      return {
        appName,
        domain: info.domain,
        minutes: Math.max(1, Math.round(info.sec / 60)),
        category: dominantCategory,
        sharePct: nonIdleSec > 0 ? Math.round((info.sec / nonIdleSec) * 100) : 0,
      };
    })
    .sort((a, b) => b.minutes - a.minutes || a.appName.localeCompare(b.appName))
    .slice(0, 5);

  const deepWorkMin = Math.round(todayRollup?.deepWorkMin ?? 0);
  const shallowMin = Math.round(todayRollup?.shallowMin ?? 0);
  const commsCallMin = Math.round((todayRollup?.commsMin ?? 0) + (todayRollup?.callMin ?? 0));
  const distractionMin = Math.round(todayRollup?.distractionMin ?? 0);
  const activeMin = Math.round(todayRollup?.activeMin ?? 0);
  const deepWorkPct = activeMin >= 5 ? Math.min(100, Math.round((deepWorkMin / activeMin) * 100)) : null;
  const unloggedDeepWorkMin = Math.max(0, deepWorkMin - Math.max(0, Math.round(loggedStudyMinToday)));

  // Precision engagement aggregates (prefer server rollup v2, fall back to today's raw blocks).
  let blockQualitySum = 0;
  let blockQualitySec = 0;
  let blockGlances = 0;
  let blockCreationSec = 0;
  let blockReadingSec = 0;
  let blockPassiveSec = 0;
  const projectSecMap = new Map<string, number>();

  for (const b of todayBlocks) {
    blockGlances += Math.max(0, b.micro_glances ?? 0);
    if (b.focus_quality != null && Number.isFinite(b.focus_quality)) {
      blockQualitySum += b.focus_quality * b.duration_sec;
      blockQualitySec += b.duration_sec;
    }
    if (b.engagement_mode === 'active_creation') blockCreationSec += b.duration_sec;
    else if (b.engagement_mode === 'active_reading') blockReadingSec += b.duration_sec;
    else if (b.engagement_mode === 'passive_media') blockPassiveSec += b.duration_sec;
    if (b.category !== 'idle' && b.category !== 'private' && b.project_label) {
      const label = b.project_label.trim();
      if (label) projectSecMap.set(label, (projectSecMap.get(label) ?? 0) + b.duration_sec);
    }
  }

  const avgFocusQuality =
    todayRollup?.avgFocusQuality != null
      ? todayRollup.avgFocusQuality
      : blockQualitySec > 0
        ? Math.round(blockQualitySum / blockQualitySec)
        : null;
  const microGlances = Math.max(todayRollup?.microGlances ?? 0, blockGlances);
  const creationMin = Math.round(todayRollup?.creationMin ?? blockCreationSec / 60);
  const readingMin = Math.round(todayRollup?.readingMin ?? blockReadingSec / 60);
  const passiveMediaMin = Math.round(todayRollup?.passiveMediaMin ?? blockPassiveSec / 60);
  const topProjects: DesktopProjectShare[] =
    todayRollup?.topProjects && todayRollup.topProjects.length > 0
      ? todayRollup.topProjects
      : Array.from(projectSecMap.entries())
          .map(([project, sec]) => ({ project, minutes: Math.max(1, Math.round(sec / 60)) }))
          .sort((a, b) => b.minutes - a.minutes || a.project.localeCompare(b.project))
          .slice(0, 5);

  return {
    hasData: todayBlocks.length > 0 || activeMin > 0,
    deepWorkMin,
    shallowMin,
    commsCallMin,
    distractionMin,
    activeMin,
    deepWorkPct,
    contextSwitchesPerHour: todayRollup?.contextSwitchesPerHour ?? null,
    longestDeepRunMin: Math.round(longestDeepSec / 60),
    unloggedDeepWorkMin,
    avgFocusQuality,
    microGlances,
    creationMin,
    readingMin,
    passiveMediaMin,
    topProjects,
    segments,
    topApps,
  };
}

export interface WeeklyRhythmDay {
  dayDate: string;
  weekdayShort: string;
  isToday: boolean;
  verifiedMin: number;
  targetMin: number;
  macDeepWorkMin: number;
  pctOfTarget: number;
  hitTarget: boolean;
}

export interface WeeklyFocusRhythm {
  days: WeeklyRhythmDay[];
  totalVerifiedMin7d: number;
  prev7dVerifiedMin: number;
  deltaMin: number | null;
  daysHitTarget: number;
  bestDayMin: number;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function weekdayLabelForDayDate(dayDate: string): string {
  const ms = Date.parse(`${dayDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return dayDate.slice(5);
  return WEEKDAY_SHORT[new Date(ms).getUTCDay()] ?? dayDate.slice(5);
}

/**
 * Computes the last 7 days of verified Lock-In momentum paired against each day's
 * WHOOP-calibrated target and real Mac deep-work minutes, plus prior-7d velocity delta.
 */
export function buildWeeklyFocusRhythm(params: {
  studySessions: StudySession[];
  metrics: Array<{ day_date: string; recovery_score: number | string | null }>;
  desktopDays: DesktopDayRollup[];
  todayDate: string;
}): WeeklyFocusRhythm {
  const { studySessions, metrics, desktopDays, todayDate } = params;
  const verifiedByDay = new Map<string, number>();
  for (const s of studySessions) {
    if (!s.day_date || s.day_date > todayDate) continue;
    const mins = sessionVerifiedMinutes(s);
    if (mins <= 0) continue;
    verifiedByDay.set(s.day_date, (verifiedByDay.get(s.day_date) ?? 0) + mins);
  }

  const recoveryByDay = new Map<string, number | null>();
  for (const m of metrics) {
    const score = m.recovery_score != null ? Number(m.recovery_score) : null;
    recoveryByDay.set(m.day_date, score != null && Number.isFinite(score) ? score : null);
  }

  const macDeepByDay = new Map<string, number>();
  for (const d of desktopDays) {
    macDeepByDay.set(d.dayDate, Math.round(d.deepWorkMin));
  }

  const days: WeeklyRhythmDay[] = [];
  let totalVerifiedMin7d = 0;
  let daysHitTarget = 0;
  let bestDayMin = 0;

  for (let offset = -6; offset <= 0; offset += 1) {
    const dayDate = shiftDayDate(todayDate, offset);
    const verifiedMin = verifiedByDay.get(dayDate) ?? 0;
    const targetMin = computeDailyLockInTargetMin(recoveryByDay.get(dayDate) ?? null);
    const macDeepWorkMin = macDeepByDay.get(dayDate) ?? 0;
    const pctOfTarget = targetMin > 0 ? Math.min(100, Math.round((verifiedMin / targetMin) * 100)) : 0;
    const hitTarget = verifiedMin >= targetMin && targetMin > 0;

    totalVerifiedMin7d += verifiedMin;
    if (hitTarget) daysHitTarget += 1;
    if (verifiedMin > bestDayMin) bestDayMin = verifiedMin;

    days.push({
      dayDate,
      weekdayShort: weekdayLabelForDayDate(dayDate),
      isToday: offset === 0,
      verifiedMin,
      targetMin,
      macDeepWorkMin,
      pctOfTarget,
      hitTarget,
    });
  }

  let prev7dVerifiedMin = 0;
  for (let offset = -13; offset <= -7; offset += 1) {
    const dayDate = shiftDayDate(todayDate, offset);
    prev7dVerifiedMin += verifiedByDay.get(dayDate) ?? 0;
  }

  return {
    days,
    totalVerifiedMin7d,
    prev7dVerifiedMin,
    deltaMin: prev7dVerifiedMin > 0 ? totalVerifiedMin7d - prev7dVerifiedMin : null,
    daysHitTarget,
    bestDayMin,
  };
}
