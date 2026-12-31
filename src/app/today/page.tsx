'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import { DailyProtocolPanel } from '@/components/today/DailyProtocolPanel';
import { FocusBar } from '@/components/today/FocusBar';
import { HorizonsPanel } from '@/components/today/HorizonsPanel';
import { ScratchpadPanel } from '@/components/today/ScratchpadPanel';
import { TodayTasksPanel } from '@/components/today/TodayTasksPanel';
import {
  formatDateLong,
  formatMinutes,
  getHourInTimeZone,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getTimeOfDayNow,
} from '@/lib/format';
import type { OSPayload, TimeOfDay } from '@/types/os';

const GRID_CLASS = 'mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start';
const CARD_CLASS = 'rounded-2xl bg-surface/85 border border-outline-subtle p-6 flex flex-col gap-3.5';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;

const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

function toNumber(value: number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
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

function EveningShutdownStrip({ data }: { data: OSPayload }) {
  const todayDate = data.todayDate;
  const openMits = data.tasks.filter(
    (task) =>
      task.is_priority === true &&
      task.scheduled_date === todayDate &&
      task.status === 'todo',
  ).length;
  const activeHabits = data.habits.filter((habit) => !habit.archived);
  const completedHabitIds = new Set(
    data.habitLogs
      .filter((log) => log.day_date === todayDate && log.completed === true)
      .map((log) => log.habit_id),
  );
  const uncheckedHabits = activeHabits.filter((habit) => !completedHabitIds.has(habit.id)).length;
  const todayFocusMin = data.studySessions
    .filter((session) => session.day_date === todayDate)
    .reduce((acc, session) => acc + session.duration_min, 0);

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
      <Link
        href={`/journal?date=${todayDate}`}
        className={`mt-4 inline-flex min-h-11 items-center font-body text-[14px] text-on-surface-variant transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
      >
        Open Evening Review →
      </Link>
    </section>
  );
}

function TodayWorkbench({ data }: { data: OSPayload }) {
  const { activeFocus } = useOS();
  const todayDate = data.todayDate;
  const recovery = toNumber(data.currentVitals.primary?.recovery_score);
  const timeOfDay = TIME_OF_DAY_LABELS[getTimeOfDayNow(data.timezone)];
  const showEvening = getHourInTimeZone(new Date(), data.timezone) >= 17;
  const focusRunning = activeFocus != null;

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

  return (
    <>
      {header}
      <div className={`mt-4 ${focusRunning ? 'lg:sticky lg:top-[76px] z-20' : ''}`}>
        <FocusBar />
      </div>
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
    </>
  );
}

export default function TodayPage() {
  const { data, loading, error, refresh } = useOS();
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  return (
    <AppShell>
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
          <TodayWorkbench data={data} />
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
    </AppShell>
  );
}
