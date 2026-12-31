'use client';

import Link from 'next/link';
import { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getWorkoutLocalDayDate } from '@/lib/analytics/insights';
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

export interface DayTelemetryWhoop {
  recovery: number | null;
  hrv: number | null;
  rhr: number | null;
  sleepMin: number | null;
  strain: number | null;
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

function whoopFromMetric(metric: WhoopDailyMetric | null | undefined): DayTelemetryWhoop {
  return {
    recovery: toNum(metric?.recovery_score),
    hrv: toNum(metric?.hrv_rmssd_milli),
    rhr: toNum(metric?.resting_heart_rate),
    sleepMin: toNum(metric?.sleep_duration_min),
    strain: toNum(metric?.strain),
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
    whoop: whoopFromMetric(whoopMetric),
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
        <Link href={`/journal?date=${selectedDate}`} className={`${TEXT_LINK} min-h-11`}>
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
