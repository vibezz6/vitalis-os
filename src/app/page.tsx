'use client';

import Link from 'next/link';
import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowRight, Check, ChevronDown, Plus, RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { HologramMount } from '@/components/HologramMount';
import { useLiveNowMs } from '@/components/AmbientTabController';
import { useOSActions, useOSData, useOSFocus, useOSMeta } from '@/components/OSProvider';
import { WaterBottleCard } from '@/components/WaterBottleCard';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  METRIC_TILE_CLASS,
  MONO_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import {
  computeBedtimeGuidance,
  computeTotalSleepNeedMin,
} from '@/lib/analytics/physiology';
import {
  formatDateLong,
  formatDateRelative,
  formatMinutes,
  formatTimeShort,
  getHourInTimeZone,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getRecoveryStatusLabel,
} from '@/lib/format';
import { elapsedFocusMs, formatElapsedClock } from '@/lib/focus/clock';
import { computeDailyLockInTargetMin, computeLockInStreak, sessionVerifiedMinutes } from '@/lib/lockin/analytics';
import { computeLockInRecoveryGuidance } from '@/lib/lockin/presets';
import { toNum } from '@/lib/math';
import { isImeComposing } from '@/lib/ui/ime';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import type { OSPayload, PersonalInsights, Task } from '@/types/os';

const GRID_CLASS = 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pt-2';

function greetingForHour(hour: number, name: string): string {
  const first = name.trim().split(/\s+/)[0] || 'Alex';
  if (hour < 12) return `Good morning, ${first}`;
  if (hour < 17) return `Good afternoon, ${first}`;
  return `Good evening, ${first}`;
}

function formatBedClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hours24 >= 12 ? 'p' : 'a';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')}${suffix}`;
}

function shortTime(iso: string | null | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const formatted = formatTimeShort(iso, timeZone);
  if (formatted === '—') return null;
  return formatted.replace(/\s*AM$/i, 'a').replace(/\s*PM$/i, 'p');
}

function pacingCueForScore(score: number | null): string | null {
  if (score == null) return null;
  if (score >= 67) return 'Green — ready for full focus blocks & planned training.';
  if (score >= 34) return 'Amber — steady focus blocks; trim a set if fatigue builds.';
  return 'Red — protect recovery; keep today light and intentional.';
}

function SkeletonCard({ tall = false }: { tall?: boolean }) {
  return (
    <div className={`${CARD_CLASS} motion-safe:animate-pulse`} aria-hidden="true">
      <div className="h-4 w-24 rounded bg-surface-container-high" />
      <div className={`${tall ? 'h-12 w-32' : 'h-8 w-36'} rounded bg-surface-container`} />
      <div className="h-1.5 w-full rounded-full bg-surface-container-high" />
      <div className="h-3 w-2/3 rounded bg-surface-container" />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div role="status" aria-label="Loading home" className={GRID_CLASS}>
      <div className="flex flex-col gap-4 lg:col-span-4">
        <SkeletonCard tall />
      </div>
      <div className="hidden justify-center lg:col-span-4 lg:flex" aria-hidden="true">
        <div className="recovery-aura-neutral aspect-[3/4] w-full max-w-sm rounded-2xl motion-safe:animate-pulse" />
      </div>
      <div className="flex flex-col gap-4 lg:col-span-4">
        <SkeletonCard />
        <SkeletonCard tall />
      </div>
      <span className="sr-only">Loading your day…</span>
    </div>
  );
}

function MorningReadinessCard({
  data,
  insights,
  simpleMode,
}: {
  data: OSPayload;
  insights: PersonalInsights | null;
  simpleMode: boolean;
}) {
  const { syncing } = useOSMeta();
  const { syncWhoop } = useOSActions();
  const [syncError, setSyncError] = useState<string | null>(null);

  const { primary, pendingCycle } = data.currentVitals;
  const recoveryScore = toNum(primary?.recovery_score);
  const sleepMin = toNum(primary?.sleep_duration_min);
  const strain = toNum(
    pendingCycle?.day_date === data.todayDate && toNum(pendingCycle.strain) != null
      ? pendingCycle.strain
      : primary?.strain,
  );
  const hrv = toNum(primary?.hrv_rmssd_milli);
  const rhr = toNum(primary?.resting_heart_rate);
  const efficiency = toNum(primary?.sleep_efficiency);
  const deep = toNum(primary?.deep_min);
  const rem = toNum(primary?.rem_min);
  const light = toNum(primary?.light_min);
  const spo2 = toNum(primary?.spo2_percentage);
  const skin = toNum(primary?.skin_temp_celsius);
  const needMin = computeTotalSleepNeedMin(primary);
  const sleepStart = shortTime(primary?.sleep_start, data.timezone);
  const sleepEnd = shortTime(primary?.sleep_end, data.timezone);
  const sleepWindow = sleepStart && sleepEnd ? `${sleepStart}–${sleepEnd}` : null;

  const bedtime = useMemo(
    () => computeBedtimeGuidance(data.allHistoryMetrics, primary, data.todayDate),
    [data.allHistoryMetrics, data.todayDate, primary],
  );
  const bedtimeLine =
    bedtime.state !== 'locked' && bedtime.bedMin != null
      ? `Target bed ${formatBedClock(bedtime.bedMin)}`
      : null;

  const zone =
    recoveryScore == null ? null : recoveryScore >= 67 ? 'green' : recoveryScore >= 34 ? 'amber' : 'red';
  const pacingCue = pacingCueForScore(recoveryScore);
  const showDate = primary != null && primary.day_date !== data.todayDate;
  const illness = insights?.illnessSignal;

  async function handleSync() {
    setSyncError(null);
    const res = await syncWhoop('incremental');
    if (!res.ok && res.code !== 'sync_in_progress') {
      setSyncError(res.error || 'WHOOP sync could not complete.');
    }
  }

  if (!data.whoop.connected) {
    return (
      <article className={CARD_CLASS}>
        <h2 className={TITLE_CLASS}>Readiness</h2>
        <p className="font-body text-[13px] leading-5 text-on-surface-muted">
          Connect WHOOP in Settings to see recovery, sleep, and daily pacing here.
        </p>
        <Link href="/settings#whoop-sync" className={`${SECONDARY_PILL_CLASS} self-start`}>
          Connect WHOOP
        </Link>
      </article>
    );
  }

  if (!primary) {
    return (
      <article className={CARD_CLASS}>
        <h2 className={TITLE_CLASS}>Readiness</h2>
        <p className="font-body text-[13px] leading-5 text-on-surface-variant">
          WHOOP is connected — waiting for your latest scored cycle.
        </p>
        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleSync()}
          className={`${SECONDARY_PILL_CLASS} self-start`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
          {syncing ? 'Syncing…' : 'Sync WHOOP'}
        </button>
        {syncError ? (
          <p role="alert" className="font-body text-[12px] text-on-surface-variant">
            {syncError}
          </p>
        ) : null}
      </article>
    );
  }

  return (
    <article className={CARD_CLASS}>
      <header className="flex items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Readiness</h2>
        {showDate ? (
          <span className="rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-0.5 font-mono text-[11px] text-on-surface-muted">
            {formatDateRelative(primary.day_date, data.todayDate)}
          </span>
        ) : null}
      </header>

      {/* Hero Recovery Number */}
      <div className="relative isolate">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-x-6 -top-4 h-28 ${
            zone === 'green'
              ? 'recovery-aura-green'
              : zone === 'amber'
                ? 'recovery-aura-amber'
                : zone === 'red'
                  ? 'recovery-aura-red'
                  : 'recovery-aura-neutral'
          }`}
        />
        <div className="relative flex items-baseline gap-3">
          <span
            className={`font-display text-[52px] leading-[56px] tabular-nums ${getRecoveryColorClass(recoveryScore)}`}
          >
            {recoveryScore != null ? `${Math.round(recoveryScore)}%` : '—'}
          </span>
          <span className="font-body text-[14px] text-on-surface-variant">
            {getRecoveryStatusLabel(recoveryScore)}
          </span>
        </div>
      </div>

      {/* Quiet Progress Bar */}
      <div
        role="progressbar"
        aria-label="WHOOP recovery"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(recoveryScore ?? 0)}
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${getRecoveryBgClass(recoveryScore)}`}
          style={{ width: `${Math.max(0, Math.min(100, recoveryScore ?? 0))}%` }}
        />
      </div>

      {/* Glance Row: Sleep (and Strain in Standard Mode) */}
      <dl className={`grid gap-2 ${simpleMode ? 'grid-cols-1' : 'grid-cols-2'}`}>
        <div className={METRIC_TILE_CLASS}>
          <dt className="font-body text-[12px] text-on-surface-muted">Sleep</dt>
          <dd className="font-mono text-[18px] leading-6 tabular-nums text-sleep-indigo">
            {formatMinutes(sleepMin)}
          </dd>
        </div>
        {!simpleMode ? (
          <div className={METRIC_TILE_CLASS}>
            <dt className="font-body text-[12px] text-on-surface-muted">Strain</dt>
            <dd className="font-mono text-[18px] leading-6 tabular-nums text-on-surface">
              {strain != null ? strain.toFixed(1) : '—'}
            </dd>
          </div>
        ) : null}
      </dl>

      {pacingCue ? (
        <p className="font-body text-[13px] leading-5 text-on-surface-variant text-pretty">
          {pacingCue}
        </p>
      ) : null}

      {illness?.active ? (
        <div className={`${INSET_CLASS} px-3.5 py-2.5`}>
          <p className="font-body text-[12px] leading-5 text-recovery-amber">
            {illness.consecutiveNights}-night physiological shift detected — keep today lighter.
          </p>
        </div>
      ) : null}

      {/* Progressive Disclosure for Full WHOOP Breakdown (Hidden in Simple Mode) */}
      {!simpleMode ? (
        <details className="group obsidian-disclosure border-t border-outline-subtle pt-3">
          <summary
            className={`flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 font-body text-[12px] text-on-surface-muted marker:hidden hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <span>Full WHOOP details</span>
            <ChevronDown
              className="h-3.5 w-3.5 transition-transform duration-150 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>

          <div className="mt-3 flex flex-col gap-3">
            <dl className="grid grid-cols-2 gap-2">
              <div className={METRIC_TILE_CLASS}>
                <dt className="font-body text-[11px] text-on-surface-muted">HRV</dt>
                <dd className="font-mono text-[14px] tabular-nums text-on-surface">
                  {hrv != null ? `${Math.round(hrv)} ms` : '—'}
                </dd>
              </div>
              <div className={METRIC_TILE_CLASS}>
                <dt className="font-body text-[11px] text-on-surface-muted">RHR</dt>
                <dd className="font-mono text-[14px] tabular-nums text-on-surface">
                  {rhr != null ? `${Math.round(rhr)} bpm` : '—'}
                </dd>
              </div>
              {deep != null ? (
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">Deep / REM</dt>
                  <dd className="font-mono text-[13px] tabular-nums text-sleep-indigo">
                    {formatMinutes(deep)} · {formatMinutes(rem)}
                  </dd>
                </div>
              ) : null}
              {efficiency != null || light != null ? (
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">Efficiency</dt>
                  <dd className="font-mono text-[14px] tabular-nums text-on-surface">
                    {efficiency != null ? `${Math.round(efficiency)}%` : '—'}
                  </dd>
                </div>
              ) : null}
              {spo2 != null ? (
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">SpO₂</dt>
                  <dd className="font-mono text-[14px] tabular-nums text-on-surface">
                    {spo2.toFixed(1)}%
                  </dd>
                </div>
              ) : null}
              {skin != null ? (
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">Skin Temp</dt>
                  <dd className="font-mono text-[14px] tabular-nums text-on-surface">
                    {skin.toFixed(1)}°C
                  </dd>
                </div>
              ) : null}
            </dl>

            {sleepWindow || needMin != null || bedtimeLine ? (
              <p className={MONO_CLASS}>
                {[
                  sleepWindow ? `Asleep ${sleepWindow}` : null,
                  needMin != null ? `Need ${formatMinutes(needMin)}` : null,
                  bedtimeLine,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </article>
  );
}

function MorningPrioritiesCard({ data }: { data: OSPayload }) {
  const { createTask, toggleTaskComplete } = useOSActions();
  const inputId = useId();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const todayDate = data.todayDate;
  const mits = useMemo(() => {
    return data.tasks
      .filter(
        (task: Task) =>
          task.is_priority === true &&
          task.scheduled_date === todayDate &&
          task.status !== 'archived',
      )
      .sort((a, b) => (a.priority_slot ?? 99) - (b.priority_slot ?? 99));
  }, [data.tasks, todayDate]);

  const occupiedSlots = new Set(
    mits
      .filter((t) => t.status === 'todo' || t.status === 'done')
      .map((t) => t.priority_slot)
      .filter((slot): slot is 1 | 2 | 3 => slot === 1 || slot === 2 || slot === 3),
  );
  const nextFreeSlot = ([1, 2, 3] as const).find((slot) => !occupiedSlots.has(slot)) ?? null;
  const completedCount = mits.filter((t) => t.status === 'done').length;

  function submitMit(event?: FormEvent) {
    event?.preventDefault();
    const title = draft.trim();
    if (!title || nextFreeSlot == null) return;
    setDraft('');
    setError(null);
    void createTask({
      title,
      is_priority: true,
      priority_slot: nextFreeSlot,
      scheduled_date: todayDate,
    }).then((res) => {
      if (!res.ok) setError(res.error || 'Could not add priority.');
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !isImeComposing(e)) {
      e.preventDefault();
      submitMit();
    }
  }

  return (
    <article className={CARD_CLASS}>
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className={TITLE_CLASS}>Today’s Top 3</h2>
          <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
            {completedCount}/3
          </span>
        </div>
        <Link
          href="/today"
          className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
        >
          All tasks →
        </Link>
      </header>

      {mits.length > 0 ? (
        <ul className="flex flex-col divide-y divide-outline-subtle/70">
          {mits.map((task, idx) => {
            const done = task.status === 'done';
            return (
              <li key={task.id} className="flex items-center gap-3 py-2.5 first:pt-0.5 last:pb-0.5">
                <button
                  type="button"
                  aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                  onClick={() => void toggleTaskComplete(task.id, !done)}
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${FOCUS_CLASS} ${
                    done
                      ? 'border-on-surface bg-on-surface text-background'
                      : 'border-outline text-transparent hover:border-on-surface'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                  0{task.priority_slot ?? idx + 1}
                </span>
                <span
                  className={`min-w-0 flex-1 truncate font-body text-[14px] ${
                    done ? 'text-on-surface-muted line-through' : 'text-on-surface'
                  }`}
                >
                  {task.title}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="font-body text-[13px] text-on-surface-muted">
          Pick up to three things that make today a win.
        </p>
      )}

      {nextFreeSlot != null ? (
        <form onSubmit={submitMit} className="flex items-center gap-2 pt-1">
          <label htmlFor={inputId} className="sr-only">
            Add priority {nextFreeSlot}
          </label>
          <input
            id={inputId}
            type="text"
            maxLength={160}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={`+ Priority ${nextFreeSlot}…`}
            className={`${INPUT_CLASS} min-h-10 flex-1 text-[13px]`}
          />
          {draft.trim() ? (
            <button
              type="submit"
              aria-label="Add priority"
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary hover:opacity-90 ${FOCUS_CLASS}`}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </form>
      ) : null}

      {error ? (
        <p role="alert" className="font-body text-[12px] text-recovery-amber">
          {error}
        </p>
      ) : null}
    </article>
  );
}

function HomeLockInCta({
  data,
  recoveryScore,
}: {
  data: OSPayload;
  recoveryScore: number | null;
}) {
  const { activeFocus } = useOSFocus();
  const isRunning = Boolean(activeFocus && activeFocus.pausedAt == null);
  const nowMs = useLiveNowMs(isRunning);

  const todayVerifiedMin = useMemo(
    () =>
      data.studySessions
        .filter((s) => s.day_date === data.todayDate)
        .reduce((acc, s) => acc + sessionVerifiedMinutes(s), 0),
    [data.studySessions, data.todayDate],
  );
  const targetMin = useMemo(() => computeDailyLockInTargetMin(recoveryScore), [recoveryScore]);
  const guidance = useMemo(() => computeLockInRecoveryGuidance(recoveryScore), [recoveryScore]);
  const streak = useMemo(
    () => computeLockInStreak(data.studySessions, data.todayDate),
    [data.studySessions, data.todayDate],
  );

  if (activeFocus) {
    const clock = formatElapsedClock(elapsedFocusMs(activeFocus, nowMs));
    return (
      <Link
        href="/today"
        className={`group flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-recovery-green/40 bg-surface px-5 py-3.5 text-on-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-[border-color,transform] duration-100 hover:border-recovery-green/70 active:scale-[0.99] ${FOCUS_CLASS}`}
      >
        <div className="flex min-w-0 flex-col text-left">
          <span className="inline-flex items-center gap-2 font-body text-[15px] font-semibold leading-5">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${isRunning ? 'bg-recovery-green' : 'bg-recovery-amber'}`}
            />
            <span className="truncate">{activeFocus.subject}</span>
          </span>
          <span className="mt-0.5 font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums">
            {clock} · {isRunning ? 'Locked in' : 'Paused'} · Return to session
          </span>
        </div>
        <ArrowRight
          className="h-4 w-4 shrink-0 text-recovery-green transition-transform duration-100 group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </Link>
    );
  }

  const subtitle =
    todayVerifiedMin > 0
      ? `${formatMinutes(todayVerifiedMin)} of ${formatMinutes(targetMin)} today${streak.currentDays > 0 ? ` · ${streak.currentDays}d streak` : ''}`
      : `${guidance.suggestedBlockMin}m blocks fit today · Malex Math, GED, Coding`;

  return (
    <Link
      href="/today"
      className={`group flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-primary px-5 py-3.5 text-on-primary transition-[opacity,transform] duration-100 hover:opacity-92 active:scale-[0.99] ${FOCUS_CLASS}`}
    >
      <div className="flex flex-col text-left">
        <span className="font-body text-[15px] font-semibold leading-5">Start Lock-In</span>
        <span className="font-mono text-[11px] leading-4 opacity-75 tabular-nums">{subtitle}</span>
      </div>
      <ArrowRight
        className="h-4 w-4 shrink-0 transition-transform duration-100 group-hover:translate-x-0.5"
        aria-hidden="true"
      />
    </Link>
  );
}

function HomeDashboard({ data, insights }: { data: OSPayload; insights: PersonalInsights | null }) {
  const { simpleMode } = useSimpleMode();
  const recoveryScore = toNum(data.currentVitals.primary?.recovery_score);
  const localHour = getHourInTimeZone(new Date(), data.timezone);
  const greeting = greetingForHour(localHour, data.profile.display_name || 'Alex');

  return (
    <>
      <header className="mb-5 flex flex-wrap items-baseline justify-between gap-2 border-b border-outline-subtle pb-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h1 className="font-headline text-[24px] leading-[30px] text-on-surface sm:text-[26px]">
            {formatDateLong(data.todayDate)}
          </h1>
          <span className="font-body text-[13px] text-on-surface-muted">{greeting}</span>
        </div>
        {!simpleMode ? (
          <Link
            href="/journal"
            className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Open Journal →
          </Link>
        ) : null}
      </header>

      <div className={GRID_CLASS}>
        {/* Left: Single Serene Morning Readiness Card */}
        <section aria-label="Morning readiness" className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <MorningReadinessCard data={data} insights={insights} simpleMode={simpleMode} />
        </section>

        {/* Center: Quiet 3D Aura Breathing Room */}
        <div className="hidden justify-center lg:col-span-4 lg:flex">
          <HologramMount
            recoveryScore={recoveryScore}
            whoopConnected={data.whoop.connected}
          />
        </div>

        {/* Right: Just the 3 Actions You Touch Every Day */}
        <section aria-label="Today's actions" className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <HomeLockInCta data={data} recoveryScore={recoveryScore} />

          <MorningPrioritiesCard data={data} />
          <WaterBottleCard variant="card" />
        </section>
      </div>
    </>
  );
}

export default function HomePage() {
  const { data, insights } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  return (
    <AppShell>
      {loading && !data ? (
        <HomeSkeleton />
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
          <HomeDashboard data={data} insights={insights} />
        </>
      ) : error ? (
        <section className={`${CARD_CLASS} mx-auto mt-10 w-full max-w-md`}>
          <h2 className={TITLE_CLASS}>Unable to load your overview</h2>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant text-pretty">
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
        <HomeSkeleton />
      )}
    </AppShell>
  );
}
