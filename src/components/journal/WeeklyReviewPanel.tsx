'use client';

import { useId, useMemo, useState } from 'react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import {
  compileWeeklyReviewMetrics,
  getWorkoutLocalDayDate,
  isoWeekStartMonday,
  isSubstantiveWhoopDay,
  shiftDayDate,
} from '@/lib/analytics/insights';
import {
  appendWeeklyDigestToNotes,
  compileWeeklyDigest,
  formatWeeklyDigestMarkdown,
  type WeeklyDigest,
} from '@/lib/analytics/weekly-digest';
import {
  formatDateInTimeZone,
  formatDateShort,
  formatMinutes,
  formatTimeShort,
  getRecoveryColorClass,
} from '@/lib/format';
import type {
  Decision,
  Goal,
  GoalMilestone,
  OSPayload,
  WeeklyReview,
  WeeklyReviewMetrics,
} from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const METRIC = 'font-mono text-[18px] leading-6 tabular-nums text-on-surface';
const DETAIL = 'font-mono text-[11px] leading-4 tabular-nums text-on-surface-muted';
const INPUT =
  `min-h-11 w-full max-w-[65ch] rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const TEXTAREA =
  `min-h-[5.5rem] w-full max-w-[65ch] resize-y rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] leading-[1.65] text-pretty text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const QUIET_BUTTON =
  `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-40 ${FOCUS_CLASS}`;
const PILL =
  'rounded-full bg-surface-container-high px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-variant';
const TOGGLE_WRAP =
  'inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5';

type ReviewScope = 'week' | 'month' | 'quarter';

interface RangeRollup {
  avgRecovery: number | null;
  avgSleepMin: number | null;
  avgStrain: number | null;
  totalWaterBottles: number;
  workoutsCount: number;
  tasksCompleted: number;
  mitCompleted: number;
  mitPlanned: number;
  focusMinutes: number;
}

function weekdayUtc(dayDate: string): number {
  return new Date(`${dayDate}T12:00:00Z`).getUTCDay();
}

/** Sunday → current week; Monday → previous week; otherwise null. */
export function ritualWeekStart(todayDate: string): string | null {
  const currentWeekStart = isoWeekStartMonday(todayDate);
  const dow = weekdayUtc(todayDate);
  if (dow === 0) return currentWeekStart;
  if (dow === 1) return shiftDayDate(currentWeekStart, -7);
  return null;
}

export function defaultReviewWeekStart(todayDate: string, reviews: WeeklyReview[]): string {
  const currentWeekStart = isoWeekStartMonday(todayDate);
  const ritualWeek = ritualWeekStart(todayDate);
  if (ritualWeek && !reviews.some((review) => review.week_start_date === ritualWeek)) {
    return ritualWeek;
  }
  return currentWeekStart;
}

function toNum(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function mean(values: number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const avg = values.reduce((acc, value) => acc + value, 0) / values.length;
  const factor = 10 ** decimals;
  return Math.round(avg * factor) / factor;
}

function inRange(dayDate: string | null | undefined, start: string, end: string): boolean {
  return Boolean(dayDate && dayDate >= start && dayDate <= end);
}

function monthKeyFromDay(dayDate: string): string {
  return dayDate.slice(0, 7);
}

function lastDayOfMonth(yyyyMm: string): string {
  const year = Number(yyyyMm.slice(0, 4));
  const month = Number(yyyyMm.slice(5, 7));
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function shiftMonth(yyyyMm: string, delta: number): string {
  const year = Number(yyyyMm.slice(0, 4));
  const month = Number(yyyyMm.slice(5, 7));
  return new Date(Date.UTC(year, month - 1 + delta, 1)).toISOString().slice(0, 7);
}

function formatMonthLabel(yyyyMm: string): string {
  const dt = new Date(`${yyyyMm}-01T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return yyyyMm;
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function quarterFromDay(dayDate: string): { year: number; quarter: number } {
  const month = Number(dayDate.slice(5, 7));
  return { year: Number(dayDate.slice(0, 4)), quarter: Math.ceil(month / 3) };
}

function quarterKey(year: number, quarter: number): string {
  return `${year}-Q${quarter}`;
}

function parseQuarterKey(key: string): { year: number; quarter: number } {
  const match = /^(\d{4})-Q([1-4])$/.exec(key);
  if (!match) return quarterFromDay(key);
  return { year: Number(match[1]), quarter: Number(match[2]) };
}

function quarterBounds(year: number, quarter: number): { start: string; end: string } {
  const startMonth = (quarter - 1) * 3 + 1;
  const start = `${year}-${String(startMonth).padStart(2, '0')}-01`;
  const endMonth = startMonth + 2;
  return { start, end: lastDayOfMonth(`${year}-${String(endMonth).padStart(2, '0')}`) };
}

function shiftQuarter(key: string, delta: number): string {
  const { year, quarter } = parseQuarterKey(key);
  const index = year * 4 + (quarter - 1) + delta;
  const nextYear = Math.floor(index / 4);
  const nextQuarter = (index % 4) + 1;
  return quarterKey(nextYear, nextQuarter);
}

function formatQuarterLabel(key: string): string {
  const { year, quarter } = parseQuarterKey(key);
  return `Q${quarter} ${year}`;
}

function eachDayInclusive(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    days.push(cursor);
    cursor = shiftDayDate(cursor, 1);
    if (days.length > 400) break;
  }
  return days;
}

function countRangeWorkouts(data: OSPayload, start: string, end: string): number {
  const unified: Array<{ dayDate: string; startMs: number }> = [];
  for (const workout of data.whoopWorkouts) {
    const dayDate = getWorkoutLocalDayDate(workout);
    if (!inRange(dayDate, start, end)) continue;
    unified.push({ dayDate, startMs: Date.parse(workout.start_time) || 0 });
  }
  for (const session of data.workoutSessions) {
    if (!inRange(session.day_date, start, end)) continue;
    const startMs = Date.parse(session.started_at) || 0;
    const overlapsWhoop = unified.some(
      (row) => row.dayDate === session.day_date && Math.abs(row.startMs - startMs) <= 90 * 60_000,
    );
    if (overlapsWhoop) continue;
    unified.push({ dayDate: session.day_date, startMs });
  }
  return unified.length;
}

function compileRangeRollup(data: OSPayload, start: string, end: string): RangeRollup {
  const cappedEnd = end < data.todayDate ? end : data.todayDate;
  const rangeEnd = cappedEnd < start ? start : cappedEnd;
  const metrics = data.allHistoryMetrics.filter(
    (metric) => inRange(metric.day_date, start, rangeEnd) && isSubstantiveWhoopDay(metric),
  );
  const recoveryVals = metrics
    .map((metric) => toNum(metric.recovery_score))
    .filter((value): value is number => value != null);
  const sleepVals = metrics
    .map((metric) => toNum(metric.sleep_duration_min))
    .filter((value): value is number => value != null);
  const strainVals = metrics
    .filter((metric) => {
      const strain = toNum(metric.strain);
      if (strain == null || strain <= 0) return false;
      if (metric.cycle_start && !metric.cycle_end) return false;
      return true;
    })
    .map((metric) => toNum(metric.strain))
    .filter((value): value is number => value != null);

  let totalWaterMl = 0;
  for (const day of eachDayInclusive(start, rangeEnd)) {
    totalWaterMl += data.hydration.byDay[day] ?? 0;
  }
  const bottleSizeMl = data.hydration.bottleSizeMl > 0 ? data.hydration.bottleSizeMl : 500;
  const totalWaterBottles = Math.round((totalWaterMl / bottleSizeMl) * 2) / 2;

  const tasksCompleted = data.tasks.filter(
    (task) => task.status === 'done' && inRange(task.completed_day_date, start, rangeEnd),
  ).length;
  const mitPlanned = data.tasks.filter(
    (task) => task.is_priority === true && inRange(task.scheduled_date, start, rangeEnd),
  ).length;
  const mitCompleted = data.tasks.filter(
    (task) =>
      task.is_priority === true &&
      task.status === 'done' &&
      inRange(task.scheduled_date, start, rangeEnd),
  ).length;
  const focusMinutes = data.studySessions
    .filter((session) => inRange(session.day_date, start, rangeEnd))
    .reduce((acc, session) => acc + session.duration_min, 0);

  return {
    avgRecovery: mean(recoveryVals, 0),
    avgSleepMin: mean(sleepVals, 0),
    avgStrain: mean(strainVals, 1),
    totalWaterBottles,
    workoutsCount: countRangeWorkouts(data, start, rangeEnd),
    tasksCompleted,
    mitCompleted,
    mitPlanned,
    focusMinutes,
  };
}

function reviewsOverlapping(reviews: WeeklyReview[], start: string, end: string): WeeklyReview[] {
  return reviews
    .filter((review) => {
      const weekEnd = shiftDayDate(review.week_start_date, 6);
      return review.week_start_date <= end && weekEnd >= start;
    })
    .sort((a, b) => (a.week_start_date < b.week_start_date ? -1 : 1));
}

function completedDay(iso: string | null, timezone: string): string | null {
  if (!iso) return null;
  return formatDateInTimeZone(iso, timezone);
}

function compileLiveMetrics(data: OSPayload, weekStart: string): WeeklyReviewMetrics {
  return compileWeeklyReviewMetrics({
    weekStart,
    todayDate: data.todayDate,
    timezone: data.timezone,
    allMetrics: data.allHistoryMetrics,
    whoopWorkouts: data.whoopWorkouts,
    workoutSessions: data.workoutSessions,
    hydrationByDay: data.hydration.byDay,
    bottleSizeMl: data.hydration.bottleSizeMl,
    goalMl: data.hydration.goalMl,
    tasks: data.tasks,
    habits: data.habits,
    habitLogs: data.habitLogs,
    studySessions: data.studySessions,
    goals: data.goals,
    vaultItems: data.vaultItems,
  });
}

function MetricCell({
  label,
  value,
  detail,
  tone = 'text-on-surface',
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-outline-subtle bg-surface px-3 py-2.5">
      <dt className={LABEL}>{label}</dt>
      <dd className={`${METRIC} ${tone}`}>{value}</dd>
      {detail ? <p className={DETAIL}>{detail}</p> : null}
    </div>
  );
}

function formatHourClock(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function TelemetryDigestStrip({
  digest,
  onInsert,
}: {
  digest: WeeklyDigest;
  onInsert: () => void;
}) {
  const showMac = digest.macDays > 0;
  const cells: Array<{ key: string; label: string; value: string; detail?: string }> = [];

  if (digest.hrvDays > 0 && digest.avgHrvMs != null) {
    cells.push({
      key: 'hrv',
      label: 'HRV',
      value: `${digest.avgHrvMs.toFixed(1)} ms`,
      detail: `n=${digest.hrvDays}`,
    });
  }
  if (showMac && digest.avgDeepWorkMin != null) {
    cells.push({
      key: 'deep',
      label: 'Mac deep work',
      value: formatMinutes(digest.avgDeepWorkMin),
      detail: `n=${digest.macDays}`,
    });
  }
  if (showMac && digest.avgLateNightMin != null) {
    cells.push({
      key: 'late',
      label: 'Mac late night',
      value: formatMinutes(digest.avgLateNightMin),
      detail: `n=${digest.macDays}`,
    });
  }
  if (showMac && digest.peakHour != null) {
    cells.push({
      key: 'peak',
      label: 'Peak hour',
      value: formatHourClock(digest.peakHour),
    });
  }
  if (digest.gymSessions > 0) {
    cells.push({
      key: 'volume',
      label: 'Gym volume',
      value: `${digest.gymVolumeLb.toFixed(1)} lb`,
      detail: `${digest.gymSessions} session${digest.gymSessions === 1 ? '' : 's'}`,
    });
  }
  if (digest.prCount > 0) {
    cells.push({
      key: 'prs',
      label: 'PRs',
      value: String(digest.prCount),
      detail: digest.prNames.length > 0 ? digest.prNames.join(', ') : undefined,
    });
  }
  if (digest.habitEligible > 0 && digest.habitRate != null) {
    cells.push({
      key: 'habits',
      label: 'Habit adherence',
      value: `${Math.round(digest.habitRate * 100)}%`,
      detail: `${digest.habitCompleted}/${digest.habitEligible}`,
    });
  }

  return (
    <div className="mt-5 border-t border-outline-subtle pt-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className={LABEL}>7-day telemetry digest</p>
        <p className={DETAIL}>
          {digest.weekStart} → {digest.windowEnd}
        </p>
      </div>
      {cells.length > 0 ? (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {cells.map((cell) => (
            <MetricCell
              key={cell.key}
              label={cell.label}
              value={cell.value}
              detail={cell.detail}
            />
          ))}
        </dl>
      ) : (
        <p className="font-body text-[13px] leading-6 text-on-surface-muted">
          No scored telemetry in this window yet.
        </p>
      )}
      <div className="mt-4">
        <button type="button" onClick={onInsert} className={QUIET_BUTTON}>
          Insert 7-day telemetry summary
        </button>
      </div>
    </div>
  );
}

function MetricsGrid({ metrics }: { metrics: WeeklyReviewMetrics }) {
  const recovery = metrics.avgRecovery;
  const sleep = metrics.avgSleepMin;
  const strain = metrics.avgStrain;
  const protocolRate = metrics.protocolRate;
  const workedHorizons = metrics.horizons.filter(
    (horizon) => horizon.focusMinutes > 0 || horizon.tasksDone > 0,
  );

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MetricCell
          label="Avg Recovery"
          value={recovery != null ? `${Math.round(recovery)}%` : '—'}
          tone={recovery != null ? getRecoveryColorClass(recovery) : 'text-on-surface-muted'}
        />
        <MetricCell
          label="Avg Sleep"
          value={sleep != null ? formatMinutes(sleep) : '—'}
          tone={sleep != null ? 'text-sleep-indigo' : 'text-on-surface-muted'}
        />
        <MetricCell
          label="Avg Strain"
          value={strain != null ? strain.toFixed(1) : '—'}
          tone={strain != null ? 'text-on-surface' : 'text-on-surface-muted'}
        />
        <MetricCell
          label="Water Goal"
          value={`${metrics.waterGoalDays}/7 days`}
          tone={metrics.waterGoalDays > 0 ? 'text-water-cyan' : 'text-on-surface'}
          detail={`${metrics.totalWaterBottles} bottles`}
        />
        <MetricCell label="Workouts" value={String(metrics.workoutsCount)} />
        <MetricCell
          label="Tasks & MITs"
          value={`${metrics.tasksCompleted} done`}
          detail={
            metrics.mitPlanned > 0
              ? `${metrics.mitCompleted}/${metrics.mitPlanned} MITs`
              : undefined
          }
        />
        <MetricCell
          label="Protocol"
          value={protocolRate != null ? `${Math.round(protocolRate * 100)}%` : '—'}
          tone={protocolRate != null ? 'text-on-surface' : 'text-on-surface-muted'}
          detail={
            protocolRate != null
              ? `${metrics.protocolCompleted}/${metrics.protocolEligible}`
              : undefined
          }
        />
        <MetricCell
          label="Focus"
          value={formatMinutes(metrics.focusMinutes)}
          detail={`${metrics.focusSessions} blocks`}
        />
      </dl>

      {workedHorizons.length > 0 ? (
        <p className="font-body text-[12px] leading-5 text-on-surface-variant">
          {workedHorizons
            .map(
              (horizon) =>
                `${horizon.title} · ${formatMinutes(horizon.focusMinutes)} · ${horizon.tasksDone} done`,
            )
            .join('  ·  ')}
        </p>
      ) : null}
    </div>
  );
}

function RangeMetricsGrid({ rollup }: { rollup: RangeRollup }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <MetricCell
        label="Avg Recovery"
        value={rollup.avgRecovery != null ? `${Math.round(rollup.avgRecovery)}%` : '—'}
        tone={
          rollup.avgRecovery != null
            ? getRecoveryColorClass(rollup.avgRecovery)
            : 'text-on-surface-muted'
        }
      />
      <MetricCell
        label="Avg Sleep"
        value={rollup.avgSleepMin != null ? formatMinutes(rollup.avgSleepMin) : '—'}
        tone={rollup.avgSleepMin != null ? 'text-sleep-indigo' : 'text-on-surface-muted'}
      />
      <MetricCell
        label="Avg Strain"
        value={rollup.avgStrain != null ? rollup.avgStrain.toFixed(1) : '—'}
        tone={rollup.avgStrain != null ? 'text-on-surface' : 'text-on-surface-muted'}
      />
      <MetricCell
        label="Water"
        value={`${rollup.totalWaterBottles} bottles`}
        tone={rollup.totalWaterBottles > 0 ? 'text-water-cyan' : 'text-on-surface'}
      />
      <MetricCell label="Workouts" value={String(rollup.workoutsCount)} />
      <MetricCell
        label="Tasks & MITs"
        value={`${rollup.tasksCompleted} done`}
        detail={
          rollup.mitPlanned > 0 ? `${rollup.mitCompleted}/${rollup.mitPlanned} MITs` : undefined
        }
      />
      <MetricCell label="Focus" value={formatMinutes(rollup.focusMinutes)} />
    </dl>
  );
}

function CompoundedList({
  reviews,
}: {
  reviews: WeeklyReview[];
}) {
  const items = reviews.flatMap((review) => {
    const rows: Array<{ key: string; week: string; kind: string; text: string }> = [];
    const win = review.biggest_win?.trim();
    const focus = review.next_focus?.trim();
    if (win) {
      rows.push({
        key: `${review.id}-win`,
        week: review.week_start_date,
        kind: 'Win',
        text: win,
      });
    }
    if (focus) {
      rows.push({
        key: `${review.id}-focus`,
        week: review.week_start_date,
        kind: 'Focus',
        text: focus,
      });
    }
    return rows;
  });

  if (items.length === 0) {
    return (
      <p className="font-body text-[13px] leading-6 text-on-surface-muted">
        Saved weekly wins and next focuses will collect here.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.key} className="flex flex-col gap-1">
          <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
            {formatDateShort(item.week)} · {item.kind}
          </p>
          <p className="max-w-[65ch] font-body text-[14px] leading-[1.65] text-pretty text-on-surface">{item.text}</p>
        </li>
      ))}
    </ul>
  );
}

function ReviewForm({
  data,
  weekStart,
  savedReview,
  saveWeeklyReview,
}: {
  data: OSPayload;
  weekStart: string;
  savedReview: WeeklyReview | null;
  saveWeeklyReview: ReturnType<typeof useOSActions>['saveWeeklyReview'];
}) {
  const uid = useId();
  const liveMetrics = useMemo(() => compileLiveMetrics(data, weekStart), [data, weekStart]);
  const digest = useMemo(
    () =>
      compileWeeklyDigest({
        weekStart,
        todayDate: data.todayDate,
        timezone: data.timezone,
        allMetrics: data.allHistoryMetrics,
        desktopDays: data.desktopActivity?.days ?? [],
        desktopBlocks: data.desktopActivity?.blocks ?? [],
        whoopWorkouts: data.whoopWorkouts,
        workoutSessions: data.workoutSessions,
        personalRecords: data.personalRecords,
        habits: data.habits,
        habitLogs: data.habitLogs,
        travelFrom: data.profile.travel_from,
        travelUntil: data.profile.travel_until,
      }),
    [data, weekStart],
  );
  const [useLiveMetrics, setUseLiveMetrics] = useState(!savedReview);
  const [biggestWin, setBiggestWin] = useState(savedReview?.biggest_win ?? '');
  const [friction, setFriction] = useState(savedReview?.friction ?? '');
  const [nextFocus, setNextFocus] = useState(savedReview?.next_focus ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(
    savedReview?.updated_at ?? savedReview?.completed_at ?? null,
  );

  const activeMetrics =
    savedReview && !useLiveMetrics ? savedReview.metrics : liveMetrics;

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    const result = await saveWeeklyReview({
      weekStart,
      metrics: activeMetrics,
      biggestWin: biggestWin.trim() ? biggestWin.trim().slice(0, 2000) : null,
      friction: friction.trim() ? friction.trim().slice(0, 2000) : null,
      nextFocus: nextFocus.trim() ? nextFocus.trim().slice(0, 500) : null,
    });
    setSaving(false);
    if (!result.ok) {
      setSaveError(result.error || 'Could not save weekly review.');
      return;
    }
    setSavedAt(result.review?.updated_at ?? result.review?.completed_at ?? new Date().toISOString());
    setUseLiveMetrics(false);
  }

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-label="Week metrics"
        className="rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">This week</h2>
          {savedReview ? (
            <button
              type="button"
              onClick={() => setUseLiveMetrics((current) => !current)}
              className={`font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
            >
              {useLiveMetrics ? 'Show saved snapshot' : 'Recalculate from live data'}
            </button>
          ) : (
            <p className={LABEL}>Live snapshot</p>
          )}
        </div>
        <MetricsGrid metrics={activeMetrics} />
        <TelemetryDigestStrip
          digest={digest}
          onInsert={() => {
            setBiggestWin((current) =>
              appendWeeklyDigestToNotes(current, formatWeeklyDigestMarkdown(digest)),
            );
            if (saveError) setSaveError(null);
          }}
        />
      </section>

      <section className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${uid}-win`} className="font-body text-[13px] font-medium text-on-surface">
            Biggest win
          </label>
          <textarea
            id={`${uid}-win`}
            maxLength={2000}
            value={biggestWin}
            onChange={(event) => {
              setBiggestWin(event.target.value);
              if (saveError) setSaveError(null);
            }}
            placeholder="What went well this week?"
            className={TEXTAREA}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${uid}-friction`}
            className="font-body text-[13px] font-medium text-on-surface"
          >
            What created friction
          </label>
          <textarea
            id={`${uid}-friction`}
            maxLength={2000}
            value={friction}
            onChange={(event) => {
              setFriction(event.target.value);
              if (saveError) setSaveError(null);
            }}
            placeholder="Where did the week snag?"
            className={TEXTAREA}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${uid}-focus`}
            className="font-body text-[13px] font-medium text-on-surface"
          >
            Next week&apos;s #1 focus
          </label>
          <input
            id={`${uid}-focus`}
            type="text"
            maxLength={500}
            value={nextFocus}
            onChange={(event) => {
              setNextFocus(event.target.value);
              if (saveError) setSaveError(null);
            }}
            placeholder="One clear focus for next week"
            className={INPUT}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className={`inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-5 text-[13px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`}
          >
            Save weekly review
          </button>
          {savedAt && !saveError ? (
            <p className="font-body text-[12px] text-on-surface-variant">
              Saved · {formatTimeShort(savedAt, data.timezone)}
            </p>
          ) : null}
        </div>
        {saveError ? (
          <p role="alert" className="font-body text-[12px] text-on-surface-variant">
            {saveError}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function ScopeSwitch({
  scope,
  onChange,
}: {
  scope: ReviewScope;
  onChange: (next: ReviewScope) => void;
}) {
  return (
    <div role="group" aria-label="Review scope" className={TOGGLE_WRAP}>
      {(['week', 'month', 'quarter'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={scope === value}
          onClick={() => onChange(value)}
          className={`min-h-11 rounded-full px-3.5 font-body text-xs capitalize transition-colors duration-100 ${FOCUS_CLASS} ${
            scope === value
              ? 'bg-surface-container-high text-on-surface'
              : 'text-on-surface-muted hover:text-on-surface'
          }`}
        >
          {value === 'week' ? 'Week' : value === 'month' ? 'Month' : 'Quarter'}
        </button>
      ))}
    </div>
  );
}

function MonthRollup({ data, monthKey }: { data: OSPayload; monthKey: string }) {
  const start = `${monthKey}-01`;
  const end = lastDayOfMonth(monthKey);
  const rollup = useMemo(() => compileRangeRollup(data, start, end), [data, start, end]);
  const reviews = useMemo(
    () => reviewsOverlapping(data.weeklyReviews ?? [], start, end),
    [data.weeklyReviews, start, end],
  );

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-label="Month metrics"
        className="rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">This month</h2>
          <p className={LABEL}>Live snapshot</p>
        </div>
        <RangeMetricsGrid rollup={rollup} />
      </section>
      <section className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6">
        <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">What compounded</h2>
        <CompoundedList reviews={reviews} />
      </section>
    </div>
  );
}

function QuarterRollup({ data, quarterId }: { data: OSPayload; quarterId: string }) {
  const { year, quarter } = parseQuarterKey(quarterId);
  const { start, end } = quarterBounds(year, quarter);
  const rollup = useMemo(() => compileRangeRollup(data, start, end), [data, start, end]);
  const reviews = useMemo(
    () => reviewsOverlapping(data.weeklyReviews ?? [], start, end),
    [data.weeklyReviews, start, end],
  );
  const completedHorizons = useMemo(
    () =>
      (data.goals ?? []).filter((goal: Goal) => {
        if (goal.status !== 'completed') return false;
        const day = completedDay(goal.completed_at, data.timezone);
        return inRange(day, start, end);
      }),
    [data.goals, data.timezone, start, end],
  );
  const completedMilestones = useMemo(
    () =>
      (data.goalMilestones ?? []).filter(
        (milestone: GoalMilestone) =>
          milestone.done === true && inRange(milestone.done_day_date, start, end),
      ),
    [data.goalMilestones, start, end],
  );
  const reviewedDecisions = useMemo(
    () =>
      (data.decisions ?? []).filter((decision: Decision) => {
        if (decision.status !== 'reviewed') return false;
        const day = completedDay(decision.reviewed_at, data.timezone) ?? decision.decided_date;
        return inRange(day, start, end);
      }),
    [data.decisions, data.timezone, start, end],
  );
  const weeklyWins = reviews.filter((review) => Boolean(review.biggest_win?.trim()));

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-label="Quarter metrics"
        className="rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">This quarter</h2>
          <p className={LABEL}>Live snapshot</p>
        </div>
        <RangeMetricsGrid rollup={rollup} />
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6">
        <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">Completed Horizons</h2>
        {completedHorizons.length === 0 && completedMilestones.length === 0 ? (
          <p className="font-body text-[13px] leading-6 text-on-surface-muted">
            No Horizons or milestones completed in this quarter.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {completedHorizons.map((goal) => (
              <li key={goal.id} className="font-body text-[14px] leading-6 text-on-surface">
                {goal.title}
              </li>
            ))}
            {completedMilestones.map((milestone) => (
              <li
                key={milestone.id}
                className="font-body text-[14px] leading-6 text-on-surface-variant"
              >
                Milestone · {milestone.title}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6">
        <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">Reviewed decisions</h2>
        {reviewedDecisions.length === 0 ? (
          <p className="font-body text-[13px] leading-6 text-on-surface-muted">
            No decisions reviewed in this quarter.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {reviewedDecisions.map((decision) => (
              <li key={decision.id} className="flex flex-col gap-1">
                <p className="font-body text-[14px] leading-6 text-on-surface">{decision.title}</p>
                <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                  Confidence {decision.confidence}/5 → Outcome {decision.outcome_score ?? '—'}/5
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6">
        <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">Saved weekly wins</h2>
        {weeklyWins.length === 0 ? (
          <p className="font-body text-[13px] leading-6 text-on-surface-muted">
            Saved weekly wins will collect here.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {weeklyWins.map((review) => (
              <li key={review.id} className="flex flex-col gap-1">
                <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                  {formatDateShort(review.week_start_date)}
                </p>
                <p className="font-body text-[14px] leading-6 text-on-surface">
                  {review.biggest_win}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function WeeklyReviewPanel() {
  const { data } = useOSData();
  const { saveWeeklyReview } = useOSActions();
  const reviews = data?.weeklyReviews ?? [];
  const [scope, setScope] = useState<ReviewScope>('week');
  const [selectedWeekStart, setSelectedWeekStart] = useState(() =>
    data ? defaultReviewWeekStart(data.todayDate, data.weeklyReviews ?? []) : '',
  );
  const [selectedMonth, setSelectedMonth] = useState(() =>
    data ? monthKeyFromDay(data.todayDate) : '',
  );
  const [selectedQuarter, setSelectedQuarter] = useState(() => {
    if (!data) return '';
    const current = quarterFromDay(data.todayDate);
    return quarterKey(current.year, current.quarter);
  });

  if (!data) return null;

  const currentWeekStart = isoWeekStartMonday(data.todayDate);
  const weekStart =
    selectedWeekStart || defaultReviewWeekStart(data.todayDate, reviews);
  const weekEnd = shiftDayDate(weekStart, 6);
  const savedReview =
    reviews.find((review) => review.week_start_date === weekStart) ?? null;
  const canGoNextWeek = weekStart < currentWeekStart;
  const archive = [...reviews].sort((a, b) =>
    a.week_start_date < b.week_start_date ? 1 : -1,
  );

  const monthKey = selectedMonth || monthKeyFromDay(data.todayDate);
  const currentMonth = monthKeyFromDay(data.todayDate);
  const canGoNextMonth = monthKey < currentMonth;

  const currentQuarter = quarterFromDay(data.todayDate);
  const quarterId =
    selectedQuarter || quarterKey(currentQuarter.year, currentQuarter.quarter);
  const canGoNextQuarter = quarterId < quarterKey(currentQuarter.year, currentQuarter.quarter);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-headline text-[20px] leading-7 text-balance text-on-surface">
              {scope === 'week' ? 'Weekly Review' : scope === 'month' ? 'Month Review' : 'Quarter Review'}
            </h2>
            <p className="mt-1 font-body text-[13px] text-on-surface-muted">
              {scope === 'week'
                ? 'A two-minute close of the week.'
                : scope === 'month'
                  ? 'A calm rollup of the month.'
                  : 'A calm rollup of the quarter.'}
            </p>
          </div>
          <ScopeSwitch scope={scope} onChange={setScope} />
        </div>

        {scope === 'week' ? (
          <nav
            aria-label="Review week"
            className="flex min-h-11 items-center gap-2 rounded-2xl border border-outline-subtle bg-surface px-2 py-1.5"
          >
            <button
              type="button"
              className={QUIET_BUTTON}
              onClick={() => setSelectedWeekStart(shiftDayDate(weekStart, -7))}
            >
              ← Prev week
            </button>
            <p className="min-w-0 flex-1 text-center font-mono text-[12px] tabular-nums text-on-surface">
              {formatDateShort(weekStart)} – {formatDateShort(weekEnd)}
            </p>
            <button
              type="button"
              className={QUIET_BUTTON}
              disabled={!canGoNextWeek}
              onClick={() => setSelectedWeekStart(shiftDayDate(weekStart, 7))}
            >
              Next week →
            </button>
          </nav>
        ) : null}

        {scope === 'month' ? (
          <nav
            aria-label="Review month"
            className="flex min-h-11 items-center gap-2 rounded-2xl border border-outline-subtle bg-surface px-2 py-1.5"
          >
            <button
              type="button"
              className={QUIET_BUTTON}
              onClick={() => setSelectedMonth(shiftMonth(monthKey, -1))}
            >
              ← Prev month
            </button>
            <p className="min-w-0 flex-1 text-center font-mono text-[12px] tabular-nums text-on-surface">
              {formatMonthLabel(monthKey)}
            </p>
            <button
              type="button"
              className={QUIET_BUTTON}
              disabled={!canGoNextMonth}
              onClick={() => setSelectedMonth(shiftMonth(monthKey, 1))}
            >
              Next month →
            </button>
          </nav>
        ) : null}

        {scope === 'quarter' ? (
          <nav
            aria-label="Review quarter"
            className="flex min-h-11 items-center gap-2 rounded-2xl border border-outline-subtle bg-surface px-2 py-1.5"
          >
            <button
              type="button"
              className={QUIET_BUTTON}
              onClick={() => setSelectedQuarter(shiftQuarter(quarterId, -1))}
            >
              ← Prev quarter
            </button>
            <p className="min-w-0 flex-1 text-center font-mono text-[12px] tabular-nums text-on-surface">
              {formatQuarterLabel(quarterId)}
            </p>
            <button
              type="button"
              className={QUIET_BUTTON}
              disabled={!canGoNextQuarter}
              onClick={() => setSelectedQuarter(shiftQuarter(quarterId, 1))}
            >
              Next quarter →
            </button>
          </nav>
        ) : null}
      </header>

      {scope === 'week' ? (
        <>
          <ReviewForm
            key={weekStart}
            data={data}
            weekStart={weekStart}
            savedReview={savedReview}
            saveWeeklyReview={saveWeeklyReview}
          />

          {archive.length > 0 ? (
            <section aria-label="Saved weekly reviews" className="flex flex-col gap-3">
              <h2 className="font-body text-[13px] font-medium text-on-surface">Saved reviews</h2>
              <ul className="flex flex-col gap-2">
                {archive.map((review) => {
                  const end = shiftDayDate(review.week_start_date, 6);
                  const recovery = review.metrics.avgRecovery;
                  const preview = review.next_focus?.trim() || review.biggest_win?.trim() || '';
                  const active = review.week_start_date === weekStart;
                  return (
                    <li key={review.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedWeekStart(review.week_start_date)}
                        aria-current={active ? 'true' : undefined}
                        className={`flex min-h-11 w-full flex-col gap-2 rounded-2xl border p-4 text-left transition-colors duration-100 ${FOCUS_CLASS} ${
                          active
                            ? 'border-outline bg-surface-container'
                            : 'border-outline-subtle bg-surface hover:bg-surface-container-low'
                        }`}
                      >
                        <span className="font-body text-sm font-medium text-on-surface">
                          {formatDateShort(review.week_start_date)} – {formatDateShort(end)}
                        </span>
                        <span className="flex flex-wrap items-center gap-1">
                          {recovery != null ? (
                            <span className={`${PILL} ${getRecoveryColorClass(recovery)}`}>
                              Rec {Math.round(recovery)}%
                            </span>
                          ) : null}
                          {review.metrics.focusMinutes > 0 ? (
                            <span className={PILL}>{formatMinutes(review.metrics.focusMinutes)} focus</span>
                          ) : null}
                          {review.metrics.mitPlanned > 0 ? (
                            <span className={PILL}>
                              {review.metrics.mitCompleted}/{review.metrics.mitPlanned} MITs
                            </span>
                          ) : null}
                        </span>
                        {preview ? (
                          <span className="line-clamp-2 max-w-[65ch] font-body text-[13px] leading-5 text-pretty text-on-surface-variant">
                            {preview}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      {scope === 'month' ? <MonthRollup data={data} monthKey={monthKey} /> : null}
      {scope === 'quarter' ? <QuarterRollup data={data} quarterId={quarterId} /> : null}
    </div>
  );
}
