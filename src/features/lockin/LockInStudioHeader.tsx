'use client';

import { useMemo, useState } from 'react';
import { Camera, Moon, Pause, Play, ShieldCheck, Square } from 'lucide-react';
import { useLiveNowMs } from '@/components/AmbientTabController';
import { useOS, useOSActions, useOSFocus } from '@/components/OSProvider';
import { useToast } from '@/components/ui/ToastProvider';
import {
  FOCUS_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { MalexMathBridgeCard } from '@/features/lockin/MalexMathBridgeCard';
import { isMalexDesktopApp, postDesktopBridgeMessage } from '@/lib/desktop/bridge';
import { elapsedFocusMs, formatElapsedClock } from '@/lib/focus/clock';
import { formatMinutes } from '@/lib/format';
import { DEFAULT_LOCK_IN_PRESETS, sanitizeLockInPresets, type LockInPreset } from '@/lib/lockin/presets';

export function LockInStudioHeader() {
  const { data } = useOS();
  const { activeFocus } = useOSFocus();
  const { startFocus, pauseFocus, resumeFocus, completeFocus } = useOSActions();
  const { showToast } = useToast();

  const presets: LockInPreset[] = useMemo(() => {
    const raw = data?.profile.lock_in_presets;
    return raw ? sanitizeLockInPresets(raw) : [...DEFAULT_LOCK_IN_PRESETS];
  }, [data?.profile.lock_in_presets]);

  const [selectedKey, setSelectedKey] = useState<string>(presets[0]?.key ?? 'malex-math');
  const [customSubject, setCustomSubject] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [darkroom, setDarkroom] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const selectedPreset =
    presets.find((p) => p.key === selectedKey) ?? presets[0] ?? DEFAULT_LOCK_IN_PRESETS[0];

  const isRunning = Boolean(activeFocus && activeFocus.pausedAt == null);
  const nowMs = useLiveNowMs(isRunning);
  const elapsedMs = activeFocus ? elapsedFocusMs(activeFocus, nowMs) : 0;
  const displayClock = activeFocus ? formatElapsedClock(elapsedMs) : '00:00';

  const todayMetric = data?.currentVitals.primary;
  const recoveryScore =
    todayMetric?.recovery_score != null ? Number(todayMetric.recovery_score) : null;
  const idleThresholdMin = 3;

  // Today's verified study sessions (human-declared ground truth only)
  const todayStudySessions = useMemo(() => {
    if (!data) return [];
    const today = data.todayDate;
    return data.studySessions.filter((s) => s.day_date === today);
  }, [data]);

  const todayVerifiedMin = useMemo(() => {
    return todayStudySessions.reduce((acc, s) => {
      if (s.verified_sec != null && s.verified_sec > 0) return acc + Math.round(s.verified_sec / 60);
      return acc + Math.max(0, Number(s.duration_min ?? 0));
    }, 0);
  }, [todayStudySessions]);

  const todayTrimmedMin = useMemo(() => {
    const sec = todayStudySessions.reduce((acc, s) => acc + Math.max(0, Number(s.trimmed_idle_sec ?? 0)), 0);
    return Math.round(sec / 60);
  }, [todayStudySessions]);

  function handleStart(presetOverride?: LockInPreset) {
    const preset = presetOverride ?? selectedPreset;
    const subject =
      showCustomInput && customSubject.trim().length > 0
        ? customSubject.trim()
        : preset.label;
    startFocus({
      mode: preset.defaultMode,
      plannedMin: preset.defaultMode === 'stopwatch' ? null : preset.defaultPlannedMin,
      kind: preset.kind,
      subject,
    });
    postDesktopBridgeMessage('lockInStart', {
      presetKey: showCustomInput ? 'custom' : preset.key,
      subject,
      kind: preset.kind,
      mode: preset.defaultMode,
      plannedMin: preset.defaultMode === 'stopwatch' ? null : preset.defaultPlannedMin,
    });
    showToast({ message: `Lock-In started · ${subject}` });
  }

  async function handleFinish() {
    if (!activeFocus || submitting) return;
    setSubmitting(true);
    try {
      postDesktopBridgeMessage('lockInStop', { id: activeFocus.id });
      const res = await completeFocus({ focusRating: 5 });
      if (res.ok) {
        showToast({ message: `Session verified & logged · ${activeFocus.subject}` });
      } else if (res.error) {
        showToast({ message: res.error });
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleSnapNote() {
    if (isMalexDesktopApp()) {
      postDesktopBridgeMessage('openSnap', { subject: activeFocus?.subject ?? selectedPreset.label });
    } else {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    }
  }

  const activeSubject = activeFocus?.subject ?? selectedPreset.label;

  return (
    <section
      aria-label="Lock-In Studio"
      className="grid grid-cols-1 gap-6 lg:grid-cols-12"
    >
      {/* Left/Center Main Focus Stage (Concept 2 + Concept 5 optional OLED Darkroom) */}
      <div
        className={`flex flex-col justify-between rounded-2xl border p-6 transition-colors duration-200 lg:col-span-8 ${
          darkroom
            ? 'border-outline-subtle/70 bg-void'
            : 'border-outline-subtle bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
        }`}
      >
        {/* Top Preset Selector Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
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

          <button
            type="button"
            onClick={() => setDarkroom((v) => !v)}
            aria-pressed={darkroom}
            title="Toggle true-black OLED darkroom"
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-outline-subtle px-3 font-mono text-[11px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <Moon className="h-3 w-3" aria-hidden="true" />
            <span>{darkroom ? 'OLED On' : 'Darkroom'}</span>
          </button>
        </div>

        {showCustomInput ? (
          <div className="mt-4 max-w-sm">
            <label htmlFor="custom-lockin-subject" className="sr-only">
              Custom study subject
            </label>
            <input
              id="custom-lockin-subject"
              type="text"
              value={customSubject}
              onChange={(e) => setCustomSubject(e.target.value)}
              placeholder="Subject name (e.g. Calculus Proofs, GED Essay)..."
              className={INPUT_CLASS}
            />
          </div>
        ) : null}

        {/* Monumental Center Chronograph */}
        <div className="my-10 flex flex-col items-center text-center sm:my-12">
          <div className="font-mono text-[56px] leading-none font-normal tracking-[-0.03em] text-on-surface tabular-nums sm:text-[72px]">
            {displayClock}
          </div>

          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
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
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
            {!activeFocus ? (
              <button
                type="button"
                onClick={() => handleStart()}
                className={PRIMARY_PILL_CLASS}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Start Lock-In</span>
              </button>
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
                  onClick={() => void handleFinish()}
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
                  onClick={() => void handleFinish()}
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
              : 'Open MalexOS on Mac for top-of-screen floating bar & CGEventSource idle guard'}
          </span>
          <span>AirPods Pro 3 · Apple Focus</span>
        </div>
      </div>

      {/* Right Inspector Column: Malex Math Bridge + Session-Only Verified Activity */}
      <div className="flex flex-col gap-5 lg:col-span-4">
        <MalexMathBridgeCard recoveryScore={recoveryScore} />

        <section
          aria-label="Session-Only Verified Activity"
          className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
        >
          <header className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
              <h2 className={TITLE_CLASS}>Verified Today</h2>
            </div>
            <span className="font-mono text-[12px] text-on-surface tabular-nums">
              {formatMinutes(todayVerifiedMin)}
            </span>
          </header>

          {todayStudySessions.length === 0 ? (
            <p className="font-body text-[13px] leading-5 text-on-surface-muted">
              No completed Lock-In blocks today yet. Background browser tabs are ignored until you
              explicitly lock in.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {todayStudySessions.slice(0, 5).map((session) => {
                const mins =
                  session.verified_sec != null && session.verified_sec > 0
                    ? Math.round(session.verified_sec / 60)
                    : session.duration_min;
                return (
                  <li
                    key={session.id}
                    className={`${INSET_CLASS} flex items-center justify-between gap-2 px-3 py-2`}
                  >
                    <span className="truncate font-body text-[13px] text-on-surface">
                      {session.subject}
                    </span>
                    <span className="shrink-0 font-mono text-[12px] text-on-surface-variant tabular-nums">
                      {formatMinutes(mins)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-center justify-between border-t border-outline-subtle/70 pt-2.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
            <span>{todayTrimmedMin}m trimmed idle</span>
            <span>100% human-verified</span>
          </div>
        </section>
      </div>
    </section>
  );
}
