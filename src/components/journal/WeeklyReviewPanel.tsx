'use client';

import { useId, useMemo, useState } from 'react';
import { useOS } from '@/components/OSProvider';
import {
  compileWeeklyReviewMetrics,
  isoWeekStartMonday,
  shiftDayDate,
} from '@/lib/analytics/insights';
import {
  formatDateShort,
  formatMinutes,
  formatTimeShort,
  getRecoveryColorClass,
} from '@/lib/format';
import type { OSPayload, WeeklyReview, WeeklyReviewMetrics } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const METRIC = 'font-mono text-[18px] leading-6 tabular-nums text-on-surface';
const DETAIL = 'font-mono text-[11px] leading-4 tabular-nums text-on-surface-muted';
const INPUT =
  'min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px]';
const TEXTAREA =
  'min-h-[5.5rem] w-full resize-y rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] leading-6 text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px]';
const QUIET_BUTTON =
  'inline-flex min-h-9 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-40';
const PILL =
  'rounded-full bg-surface-container-high px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-variant';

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
    <div className="flex min-w-0 flex-col gap-1">
      <dt className={LABEL}>{label}</dt>
      <dd className={`${METRIC} ${tone}`}>{value}</dd>
      {detail ? <p className={DETAIL}>{detail}</p> : null}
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
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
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

function ReviewForm({
  data,
  weekStart,
  savedReview,
  saveWeeklyReview,
}: {
  data: OSPayload;
  weekStart: string;
  savedReview: WeeklyReview | null;
  saveWeeklyReview: ReturnType<typeof useOS>['saveWeeklyReview'];
}) {
  const uid = useId();
  const liveMetrics = useMemo(() => compileLiveMetrics(data, weekStart), [data, weekStart]);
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

export function WeeklyReviewPanel() {
  const { data, saveWeeklyReview } = useOS();
  const reviews = data?.weeklyReviews ?? [];
  const [selectedWeekStart, setSelectedWeekStart] = useState(() =>
    data ? defaultReviewWeekStart(data.todayDate, data.weeklyReviews ?? []) : '',
  );

  if (!data) return null;

  const currentWeekStart = isoWeekStartMonday(data.todayDate);
  const weekStart =
    selectedWeekStart || defaultReviewWeekStart(data.todayDate, reviews);
  const weekEnd = shiftDayDate(weekStart, 6);
  const savedReview =
    reviews.find((review) => review.week_start_date === weekStart) ?? null;
  const canGoNext = weekStart < currentWeekStart;
  const archive = [...reviews].sort((a, b) =>
    a.week_start_date < b.week_start_date ? 1 : -1,
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">
              Weekly Review
            </h1>
            <p className="mt-1 font-body text-[13px] text-on-surface-muted">
              A two-minute close of the week.
            </p>
          </div>
        </div>

        <nav
          aria-label="Review week"
          className="flex flex-wrap items-center gap-2"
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
            disabled={!canGoNext}
            onClick={() => setSelectedWeekStart(shiftDayDate(weekStart, 7))}
          >
            Next week →
          </button>
        </nav>
      </header>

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
                    className={`flex w-full flex-col gap-2 rounded-xl border p-4 text-left transition-colors duration-100 ${FOCUS_CLASS} ${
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
                      <span className="line-clamp-2 font-body text-[13px] leading-5 text-on-surface-variant">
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
    </div>
  );
}
