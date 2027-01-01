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

function formatSwitchRate(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function workoutCopy(workout: DayTelemetryWorkout): string {
  const bits = [workout.label];
  if (workout.durationMin != null) bits.push(formatMinutes(workout.durationMin));
  if (workout.strain != null) bits.push(`strain ${workout.strain.toFixed(1)}`);
  return bits.join(' · ');
}

const ZONE_SEGMENTS: Array<{
  key: keyof Pick<RawHrZoneMinutes, 'z0' | 'z1' | 'z2' | 'z3' | 'z4' | 'z5'>;
  label: string;
  bar: string;
  text: string;
}> = [
  { key: 'z0', label: 'Z0', bar: 'bg-surface-container-highest', text: 'text-on-surface-variant' },
  { key: 'z1', label: 'Z1', bar: 'bg-outline', text: 'text-on-surface-variant' },
  { key: 'z2', label: 'Z2', bar: 'bg-water-cyan', text: 'text-water-cyan' },
  { key: 'z3', label: 'Z3', bar: 'bg-recovery-green', text: 'text-recovery-green' },
  { key: 'z4', label: 'Z4', bar: 'bg-recovery-amber', text: 'text-recovery-amber' },
  { key: 'z5', label: 'Z5', bar: 'bg-recovery-red', text: 'text-recovery-red' },
];

function Metric({
  label,
  tone = 'text-on-surface',
  children,
}: {
  label: string;
  tone?: string;
  children: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2">
      <dt className={LABEL}>{label}</dt>
      <dd className={`font-mono text-[16px] leading-5 tabular-nums ${tone}`}>{children}</dd>
    </div>
  );
}

function SleepNeedMiniBar({ parts }: { parts: SleepNeedParts }) {
  const segments = [
    { key: 'baseline', label: 'Base', minutes: Math.max(0, parts.baselineMin), className: 'bg-sleep-indigo' },
    { key: 'debt', label: 'Debt', minutes: Math.max(0, parts.debtMin), className: 'bg-sleep-indigo/70' },
    { key: 'strain', label: 'Strain', minutes: Math.max(0, parts.strainMin), className: 'bg-sleep-indigo/50' },
    ...(parts.napMin > 0
      ? [{ key: 'nap', label: 'Nap', minutes: parts.napMin, className: 'bg-sleep-indigo/30' }]
      : []),
  ].filter((segment) => segment.minutes > 0);

  return (
    <div className="flex flex-col gap-2">
      <p className={`${METRIC_SM} text-sleep-indigo`}>{sleepNeedPartsCopy(parts)}</p>
      {segments.length > 0 ? (
        <div
          role="img"
          aria-label={`Sleep need parts: ${segments
            .map((segment) => `${segment.label} ${formatMinutes(segment.minutes)}`)
            .join(', ')}`}
          className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-container"
        >
          {segments.map((segment) => (
            <span
              key={segment.key}
              className={`h-full ${segment.className}`}
              style={{ flexGrow: segment.minutes, flexBasis: 0 }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function awakeMinFromData(data: OSPayload, selectedDate: string): number | null {
  const archiveDay = data.dayArchive.find((day) => day.dayDate === selectedDate) ?? null;
  const historyMetric =
    data.allHistoryMetrics.find((metric) => metric.day_date === selectedDate) ?? null;
  const metric = archiveDay?.whoop ?? historyMetric;
  return toNum(metric?.awake_min);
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
  const awakeMin = awakeMinFromData(data, selectedDate);
  const whoop = model.whoop;
  const topApps =
    model.mac?.topApps
      .slice(0, 3)
      .map((app) => app.appName)
      .filter(Boolean)
      .join(', ') ?? '';

  return (
    <section
      id="charts-day-telemetry-drawer"
      aria-labelledby="charts-day-telemetry-heading"
      className="flex flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface px-4 py-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:px-6"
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

      {whoopHasScore(whoop) ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Metric
            label="Recovery"
            tone={whoop.recovery != null ? getRecoveryColorClass(whoop.recovery) : 'text-on-surface-muted'}
          >
            {whoop.recovery != null ? `${Math.round(whoop.recovery)}%` : '—'}
          </Metric>
          <Metric label="HRV">{whoop.hrv != null ? `${Math.round(whoop.hrv)} ms` : '—'}</Metric>
          <Metric label="RHR">{whoop.rhr != null ? `${Math.round(whoop.rhr)} bpm` : '—'}</Metric>
          <Metric label="Sleep" tone={whoop.sleepMin != null ? 'text-sleep-indigo' : 'text-on-surface-muted'}>
            {whoop.sleepMin != null ? formatMinutes(whoop.sleepMin) : '—'}
          </Metric>
          <Metric label="Strain">{whoop.strain != null ? whoop.strain.toFixed(1) : '—'}</Metric>
        </dl>
      ) : (
        <p className={`${METRIC_SM} text-on-surface-muted`}>No WHOOP score</p>
      )}

      {showSleepVitals || showSleepNeedParts ? (
        <div className="flex flex-col gap-3">
          <p className={LABEL}>Sleep architecture & vitals</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Deep" tone="text-sleep-indigo">
              {dashMinutes(whoop.deepMin)}
            </Metric>
            <Metric label="REM" tone="text-sleep-indigo">
              {dashMinutes(whoop.remMin)}
            </Metric>
            <Metric label="Light" tone="text-sleep-indigo">
              {dashMinutes(whoop.lightMin)}
            </Metric>
            <Metric label="Awake">{dashMinutes(awakeMin)}</Metric>
            <Metric label="Efficiency">{dashPercent(whoop.sleepEfficiency)}</Metric>
            <Metric label="Performance">{dashPercent(whoop.sleepPerformance)}</Metric>
            <Metric label="Debt">{dashMinutes(whoop.sleepDebtMin)}</Metric>
            <Metric label="Need">{dashMinutes(whoop.sleepNeedMin)}</Metric>
            <Metric label="Resp">
              {whoop.respiratoryRate != null ? `${whoop.respiratoryRate.toFixed(1)} rpm` : '—'}
            </Metric>
            <Metric label="SpO₂">{whoop.spo2 != null ? `${whoop.spo2.toFixed(1)}%` : '—'}</Metric>
            <Metric label="Skin">{whoop.skinTemp != null ? `${whoop.skinTemp.toFixed(1)}°C` : '—'}</Metric>
            {whoop.napTotalMin != null && whoop.napTotalMin > 0 ? (
              <Metric label="Nap">{formatMinutes(whoop.napTotalMin)}</Metric>
            ) : null}
          </dl>
          {model.sleepNeedParts ? <SleepNeedMiniBar parts={model.sleepNeedParts} /> : null}
        </div>
      ) : null}

      {showCardio ? (
        <div className="flex flex-col gap-3">
          <p className={LABEL}>Cardio & HR zones</p>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[13px] tabular-nums text-on-surface">
              {whoop.avgHr != null ? `Avg ${Math.round(whoop.avgHr)}` : 'Avg —'}
              {' · '}
              {whoop.maxHr != null ? `Max ${Math.round(whoop.maxHr)} bpm` : 'Max —'}
            </p>
            {whoop.maxHrPct != null ? (
              <span className="inline-flex min-h-6 items-center rounded-full border border-outline-subtle bg-surface px-2 font-mono text-[11px] tabular-nums text-on-surface">
                {whoop.maxHrPct}% max
              </span>
            ) : null}
            {whoop.stepCount != null ? (
              <span className={`${METRIC_SM} text-on-surface-variant`}>
                {Math.round(whoop.stepCount).toLocaleString()} steps
              </span>
            ) : null}
          </div>
          {whoop.dayZones ? (
            <>
              <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-container">
                {ZONE_SEGMENTS.filter((zone) => (whoop.dayZones?.[zone.key] ?? 0) > 0).map((zone) => (
                  <span
                    key={zone.key}
                    className={`h-full ${zone.bar}`}
                    style={{ flexGrow: whoop.dayZones?.[zone.key] ?? 0, flexBasis: 0 }}
                  />
                ))}
              </div>
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {ZONE_SEGMENTS.map((zone) => (
                  <li key={zone.key}>
                    <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums ${zone.text}`}>
                      <span className={`h-1.5 w-1.5 rounded-[2px] ${zone.bar}`} aria-hidden="true" />
                      {zone.label} {whoop.dayZones?.[zone.key] ?? 0}m
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <p className={LABEL}>Mac</p>
        {model.mac == null ? (
          <p className={`${METRIC_SM} text-on-surface-muted`}>No desktop telemetry</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Deep work">{formatMinutes(model.mac.deepWorkMin)}</Metric>
            <Metric label="Late-night">{formatMinutes(model.mac.lateNightScreenMin)}</Metric>
            <Metric label="Switches/hr">
              {model.mac.contextSwitchesPerHour != null
                ? formatSwitchRate(model.mac.contextSwitchesPerHour)
                : '—'}
            </Metric>
            <Metric label="Top apps">{topApps || '—'}</Metric>
          </dl>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <p className={LABEL}>Hydration</p>
          <p
            className={`${METRIC_SM} ${
              showWater && (model.hydrationMl ?? 0) > 0 ? 'text-water-cyan' : 'text-on-surface-muted'
            }`}
          >
            {model.hydrationMl == null
              ? '—'
              : formatBottlesLabel(model.hydrationMl, goalBottles, bottleSizeMl)}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <p className={LABEL}>Habits</p>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {model.habitsLogged == null || model.habitsCompleted == null
              ? '—'
              : `${model.habitsCompleted}/${model.habitsLogged}`}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <p className={LABEL}>Workouts</p>
        {model.workouts.length === 0 ? (
          <p className={`${METRIC_SM} text-on-surface-muted`}>None logged</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {model.workouts.map((workout) => (
              <li
                key={`${workout.source}-${workout.id}`}
                className="rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-1 font-mono text-[11px] tabular-nums text-on-surface-variant"
              >
                {workoutCopy(workout)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <p className={LABEL}>Journal</p>
        <p className="max-w-[65ch] font-body text-[13px] leading-5 text-pretty text-on-surface-variant">
          {model.journalPreview ?? 'No journal yet'}
        </p>
      </div>
    </section>
  );
}
