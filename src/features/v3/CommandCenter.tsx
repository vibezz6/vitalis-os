'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Flame,
  Monitor,
  Moon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import { useLiveNowMs } from '@/components/AmbientTabController';
import { useOSActions, useOSFocus, useOSMeta } from '@/components/OSProvider';
import { WaterBottleCard } from '@/components/WaterBottleCard';
import { useToast } from '@/components/ui/ToastProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  METRIC_TILE_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { DayHistorySnapsPanel } from '@/features/snaps/DayHistorySnapsPanel';
import { elapsedFocusMs, formatElapsedClock } from '@/lib/focus/clock';
import {
  formatDateLong,
  formatMinutes,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getRecoveryStatusLabel,
} from '@/lib/format';
import { DEFAULT_LOCK_IN_PRESETS, sanitizeLockInPresets } from '@/lib/lockin/presets';
import { toNum } from '@/lib/math';
import { isImeComposing } from '@/lib/ui/ime';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import {
  computeActivityIntelligence,
  computeAutopilotBriefing,
  type AutopilotAction,
} from '@/lib/v3/autopilot';
import type { OSPayload, PersonalInsights, Task } from '@/types/os';

function greetingForHour(hour: number, name: string): string {
  const first = name.trim().split(/\s+/)[0] || 'Alex';
  if (hour < 12) return `Good morning, ${first}`;
  if (hour < 17) return `Good afternoon, ${first}`;
  return `Good evening, ${first}`;
}

function accentBadgeClass(accent: AutopilotAction['accent']): string {
  switch (accent) {
    case 'green':
      return 'border-recovery-green/35 bg-recovery-green/10 text-recovery-green';
    case 'amber':
      return 'border-recovery-amber/35 bg-recovery-amber/10 text-recovery-amber';
    case 'indigo':
      return 'border-sleep-indigo/35 bg-sleep-indigo/10 text-sleep-indigo';
    case 'cyan':
      return 'border-water-cyan/35 bg-water-cyan/10 text-water-cyan';
    default:
      return 'border-outline-subtle bg-surface-container-low text-on-surface-muted';
  }
}

export function CommandCenter({
  data,
  insights,
}: {
  data: OSPayload;
  insights: PersonalInsights | null;
}) {
  const router = useRouter();
  const { syncing } = useOSMeta();
  const { activeFocus, startFocus, pauseFocus, resumeFocus } = useOSFocus();
  const {
    createTask,
    toggleTaskComplete,
    toggleHabit,
    logWater,
    undoWater,
    logStudySession,
    syncWhoop,
  } = useOSActions();
  const { showToast, dismissToast } = useToast();
  const { simpleMode } = useSimpleMode();

  const mitInputId = useId();
  const [mitDraft, setMitDraft] = useState('');
  const [mitError, setMitError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const isRunning = Boolean(activeFocus && activeFocus.pausedAt == null);
  const nowMs = useLiveNowMs(isRunning);
  const liveClock = activeFocus ? formatElapsedClock(elapsedFocusMs(activeFocus, nowMs)) : null;

  const briefing = useMemo(() => computeAutopilotBriefing(data), [data]);
  const activityIntel = useMemo(() => computeActivityIntelligence(data), [data]);
  const presets = useMemo(() => {
    const raw = data.profile.lock_in_presets;
    return raw ? sanitizeLockInPresets(raw) : [...DEFAULT_LOCK_IN_PRESETS];
  }, [data.profile.lock_in_presets]);

  const todayDate = data.todayDate;
  const greeting = greetingForHour(briefing.localHour, data.profile.display_name || 'Alex');
  const primary = data.currentVitals.primary;
  const sleepMin = toNum(primary?.sleep_duration_min);
  const hrvMs = toNum(primary?.hrv_rmssd_milli);
  const illness = insights?.illnessSignal;

  const todayMits = useMemo(() => {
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
    todayMits
      .filter((t) => t.status === 'todo' || t.status === 'done')
      .map((t) => t.priority_slot)
      .filter((slot): slot is 1 | 2 | 3 => slot === 1 || slot === 2 || slot === 3),
  );
  const nextFreeSlot = ([1, 2, 3] as const).find((slot) => !occupiedSlots.has(slot)) ?? null;

  async function executeAutopilotAction(action: AutopilotAction) {
    if (busyAction) return;
    switch (action.kind) {
      case 'resume_focus':
        if (activeFocus?.pausedAt) {
          resumeFocus();
          showToast({ message: `Resumed · ${activeFocus.subject}` });
        }
        router.push('/today');
        return;

      case 'sleep_sanctuary':
        window.dispatchEvent(
          new CustomEvent('malex-desktop', { detail: { name: 'openSleepSanctuary' } }),
        );
        return;

      case 'harvest_deep_work': {
        const mins = action.unloggedMinutes ?? briefing.unloggedDeepWorkMin;
        if (mins < 5) return;
        setBusyAction('harvest');
        try {
          const res = await logStudySession({
            day_date: todayDate,
            subject: 'Mac Deep Work',
            kind: 'deep_work',
            duration_min: mins,
            is_lock_in: true,
            verified_sec: mins * 60,
            notes: 'Claimed from 24/7 Mac deep-work activity',
          });
          if (res.ok) showToast({ message: `Claimed +${mins}m Mac deep work` });
          else if (res.error) showToast({ message: res.error });
        } finally {
          setBusyAction(null);
        }
        return;
      }

      case 'start_mit_focus': {
        const mins = action.durationMin ?? briefing.suggestedBlockMin;
        const subject = action.taskTitle ?? 'Deep work';
        startFocus({
          subject,
          kind: 'deep_work',
          mode: 'countdown',
          plannedMin: mins,
          taskId: action.taskId ?? null,
          isLockIn: true,
        });
        showToast({ message: `Locked in ${mins}m · ${subject}` });
        router.push('/today');
        return;
      }

      case 'start_preset_focus': {
        const preset =
          presets.find((p) => p.key === action.presetKey) ?? presets[0] ?? DEFAULT_LOCK_IN_PRESETS[0];
        const mins = action.durationMin ?? briefing.suggestedBlockMin;
        startFocus({
          subject: preset.label,
          kind: preset.kind,
          mode: preset.defaultMode,
          plannedMin: preset.defaultMode === 'stopwatch' ? null : mins,
          isLockIn: true,
          presetKey: preset.key,
        });
        showToast({ message: `Locked in · ${preset.label}` });
        router.push('/today');
        return;
      }

      case 'log_water': {
        const ml = action.waterMl ?? data.hydration.bottleSizeMl ?? 500;
        void logWater(ml, todayDate).then((res) => {
          if (!res.ok) dismissToast();
        });
        showToast({
          message: '+1 bottle logged',
          action: {
            label: 'Undo',
            onClick: () => {
              void undoWater(todayDate);
            },
          },
        });
        return;
      }

      case 'clear_habits':
      case 'add_first_mit':
        if (action.href) router.push(action.href);
        return;
    }
  }

  function submitMit(event?: FormEvent) {
    event?.preventDefault();
    const title = mitDraft.trim();
    if (!title || nextFreeSlot == null) return;
    setMitDraft('');
    setMitError(null);
    void createTask({
      title,
      is_priority: true,
      priority_slot: nextFreeSlot,
      scheduled_date: todayDate,
    }).then((res) => {
      if (!res.ok) setMitError(res.error || 'Could not add priority.');
    });
  }

  function onMitKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !isImeComposing(e)) {
      e.preventDefault();
      submitMit();
    }
  }

  function startFocusForTask(task: Task) {
    const mins =
      task.estimate_min && task.estimate_min >= 15 && task.estimate_min <= 90
        ? task.estimate_min
        : briefing.suggestedBlockMin;
    startFocus({
      subject: task.title,
      kind: 'deep_work',
      mode: 'countdown',
      plannedMin: mins,
      taskId: task.id,
      goalId: task.goal_id,
      isLockIn: true,
    });
    showToast({ message: `Locked in ${mins}m · ${task.title}` });
    router.push('/today');
  }

  const score = briefing.executionScore;
  const desktopConnected = Boolean(data.desktopStatus?.connected);
  const trackingPaused = Boolean(data.desktopStatus?.trackingPaused);
  const dailyPct = Math.min(
    100,
    Math.round((briefing.todayVerifiedMin / Math.max(1, briefing.dailyTargetMin)) * 100),
  );

  return (
    <div className="flex flex-col gap-6 pt-1">
      {/* Top Greeting Header */}
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-outline-subtle pb-4">
        <div>
          <h1 className="font-headline text-[26px] leading-[32px] text-on-surface text-balance">
            {greeting}
          </h1>
          <p className="mt-1 font-body text-[13px] text-on-surface-muted">
            {formatDateLong(todayDate)}
            {briefing.streakDays > 0 ? ` · ${briefing.streakDays}d Lock-In streak` : ''}
            {briefing.targetBedtimeClock ? ` · Target bed ${briefing.targetBedtimeClock}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {briefing.overdueTaskCount > 0 ? (
            <Link
              href="/tasks"
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-recovery-amber/35 bg-recovery-amber/10 px-3 font-mono text-[11px] text-recovery-amber hover:bg-recovery-amber/15 ${FOCUS_CLASS}`}
            >
              <span>{briefing.overdueTaskCount} carryover</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          ) : null}
          <Link href="/snaps" className={SECONDARY_PILL_CLASS}>
            Day Feed →
          </Link>
        </div>
      </header>

      {/* Hero: 24/7 Autopilot Next Best Action + Daily Execution Score */}
      <section
        aria-label="Autopilot command"
        className="grid grid-cols-1 gap-5 lg:grid-cols-12"
      >
        <div className={`${CARD_CLASS} v3-bento-card justify-between lg:col-span-8`}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${accentBadgeClass(
                  briefing.nextBestAction.accent,
                )}`}
              >
                <Zap className="h-3 w-3" aria-hidden="true" />
                <span>Autopilot · {briefing.nextBestAction.eyebrow}</span>
              </span>
              {briefing.recoveryScore != null ? (
                <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                  <span className={getRecoveryColorClass(briefing.recoveryScore)}>
                    {Math.round(briefing.recoveryScore)}% recovery
                  </span>{' '}
                  · {briefing.suggestedBlockMin}m optimal blocks
                </span>
              ) : null}
            </div>

            <div>
              <h2 className="font-headline text-[22px] leading-[28px] text-on-surface sm:text-[24px]">
                {briefing.nextBestAction.title}
              </h2>
              <p className="mt-1 max-w-2xl font-body text-[13px] leading-5 text-on-surface-variant text-pretty">
                {briefing.nextBestAction.subtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              disabled={busyAction != null}
              onClick={() => void executeAutopilotAction(briefing.nextBestAction)}
              className={`${PRIMARY_PILL_CLASS} min-h-11 px-5 text-[13px]`}
            >
              <span>
                {busyAction ? 'Working…' : briefing.nextBestAction.ctaLabel}
              </span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {briefing.runnerUps.map((alt) => (
              <button
                key={`${alt.kind}-${alt.title}`}
                type="button"
                disabled={busyAction != null}
                onClick={() => void executeAutopilotAction(alt)}
                className={SECONDARY_PILL_CLASS}
              >
                {alt.ctaLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Daily Execution Score */}
        <div className={`${CARD_CLASS} v3-bento-card justify-between lg:col-span-4`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-on-surface-muted">
                Execution Score
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-display text-[40px] leading-[44px] tabular-nums text-on-surface">
                  {score.overall}
                </span>
                <span className="font-mono text-[12px] text-on-surface-muted">/100</span>
              </div>
              <p className="mt-0.5 font-body text-[12px] text-on-surface-variant">{score.label}</p>
            </div>
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-2 pt-1">
            {[
              { label: 'Focus', value: score.focus, bar: 'bg-recovery-green' },
              { label: 'MITs', value: score.priorities, bar: 'bg-on-surface' },
              { label: 'Body', value: score.body, bar: 'bg-water-cyan' },
              { label: 'Attention', value: score.attention, bar: 'bg-sleep-indigo' },
            ].map((pillar) => (
              <div key={pillar.label} className="flex flex-col gap-1">
                <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-on-surface-muted">
                  <dt>{pillar.label}</dt>
                  <dd className="text-on-surface-variant">{pillar.value}%</dd>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high">
                  <div
                    className={`h-full rounded-full ${pillar.bar}`}
                    style={{ width: `${pillar.value}%` }}
                  />
                </div>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Live 24/7 Bento Strip: Body + Mac Attention + Focus Sprints */}
      <section aria-label="Live telemetry" className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {/* Card 1: Body & Pacing */}
        <article className={`${CARD_CLASS} v3-bento-card justify-between`}>
          <header className="flex items-center justify-between gap-2">
            <h2 className={TITLE_CLASS}>Body &amp; Pacing</h2>
            <Link
              href="/charts"
              className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Vitals →
            </Link>
          </header>

          {!data.whoop.connected ? (
            <div className="flex flex-col gap-3">
              <p className="font-body text-[13px] text-on-surface-muted">
                Connect WHOOP to auto-tune block lengths and sleep protection.
              </p>
              <Link href="/settings#whoop-sync" className={`${SECONDARY_PILL_CLASS} self-start`}>
                Connect WHOOP
              </Link>
            </div>
          ) : !primary ? (
            <div className="flex flex-col gap-3">
              <p className="font-body text-[13px] text-on-surface-muted">
                Waiting for today’s scored WHOOP cycle.
              </p>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void syncWhoop('incremental')}
                className={`${SECONDARY_PILL_CLASS} self-start`}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                {syncing ? 'Syncing…' : 'Sync WHOOP'}
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-baseline gap-3">
                <span
                  className={`font-display text-[38px] leading-[42px] tabular-nums ${getRecoveryColorClass(
                    briefing.recoveryScore,
                  )}`}
                >
                  {briefing.recoveryScore != null ? `${Math.round(briefing.recoveryScore)}%` : '—'}
                </span>
                <span className="font-body text-[13px] text-on-surface-variant">
                  {getRecoveryStatusLabel(briefing.recoveryScore)}
                </span>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high">
                <div
                  className={`h-full rounded-full ${getRecoveryBgClass(briefing.recoveryScore)}`}
                  style={{ width: `${Math.max(0, Math.min(100, briefing.recoveryScore ?? 0))}%` }}
                />
              </div>

              <dl className="grid grid-cols-2 gap-2">
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">Sleep</dt>
                  <dd className="font-mono text-[15px] tabular-nums text-sleep-indigo">
                    {formatMinutes(sleepMin)}
                  </dd>
                </div>
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">HRV</dt>
                  <dd className="font-mono text-[15px] tabular-nums text-on-surface">
                    {hrvMs != null ? `${Math.round(hrvMs)} ms` : '—'}
                  </dd>
                </div>
              </dl>

              <p className="font-mono text-[11px] text-on-surface-muted">
                {briefing.pacingPlan.headline}
                {briefing.pacingPlan.hrv7dAvg != null && briefing.pacingPlan.hrv14dAvg != null
                  ? ` · HRV 7d ${Math.round(briefing.pacingPlan.hrv7dAvg)} vs 14d ${Math.round(briefing.pacingPlan.hrv14dAvg)} ms`
                  : ''}
              </p>

              {illness?.active ? (
                <p className="rounded-xl border border-recovery-amber/35 bg-recovery-amber/10 px-3 py-2 font-body text-[12px] text-recovery-amber">
                  {illness.consecutiveNights}-night physiological shift — keep blocks light.
                </p>
              ) : null}
            </>
          )}
        </article>

        {/* Card 2: 24/7 Mac Attention */}
        <article className={`${CARD_CLASS} v3-bento-card justify-between`}>
          <header className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <Monitor className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
              <h2 className={TITLE_CLASS}>24/7 Activity</h2>
            </span>
            <Link
              href="/activity"
              className={`inline-flex items-center gap-1.5 font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  !desktopConnected
                    ? 'bg-outline'
                    : trackingPaused
                      ? 'bg-recovery-amber'
                      : 'bg-recovery-green'
                }`}
              />
              <span>Inspect →</span>
            </Link>
          </header>

          {!activityIntel.hasTelemetry ? (
            <div className="flex flex-col gap-3">
              <p className="font-body text-[13px] leading-5 text-on-surface-muted">
                {desktopConnected
                  ? 'Mac companion connected. Deep-work blocks and peak hours roll in as you work.'
                  : 'Pair MalexOS.app to see live deep work, drift leaks, and biological peak hours.'}
              </p>
              <Link href="/activity" className={`${SECONDARY_PILL_CLASS} self-start`}>
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                Open Activity
              </Link>
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-2">
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">Mac Deep Work</dt>
                  <dd className="font-mono text-[16px] tabular-nums text-recovery-green">
                    {formatMinutes(activityIntel.todayDeepMin)}
                  </dd>
                </div>
                <div className={METRIC_TILE_CLASS}>
                  <dt className="font-body text-[11px] text-on-surface-muted">Deep Share</dt>
                  <dd className="font-mono text-[16px] tabular-nums text-on-surface">
                    {activityIntel.todayDeepSharePct != null ? `${activityIntel.todayDeepSharePct}%` : '—'}
                  </dd>
                </div>
              </dl>

              <div className={`${INSET_CLASS} flex flex-col gap-1 px-3 py-2.5`}>
                <div className="flex items-center justify-between font-mono text-[11px] text-on-surface-muted">
                  <span>Peak window</span>
                  <span className="text-on-surface">
                    {activityIntel.peakFocusWindowLabel ?? 'Learning…'}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-on-surface-muted">
                  <span>Drift today</span>
                  <span
                    className={
                      activityIntel.todayDriftMin >= 20
                        ? 'text-recovery-amber'
                        : 'text-on-surface-variant'
                    }
                  >
                    {activityIntel.todayDriftMin > 0 ? formatMinutes(activityIntel.todayDriftMin) : 'Clean'}
                  </span>
                </div>
              </div>

              {activityIntel.unloggedDeepWorkMin >= 25 ? (
                <button
                  type="button"
                  disabled={busyAction != null}
                  onClick={() =>
                    void executeAutopilotAction({
                      kind: 'harvest_deep_work',
                      eyebrow: 'Mac',
                      title: 'Claim',
                      subtitle: '',
                      ctaLabel: 'Claim',
                      accent: 'green',
                      unloggedMinutes: activityIntel.unloggedDeepWorkMin,
                    })
                  }
                  className={`${SECONDARY_PILL_CLASS} w-full justify-center border-recovery-green/40 text-recovery-green hover:border-recovery-green`}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Claim +{activityIntel.unloggedDeepWorkMin}m unlogged deep work
                </button>
              ) : null}
            </>
          )}
        </article>

        {/* Card 3: Focus & Instant Sprints */}
        <article className={`${CARD_CLASS} v3-bento-card justify-between`}>
          <header className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <Target className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
              <h2 className={TITLE_CLASS}>Lock-In</h2>
            </span>
            <Link
              href="/today"
              className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Studio →
            </Link>
          </header>

          {activeFocus ? (
            <div className="flex flex-col gap-3">
              <div className={`${INSET_CLASS} flex items-center justify-between gap-3 px-3.5 py-3`}>
                <div className="min-w-0">
                  <p className="truncate font-body text-[13px] font-medium text-on-surface">
                    {activeFocus.subject}
                  </p>
                  <p className="font-mono text-[22px] leading-7 tabular-nums text-recovery-green">
                    {liveClock}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => (activeFocus.pausedAt ? resumeFocus() : pauseFocus())}
                  aria-label={activeFocus.pausedAt ? 'Resume focus' : 'Pause focus'}
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-outline bg-surface text-on-surface hover:bg-surface-container-high ${FOCUS_CLASS}`}
                >
                  {activeFocus.pausedAt ? (
                    <Play className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Pause className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <Link href="/today" className={`${PRIMARY_PILL_CLASS} w-full justify-center`}>
                Open Active Session →
              </Link>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between font-mono text-[12px] tabular-nums">
                  <span className="text-on-surface">
                    {formatMinutes(briefing.todayVerifiedMin)}{' '}
                    <span className="text-on-surface-muted">/ {formatMinutes(briefing.dailyTargetMin)}</span>
                  </span>
                  {briefing.streakDays > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-recovery-green">
                      <Flame className="h-3 w-3" aria-hidden="true" />
                      {briefing.streakDays}d
                    </span>
                  ) : null}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high">
                  <div
                    className="h-full rounded-full bg-recovery-green transition-[width] duration-200"
                    style={{ width: `${dailyPct}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {presets.slice(0, 4).map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => {
                      startFocus({
                        subject: preset.label,
                        kind: preset.kind,
                        mode: preset.defaultMode,
                        plannedMin:
                          preset.defaultMode === 'stopwatch'
                            ? null
                            : preset.defaultPlannedMin ?? briefing.suggestedBlockMin,
                        isLockIn: true,
                        presetKey: preset.key,
                      });
                      showToast({ message: `Locked in · ${preset.label}` });
                      router.push('/today');
                    }}
                    className={`inline-flex min-h-9 items-center justify-center truncate rounded-xl border border-outline-subtle bg-surface-container-low px-2.5 font-body text-[12px] font-medium text-on-surface-variant transition-colors hover:border-outline hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </article>
      </section>

      {/* Main Action Grid: MITs with 1-Tap Focus + Live Habits / Snaps / Water */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
          {/* Today's Top 3 MITs with 1-Tap Lock-In */}
          <article className={CARD_CLASS}>
            <header className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h2 className={TITLE_CLASS}>Today’s Top 3</h2>
                <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                  {briefing.completedMitCount}/3
                </span>
              </div>
              <Link
                href="/tasks"
                className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Full Task Engine ({briefing.openTaskCount}) →
              </Link>
            </header>

            {todayMits.length > 0 ? (
              <ul className="flex flex-col divide-y divide-outline-subtle/70">
                {todayMits.map((task, idx) => {
                  const done = task.status === 'done';
                  return (
                    <li
                      key={task.id}
                      className="flex items-center gap-3 py-2.5 first:pt-0.5 last:pb-0.5"
                    >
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
                      {!done ? (
                        <button
                          type="button"
                          onClick={() => startFocusForTask(task)}
                          className={`inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-mono text-[11px] text-on-surface-variant transition-colors hover:border-outline hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          <span>Focus</span>
                        </button>
                      ) : null}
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
                <label htmlFor={mitInputId} className="sr-only">
                  Add priority {nextFreeSlot}
                </label>
                <input
                  id={mitInputId}
                  type="text"
                  maxLength={160}
                  value={mitDraft}
                  onChange={(e) => setMitDraft(e.target.value)}
                  onKeyDown={onMitKeyDown}
                  placeholder={`+ Priority ${nextFreeSlot}…`}
                  className={`${INPUT_CLASS} min-h-10 flex-1 text-[13px]`}
                />
                {mitDraft.trim() ? (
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

            {mitError ? (
              <p role="alert" className="font-body text-[12px] text-recovery-amber">
                {mitError}
              </p>
            ) : null}
          </article>

          {/* Compact Visual Day Log (Screenshots right on Home!) */}
          <DayHistorySnapsPanel
            mode="compact"
            selectedDate={todayDate}
            timezone={data.timezone}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:col-span-5">
          {/* Time-Windowed Habits Due Right Now */}
          {!simpleMode && briefing.dueHabits.length > 0 ? (
            <article className={CARD_CLASS}>
              <header className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <h2 className={TITLE_CLASS}>
                    {briefing.dueWindow[0].toUpperCase()}
                    {briefing.dueWindow.slice(1)} Habits
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {briefing.dueHabitsRemaining} left
                  </span>
                </div>
                <Link
                  href="/goals"
                  className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  All goals →
                </Link>
              </header>

              <ul className="flex flex-col gap-1">
                {briefing.dueHabits.slice(0, 6).map(({ habit, completed }) => (
                  <li key={habit.id}>
                    <button
                      type="button"
                      onClick={() => void toggleHabit(habit.id, todayDate, !completed)}
                      className={`flex min-h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors hover:bg-surface-container-low ${FOCUS_CLASS}`}
                    >
                      <CheckCircle2
                        className={`h-4 w-4 shrink-0 ${
                          completed ? 'text-recovery-green' : 'text-outline'
                        }`}
                        aria-hidden="true"
                      />
                      <span
                        className={`truncate font-body text-[13px] ${
                          completed ? 'text-on-surface-muted line-through' : 'text-on-surface'
                        }`}
                      >
                        {habit.name}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </article>
          ) : null}

          <WaterBottleCard variant="card" />

          {briefing.isPastWindDown ? (
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('malex-desktop', { detail: { name: 'openSleepSanctuary' } }),
                )
              }
              className={`flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-sleep-indigo/40 bg-surface px-4 py-3 text-left transition-colors hover:border-sleep-indigo ${FOCUS_CLASS}`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Moon className="h-4 w-4 text-sleep-indigo" aria-hidden="true" />
                <span className="font-body text-[13px] font-medium text-on-surface">
                  Enter Sleep Sanctuary
                </span>
              </span>
              <span className="font-mono text-[11px] text-sleep-indigo">Wind down →</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
