'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import { DailyProtocolPanel } from '@/components/today/DailyProtocolPanel';
import { FocusBar } from '@/components/today/FocusBar';
import { HorizonsPanel } from '@/components/today/HorizonsPanel';
import { ScratchpadPanel } from '@/components/today/ScratchpadPanel';
import { TodayTasksPanel } from '@/components/today/TodayTasksPanel';
import { VaultPanel } from '@/components/today/VaultPanel';
import { computeExperimentReport } from '@/lib/analytics/insights';
import {
  formatDateLong,
  formatMinutes,
  getHourInTimeZone,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getTimeOfDayNow,
} from '@/lib/format';
import type { Experiment, ExperimentReport, OSPayload, TimeOfDay } from '@/types/os';

const GRID_CLASS = 'mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start';
const CARD_CLASS = 'rounded-2xl bg-surface/85 border border-outline-subtle p-6 flex flex-col gap-3.5';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const VIEW_TOGGLE_WRAP =
  'inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5';

const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

type TodayView = 'day' | 'vault';

function toNumber(value: number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isoDowFromDayDate(dayDate: string): number {
  const ms = Date.parse(`${dayDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return 1;
  const utcDay = new Date(ms).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function viewToggleClass(active: boolean): string {
  return `inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS} ${
    active ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

function SkeletonCard({ tall = false }: { tall?: boolean }) {
  return (
    <div className={`${CARD_CLASS} motion-safe:animate-pulse`} aria-hidden="true">
      <div className="h-4 w-28 rounded bg-surface-container-high" />
      <div className={`${tall ? 'h-12 w-32' : 'h-8 w-40'} rounded bg-surface-container`} />
      <div className="h-1 w-full rounded-full bg-surface-container-high" />
      <div className="h-3 w-3/4 rounded bg-surface-container" />
    </div>
  );
}

function TodaySkeleton() {
  return (
    <div role="status" aria-label="Loading today" className="flex flex-col gap-6 pt-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="h-8 w-40 rounded bg-surface-container-high motion-safe:animate-pulse" />
        <div className="h-7 w-32 rounded-full bg-surface-container motion-safe:animate-pulse" />
      </div>
      <div className="h-28 rounded-2xl border border-outline-subtle bg-surface/85 motion-safe:animate-pulse" />
      <div className={GRID_CLASS}>
        <div className="flex flex-col gap-6 lg:col-span-7">
          <SkeletonCard tall />
        </div>
        <div className="flex flex-col gap-6 lg:col-span-5">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard tall />
        </div>
      </div>
      <span className="sr-only">Loading today’s workbench…</span>
    </div>
  );
}

function experimentPillClass(active: boolean): string {
  return `inline-flex min-h-9 items-center justify-center rounded-full border px-3 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
    active
      ? 'border-outline bg-surface-container-high text-on-surface'
      : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
  }`;
}

function ActiveExperimentStrip({ data }: { data: OSPayload }) {
  const { logExperimentDay } = useOS();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const running = (data.experiments ?? [])
    .filter((experiment) => experiment.status === 'active')
    .map((experiment) => ({
      experiment,
      report: computeExperimentReport(experiment, data.experimentDays ?? [], data),
    }))
    .filter(
      ({ experiment, report }) =>
        experiment.start_date <= data.todayDate && data.todayDate <= report.interventionEnd,
    );

  if (running.length === 0) return null;

  async function logDay(experiment: Experiment, adhered: boolean) {
    setBusyId(experiment.id);
    setError(null);
    const result = await logExperimentDay(experiment.id, data.todayDate, adhered);
    setBusyId(null);
    if (!result.ok) setError(result.error || 'Could not log experiment day.');
  }

  return (
    <section
      aria-label="Active experiments"
      className="mt-4 flex flex-col gap-2 rounded-2xl border border-outline-subtle bg-surface/85 px-4 py-2.5"
    >
      {running.map(({ experiment, report }: { experiment: Experiment; report: ExperimentReport }) => {
        const todayLog = (data.experimentDays ?? []).find(
          (day) => day.experiment_id === experiment.id && day.day_date === data.todayDate,
        );
        return (
          <div
            key={experiment.id}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <p className="min-w-0 font-body text-[13px] text-on-surface-variant">
              Experiment · {experiment.title} (Day {report.dayNumber}/{experiment.duration_days})
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={todayLog?.adhered === true}
                disabled={busyId === experiment.id}
                className={experimentPillClass(todayLog?.adhered === true)}
                onClick={() => void logDay(experiment, true)}
              >
                Adhered
              </button>
              <button
                type="button"
                aria-pressed={todayLog != null && todayLog.adhered === false}
                disabled={busyId === experiment.id}
                className={experimentPillClass(todayLog != null && todayLog.adhered === false)}
                onClick={() => void logDay(experiment, false)}
              >
                Skipped
              </button>
              <Link
                href="/charts?view=lab"
                className={`inline-flex min-h-9 items-center font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Lab →
              </Link>
            </div>
          </div>
        );
      })}
      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function EveningShutdownStrip({ data }: { data: OSPayload }) {
  const todayDate = data.todayDate;
  const openMits = data.tasks.filter(
    (task) =>
      task.is_priority === true &&
      task.scheduled_date === todayDate &&
      task.status === 'todo',
  ).length;
  const activeDailyHabits = data.habits.filter(
    (habit) => !habit.archived && habit.cadence === 'daily',
  );
  const completedHabitIds = new Set(
    data.habitLogs
      .filter((log) => log.day_date === todayDate && log.completed === true)
      .map((log) => log.habit_id),
  );
  const uncheckedHabits = activeDailyHabits.filter(
    (habit) => !completedHabitIds.has(habit.id),
  ).length;
  const todayFocusMin = data.studySessions
    .filter((session) => session.day_date === todayDate)
    .reduce((acc, session) => acc + session.duration_min, 0);
  const isoDow = isoDowFromDayDate(todayDate);
  const showWeeklyReview = isoDow === 7 || isoDow === 1;

  return (
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-4 sm:p-5">
      <h2 className="font-headline text-[20px] leading-6 text-on-surface">Evening shutdown</h2>
      <dl className="mt-3 grid grid-cols-3 gap-3">
        <div>
          <dt className="font-body text-[12px] text-on-surface-muted">Open MITs</dt>
          <dd className="mt-1 font-mono text-[16px] tabular-nums text-on-surface">{openMits}</dd>
        </div>
        <div>
          <dt className="font-body text-[12px] text-on-surface-muted">Protocol left</dt>
          <dd className="mt-1 font-mono text-[16px] tabular-nums text-on-surface">
            {uncheckedHabits}
          </dd>
        </div>
        <div>
          <dt className="font-body text-[12px] text-on-surface-muted">Focus today</dt>
          <dd className="mt-1 font-mono text-[16px] tabular-nums text-on-surface">
            {formatMinutes(todayFocusMin)}
          </dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link
          href={`/journal?date=${todayDate}`}
          className={`inline-flex min-h-11 items-center font-body text-[14px] text-on-surface-variant transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
        >
          Open Evening Review →
        </Link>
        {showWeeklyReview ? (
          <Link
            href="/journal?view=review"
            className={`inline-flex min-h-11 items-center font-body text-[14px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Weekly Review →
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function TodayWorkbench({ data, view }: { data: OSPayload; view: TodayView }) {
  const { activeFocus, pauseFocus, resumeFocus } = useOS();
  const router = useRouter();
  const todayDate = data.todayDate;
  const recovery = toNumber(data.currentVitals.primary?.recovery_score);
  const timeOfDay = TIME_OF_DAY_LABELS[getTimeOfDayNow(data.timezone)];
  const showEvening = getHourInTimeZone(new Date(), data.timezone) >= 17;
  const focusRunning = activeFocus != null;
  const pendingInboxFocus = useRef(false);
  const openVaultCount = data.vaultItems.filter((item) => item.status !== 'done').length;

  const header = useMemo(
    () => (
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-subtle pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Today</h1>
            <span className="font-body text-sm text-on-surface-variant">
              {formatDateLong(todayDate)}
            </span>
          </div>
          <p className="font-body text-[13px] text-on-surface-muted">{timeOfDay}</p>
        </div>
        {recovery != null ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1 font-mono text-[12px] tabular-nums">
            <span
              aria-hidden="true"
              className={`inline-block h-2 w-2 rounded-full ${getRecoveryBgClass(recovery)}`}
            />
            <span className={getRecoveryColorClass(recovery)}>{Math.round(recovery)}% recovery</span>
          </span>
        ) : null}
      </header>
    ),
    [recovery, timeOfDay, todayDate],
  );

  const replaceView = useCallback(
    (next: TodayView) => {
      router.replace(next === 'vault' ? '/today?view=vault' : '/today', { scroll: false });
    },
    [router],
  );

  useEffect(() => {
    if (!pendingInboxFocus.current || view !== 'day') return;
    const input = document.getElementById('today-inbox-input');
    if (input instanceof HTMLInputElement) {
      input.focus();
      pendingInboxFocus.current = false;
    }
  }, [view]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key !== 'n' && key !== 'f' && key !== 'v') return;
      event.preventDefault();

      if (key === 'v') {
        replaceView(view === 'vault' ? 'day' : 'vault');
        return;
      }

      if (key === 'n') {
        pendingInboxFocus.current = true;
        if (view !== 'day') replaceView('day');
        else {
          const input = document.getElementById('today-inbox-input');
          if (input instanceof HTMLInputElement) {
            input.focus();
            pendingInboxFocus.current = false;
          }
        }
        return;
      }

      const bar = document.getElementById('today-focus-bar');
      bar?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (activeFocus) {
        if (activeFocus.pausedAt) resumeFocus();
        else pauseFocus();
        return;
      }
      const start = bar?.querySelector<HTMLElement>('[data-focus-start]');
      start?.focus();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFocus, pauseFocus, replaceView, resumeFocus, view]);

  return (
    <>
      {header}
      <ActiveExperimentStrip data={data} />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className={VIEW_TOGGLE_WRAP} role="group" aria-label="Today view">
          <button
            type="button"
            aria-pressed={view === 'day'}
            className={viewToggleClass(view === 'day')}
            onClick={() => replaceView('day')}
          >
            Day
          </button>
          <button
            type="button"
            aria-pressed={view === 'vault'}
            className={viewToggleClass(view === 'vault')}
            onClick={() => replaceView('vault')}
          >
            Vault
            {openVaultCount > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                {openVaultCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>
      <div
        id="today-focus-bar"
        className={`mt-4 ${focusRunning ? 'lg:sticky lg:top-[76px] z-20' : ''}`}
      >
        <FocusBar />
      </div>
      {view === 'vault' ? (
        <div className="mt-6">
          <VaultPanel />
        </div>
      ) : (
        <div className={GRID_CLASS}>
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
            <TodayTasksPanel />
          </div>
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
            <DailyProtocolPanel />
            <HorizonsPanel />
            <ScratchpadPanel />
            {showEvening ? <EveningShutdownStrip data={data} /> : null}
          </div>
        </div>
      )}
    </>
  );
}

function TodayRoute() {
  const { data, loading, error, refresh } = useOS();
  const searchParams = useSearchParams();
  const [retrying, setRetrying] = useState(false);
  const view: TodayView = searchParams.get('view') === 'vault' ? 'vault' : 'day';

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  return (
    <>
      {loading && !data ? (
        <TodaySkeleton />
      ) : data ? (
        <>
          {error ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-2 text-[13px] text-on-surface-variant"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void retry()}
                disabled={retrying}
                className={SECONDARY_PILL_CLASS}
              >
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          ) : null}
          <TodayWorkbench data={data} view={view} />
        </>
      ) : error ? (
        <section className={`${CARD_CLASS} mx-auto mt-10 w-full max-w-md`}>
          <h2 className={TITLE_CLASS}>Unable to load today</h2>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void retry()}
            disabled={retrying}
            className={`${PRIMARY_PILL_CLASS} self-start`}
          >
            {retrying ? 'Retrying…' : 'Try again'}
          </button>
        </section>
      ) : (
        <TodaySkeleton />
      )}
    </>
  );
}

export default function TodayPage() {
  return (
    <AppShell>
      <Suspense fallback={<TodaySkeleton />}>
        <TodayRoute />
      </Suspense>
    </AppShell>
  );
}
