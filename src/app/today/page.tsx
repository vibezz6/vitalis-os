'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import { DailyProtocolPanel } from '@/components/today/DailyProtocolPanel';
import { FocusBar } from '@/components/today/FocusBar';
import { HorizonsPanel } from '@/components/today/HorizonsPanel';
import { ScratchpadPanel } from '@/components/today/ScratchpadPanel';
import { TodayTasksPanel } from '@/components/today/TodayTasksPanel';
import { VaultPanel } from '@/components/today/VaultPanel';
import { computeExperimentReport, shiftDayDate } from '@/lib/analytics/insights';
import {
  formatDateLong,
  formatMinutes,
  getHourInTimeZone,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getTimeOfDayNow,
} from '@/lib/format';
import type { Commitment, Experiment, ExperimentReport, OSPayload, TimeOfDay, VaultItem } from '@/types/os';

const GRID_CLASS = 'mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start';
const CARD_CLASS =
  'rounded-2xl bg-surface/85 border border-outline-subtle p-5 sm:p-6 flex flex-col gap-3.5';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-3 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const VIEW_TOGGLE_WRAP =
  'inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;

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

function isImeComposing(event: ReactKeyboardEvent<HTMLInputElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function dayDelta(fromDate: string, toDate: string): number {
  const fromMs = Date.parse(`${fromDate}T12:00:00Z`);
  const toMs = Date.parse(`${toDate}T12:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

function viewToggleClass(active: boolean): string {
  return `inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS} ${
    active ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

function reviewStageLabel(stage: number): string {
  if (stage <= 1) return '+1d';
  if (stage === 2) return '+7d';
  if (stage === 3) return '+21d';
  return '+60d';
}

function dueCommitments(data: OSPayload): Commitment[] {
  const horizon = shiftDayDate(data.todayDate, 7);
  return (data.commitments ?? [])
    .filter((commitment) => commitment.status === 'active' && commitment.next_due_date <= horizon)
    .slice()
    .sort((a, b) => (a.next_due_date < b.next_due_date ? -1 : a.next_due_date > b.next_due_date ? 1 : 0));
}

function dueDecisions(data: OSPayload) {
  return (data.decisions ?? []).filter(
    (decision) =>
      decision.status === 'open' &&
      decision.review_date != null &&
      decision.review_date <= data.todayDate,
  );
}

function commitmentDueCopy(commitments: Commitment[], todayDate: string): string {
  if (commitments.length === 1) {
    const delta = dayDelta(todayDate, commitments[0].next_due_date);
    if (delta < 0) return '1 commitment overdue';
    if (delta === 0) return '1 commitment due today';
    return `1 commitment in ${delta}d`;
  }
  return `${commitments.length} commitments due`;
}

function decisionDueCopy(count: number): string {
  return count === 1 ? '1 decision ready for review' : `${count} decisions ready for review`;
}

function dueVaultReviews(items: VaultItem[], todayDate: string): VaultItem[] {
  return items
    .filter((item) => item.next_review_date != null && item.next_review_date <= todayDate)
    .slice()
    .sort((a, b) => {
      const aDate = a.next_review_date ?? '';
      const bDate = b.next_review_date ?? '';
      if (aDate !== bDate) return aDate < bDate ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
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
  return `inline-flex min-h-11 items-center justify-center rounded-full border px-3 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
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
                className={`inline-flex min-h-11 items-center font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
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

function QuietDueStrip({ data }: { data: OSPayload }) {
  const commitments = dueCommitments(data);
  const decisions = dueDecisions(data);
  if (commitments.length === 0 && decisions.length === 0) return null;

  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-[13px] text-on-surface-muted">
      <span>Due</span>
      {commitments.length > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <Link
            href="/settings#commitments"
            className={`text-on-surface-variant transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            {commitmentDueCopy(commitments, data.todayDate)}
          </Link>
        </>
      ) : null}
      {decisions.length > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <Link
            href="/journal?view=decisions"
            className={`text-on-surface-variant transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            {decisionDueCopy(decisions.length)}
          </Link>
        </>
      ) : null}
    </p>
  );
}

function SpacedReviewQueue({ data }: { data: OSPayload }) {
  const { advanceVaultReview } = useOS();
  const dueReviews = useMemo(
    () => dueVaultReviews(data.vaultItems ?? [], data.todayDate),
    [data.todayDate, data.vaultItems],
  );
  const item = dueReviews[0] ?? null;
  const [editing, setEditing] = useState(false);
  const [takeawayDraft, setTakeawayDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);

  if (item && activeReviewId !== item.id) {
    setActiveReviewId(item.id);
    setEditing(false);
    setTakeawayDraft(item.takeaway ?? item.notes ?? '');
    setError(null);
  }
  if (!item && activeReviewId != null) {
    setActiveReviewId(null);
  }

  if (!item) return null;

  const savedCopy = item.takeaway?.trim() || item.notes?.trim() || null;

  async function runReview(action: 'keep' | 'later' | 'dismiss') {
    if (!item) return;
    setBusy(true);
    setError(null);
    const takeaway = action === 'keep' && editing ? takeawayDraft : undefined;
    const result = await advanceVaultReview(item.id, action, data.todayDate, takeaway);
    setBusy(false);
    if (!result.ok) {
      setError(result.error || 'Could not update this review.');
      return;
    }
    setEditing(false);
  }

  function onTakeawayKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void runReview('keep');
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(false);
      setTakeawayDraft(item.takeaway ?? item.notes ?? '');
    }
  }

  return (
    <section
      aria-label="Spaced review"
      className="rounded-2xl border border-outline-subtle bg-surface/85 p-5 sm:p-6"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-headline text-[20px] leading-6 text-on-surface">
          Spaced review · {dueReviews.length} due
        </h2>
        <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-muted">
          {reviewStageLabel(item.review_stage)}
        </span>
      </div>
      <p className="mt-3 font-body text-[15px] text-on-surface">{item.title}</p>
      {editing ? (
        <input
          value={takeawayDraft}
          onChange={(event) => setTakeawayDraft(event.target.value)}
          onKeyDown={onTakeawayKey}
          aria-label={`Edit takeaway for ${item.title}`}
          maxLength={1000}
          autoFocus
          className={`${INPUT_CLASS} mt-2`}
        />
      ) : savedCopy ? (
        <p className="mt-1.5 font-body text-[13px] text-on-surface-variant">{savedCopy}</p>
      ) : (
        <p className="mt-1.5 font-body text-[13px] text-on-surface-muted">No takeaway saved yet.</p>
      )}
      {error ? (
        <p role="alert" className="mt-2 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={PRIMARY_PILL_CLASS}
          disabled={busy}
          onClick={() => void runReview('keep')}
        >
          Keep
        </button>
        <button
          type="button"
          className={SECONDARY_PILL_CLASS}
          disabled={busy}
          onClick={() => void runReview('later')}
        >
          Later (+3d)
        </button>
        <button
          type="button"
          className={SECONDARY_PILL_CLASS}
          disabled={busy}
          aria-pressed={editing}
          onClick={() => {
            setEditing((open) => !open);
            setTakeawayDraft(item.takeaway ?? item.notes ?? '');
          }}
        >
          Edit
        </button>
        <button
          type="button"
          className={QUIET_PILL_CLASS}
          disabled={busy}
          onClick={() => void runReview('dismiss')}
        >
          Dismiss
        </button>
      </div>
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
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-5 sm:p-6">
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
          Open evening review →
        </Link>
        {showWeeklyReview ? (
          <Link
            href="/journal?view=review"
            className={`inline-flex min-h-11 items-center font-body text-[14px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Weekly review →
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
        <div className="flex flex-wrap items-center gap-2">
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
          {recovery != null ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1 font-mono text-[12px] tabular-nums">
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 rounded-full ${getRecoveryBgClass(recovery)}`}
              />
              <span className={getRecoveryColorClass(recovery)}>{Math.round(recovery)}% recovery</span>
            </span>
          ) : null}
        </div>
      </header>
      <QuietDueStrip data={data} />
      <ActiveExperimentStrip data={data} />
      <div
        id="today-focus-bar"
        className={`mt-4 ${focusRunning ? 'lg:sticky lg:top-[76px] z-20' : ''}`}
      >
        <FocusBar />
      </div>
      {view === 'vault' ? (
        <div className="mt-6 flex flex-col gap-6">
          <SpacedReviewQueue data={data} />
          <VaultPanel />
        </div>
      ) : (
        <div className={GRID_CLASS}>
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
            <TodayTasksPanel />
          </div>
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
            <DailyProtocolPanel />
            <SpacedReviewQueue data={data} />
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
