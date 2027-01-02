import { getRecoveryZone } from '@/lib/gym/catalog';
import { getHourInTimeZone } from '@/lib/format';
import type {
  DesktopActivityBlock,
  DesktopActivityCategory,
  DesktopAppShare,
  DesktopDayHourlyRaw,
  DesktopDayRollup,
  DesktopProjectShare,
  DesktopHourlyFocusBucket,
  DesktopLateNightSleepCorrelation,
  DesktopPhysiology,
  DesktopRecoveryFocusCorrelation,
  DesktopTrendSummary,
  DesktopZoneFocusRow,
  InsightReadiness,
  OSRange,
  WhoopDailyMetric,
} from '@/types/os';

export const DESKTOP_CORRELATION_PROVISIONAL_N = 7;
export const DESKTOP_CORRELATION_READY_N = 14;

const EMPTY_TELEMETRY_SUMMARY =
  'Connect MalexOS Desktop in Settings to unlock Mac × WHOOP correlations';
const LATE_NIGHT_HIGH_MIN = 30;
const CONTEXT_SWITCH_MIN_ACTIVE_MIN = 5;
const TOP_APP_LIMIT = 5;
const SLEEP_WINDOW_MS = 2 * 60 * 60 * 1000;
const CATEGORIES: readonly DesktopActivityCategory[] = [
  'deep_work',
  'shallow',
  'comms',
  'call',
  'distraction',
  'idle',
  'private',
];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function shiftDayDate(dayDate: string, deltaDays: number): string {
  const ms = Date.parse(`${dayDate}T12:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function isCategory(value: string): value is DesktopActivityCategory {
  return (CATEGORIES as readonly string[]).includes(value);
}

function toNum(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function mean(values: number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((acc, value) => acc + value, 0);
  const factor = 10 ** decimals;
  return Math.round((total / values.length) * factor) / factor;
}

function minutesFromSeconds(seconds: number): number {
  return round1(seconds / 60);
}

function emptyZones(): DesktopZoneFocusRow[] {
  return [
    { zone: 'green', days: 0, avgDeepWorkMin: null, avgContextSwitchesPerHour: null },
    { zone: 'amber', days: 0, avgDeepWorkMin: null, avgContextSwitchesPerHour: null },
    { zone: 'red', days: 0, avgDeepWorkMin: null, avgContextSwitchesPerHour: null },
  ];
}

function emptyRecoveryFocus(summary: string): DesktopRecoveryFocusCorrelation {
  return { state: 'locked', zones: emptyZones(), summary };
}

function emptyLateNightSleep(summary: string): DesktopLateNightSleepCorrelation {
  return {
    state: 'locked',
    pairedDays: 0,
    pearsonLateNightVsNextHrv: null,
    pearsonLateNightVsNextDeepMin: null,
    highLateNightDays: 0,
    lowLateNightDays: 0,
    highAvgNextHrv: null,
    lowAvgNextHrv: null,
    highAvgNextDeepMin: null,
    lowAvgNextDeepMin: null,
    deltaNextHrv: null,
    deltaNextDeepMin: null,
    summary,
  };
}

function emptyPhysiology(): DesktopPhysiology {
  return {
    hasTelemetry: false,
    today: null,
    last7: [],
    last14: [],
    recoveryFocus: emptyRecoveryFocus(EMPTY_TELEMETRY_SUMMARY),
    lateNightSleep: emptyLateNightSleep(EMPTY_TELEMETRY_SUMMARY),
  };
}

function metricsByDate(metrics: WhoopDailyMetric[]): Map<string, WhoopDailyMetric> {
  const map = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    map.set(metric.day_date, metric);
  }
  return map;
}

function blocksByDay(blocks: DesktopActivityBlock[]): Map<string, DesktopActivityBlock[]> {
  const map = new Map<string, DesktopActivityBlock[]>();
  for (const block of blocks) {
    const list = map.get(block.day_date) ?? [];
    list.push(block);
    map.set(block.day_date, list);
  }
  return map;
}

function localHour(startedAt: string, timezone: string): number {
  return getHourInTimeZone(startedAt, timezone);
}

/**
 * Late-night screen minutes for exposure night `D`, unioned by block id:
 * 1. Non-idle blocks on `D` with local hour >= 22
 * 2. Non-idle blocks on `D + 1` with local hour < 5
 * 3. Non-idle blocks whose started_at falls in [sleep_start - 2h, sleep_start)
 *    for the WHOOP row of wake-day `D + 1`
 */
function lateNightMinutesForNight(
  nightDate: string,
  byDay: Map<string, DesktopActivityBlock[]>,
  allBlocks: DesktopActivityBlock[],
  metricByDate: Map<string, WhoopDailyMetric>,
  timezone: string,
): number {
  const nextDate = shiftDayDate(nightDate, 1);
  const seen = new Set<string>();
  let seconds = 0;

  const consider = (block: DesktopActivityBlock) => {
    if (block.category === 'idle') return;
    if (seen.has(block.id)) return;
    seen.add(block.id);
    seconds += block.duration_sec;
  };

  for (const block of byDay.get(nightDate) ?? []) {
    if (localHour(block.started_at, timezone) >= 22) consider(block);
  }
  for (const block of byDay.get(nextDate) ?? []) {
    if (localHour(block.started_at, timezone) < 5) consider(block);
  }

  const sleepStart = metricByDate.get(nextDate)?.sleep_start;
  const sleepStartMs = sleepStart ? Date.parse(sleepStart) : Number.NaN;
  if (Number.isFinite(sleepStartMs)) {
    const windowStart = sleepStartMs - SLEEP_WINDOW_MS;
    for (const block of allBlocks) {
      const startedMs = Date.parse(block.started_at);
      if (!Number.isFinite(startedMs)) continue;
      if (startedMs >= windowStart && startedMs < sleepStartMs) consider(block);
    }
  }

  return minutesFromSeconds(seconds);
}

function nightHasMacTelemetry(
  nightDate: string,
  byDay: Map<string, DesktopActivityBlock[]>,
  timezone: string,
): boolean {
  if ((byDay.get(nightDate) ?? []).length > 0) return true;
  const nextDate = shiftDayDate(nightDate, 1);
  return (byDay.get(nextDate) ?? []).some((block) => localHour(block.started_at, timezone) < 5);
}

function topAppsForDay(blocks: DesktopActivityBlock[]): DesktopDayRollup['topApps'] {
  const secondsByApp = new Map<string, number>();
  for (const block of blocks) {
    if (block.category === 'idle' || block.category === 'private') continue;
    const name = block.app_name.trim();
    if (!name) continue;
    secondsByApp.set(name, (secondsByApp.get(name) ?? 0) + block.duration_sec);
  }
  return Array.from(secondsByApp.entries())
    .map(([appName, seconds]) => ({ appName, minutes: minutesFromSeconds(seconds) }))
    .sort((a, b) => b.minutes - a.minutes || a.appName.localeCompare(b.appName))
    .slice(0, TOP_APP_LIMIT);
}

function topProjectsForDay(blocks: DesktopActivityBlock[]): DesktopProjectShare[] {
  const secondsByProject = new Map<string, number>();
  for (const block of blocks) {
    if (block.category === 'idle' || block.category === 'private') continue;
    const project = typeof block.project_label === 'string' ? block.project_label.trim() : '';
    if (!project) continue;
    secondsByProject.set(project, (secondsByProject.get(project) ?? 0) + block.duration_sec);
  }
  return Array.from(secondsByProject.entries())
    .map(([project, seconds]) => ({ project, minutes: minutesFromSeconds(seconds) }))
    .sort((a, b) => b.minutes - a.minutes || a.project.localeCompare(b.project))
    .slice(0, TOP_APP_LIMIT);
}

function rollupOneDay(
  dayDate: string,
  dayBlocks: DesktopActivityBlock[],
  lateNightScreenMin: number,
): DesktopDayRollup {
  const seconds: Record<DesktopActivityCategory, number> = {
    deep_work: 0,
    shallow: 0,
    comms: 0,
    call: 0,
    distraction: 0,
    idle: 0,
    private: 0,
  };
  let contextSwitches = 0;
  let microGlances = 0;
  let qualityWeightedSum = 0;
  let qualityWeightSec = 0;
  let creationSec = 0;
  let readingSec = 0;
  let passiveMediaSec = 0;

  for (const block of dayBlocks) {
    if (isCategory(block.category)) {
      seconds[block.category] += block.duration_sec;
    }
    contextSwitches += block.context_switches;
    microGlances += Math.max(0, block.micro_glances ?? 0);
    if (block.focus_quality != null && Number.isFinite(block.focus_quality)) {
      qualityWeightedSum += block.focus_quality * block.duration_sec;
      qualityWeightSec += block.duration_sec;
    }
    if (block.engagement_mode === 'active_creation') creationSec += block.duration_sec;
    else if (block.engagement_mode === 'active_reading') readingSec += block.duration_sec;
    else if (block.engagement_mode === 'passive_media') passiveMediaSec += block.duration_sec;
  }

  const deepWorkMin = minutesFromSeconds(seconds.deep_work);
  const shallowMin = minutesFromSeconds(seconds.shallow);
  const commsMin = minutesFromSeconds(seconds.comms);
  const callMin = minutesFromSeconds(seconds.call);
  const distractionMin = minutesFromSeconds(seconds.distraction);
  const idleMin = minutesFromSeconds(seconds.idle);
  const privateMin = minutesFromSeconds(seconds.private);
  const activeMin = round1(
    deepWorkMin + shallowMin + commsMin + callMin + distractionMin + privateMin,
  );
  const avgFocusQuality =
    qualityWeightSec > 0 ? Math.round(qualityWeightedSum / qualityWeightSec) : null;
  const topProjects = topProjectsForDay(dayBlocks);

  return {
    dayDate,
    deepWorkMin,
    shallowMin,
    commsMin,
    callMin,
    distractionMin,
    idleMin,
    privateMin,
    activeMin,
    contextSwitches,
    contextSwitchesPerHour:
      activeMin >= CONTEXT_SWITCH_MIN_ACTIVE_MIN
        ? round1(contextSwitches / (activeMin / 60))
        : null,
    lateNightScreenMin,
    topApps: topAppsForDay(dayBlocks),
    blockCount: dayBlocks.length,
    ...(microGlances > 0 ? { microGlances } : {}),
    ...(avgFocusQuality != null ? { avgFocusQuality } : {}),
    ...(creationSec > 0 ? { creationMin: minutesFromSeconds(creationSec) } : {}),
    ...(readingSec > 0 ? { readingMin: minutesFromSeconds(readingSec) } : {}),
    ...(passiveMediaSec > 0 ? { passiveMediaMin: minutesFromSeconds(passiveMediaSec) } : {}),
    ...(topProjects.length > 0 ? { topProjects } : {}),
  };
}

/**
 * Daily Mac rollups keyed by stored local `day_date`.
 * Dates with zero blocks are omitted — unsynced days are never invented as zeros.
 * Sorted ascending by `dayDate` (`a.dayDate.localeCompare(b.dayDate)`).
 * Callers should resolve today with an exact `r.dayDate === todayDate` match.
 */
export function rollupDesktopDays(
  blocks: DesktopActivityBlock[],
  metrics: WhoopDailyMetric[] = [],
  timezone = 'America/New_York',
): DesktopDayRollup[] {
  const byDay = blocksByDay(blocks);
  const metricByDate = metricsByDate(metrics);
  const rollups: DesktopDayRollup[] = [];

  for (const [dayDate, dayBlocks] of byDay) {
    if (dayBlocks.length === 0) continue;
    const lateNightScreenMin = lateNightMinutesForNight(
      dayDate,
      byDay,
      blocks,
      metricByDate,
      timezone,
    );
    rollups.push(rollupOneDay(dayDate, dayBlocks, lateNightScreenMin));
  }

  rollups.sort((a, b) => a.dayDate.localeCompare(b.dayDate));
  return rollups;
}

export interface DesktopRollupRpcRow {
  day_date: string;
  deep_work_sec: number | string | null;
  shallow_sec: number | string | null;
  comms_sec: number | string | null;
  call_sec: number | string | null;
  distraction_sec: number | string | null;
  idle_sec: number | string | null;
  private_sec: number | string | null;
  context_switches: number | string | null;
  micro_glances?: number | string | null;
  avg_focus_quality?: number | string | null;
  creation_sec?: number | string | null;
  reading_sec?: number | string | null;
  passive_media_sec?: number | string | null;
  block_count: number | string | null;
  late_night_sec: number | string | null;
  top_apps: unknown;
  top_projects?: unknown;
  hourly_buckets: unknown;
}

function parseTopAppsJson(raw: unknown): DesktopAppShare[] {
  if (!Array.isArray(raw)) return [];
  const items: DesktopAppShare[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const appName = typeof rec.appName === "string" ? rec.appName.trim() : "";
    const minutes = toNum(rec.minutes as number | string | null | undefined);
    if (!appName || minutes == null || minutes < 0) continue;
    items.push({ appName, minutes: round1(minutes) });
  }
  return items.slice(0, TOP_APP_LIMIT);
}

function parseTopProjectsJson(raw: unknown): DesktopProjectShare[] {
  if (!Array.isArray(raw)) return [];
  const items: DesktopProjectShare[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const project = typeof rec.project === 'string' ? rec.project.trim() : '';
    const minutes = toNum(rec.minutes as number | string | null | undefined);
    if (!project || minutes == null || minutes < 0) continue;
    items.push({ project, minutes: round1(minutes) });
  }
  return items.slice(0, TOP_APP_LIMIT);
}

function parseHourlyBucketsJson(raw: unknown): DesktopDayHourlyRaw[] {
  if (!Array.isArray(raw)) return [];
  const buckets: DesktopDayHourlyRaw[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const hour = toNum(rec.hour as number | string | null | undefined);
    const deepSec = toNum(rec.deepSec as number | string | null | undefined);
    const activeSec = toNum(rec.activeSec as number | string | null | undefined);
    if (hour == null || !Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    buckets.push({
      hour,
      deepSec: Math.max(0, Math.round(deepSec ?? 0)),
      activeSec: Math.max(0, Math.round(activeSec ?? 0)),
    });
  }
  buckets.sort((a, b) => a.hour - b.hour);
  return buckets;
}

/**
 * Converts server-side SQL rollup rows from `get_desktop_activity_daily_rollups`
 * into canonical `DesktopDayRollup` objects matching `rollupDesktopDays`.
 */
export function normalizeDesktopRollupRows(
  rows: readonly DesktopRollupRpcRow[],
): DesktopDayRollup[] {
  const rollups: DesktopDayRollup[] = [];
  for (const row of rows) {
    const blockCount = Math.max(0, Math.round(toNum(row.block_count) ?? 0));
    if (blockCount <= 0 || !row.day_date) continue;
    const deepWorkMin = minutesFromSeconds(Math.max(0, toNum(row.deep_work_sec) ?? 0));
    const shallowMin = minutesFromSeconds(Math.max(0, toNum(row.shallow_sec) ?? 0));
    const commsMin = minutesFromSeconds(Math.max(0, toNum(row.comms_sec) ?? 0));
    const callMin = minutesFromSeconds(Math.max(0, toNum(row.call_sec) ?? 0));
    const distractionMin = minutesFromSeconds(Math.max(0, toNum(row.distraction_sec) ?? 0));
    const idleMin = minutesFromSeconds(Math.max(0, toNum(row.idle_sec) ?? 0));
    const privateMin = minutesFromSeconds(Math.max(0, toNum(row.private_sec) ?? 0));
    const activeMin = round1(
      deepWorkMin + shallowMin + commsMin + callMin + distractionMin + privateMin,
    );
    const contextSwitches = Math.max(0, Math.round(toNum(row.context_switches) ?? 0));
    const microGlances = Math.max(0, Math.round(toNum(row.micro_glances) ?? 0));
    const rawFocusQuality = toNum(row.avg_focus_quality);
    const avgFocusQuality =
      rawFocusQuality != null ? Math.max(0, Math.min(100, Math.round(rawFocusQuality))) : null;
    const creationSec = Math.max(0, toNum(row.creation_sec) ?? 0);
    const readingSec = Math.max(0, toNum(row.reading_sec) ?? 0);
    const passiveMediaSec = Math.max(0, toNum(row.passive_media_sec) ?? 0);
    const topProjects = parseTopProjectsJson(row.top_projects);
    const lateNightScreenMin = minutesFromSeconds(Math.max(0, toNum(row.late_night_sec) ?? 0));

    rollups.push({
      dayDate: row.day_date,
      deepWorkMin,
      shallowMin,
      commsMin,
      callMin,
      distractionMin,
      idleMin,
      privateMin,
      activeMin,
      contextSwitches,
      contextSwitchesPerHour:
        activeMin >= CONTEXT_SWITCH_MIN_ACTIVE_MIN
          ? round1(contextSwitches / (activeMin / 60))
          : null,
      lateNightScreenMin,
      topApps: parseTopAppsJson(row.top_apps),
      blockCount,
      hourlyBuckets: parseHourlyBucketsJson(row.hourly_buckets),
      ...(microGlances > 0 ? { microGlances } : {}),
      ...(avgFocusQuality != null ? { avgFocusQuality } : {}),
      ...(creationSec > 0 ? { creationMin: minutesFromSeconds(creationSec) } : {}),
      ...(readingSec > 0 ? { readingMin: minutesFromSeconds(readingSec) } : {}),
      ...(passiveMediaSec > 0 ? { passiveMediaMin: minutesFromSeconds(passiveMediaSec) } : {}),
      ...(topProjects.length > 0 ? { topProjects } : {}),
    });
  }
  rollups.sort((a, b) => a.dayDate.localeCompare(b.dayDate));
  return rollups;
}


export function computePearsonR(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < DESKTOP_CORRELATION_PROVISIONAL_N) {
    return null;
  }

  const n = xs.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    const x = xs[i];
    const y = ys[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    sumX += x;
    sumY += y;
  }

  const meanX = sumX / n;
  const meanY = sumY / n;
  let numerator = 0;
  let denomX = 0;
  let denomY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    numerator += dx * dy;
    denomX += dx * dx;
    denomY += dy * dy;
  }

  if (denomX === 0 || denomY === 0) return null;
  return round2(numerator / Math.sqrt(denomX * denomY));
}

function inInclusiveWindow(dayDate: string, startDate: string, endDate: string): boolean {
  return dayDate >= startDate && dayDate <= endDate;
}

const PEAK_HOUR_MIN_DEEP_WORK_MIN = 15;

function computeHourlyDeepWork(
  blocks: DesktopActivityBlock[],
  rangeStart: string,
  todayDate: string,
  timezone: string,
): DesktopHourlyFocusBucket[] {
  const deepSec = Array.from({ length: 24 }, () => 0);
  const activeSec = Array.from({ length: 24 }, () => 0);

  for (const block of blocks) {
    if (!inInclusiveWindow(block.day_date, rangeStart, todayDate)) continue;
    const hour = localHour(block.started_at, timezone);
    if (hour < 0 || hour > 23) continue;
    if (block.category !== 'idle') {
      activeSec[hour] += block.duration_sec;
    }
    if (block.category === 'deep_work') {
      deepSec[hour] += block.duration_sec;
    }
  }

  return Array.from({ length: 24 }, (_, hour) => {
    const deepWorkMin = minutesFromSeconds(deepSec[hour] ?? 0);
    const activeMin = minutesFromSeconds(activeSec[hour] ?? 0);
    return {
      hour,
      deepWorkMin,
      activeMin,
      sharePct: activeMin > 0 ? Math.round((deepWorkMin / activeMin) * 100) : 0,
    };
  });
}

function computeHourlyDeepWorkFromDays(
  days: DesktopDayRollup[],
  rangeStart: string,
  todayDate: string,
): DesktopHourlyFocusBucket[] {
  const deepSec = Array.from({ length: 24 }, () => 0);
  const activeSec = Array.from({ length: 24 }, () => 0);

  for (const day of days) {
    if (!inInclusiveWindow(day.dayDate, rangeStart, todayDate)) continue;
    for (const bucket of day.hourlyBuckets ?? []) {
      if (bucket.hour < 0 || bucket.hour > 23) continue;
      deepSec[bucket.hour] += bucket.deepSec;
      activeSec[bucket.hour] += bucket.activeSec;
    }
  }

  return Array.from({ length: 24 }, (_, hour) => {
    const deepWorkMin = minutesFromSeconds(deepSec[hour] ?? 0);
    const activeMin = minutesFromSeconds(activeSec[hour] ?? 0);
    return {
      hour,
      deepWorkMin,
      activeMin,
      sharePct: activeMin > 0 ? Math.round((deepWorkMin / activeMin) * 100) : 0,
    };
  });
}


function peakHourFromBuckets(buckets: DesktopHourlyFocusBucket[]): number | null {
  let peakHour: number | null = null;
  let peakMin = 0;
  for (const bucket of buckets) {
    if (bucket.deepWorkMin < PEAK_HOUR_MIN_DEEP_WORK_MIN) continue;
    if (peakHour == null || bucket.deepWorkMin > peakMin) {
      peakHour = bucket.hour;
      peakMin = bucket.deepWorkMin;
    }
  }
  return peakHour;
}

function telemetryDaysInWindow(
  days: DesktopDayRollup[],
  startDate: string,
  endDate: string,
): DesktopDayRollup[] {
  return days.filter(
    (row) => row.blockCount > 0 && inInclusiveWindow(row.dayDate, startDate, endDate),
  );
}

function deltaOrNull(current: number | null, prior: number | null): number | null {
  if (current == null || prior == null) return null;
  return round1(current - prior);
}

function computeDesktopTrends(
  todayDate: string,
  allDays: DesktopDayRollup[],
  hourlyDeepWork: DesktopHourlyFocusBucket[],
): DesktopTrendSummary {
  const last7Start = shiftDayDate(todayDate, -6);
  const prior7Start = shiftDayDate(todayDate, -13);
  const prior7End = shiftDayDate(todayDate, -7);
  const last7 = telemetryDaysInWindow(allDays, last7Start, todayDate);
  const prior7 = telemetryDaysInWindow(allDays, prior7Start, prior7End);

  const deepWork7dAvgMin = mean(last7.map((day) => day.deepWorkMin), 1);
  const deepWorkPrior7dAvgMin = mean(prior7.map((day) => day.deepWorkMin), 1);
  const lateNight7dAvgMin = mean(last7.map((day) => day.lateNightScreenMin), 1);
  const lateNightPrior7dAvgMin = mean(prior7.map((day) => day.lateNightScreenMin), 1);

  let distractionMin = 0;
  let activeMin = 0;
  for (const day of last7) {
    distractionMin += day.distractionMin;
    activeMin += day.activeMin;
  }

  return {
    deepWork7dAvgMin,
    deepWorkPrior7dAvgMin,
    deepWorkDeltaMin: deltaOrNull(deepWork7dAvgMin, deepWorkPrior7dAvgMin),
    lateNight7dAvgMin,
    lateNightPrior7dAvgMin,
    lateNightDeltaMin: deltaOrNull(lateNight7dAvgMin, lateNightPrior7dAvgMin),
    distractionShare7dPct:
      activeMin === 0 ? null : Math.round((distractionMin / activeMin) * 100),
    peakHour: peakHourFromBuckets(hourlyDeepWork),
  };
}

function zoneCounts(zones: DesktopZoneFocusRow[]): { green: number; amber: number; red: number } {
  return {
    green: zones.find((row) => row.zone === 'green')?.days ?? 0,
    amber: zones.find((row) => row.zone === 'amber')?.days ?? 0,
    red: zones.find((row) => row.zone === 'red')?.days ?? 0,
  };
}

function computeRecoveryFocus(
  rangeRollups: DesktopDayRollup[],
  metricByDate: Map<string, WhoopDailyMetric>,
): DesktopRecoveryFocusCorrelation {
  const buckets: Record<'green' | 'amber' | 'red', DesktopDayRollup[]> = {
    green: [],
    amber: [],
    red: [],
  };

  for (const rollup of rangeRollups) {
    if (rollup.blockCount <= 0) continue;
    const recovery = toNum(metricByDate.get(rollup.dayDate)?.recovery_score);
    if (recovery == null) continue;
    const zone = getRecoveryZone(recovery);
    if (zone === 'unknown') continue;
    buckets[zone].push(rollup);
  }

  const zones: DesktopZoneFocusRow[] = (['green', 'amber', 'red'] as const).map((zone) => {
    const days = buckets[zone];
    const switchRates = days
      .map((day) => day.contextSwitchesPerHour)
      .filter((value): value is number => value != null);
    return {
      zone,
      days: days.length,
      avgDeepWorkMin: mean(days.map((day) => day.deepWorkMin), 1),
      avgContextSwitchesPerHour: mean(switchRates, 1),
    };
  });

  const readyZones = zones.filter((row) => row.days >= DESKTOP_CORRELATION_READY_N);
  const provisionalZones = zones.filter((row) => row.days >= DESKTOP_CORRELATION_PROVISIONAL_N);
  const state: InsightReadiness =
    readyZones.length >= 2 ? 'ready' : provisionalZones.length >= 2 ? 'provisional' : 'locked';
  const counts = zoneCounts(zones);

  let summary = `Need 7+ Mac days in at least two recovery zones (green ${counts.green} / amber ${counts.amber} / red ${counts.red}).`;
  if (state === 'ready') {
    const qualifying = readyZones.filter((row) => row.avgDeepWorkMin != null);
    if (qualifying.length >= 2) {
      const sorted = [...qualifying].sort(
        (a, b) => (b.avgDeepWorkMin ?? 0) - (a.avgDeepWorkMin ?? 0),
      );
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      summary = `Observed difference: ${best.zone} recovery days averaged ${best.avgDeepWorkMin} deep-work min (n=${best.days}) vs ${worst.avgDeepWorkMin} min on ${worst.zone} days (n=${worst.days}).`;
    } else {
      summary = `Observed difference: Mac deep work across recovery zones is ready to compare (green ${counts.green} / amber ${counts.amber} / red ${counts.red}).`;
    }
  } else if (state === 'provisional') {
    summary = `Early signal: Mac days ${counts.green} green / ${counts.amber} amber / ${counts.red} red. Need 14+ Mac days in at least two zones before comparing deep work.`;
  }

  return { state, zones, summary };
}

function computeLateNightSleep(
  todayDate: string,
  rangeStart: string,
  byDay: Map<string, DesktopActivityBlock[]>,
  allBlocks: DesktopActivityBlock[],
  metricByDate: Map<string, WhoopDailyMetric>,
  timezone: string,
): DesktopLateNightSleepCorrelation {
  const nightDates = new Set<string>();
  for (const dayDate of byDay.keys()) {
    nightDates.add(dayDate);
    nightDates.add(shiftDayDate(dayDate, -1));
  }

  const paired: Array<{ lateNightScreenMin: number; nextHrv: number; nextDeepMin: number }> = [];

  for (const nightDate of nightDates) {
    if (!inInclusiveWindow(nightDate, rangeStart, todayDate)) continue;
    if (!nightHasMacTelemetry(nightDate, byDay, timezone)) continue;
    const nextMetric = metricByDate.get(shiftDayDate(nightDate, 1));
    const nextHrv = toNum(nextMetric?.hrv_rmssd_milli);
    const nextDeepMin = toNum(nextMetric?.deep_min);
    if (nextHrv == null || nextDeepMin == null) continue;
    paired.push({
      lateNightScreenMin: lateNightMinutesForNight(
        nightDate,
        byDay,
        allBlocks,
        metricByDate,
        timezone,
      ),
      nextHrv,
      nextDeepMin,
    });
  }

  const high = paired.filter((row) => row.lateNightScreenMin >= LATE_NIGHT_HIGH_MIN);
  const low = paired.filter((row) => row.lateNightScreenMin < LATE_NIGHT_HIGH_MIN);
  const pairedDays = paired.length;
  const highLateNightDays = high.length;
  const lowLateNightDays = low.length;

  const pearsonReady = pairedDays >= DESKTOP_CORRELATION_PROVISIONAL_N;
  const pearsonLateNightVsNextHrv = pearsonReady
    ? computePearsonR(
        paired.map((row) => row.lateNightScreenMin),
        paired.map((row) => row.nextHrv),
      )
    : null;
  const pearsonLateNightVsNextDeepMin = pearsonReady
    ? computePearsonR(
        paired.map((row) => row.lateNightScreenMin),
        paired.map((row) => row.nextDeepMin),
      )
    : null;

  const highAvgNextHrv = mean(
    high.map((row) => row.nextHrv),
    1,
  );
  const lowAvgNextHrv = mean(
    low.map((row) => row.nextHrv),
    1,
  );
  const highAvgNextDeepMin = mean(
    high.map((row) => row.nextDeepMin),
    1,
  );
  const lowAvgNextDeepMin = mean(
    low.map((row) => row.nextDeepMin),
    1,
  );

  const state: InsightReadiness =
    pairedDays >= DESKTOP_CORRELATION_READY_N &&
    highLateNightDays >= DESKTOP_CORRELATION_READY_N &&
    lowLateNightDays >= DESKTOP_CORRELATION_READY_N
      ? 'ready'
      : pairedDays >= DESKTOP_CORRELATION_PROVISIONAL_N &&
          highLateNightDays >= DESKTOP_CORRELATION_PROVISIONAL_N &&
          lowLateNightDays >= DESKTOP_CORRELATION_PROVISIONAL_N
        ? 'provisional'
        : 'locked';

  const remainingHigh = Math.max(0, DESKTOP_CORRELATION_READY_N - highLateNightDays);
  const remainingLow = Math.max(0, DESKTOP_CORRELATION_READY_N - lowLateNightDays);

  let summary = `Need 7+ paired nights in both high (≥30 min late-night screen) and low (<30 min) groups (${highLateNightDays} high / ${lowLateNightDays} low; ${pairedDays} paired).`;
  if (state === 'ready' && highAvgNextHrv != null && lowAvgNextHrv != null) {
    summary = `Observed difference: Nights with ≥30 min late-night screen preceded ${highAvgNextHrv} ms HRV and ${highAvgNextDeepMin} min deep sleep (n=${highLateNightDays}) vs ${lowAvgNextHrv} ms HRV and ${lowAvgNextDeepMin} min deep sleep after <30 min nights (n=${lowLateNightDays}).`;
  } else if (state === 'provisional') {
    summary = `Early signal: ${pairedDays} paired nights (${highLateNightDays} high / ${lowLateNightDays} low late-night screen). Need ${remainingHigh} more high and ${remainingLow} more low nights to reach 14 before comparing next-day HRV and deep sleep.`;
  }

  return {
    state,
    pairedDays,
    pearsonLateNightVsNextHrv,
    pearsonLateNightVsNextDeepMin,
    highLateNightDays,
    lowLateNightDays,
    highAvgNextHrv,
    lowAvgNextHrv,
    highAvgNextDeepMin,
    lowAvgNextDeepMin,
    deltaNextHrv:
      highAvgNextHrv != null && lowAvgNextHrv != null ? round1(highAvgNextHrv - lowAvgNextHrv) : null,
    deltaNextDeepMin:
      highAvgNextDeepMin != null && lowAvgNextDeepMin != null
        ? round1(highAvgNextDeepMin - lowAvgNextDeepMin)
        : null,
    summary,
  };
}


function summarizeLateNightPairs(
  paired: Array<{ lateNightScreenMin: number; nextHrv: number; nextDeepMin: number }>,
): DesktopLateNightSleepCorrelation {
  const high = paired.filter((row) => row.lateNightScreenMin >= LATE_NIGHT_HIGH_MIN);
  const low = paired.filter((row) => row.lateNightScreenMin < LATE_NIGHT_HIGH_MIN);
  const pairedDays = paired.length;
  const highLateNightDays = high.length;
  const lowLateNightDays = low.length;

  const pearsonReady = pairedDays >= DESKTOP_CORRELATION_PROVISIONAL_N;
  const pearsonLateNightVsNextHrv = pearsonReady
    ? computePearsonR(
        paired.map((row) => row.lateNightScreenMin),
        paired.map((row) => row.nextHrv),
      )
    : null;
  const pearsonLateNightVsNextDeepMin = pearsonReady
    ? computePearsonR(
        paired.map((row) => row.lateNightScreenMin),
        paired.map((row) => row.nextDeepMin),
      )
    : null;

  const highAvgNextHrv = mean(
    high.map((row) => row.nextHrv),
    1,
  );
  const lowAvgNextHrv = mean(
    low.map((row) => row.nextHrv),
    1,
  );
  const highAvgNextDeepMin = mean(
    high.map((row) => row.nextDeepMin),
    1,
  );
  const lowAvgNextDeepMin = mean(
    low.map((row) => row.nextDeepMin),
    1,
  );

  const state: InsightReadiness =
    pairedDays >= DESKTOP_CORRELATION_READY_N &&
    highLateNightDays >= DESKTOP_CORRELATION_READY_N &&
    lowLateNightDays >= DESKTOP_CORRELATION_READY_N
      ? "ready"
      : pairedDays >= DESKTOP_CORRELATION_PROVISIONAL_N &&
          highLateNightDays >= DESKTOP_CORRELATION_PROVISIONAL_N &&
          lowLateNightDays >= DESKTOP_CORRELATION_PROVISIONAL_N
        ? "provisional"
        : "locked";

  const remainingHigh = Math.max(0, DESKTOP_CORRELATION_READY_N - highLateNightDays);
  const remainingLow = Math.max(0, DESKTOP_CORRELATION_READY_N - lowLateNightDays);

  let summary = `Need 7+ paired nights in both high (≥30 min late-night screen) and low (<30 min) groups (${highLateNightDays} high / ${lowLateNightDays} low; ${pairedDays} paired).`;
  if (state === "ready" && highAvgNextHrv != null && lowAvgNextHrv != null) {
    summary = `Observed difference: Nights with ≥30 min late-night screen preceded ${highAvgNextHrv} ms HRV and ${highAvgNextDeepMin} min deep sleep (n=${highLateNightDays}) vs ${lowAvgNextHrv} ms HRV and ${lowAvgNextDeepMin} min deep sleep after <30 min nights (n=${lowLateNightDays}).`;
  } else if (state === "provisional") {
    summary = `Early signal: ${pairedDays} paired nights (${highLateNightDays} high / ${lowLateNightDays} low late-night screen). Need ${remainingHigh} more high and ${remainingLow} more low nights to reach 14 before comparing next-day HRV and deep sleep.`;
  }

  return {
    state,
    pairedDays,
    pearsonLateNightVsNextHrv,
    pearsonLateNightVsNextDeepMin,
    highLateNightDays,
    lowLateNightDays,
    highAvgNextHrv,
    lowAvgNextHrv,
    highAvgNextDeepMin,
    lowAvgNextDeepMin,
    deltaNextHrv:
      highAvgNextHrv != null && lowAvgNextHrv != null ? round1(highAvgNextHrv - lowAvgNextHrv) : null,
    deltaNextDeepMin:
      highAvgNextDeepMin != null && lowAvgNextDeepMin != null
        ? round1(highAvgNextDeepMin - lowAvgNextDeepMin)
        : null,
    summary,
  };
}

function computeLateNightSleepFromDays(
  todayDate: string,
  rangeStart: string,
  days: DesktopDayRollup[],
  metricByDate: Map<string, WhoopDailyMetric>,
): DesktopLateNightSleepCorrelation {
  const paired: Array<{ lateNightScreenMin: number; nextHrv: number; nextDeepMin: number }> = [];
  for (const day of days) {
    if (day.blockCount <= 0) continue;
    if (!inInclusiveWindow(day.dayDate, rangeStart, todayDate)) continue;
    const nextMetric = metricByDate.get(shiftDayDate(day.dayDate, 1));
    const nextHrv = toNum(nextMetric?.hrv_rmssd_milli);
    const nextDeepMin = toNum(nextMetric?.deep_min);
    if (nextHrv == null || nextDeepMin == null) continue;
    paired.push({
      lateNightScreenMin: day.lateNightScreenMin,
      nextHrv,
      nextDeepMin,
    });
  }
  return summarizeLateNightPairs(paired);
}

export function computeDesktopPhysiology(input: {
  todayDate: string;
  timezone: string;
  range: OSRange;
  blocks: DesktopActivityBlock[];
  metrics: WhoopDailyMetric[];
  days?: DesktopDayRollup[];
}): DesktopPhysiology {
  const { todayDate, timezone, range, blocks, metrics, days } = input;
  const hasPrecomputedDays = Array.isArray(days) && days.length > 0;
  if (!hasPrecomputedDays && blocks.length === 0) return emptyPhysiology();

  const allDays = hasPrecomputedDays
    ? [...days].sort((a, b) => a.dayDate.localeCompare(b.dayDate))
    : rollupDesktopDays(blocks, metrics, timezone);
  const rangeStart = shiftDayDate(todayDate, -(range - 1));
  const last7Start = shiftDayDate(todayDate, -6);
  const last14Start = shiftDayDate(todayDate, -13);
  const rangeDays = allDays.filter((row) => inInclusiveWindow(row.dayDate, rangeStart, todayDate));
  const metricByDate = metricsByDate(metrics);
  const byDay = blocksByDay(blocks);
  const useDayHourly = hasPrecomputedDays && allDays.some((day) => day.hourlyBuckets !== undefined);
  const hourlyDeepWork = useDayHourly
    ? computeHourlyDeepWorkFromDays(allDays, rangeStart, todayDate)
    : computeHourlyDeepWork(blocks, rangeStart, todayDate, timezone);
  const trends = computeDesktopTrends(todayDate, allDays, hourlyDeepWork);
  const blocksCoverAllDays =
    blocks.length > 0 && allDays.every((day) => (byDay.get(day.dayDate)?.length ?? 0) > 0);
  const lateNightSleep =
    hasPrecomputedDays && !blocksCoverAllDays
      ? computeLateNightSleepFromDays(todayDate, rangeStart, allDays, metricByDate)
      : computeLateNightSleep(todayDate, rangeStart, byDay, blocks, metricByDate, timezone);

  return {
    hasTelemetry: true,
    today: allDays.find((row) => row.dayDate === todayDate) ?? null,
    last7: allDays.filter((row) => inInclusiveWindow(row.dayDate, last7Start, todayDate)),
    last14: allDays.filter((row) => inInclusiveWindow(row.dayDate, last14Start, todayDate)),
    recoveryFocus: computeRecoveryFocus(rangeDays, metricByDate),
    lateNightSleep,
    hourlyDeepWork,
    trends,
  };
}
