'use client';

import Link from 'next/link';
import { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getWorkoutLocalDayDate } from '@/lib/analytics/insights';
import {
  computeHrPctOfMax,
  computeTotalSleepNeedMin,
  extractRawZoneMinutes,
  extractSleepNeedParts,
  type RawHrZoneMinutes,
  type SleepNeedParts,
} from '@/lib/analytics/physiology';
import {
  formatBottlesLabel,
  formatDateLong,
  formatMinutes,
  getRecoveryColorClass,
} from '@/lib/format';
import type {
  DailyEntry,
  DesktopDayRollup,
  OSPayload,
  WhoopDailyMetric,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const METRIC_SM = 'font-mono text-[12px] leading-4 tabular-nums';
const TEXT_LINK =
  'inline-flex items-center whitespace-nowrap rounded-lg font-body text-[13px] text-on-surface transition-opacity duration-100 hover:opacity-75';
const JOURNAL_PREVIEW_CHARS = 140;
const WORKOUT_PERCENT_RECORDED_MIN = 90;

export interface DayTelemetryWhoop {
  recovery: number | null;
  hrv: number | null;
  rhr: number | null;
  sleepMin: number | null;
  strain: number | null;
  sleepNeedMin: number | null;
  sleepDebtMin: number | null;
  sleepPerformance: number | null;
  sleepEfficiency: number | null;
  deepMin: number | null;
  remMin: number | null;
  lightMin: number | null;
  respiratoryRate: number | null;
  spo2: number | null;
  skinTemp: number | null;
  napTotalMin: number | null;
  stepCount: number | null;
  avgHr: number | null;
  maxHr: number | null;
  maxHrPct: number | null;
  dayZones: RawHrZoneMinutes | null;
}

export interface DayTelemetryWorkout {
  id: string;
  source: 'whoop' | 'gym';
  label: string;
  durationMin: number | null;
  strain: number | null;
}

export interface DayTelemetryModel {
  selectedDate: string;
  whoop: DayTelemetryWhoop;
  sleepNeedParts: SleepNeedParts | null;
  mac: DesktopDayRollup | null;
  hydrationMl: number | null;
  goalMl: number;
  workouts: DayTelemetryWorkout[];
  habitsCompleted: number | null;
  habitsLogged: number | null;
  journalPreview: string | null;
}

function toNum(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function emptyWhoop(): DayTelemetryWhoop {
  return {
    recovery: null,
    hrv: null,
    rhr: null,
    sleepMin: null,
    strain: null,
    sleepNeedMin: null,
    sleepDebtMin: null,
    sleepPerformance: null,
    sleepEfficiency: null,
    deepMin: null,
    remMin: null,
    lightMin: null,
    respiratoryRate: null,
    spo2: null,
    skinTemp: null,
    napTotalMin: null,
    stepCount: null,
    avgHr: null,
    maxHr: null,
    maxHrPct: null,
    dayZones: null,
  };
}

function workoutPassesQualityFilter(workout: Pick<WhoopWorkout, 'percent_recorded'>): boolean {
  if (workout.percent_recorded == null) return true;
  const pct = Number(workout.percent_recorded);
  return Number.isFinite(pct) && pct >= WORKOUT_PERCENT_RECORDED_MIN;
}

function sumDayZones(workouts: WhoopWorkout[]): RawHrZoneMinutes | null {
  let found = false;
  const acc: RawHrZoneMinutes = { z0: 0, z1: 0, z2: 0, z3: 0, z4: 0, z5: 0, total: 0 };
  for (const workout of workouts) {
    if (!workoutPassesQualityFilter(workout)) continue;
    const zones = extractRawZoneMinutes(workout.zone_durations);
    if (!zones) continue;
    found = true;
    acc.z0 += zones.z0;
    acc.z1 += zones.z1;
    acc.z2 += zones.z2;
    acc.z3 += zones.z3;
    acc.z4 += zones.z4;
    acc.z5 += zones.z5;
    acc.total += zones.total;
  }
  return found ? acc : null;
}

function whoopFromMetric(
  metric: WhoopDailyMetric | null | undefined,
  profileMaxHr: number | string | null | undefined,
  dayZones: RawHrZoneMinutes | null,
): DayTelemetryWhoop {
  if (!metric) {
    return { ...emptyWhoop(), dayZones };
  }
  const maxHr = toNum(metric.max_hr);
  return {
    recovery: toNum(metric.recovery_score),
    hrv: toNum(metric.hrv_rmssd_milli),
    rhr: toNum(metric.resting_heart_rate),
    sleepMin: toNum(metric.sleep_duration_min),
    strain: toNum(metric.strain),
    sleepNeedMin: computeTotalSleepNeedMin(metric),
    sleepDebtMin: toNum(metric.sleep_debt_min),
    sleepPerformance: toNum(metric.sleep_performance),
    sleepEfficiency: toNum(metric.sleep_efficiency),
    deepMin: toNum(metric.deep_min),
    remMin: toNum(metric.rem_min),
    lightMin: toNum(metric.light_min),
    respiratoryRate: toNum(metric.respiratory_rate),
    spo2: toNum(metric.spo2_percentage),
    skinTemp: toNum(metric.skin_temp_celsius),
    napTotalMin: toNum(metric.nap_total_min),
    stepCount: toNum(metric.step_count),
    avgHr: toNum(metric.avg_hr),
    maxHr,
    maxHrPct: computeHrPctOfMax(maxHr, profileMaxHr),
    dayZones,
  };
}

function collapsePreview(text: string): string | null {
  const collapsed = text.replace(/\r\n/g, '\n').replace(/\n+/g, ' ').replace(/[ \t]+/g, ' ').trim();
  if (!collapsed) return null;
  return collapsed.slice(0, JOURNAL_PREVIEW_CHARS);
}

function latestQuickNoteText(entry: DailyEntry): string | null {
  const notes = [...entry.quick_notes].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  for (const note of notes) {
    const preview = collapsePreview(note.text);
    if (preview) return preview;
  }
  return null;
}

function journalPreviewFromEntry(entry: DailyEntry | null | undefined): string | null {
  if (!entry) return null;
  const markdown = collapsePreview(entry.journal_markdown);
  if (markdown) return markdown;
  return latestQuickNoteText(entry);
}

function whoopWorkoutRow(workout: WhoopWorkout): DayTelemetryWorkout {
  return {
    id: workout.id,
    source: 'whoop',
    label: workout.sport_name?.trim() || 'WHOOP workout',
    durationMin: toNum(workout.duration_min),
    strain: toNum(workout.strain),
  };
}

function gymWorkoutRow(session: WorkoutSession & { sets: WorkoutSet[] }): DayTelemetryWorkout {
  return {
    id: session.id,
    source: 'gym',
    label: session.title.trim() || 'Gym session',
    durationMin: toNum(session.duration_min),
    strain: null,
  };
}

function isHabitLogExempt(exemptReason: string | null): boolean {
  return exemptReason === 'travel' || exemptReason === 'planned_rest';
}

export function buildDayTelemetryModel(data: OSPayload, selectedDate: string): DayTelemetryModel {
  const archiveDay = data.dayArchive.find((day) => day.dayDate === selectedDate) ?? null;
  const historyMetric =
    data.allHistoryMetrics.find((metric) => metric.day_date === selectedDate) ?? null;
  const whoopMetric = archiveDay?.whoop ?? historyMetric;
  const mac =
    data.desktopActivity?.days.find((day) => day.dayDate === selectedDate) ?? null;
  const entry =
    archiveDay?.entry ?? data.dailyEntries.find((item) => item.day_date === selectedDate) ?? null;

  let hydrationMl: number | null = null;
  if (archiveDay) {
    hydrationMl = archiveDay.hydrationMl;
  } else if (Object.prototype.hasOwnProperty.call(data.hydration.byDay, selectedDate)) {
    hydrationMl = data.hydration.byDay[selectedDate] ?? 0;
  }

  const whoopWorkouts = archiveDay
    ? archiveDay.whoopWorkouts
    : data.whoopWorkouts.filter((workout) => getWorkoutLocalDayDate(workout) === selectedDate);
  const gymSessions = archiveDay
    ? archiveDay.workoutSessions
    : data.workoutSessions.filter(
        (session) => session.day_date === selectedDate && session.deleted_at == null,
      );

  let habitsCompleted: number | null = null;
  let habitsLogged: number | null = null;
  if (archiveDay) {
    habitsCompleted = archiveDay.habitCompletedCount;
    habitsLogged = archiveDay.habitLoggedCount;
  } else {
    const logs = data.habitLogs.filter(
      (log) => log.day_date === selectedDate && !isHabitLogExempt(log.exempt_reason),
    );
    if (logs.length > 0) {
      habitsLogged = logs.length;
      habitsCompleted = logs.filter((log) => log.completed === true).length;
    }
  }

  return {
    selectedDate,
    whoop: whoopFromMetric(whoopMetric, data.profile.max_hr, sumDayZones(whoopWorkouts)),
    sleepNeedParts: extractSleepNeedParts(whoopMetric),
    mac,
    hydrationMl,
    goalMl: data.hydration.goalMl,
    workouts: [...whoopWorkouts.map(whoopWorkoutRow), ...gymSessions.map(gymWorkoutRow)],
    habitsCompleted,
    habitsLogged,
    journalPreview: journalPreviewFromEntry(entry),
  };
}

function whoopHasScore(whoop: DayTelemetryWhoop): boolean {
  return (
    whoop.recovery != null ||
    whoop.hrv != null ||
    whoop.rhr != null ||
    whoop.sleepMin != null ||
    whoop.strain != null
  );
}

function whoopHasSleepVitals(whoop: DayTelemetryWhoop): boolean {
  return (
    whoop.sleepNeedMin != null ||
    whoop.sleepDebtMin != null ||
    whoop.sleepPerformance != null ||
    whoop.sleepEfficiency != null ||
    whoop.deepMin != null ||
    whoop.remMin != null ||
    whoop.lightMin != null ||
    whoop.respiratoryRate != null ||
    whoop.spo2 != null ||
    whoop.skinTemp != null ||
    (whoop.napTotalMin != null && whoop.napTotalMin > 0)
  );
}

function whoopHasCardio(whoop: DayTelemetryWhoop): boolean {
  return (
    whoop.avgHr != null ||
    whoop.maxHr != null ||
    whoop.stepCount != null ||
    whoop.dayZones != null
  );
}

function dashMinutes(value: number | null): string {
  return value != null ? formatMinutes(value) : '—';
}

function signedNeedMinutes(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return '0m';
  return `${rounded > 0 ? '+' : '−'}${formatMinutes(Math.abs(rounded))}`;
}

function sleepNeedPartsCopy(parts: SleepNeedParts): string {
  const bits = [
    `Base ${formatMinutes(parts.baselineMin)}`,
    `Debt ${signedNeedMinutes(parts.debtMin)}`,
    `Strain ${signedNeedMinutes(parts.strainMin)}`,
  ];
  if (Math.round(parts.napMin) !== 0) {
    bits.push(`Nap ${signedNeedMinutes(parts.napMin)}`);
  }
  const line = bits.join(' + ');
  return parts.metNeedPct != null ? `${line} · Met ${Math.round(parts.metNeedPct)}%` : line;
}

function dashPercent(value: number | null): string {
  return value != null ? `${Math.round(value)}%` : '—';
}

function sleepVitalsCopy(whoop: DayTelemetryWhoop): string {
  const parts = [
    `Deep ${dashMinutes(whoop.deepMin)}`,
    `REM ${dashMinutes(whoop.remMin)}`,
    `Eff ${dashPercent(whoop.sleepEfficiency)}`,
    `Perf ${dashPercent(whoop.sleepPerformance)}`,
    `Debt ${dashMinutes(whoop.sleepDebtMin)}`,
    `Need ${dashMinutes(whoop.sleepNeedMin)}`,
  ];
  if (whoop.napTotalMin != null && whoop.napTotalMin > 0) {
    parts.push(`Nap ${formatMinutes(whoop.napTotalMin)}`);
  }
  parts.push(
    `Resp ${whoop.respiratoryRate != null ? `${whoop.respiratoryRate.toFixed(1)} rpm` : '—'}`,
    `SpO₂ ${whoop.spo2 != null ? `${whoop.spo2.toFixed(1)}%` : '—'}`,
    `Skin ${whoop.skinTemp != null ? `${whoop.skinTemp.toFixed(1)}°C` : '—'}`,
  );
  return parts.join(' · ');
}

function cardioCopy(whoop: DayTelemetryWhoop): string {
  const hrParts = [
    whoop.avgHr != null ? `Avg ${Math.round(whoop.avgHr)}` : null,
    whoop.maxHr != null ? `Max ${Math.round(whoop.maxHr)}` : null,
  ].filter((part): part is string => part != null);
  const parts: string[] = [];
  if (hrParts.length > 0) {
    parts.push(
      `${hrParts.join(' · ')} bpm${whoop.maxHrPct != null ? ` (${whoop.maxHrPct}% max)` : ''}`,
    );
  } else if (whoop.maxHrPct != null) {
    parts.push(`${whoop.maxHrPct}% max`);
  }
  if (whoop.stepCount != null) {
    parts.push(`${Math.round(whoop.stepCount).toLocaleString()} steps`);
  }
  if (whoop.dayZones) {
    parts.push(
      `Z0 ${whoop.dayZones.z0}m`,
      `Z1 ${whoop.dayZones.z1}m`,
      `Z2 ${whoop.dayZones.z2}m`,
      `Z3 ${whoop.dayZones.z3}m`,
      `Z4 ${whoop.dayZones.z4}m`,
      `Z5 ${whoop.dayZones.z5}m`,
    );
  }
  return parts.join(' · ');
}

function formatSwitchRate(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function macRowCopy(mac: DesktopDayRollup | null): string {
  if (mac == null) return 'Mac · No desktop telemetry';
  const apps = mac.topApps
    .slice(0, 3)
    .map((app) => app.appName)
    .filter(Boolean)
    .join(', ');
  const parts = [
    `Deep work ${formatMinutes(mac.deepWorkMin)}`,
    `Late-night ${formatMinutes(mac.lateNightScreenMin)}`,
  ];
  if (mac.contextSwitchesPerHour != null) {
    parts.push(`${formatSwitchRate(mac.contextSwitchesPerHour)} switches/hr`);
  }
  if (apps) parts.push(apps);
  return parts.join(' · ');
}

function workoutCopy(workout: DayTelemetryWorkout): string {
  const bits = [workout.label];
  if (workout.durationMin != null) bits.push(formatMinutes(workout.durationMin));
  if (workout.strain != null) bits.push(`strain ${workout.strain.toFixed(1)}`);
  return bits.join(' · ');
}

export function DayTelemetryDrawer({
  data,
  selectedDate,
  syncedDates,
  onSelect,
}: {
  data: OSPayload;
  selectedDate: string;
  syncedDates: string[];
  onSelect: (date: string) => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const model = useMemo(() => buildDayTelemetryModel(data, selectedDate), [data, selectedDate]);
  const prevDate = [...syncedDates].reverse().find((date) => date < selectedDate) ?? null;
  const nextDate = syncedDates.find((date) => date > selectedDate) ?? null;
  const stepClass =
    `inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-outline-subtle text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:cursor-not-allowed disabled:opacity-35 ${FOCUS}`;
  const { bottleSizeMl, goalBottles } = data.hydration;
  const showWater = model.hydrationMl != null && (model.hydrationMl > 0 || selectedDate === data.todayDate);
  const showSleepVitals = whoopHasSleepVitals(model.whoop);
  const showSleepNeedParts = model.sleepNeedParts != null;
  const showCardio = whoopHasCardio(model.whoop);

  return (
    <section
      id="charts-day-telemetry-drawer"
      aria-labelledby="charts-day-telemetry-heading"
      className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface px-4 py-4 sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => prevDate && onSelect(prevDate)}
            disabled={!prevDate}
            aria-label="Previous synced day"
            className={stepClass}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <h2
            id="charts-day-telemetry-heading"
            ref={headingRef}
            tabIndex={-1}
            className={`min-w-0 text-center font-body text-[14px] font-medium text-on-surface outline-none sm:min-w-[8.5rem] ${FOCUS}`}
          >
            <time dateTime={selectedDate}>{formatDateLong(selectedDate)}</time>
          </h2>
          <button
            type="button"
            onClick={() => nextDate && onSelect(nextDate)}
            disabled={!nextDate}
            aria-label="Next synced day"
            className={stepClass}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <Link href={`/journal?date=${selectedDate}`} className={`${TEXT_LINK} min-h-11 ${FOCUS}`}>
          Open in Journal →
        </Link>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>WHOOP</dt>
          <dd className={`${METRIC_SM} flex flex-wrap items-baseline gap-x-3 gap-y-1 text-on-surface`}>
            {whoopHasScore(model.whoop) ? (
              <>
                {model.whoop.recovery != null ? (
                  <span className={getRecoveryColorClass(model.whoop.recovery)}>
                    Rec {Math.round(model.whoop.recovery)}%
                  </span>
                ) : null}
                {model.whoop.hrv != null ? <span>HRV {Math.round(model.whoop.hrv)} ms</span> : null}
                {model.whoop.rhr != null ? (
                  <span className="text-on-surface-variant">RHR {Math.round(model.whoop.rhr)} bpm</span>
                ) : null}
                {model.whoop.sleepMin != null ? (
                  <span className="text-sleep-indigo">Sleep {formatMinutes(model.whoop.sleepMin)}</span>
                ) : null}
                {model.whoop.strain != null ? (
                  <span className="text-on-surface-variant">Strain {model.whoop.strain.toFixed(1)}</span>
                ) : null}
              </>
            ) : (
              <span className="text-on-surface-muted">No WHOOP score</span>
            )}
          </dd>
        </div>

        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Mac</dt>
          <dd className={`${METRIC_SM} text-on-surface-variant`}>{macRowCopy(model.mac)}</dd>
        </div>

        {showSleepVitals || showSleepNeedParts ? (
          <div className="flex flex-col gap-1 sm:col-span-2">
            <dt className={LABEL}>Sleep & vitals</dt>
            {showSleepVitals ? (
              <dd className={`${METRIC_SM} text-on-surface-variant`}>{sleepVitalsCopy(model.whoop)}</dd>
            ) : null}
            {model.sleepNeedParts != null ? (
              <dd className={`${METRIC_SM} text-sleep-indigo`}>{sleepNeedPartsCopy(model.sleepNeedParts)}</dd>
            ) : null}
          </div>
        ) : null}

        {showCardio ? (
          <div className="flex flex-col gap-1 sm:col-span-2">
            <dt className={LABEL}>Cardio & zones</dt>
            <dd className={`${METRIC_SM} text-on-surface-variant`}>{cardioCopy(model.whoop)}</dd>
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Hydration</dt>
          <dd
            className={`${METRIC_SM} ${
              showWater && (model.hydrationMl ?? 0) > 0 ? 'text-water-cyan' : 'text-on-surface-muted'
            }`}
          >
            {model.hydrationMl == null
              ? '—'
              : formatBottlesLabel(model.hydrationMl, goalBottles, bottleSizeMl)}
          </dd>
        </div>

        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Habits</dt>
          <dd className={`${METRIC_SM} text-on-surface-variant`}>
            {model.habitsLogged == null || model.habitsCompleted == null
              ? '—'
              : `${model.habitsCompleted}/${model.habitsLogged}`}
          </dd>
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <dt className={LABEL}>Workouts</dt>
          <dd className={`${METRIC_SM} text-on-surface-variant`}>
            {model.workouts.length === 0
              ? 'None logged'
              : model.workouts.map((workout) => workoutCopy(workout)).join(' · ')}
          </dd>
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <dt className={LABEL}>Journal</dt>
          <dd className="font-body text-[13px] leading-5 text-on-surface-variant">
            {model.journalPreview ?? 'No journal yet'}
          </dd>
        </div>
      </dl>
    </section>
  );
}
