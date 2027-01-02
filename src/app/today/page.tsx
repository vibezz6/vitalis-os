'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSFocus, useOSMeta } from '@/components/OSProvider';
import { DailyProtocolPanel } from '@/components/today/DailyProtocolPanel';
import { HorizonsPanel } from '@/components/today/HorizonsPanel';
import { ScratchpadPanel } from '@/components/today/ScratchpadPanel';
import { TodayTasksPanel } from '@/components/today/TodayTasksPanel';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  INSET_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { LockInStudioHeader } from '@/features/lockin/LockInStudioHeader';
import { AttentionPulseCard } from '@/features/lockin/AttentionPulseCard';
import { DayHistorySnapsPanel } from '@/features/snaps/DayHistorySnapsPanel';
import {
  formatDateLong,
  formatDateShort,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getTimeOfDayNow,
} from '@/lib/format';
import { toNum } from '@/lib/math';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import type { OSPayload, PersonalInsights, TimeOfDay } from '@/types/os';

const GRID_CLASS = 'mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start';

const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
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
    <div role="status" aria-label="Loading Lock-In" className="flex flex-col gap-6 pt-2">
      <div className="h-28 rounded-2xl border border-outline-subtle bg-surface motion-safe:animate-pulse" />
      <div className={GRID_CLASS}>
        <div className="flex flex-col gap-6 lg:col-span-7">
          <SkeletonCard tall />
        </div>
        <div className="flex flex-col gap-6 lg:col-span-5">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
      <span className="sr-only">Loading Lock-In workspace…</span>
    </div>
  );
}

function IllnessSignalStrip({ insights }: { insights: PersonalInsights | null }) {
  const signal = insights?.illnessSignal;
  if (!signal?.active || signal.signals.length === 0) return null;

  return (
    <p className={`${INSET_CLASS} mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2 font-body text-[13px] text-on-surface-muted`}>
      <span className="text-recovery-amber">
        {signal.consecutiveNights > 0 ? `${signal.consecutiveNights}-night baseline shift` : 'Physiological shift'}
      </span>
      <span aria-hidden="true">·</span>
      <span>Keep study blocks light today.</span>
      <Link
        href={`/charts?date=${signal.signals[0]?.dates[0] ?? ''}`}
        className={`ml-auto font-mono text-[11px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
      >
        {signal.signals[0]?.dates[0] ? `${formatDateShort(signal.signals[0].dates[0])} →` : 'Inspect →'}
      </Link>
    </p>
  );
}

function TodayWorkbench({
  data,
  legacyVaultView,
  insights,
}: {
  data: OSPayload;
  legacyVaultView: boolean;
  insights: PersonalInsights | null;
}) {
  const { activeFocus, pauseFocus, resumeFocus } = useOSFocus();
  const { simpleMode } = useSimpleMode();
  const router = useRouter();
  const todayDate = data.todayDate;
  const recovery = toNum(data.currentVitals.primary?.recovery_score);
  const timeOfDay = TIME_OF_DAY_LABELS[getTimeOfDayNow(data.timezone)];

  // Retire legacy /today?view=vault cleanly -> Saved Links inside Journal
  useEffect(() => {
    if (legacyVaultView) {
      router.replace('/journal?tab=saved', { scroll: false });
    }
  }, [legacyVaultView, router]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key !== 'n' && key !== 'f') return;
      event.preventDefault();

      if (key === 'n') {
        const input = document.getElementById('today-inbox-input');
        if (input instanceof HTMLInputElement) input.focus();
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
  }, [activeFocus, pauseFocus, resumeFocus]);

  if (legacyVaultView) return null;

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-outline-subtle pb-4">
        <div>
          <h1 className="font-headline text-[26px] leading-[32px] text-balance">Lock-In</h1>
          <p className="mt-1 font-body text-[13px] text-on-surface-muted">
            {formatDateLong(todayDate)} · {timeOfDay}
          </p>
        </div>
        {recovery != null ? (
          <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 font-mono text-[12px] tabular-nums">
            <span
              aria-hidden="true"
              className={`inline-block h-2 w-2 rounded-full ${getRecoveryBgClass(recovery)}`}
            />
            <span className={getRecoveryColorClass(recovery)}>{Math.round(recovery)}% recovery</span>
          </span>
        ) : null}
      </header>

      {!simpleMode ? <IllnessSignalStrip insights={insights} /> : null}

      <div id="today-focus-bar" className="mt-5">
        <LockInStudioHeader />
      </div>

      <div className={GRID_CLASS}>
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
          <TodayTasksPanel />
          {!simpleMode ? <AttentionPulseCard /> : null}
          <DayHistorySnapsPanel
            mode="compact"
            selectedDate={todayDate}
            timezone={data.timezone}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-5 lg:col-span-5">
          {!simpleMode ? (
            <>
              <DailyProtocolPanel />
              <details className="group obsidian-disclosure rounded-2xl border border-outline-subtle bg-surface px-5 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                <summary
                  className={`flex min-h-8 cursor-pointer list-none items-center gap-2 font-body text-[13px] font-medium text-on-surface-muted marker:hidden hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  <ChevronDown
                    className="h-3.5 w-3.5 transition-transform duration-150 group-open:rotate-180"
                    aria-hidden="true"
                  />
                  <span>Scratchpad &amp; Goals</span>
                </summary>
                <div className="mt-4 flex flex-col gap-5">
                  <ScratchpadPanel />
                  <HorizonsPanel />
                </div>
              </details>
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}

function TodayRoute() {
  const { data, insights } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();
  const searchParams = useSearchParams();
  const [retrying, setRetrying] = useState(false);
  const legacyVaultView = searchParams.get('view') === 'vault';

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
              className={`${CARD_CLASS} mb-4 flex-row flex-wrap items-center justify-between gap-3 px-4 py-2 text-[13px] text-on-surface-variant sm:px-4`}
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
          <TodayWorkbench data={data} legacyVaultView={legacyVaultView} insights={insights} />
        </>
      ) : error ? (
        <section className={`${CARD_CLASS} mx-auto mt-10 w-full max-w-md`}>
          <h2 className={TITLE_CLASS}>Unable to load Lock-In</h2>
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
