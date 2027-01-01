'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import {
  Camera,
  ExternalLink,
  Flame,
  Moon,
  Pause,
  Play,
  ShieldCheck,
  Square,
  Target,
} from 'lucide-react';
import { useLiveNowMs } from '@/components/AmbientTabController';
import { useOSActions, useOSData, useOSFocus } from '@/components/OSProvider';
import { useToast } from '@/components/ui/ToastProvider';
import {
  FOCUS_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { LockInReceiptDialog } from '@/features/lockin/LockInReceiptDialog';
import { MalexMathBridgeCard } from '@/features/lockin/MalexMathBridgeCard';
import { isMalexDesktopApp, postDesktopBridgeMessage } from '@/lib/desktop/bridge';
import { elapsedFocusMs, formatElapsedClock } from '@/lib/focus/clock';
import { formatMinutes } from '@/lib/format';
import {
  computeDailyLockInTargetMin,
  computeLockInStreak,
  computeSessionPurityPct,
  formatAppBreakdownChip,
  parseAppBreakdown,
  sessionVerifiedMinutes,
} from '@/lib/lockin/analytics';
import {
  computeLockInRecoveryGuidance,
  DEFAULT_LOCK_IN_PRESETS,
  sanitizeLockInPresets,
  type LockInPreset,
} from '@/lib/lockin/presets';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import type { FocusMode, Task } from '@/types/os';

interface DurationOption {
  key: string;
  label: string;
  mode: FocusMode;
  plannedMin: number | null;
}

const DURATION_OPTIONS: readonly DurationOption[] = [
  { key: 'flow', label: 'Flow', mode: 'stopwatch', plannedMin: null },
  { key: '25', label: '25m', mode: 'pomodoro', plannedMin: 25 },
  { key: '45', label: '45m', mode: 'countdown', plannedMin: 45 },
  { key: '60', label: '60m', mode: 'countdown', plannedMin: 60 },
];

export function LockInStudioHeader() {
  const { data } = useOSData();
  const { activeFocus } = useOSFocus();
  const { startFocus, pauseFocus, resumeFocus, discardFocus, completeFocus, toggleTaskComplete } =
    useOSActions();
  const { showToast } = useToast();
  const { simpleMode } = useSimpleMode();

  const presets: LockInPreset[] = useMemo(() => {
    const raw = data?.profile.lock_in_presets;
    return raw ? sanitizeLockInPresets(raw) : [...DEFAULT_LOCK_IN_PRESETS];
  }, [data?.profile.lock_in_presets]);

  const [selectedKey, setSelectedKey] = useState<string>(presets[0]?.key ?? 'malex-math');
  const [durationOverride, setDurationOverride] = useState<DurationOption | null>(null);
  const [linkedMitId, setLinkedMitId] = useState<string | null>(null);
  const [customSubject, setCustomSubject] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [darkroom, setDarkroom] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptElapsedMs, setReceiptElapsedMs] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const selectedPreset =
    presets.find((p) => p.key === selectedKey) ?? presets[0] ?? DEFAULT_LOCK_IN_PRESETS[0];

  const resolvedDuration: DurationOption = useMemo(() => {
    if (durationOverride) return durationOverride;
    if (selectedPreset.defaultMode === 'stopwatch') {
      return DURATION_OPTIONS[0];
    }
    const planned = selectedPreset.defaultPlannedMin ?? 50;
    const match = DURATION_OPTIONS.find((d) => d.plannedMin === planned);
    return match ?? { key: `${planned}`, label: `${planned}m`, mode: selectedPreset.defaultMode, plannedMin: planned };
  }, [durationOverride, selectedPreset]);

  const openMits: Task[] = useMemo(() => {
    if (!data) return [];
    return data.tasks
      .filter(
        (task) =>
          task.is_priority === true &&
          task.scheduled_date === data.todayDate &&
          task.status === 'todo',
      )
      .sort((a, b) => (a.priority_slot ?? 99) - (b.priority_slot ?? 99));
  }, [data]);

  const activeLinkedTask: Task | null = useMemo(() => {
    if (!data) return null;
    const id = activeFocus?.taskId ?? linkedMitId;
    if (!id) return null;
    return data.tasks.find((t) => t.id === id) ?? null;
  }, [activeFocus?.taskId, data, linkedMitId]);

  const isRunning = Boolean(activeFocus && activeFocus.pausedAt == null);
  const nowMs = useLiveNowMs(isRunning);
  const elapsedMs = activeFocus ? elapsedFocusMs(activeFocus, nowMs) : 0;
  const remainingMs =
    activeFocus && activeFocus.mode !== 'stopwatch' && activeFocus.plannedMin != null && activeFocus.plannedMin > 0
      ? Math.max(0, activeFocus.plannedMin * 60_000 - elapsedMs)
      : null;
  const isCountdownComplete = Boolean(
    activeFocus && activeFocus.mode !== 'stopwatch' && remainingMs === 0,
  );
  const displayClock = activeFocus
    ? activeFocus.mode !== 'stopwatch' && remainingMs != null && remainingMs > 0
      ? formatElapsedClock(remainingMs)
      : formatElapsedClock(elapsedMs)
    : resolvedDuration.plannedMin != null
      ? formatElapsedClock(resolvedDuration.plannedMin * 60_000)
      : '00:00';

  const todayMetric = data?.currentVitals.primary;
  const recoveryScore =
    todayMetric?.recovery_score != null ? Number(todayMetric.recovery_score) : null;
  const guidance = useMemo(() => computeLockInRecoveryGuidance(recoveryScore), [recoveryScore]);
  const dailyTargetMin = useMemo(() => computeDailyLockInTargetMin(recoveryScore), [recoveryScore]);
  const idleThresholdMin = 3;

  // Today's verified study sessions (human-declared ground truth only)
  const todayStudySessions = useMemo(() => {
    if (!data) return [];
    const today = data.todayDate;
    return data.studySessions.filter((s) => s.day_date === today);
  }, [data]);

  const todayVerifiedMin = useMemo(() => {
    return todayStudySessions.reduce((acc, s) => acc + sessionVerifiedMinutes(s), 0);
  }, [todayStudySessions]);

  const todayTrimmedMin = useMemo(() => {
    const sec = todayStudySessions.reduce(
      (acc, s) => acc + Math.max(0, Number(s.trimmed_idle_sec ?? 0)),
      0,
    );
    return Math.round(sec / 60);
  }, [todayStudySessions]);

  const streak = useMemo(() => {
    if (!data) {
      return { currentDays: 0, activeToday: false, totalMinutes7d: 0, sessionsToday: 0 };
    }
    return computeLockInStreak(data.studySessions, data.todayDate);
  }, [data]);

  // Semantic <progress> ring fill (0-100)
  const ringPct = useMemo(() => {
    if (!activeFocus) {
      return dailyTargetMin > 0 ? Math.min(100, Math.round((todayVerifiedMin / dailyTargetMin) * 100)) : 0;
    }
    if (activeFocus.mode !== 'stopwatch' && activeFocus.plannedMin && activeFocus.plannedMin > 0) {
      return Math.min(100, Math.round((elapsedMs / (activeFocus.plannedMin * 60_000)) * 100));
    }
    // Stopwatch / Flow mode fills smoothly toward WHOOP-suggested block duration
    const milestoneMs = Math.max(15, guidance.suggestedBlockMin) * 60_000;
    return Math.min(100, Math.round((elapsedMs / milestoneMs) * 100));
  }, [activeFocus, dailyTargetMin, elapsedMs, guidance.suggestedBlockMin, todayVerifiedMin]);

  const ringFillColor = useMemo(() => {
    if (isCountdownComplete || (activeFocus && ringPct >= 100)) return 'var(--recovery-green)';
    if (activeFocus?.pausedAt) return 'var(--recovery-amber)';
    if (isRunning) return 'var(--recovery-green)';
    return 'var(--on-surface)';
  }, [activeFocus, isCountdownComplete, isRunning, ringPct]);

  const dailyPct =
    dailyTargetMin > 0 ? Math.min(100, Math.round((todayVerifiedMin / dailyTargetMin) * 100)) : 0;

  function handleStart(options?: { presetOverride?: LockInPreset; openLaunchUrl?: boolean }) {
    const preset = options?.presetOverride ?? selectedPreset;
    const chosenTask = linkedMitId ? openMits.find((m) => m.id === linkedMitId) ?? null : null;
    const subject =
      showCustomInput && customSubject.trim().length > 0
        ? customSubject.trim()
        : chosenTask && !showCustomInput && !options?.presetOverride
          ? chosenTask.title
          : preset.label;

    startFocus({
      mode: resolvedDuration.mode,
      plannedMin: resolvedDuration.mode === 'stopwatch' ? null : resolvedDuration.plannedMin,
      kind: preset.kind,
      subject,
      taskId: chosenTask?.id ?? null,
      goalId: chosenTask?.goal_id ?? null,
      isLockIn: true,
      presetKey: showCustomInput ? null : preset.key,
    });

    if (options?.openLaunchUrl && preset.launchUrl) {
      window.open(preset.launchUrl, '_blank', 'noopener,noreferrer');
    }

    showToast({ message: `Lock-In started · ${subject}` });
  }

  function handleOpenReceipt() {
    if (!activeFocus) return;
    setReceiptElapsedMs(elapsedFocusMs(activeFocus));
    setReceiptOpen(true);
  }

  async function handleSaveReceipt(payload: {
    focusRating: number;
    notes: string;
    completeLinkedTask: boolean;
    allowShort: boolean;
  }) {
    if (!activeFocus || submitting) return;
    setSubmitting(true);
    const subject = activeFocus.subject;
    const linkedTaskId = activeFocus.taskId;
    try {
      const res = await completeFocus({
        focusRating: payload.focusRating,
        notes: payload.notes || null,
        allowShort: payload.allowShort,
      });
      if (res.ok) {
        if (payload.completeLinkedTask && linkedTaskId) {
          await toggleTaskComplete(linkedTaskId, true);
        }
        setReceiptOpen(false);
        setLinkedMitId(null);
        showToast({ message: `Session verified & logged · ${subject}` });
      } else if (res.error) {
        showToast({ message: res.error });
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleDiscardReceipt() {
    discardFocus();
    setReceiptOpen(false);
    showToast({ message: 'Focus block discarded' });
  }

  function handleSnapNote() {
    if (isMalexDesktopApp()) {
      postDesktopBridgeMessage('openSnap', { subject: activeFocus?.subject ?? selectedPreset.label });
    } else {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    }
  }

  const activeSubject =
    activeFocus?.subject ??
    (showCustomInput && customSubject.trim()
      ? customSubject.trim()
      : activeLinkedTask
        ? activeLinkedTask.title
        : selectedPreset.label);

  const auraClass =
    guidance.zone === 'green'
      ? 'recovery-aura-green'
      : guidance.zone === 'amber'
        ? 'recovery-aura-amber'
        : guidance.zone === 'red'
          ? 'recovery-aura-red'
          : 'recovery-aura-neutral';

  const ringStyle = {
    '--ring-value': ringPct,
    '--ring-fill': ringFillColor,
  } as CSSProperties;

  return (
    <>
      <section aria-label="Lock-In Studio" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Center Main Focus Stage */}
        <div
          className={`relative flex flex-col justify-between overflow-hidden rounded-2xl border p-6 transition-colors duration-200 lg:col-span-8 ${
            darkroom
              ? 'border-outline-subtle/70 bg-void'
              : 'border-outline-subtle bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
          }`}
        >
          {/* Daily Momentum Micro-Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-subtle/70 pb-3.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
              <span className="text-on-surface">
                {formatMinutes(todayVerifiedMin)}{' '}
                <span className="text-on-surface-muted">/ {formatMinutes(dailyTargetMin)} today</span>
              </span>
              {streak.currentDays > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 text-on-surface-variant">
                  <Flame className="h-3 w-3 text-recovery-amber" aria-hidden="true" />
                  <span>
                    {streak.currentDays}d streak{!streak.activeToday ? ' · keep alive' : ''}
                  </span>
                </span>
              ) : null}
              {!simpleMode ? (
                <span className="hidden text-on-surface-muted sm:inline">
                  Suggested {guidance.suggestedBlockMin}m blocks
                </span>
              ) : null}
            </div>

            {!simpleMode ? (
              <button
                type="button"
                onClick={() => setDarkroom((v) => !v)}
                aria-pressed={darkroom}
                title="Toggle true-black OLED darkroom"
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle px-2.5 font-mono text-[11px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <Moon className="h-3 w-3" aria-hidden="true" />
                <span>{darkroom ? 'OLED On' : 'Darkroom'}</span>
              </button>
            ) : null}
          </div>

          {/* Preset Selector Bar */}
          {!activeFocus ? (
            <div className="mt-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lock-In subjects">
                {presets.map((preset) => {
                  const selected = !showCustomInput && selectedKey === preset.key;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => {
                        setShowCustomInput(false);
                        setSelectedKey(preset.key);
                        setDurationOverride(null);
                      }}
                      aria-pressed={selected}
                      className={`inline-flex min-h-9 items-center rounded-full border px-3.5 font-body text-[13px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
                        selected
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setShowCustomInput((v) => !v)}
                  aria-pressed={showCustomInput}
                  className={`inline-flex min-h-9 items-center rounded-full border px-3 font-mono text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
                    showCustomInput
                      ? 'border-outline bg-surface-container-high text-on-surface'
                      : 'border-outline-subtle bg-surface-container-lowest text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  + Custom
                </button>
              </div>

              {/* Mode / Duration + MIT Binding Strip */}
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="obsidian-segmented"
                  role="group"
                  aria-label="Session duration mode"
                >
                  {DURATION_OPTIONS.map((opt) => {
                    const active =
                      resolvedDuration.mode === opt.mode &&
                      resolvedDuration.plannedMin === opt.plannedMin;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDurationOverride(opt)}
                        className={`min-h-7 rounded-full px-2.5 font-mono text-[11px] transition-colors ${FOCUS_CLASS} ${
                          active
                            ? 'bg-surface-container-high text-on-surface'
                            : 'text-on-surface-muted hover:text-on-surface'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {!simpleMode && openMits.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-on-surface-muted">
                      <Target className="h-3 w-3" aria-hidden="true" />
                      MIT:
                    </span>
                    {openMits.slice(0, 3).map((mit, idx) => {
                      const bound = linkedMitId === mit.id;
                      return (
                        <button
                          key={mit.id}
                          type="button"
                          aria-pressed={bound}
                          onClick={() => setLinkedMitId(bound ? null : mit.id)}
                          className={`inline-flex max-w-[180px] min-h-7 items-center gap-1 rounded-full border px-2.5 font-body text-[11px] transition-colors ${FOCUS_CLASS} ${
                            bound
                              ? 'border-recovery-green/50 bg-recovery-green/12 text-on-surface'
                              : 'border-outline-subtle bg-surface-container-lowest text-on-surface-muted hover:border-outline hover:text-on-surface'
                          }`}
                        >
                          <span className="font-mono text-[10px] opacity-70">
                            0{mit.priority_slot ?? idx + 1}
                          </span>
                          <span className="truncate">{mit.title}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {showCustomInput ? (
                <div className="max-w-sm">
                  <label htmlFor="custom-lockin-subject" className="sr-only">
                    Custom study subject
                  </label>
                  <input
                    id="custom-lockin-subject"
                    type="text"
                    value={customSubject}
                    onChange={(e) => setCustomSubject(e.target.value)}
                    placeholder="Subject name (e.g. Calculus Proofs, GED Essay)…"
                    className={INPUT_CLASS}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Monumental Center Chronograph Ring */}
          <div className="relative my-7 flex flex-col items-center text-center sm:my-9">
            {!darkroom ? (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-0 top-1/2 h-64 -translate-y-1/2 ${auraClass}`}
              />
            ) : null}

            <div className="lockin-ring-wrapper relative">
              <progress
                value={ringPct}
                max={100}
                aria-label={
                  activeFocus
                    ? `${activeSubject} session progress`
                    : `Daily Lock-In target progress`
                }
                aria-valuetext={
                  activeFocus
                    ? `${displayClock} elapsed (${ringPct}%)`
                    : `${formatMinutes(todayVerifiedMin)} of ${formatMinutes(dailyTargetMin)} today (${dailyPct}%)`
                }
                style={ringStyle}
                className="lockin-progress-ring"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-5"
              >
                <span className="font-mono text-[10px] tracking-[0.14em] text-on-surface-muted uppercase">
                  {isCountdownComplete
                    ? 'Block complete'
                    : isRunning
                      ? activeFocus?.mode === 'stopwatch'
                        ? 'Flow active'
                        : 'Remaining'
                      : activeFocus
                        ? 'Paused'
                        : resolvedDuration.mode === 'stopwatch'
                          ? `${dailyPct}% daily goal`
                          : `${resolvedDuration.label} block`}
                </span>
                <div className="mt-1 font-mono text-[44px] leading-none font-normal tracking-[-0.03em] text-on-surface tabular-nums sm:text-[52px]">
                  {displayClock}
                </div>
                <span className="mt-2 max-w-[170px] truncate font-body text-[12px] text-on-surface-variant">
                  {activeSubject}
                </span>
              </div>
            </div>

            <div className="relative mt-5 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isRunning
                    ? 'bg-recovery-green'
                    : activeFocus
                      ? 'bg-recovery-amber'
                      : 'bg-outline'
                }`}
                aria-hidden="true"
              />
              <span className="text-on-surface">{activeSubject}</span>
              <span>·</span>
              <span>
                {isRunning
                  ? 'Verified Active'
                  : activeFocus
                    ? 'Paused'
                    : 'Human-Declared Ground Truth'}
              </span>
              <span>·</span>
              <span>Idle Guard {idleThresholdMin}m</span>
            </div>

            {/* Primary Action Strip */}
            <div className="relative mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {!activeFocus ? (
                <>
                  <button
                    type="button"
                    data-focus-start=""
                    onClick={() => handleStart()}
                    className={PRIMARY_PILL_CLASS}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>
                      Start Lock-In
                      {resolvedDuration.plannedMin ? ` · ${resolvedDuration.plannedMin}m` : ''}
                    </span>
                  </button>
                  {selectedPreset.launchUrl && !showCustomInput ? (
                    <button
                      type="button"
                      onClick={() => handleStart({ openLaunchUrl: true })}
                      className={SECONDARY_PILL_CLASS}
                    >
                      <span>Start &amp; Open {selectedPreset.label}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </>
              ) : isRunning ? (
                <>
                  <button
                    type="button"
                    onClick={() => pauseFocus()}
                    className={SECONDARY_PILL_CLASS}
                  >
                    <Pause className="h-4 w-4" aria-hidden="true" />
                    <span>Pause</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSnapNote}
                    className={PRIMARY_PILL_CLASS}
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    <span>Snap Note (⌘⇧R)</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleOpenReceipt}
                    className={SECONDARY_PILL_CLASS}
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>End Session</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => resumeFocus()}
                    className={PRIMARY_PILL_CLASS}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>Resume</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSnapNote}
                    className={SECONDARY_PILL_CLASS}
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    <span>Snap Note</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleOpenReceipt}
                    className={SECONDARY_PILL_CLASS}
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>End Session</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Bottom Quiet Telemetry Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-subtle/70 pt-3 font-mono text-[11px] text-on-surface-muted tabular-nums">
            <span>
              {isMalexDesktopApp()
                ? 'Top Floating Lock-In Bar synced · Apple Focus hook armed'
                : 'Open MalexOS on Mac for top floating bar & CGEventSource idle guard'}
            </span>
            <span>AirPods Pro 3 · Apple Focus</span>
          </div>
        </div>

        {/* Right Inspector Column: Malex Math Bridge + Verified Today */}
        <div className="flex flex-col gap-5 lg:col-span-4">
          <MalexMathBridgeCard recoveryScore={recoveryScore} />

          <section
            aria-label="Session-Only Verified Activity"
            className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
          >
            <header className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-recovery-green" aria-hidden="true" />
                <h2 className={TITLE_CLASS}>Verified Today</h2>
              </div>
              <span className="font-mono text-[12px] text-on-surface tabular-nums">
                {formatMinutes(todayVerifiedMin)} / {formatMinutes(dailyTargetMin)}
              </span>
            </header>

            <div className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high">
              <div
                className="h-full rounded-full bg-recovery-green/85 transition-[width] duration-200"
                style={{ width: `${dailyPct}%` }}
              />
            </div>

            {todayStudySessions.length === 0 ? (
              <p className="font-body text-[13px] leading-5 text-on-surface-muted">
                No completed Lock-In blocks today yet. Background tabs stay ignored until you
                explicitly lock in.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {todayStudySessions.slice(0, 6).map((session) => {
                  const mins = sessionVerifiedMinutes(session);
                  const purity = computeSessionPurityPct(session);
                  const breakdown = parseAppBreakdown(session.app_breakdown);
                  return (
                    <li
                      key={session.id}
                      className={`${INSET_CLASS} flex flex-col gap-1.5 px-3 py-2.5`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-body text-[13px] font-medium text-on-surface">
                          {session.subject}
                        </span>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          {purity != null ? (
                            <span
                              className={
                                purity >= 90 ? 'text-recovery-green' : 'text-on-surface-muted'
                              }
                            >
                              {purity}% pure
                            </span>
                          ) : null}
                          <span className="text-on-surface-variant">{formatMinutes(mins)}</span>
                        </div>
                      </div>

                      {breakdown.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {breakdown.slice(0, 3).map((slice) => (
                            <span
                              key={`${slice.app}-${slice.domain ?? ''}`}
                              className="rounded-md border border-outline-subtle bg-surface px-1.5 py-0.5 font-mono text-[10px] text-on-surface-muted tabular-nums"
                            >
                              {formatAppBreakdownChip(slice)}
                            </span>
                          ))}
                        </div>
                      ) : session.notes ? (
                        <p className="truncate font-body text-[11px] text-on-surface-muted">
                          {session.notes}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex items-center justify-between border-t border-outline-subtle/70 pt-2.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
              <span>{todayTrimmedMin}m trimmed idle</span>
              <span>
                {streak.totalMinutes7d > 0
                  ? `${formatMinutes(streak.totalMinutes7d)} / 7d`
                  : '100% human-verified'}
              </span>
            </div>
          </section>
        </div>
      </section>

      <LockInReceiptDialog
        open={receiptOpen}
        session={activeFocus}
        elapsedMs={receiptElapsedMs}
        linkedTask={activeLinkedTask}
        submitting={submitting}
        onClose={() => setReceiptOpen(false)}
        onSave={handleSaveReceipt}
        onDiscard={handleDiscardReceipt}
      />
    </>
  );
}
