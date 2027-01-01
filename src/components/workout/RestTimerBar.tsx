'use client';

import { useEffect, useRef, useState } from 'react';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { playQuietFocusChime } from '@/lib/focus-alerts';

export const REST_PRESETS_SEC = [60, 90, 120, 180] as const;
export const REST_CAP_MS = 30 * 60 * 1000;

const DEFAULT_REST_TARGET_SEC = 90;

const chipClass = `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3 font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS}`;
const controlClass = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;

export function clampRestTarget(sec: number): number {
  if (!Number.isFinite(sec)) return DEFAULT_REST_TARGET_SEC;
  return Math.min(600, Math.max(15, Math.round(sec)));
}

export function shouldStartRestOnSet(
  wasDone: boolean,
  isNowDone: boolean,
  isWarmup: boolean,
): boolean {
  return !wasDone && isNowDone && !isWarmup;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatCountdown(remainingSec: number): string {
  const safe = Math.max(0, remainingSec);
  return `${pad2(Math.floor(safe / 60))}:${pad2(safe % 60)}`;
}

function restClockMs(now: number, restPausedAt: number | null): number {
  return restPausedAt != null && Number.isFinite(restPausedAt) ? restPausedAt : now;
}

function elapsedRestMs(lastSetDoneAt: number, now: number, restPausedAt: number | null): number {
  return Math.max(0, restClockMs(now, restPausedAt) - lastSetDoneAt);
}

function remainingRestSec(
  lastSetDoneAt: number,
  restTargetSec: number,
  now: number,
  restPausedAt: number | null,
): number {
  const elapsedSec = Math.floor(elapsedRestMs(lastSetDoneAt, now, restPausedAt) / 1000);
  return Math.max(0, restTargetSec - elapsedSec);
}

function isRestShortcutBlocked(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable]'));
}

export function RestTimerBar({
  lastSetDoneAt,
  restTargetSec,
  restPausedAt,
  audioChimeEnabled,
  onAdjust,
  onSetTarget,
  onPauseToggle,
  onReset,
  onSkip,
}: {
  lastSetDoneAt: number;
  restTargetSec: number;
  restPausedAt: number | null;
  audioChimeEnabled: boolean;
  onAdjust: (delta: number) => void;
  onSetTarget: (sec: number) => void;
  onPauseToggle: () => void;
  onReset: () => void;
  onSkip: () => void;
}) {
  const targetSec = clampRestTarget(restTargetSec);
  const paused = restPausedAt != null && Number.isFinite(restPausedAt);
  const [now, setNow] = useState(() => Date.now());
  const prevRemainingRef = useRef<number | null>(null);
  const cycleRef = useRef(lastSetDoneAt);

  useEffect(() => {
    if (paused) return;
    const isHidden = () =>
      document.visibilityState === 'hidden' || document.documentElement.dataset.malexBg === '1';
    let id: number | null = null;
    const stop = () => {
      if (id != null) {
        window.clearInterval(id);
        id = null;
      }
    };
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t - lastSetDoneAt >= REST_CAP_MS || isHidden()) stop();
    };
    const start = () => {
      if (id != null || isHidden()) return;
      if (Date.now() - lastSetDoneAt >= REST_CAP_MS) return;
      id = window.setInterval(tick, 1000);
    };
    const onVisibility = () => {
      if (isHidden()) {
        stop();
      } else {
        setNow(Date.now());
        start();
      }
    };
    const snapId = window.setTimeout(() => setNow(Date.now()), 0);
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('malex-desktop', onVisibility);
    return () => {
      window.clearTimeout(snapId);
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('malex-desktop', onVisibility);
    };
  }, [lastSetDoneAt, paused]);

  const elapsedMs = elapsedRestMs(lastSetDoneAt, now, restPausedAt);
  const remainingSec = remainingRestSec(lastSetDoneAt, targetSec, now, restPausedAt);
  const capped = now - lastSetDoneAt >= REST_CAP_MS;

  useEffect(() => {
    if (capped) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.code !== 'Space') return;
      if (event.repeat) return;
      if (event.isComposing || event.keyCode === 229) return;
      if (isRestShortcutBlocked(event.target)) return;
      event.preventDefault();
      onPauseToggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capped, onPauseToggle]);

  useEffect(() => {
    if (cycleRef.current !== lastSetDoneAt) {
      cycleRef.current = lastSetDoneAt;
      prevRemainingRef.current = remainingSec;
      return;
    }
    const prev = prevRemainingRef.current;
    prevRemainingRef.current = remainingSec;
    if (prev != null && prev > 0 && remainingSec <= 0 && audioChimeEnabled) {
      try {
        playQuietFocusChime();
      } catch {
        // Autoplay can be blocked until a user gesture; stay quiet.
      }
    }
  }, [audioChimeEnabled, lastSetDoneAt, remainingSec]);

  if (capped) return null;

  const progress = Math.min(1, Math.max(0, elapsedMs / (targetSec * 1000)));
  const countdown = remainingSec <= 0 ? 'Rest done' : formatCountdown(remainingSec);

  return (
    <section
      aria-label="Rest timer"
      className="flex w-full flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-3"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p
          aria-live="polite"
          aria-label={remainingSec <= 0 ? 'Rest done' : `Rest remaining ${formatCountdown(remainingSec)}`}
          className="font-mono text-[32px] leading-9 tabular-nums text-on-surface"
        >
          {countdown}
        </p>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Rest presets">
          {REST_PRESETS_SEC.map((preset) => {
            const active = targetSec === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => onSetTarget(preset)}
                className={`${chipClass} ${
                  active
                    ? 'border-on-surface bg-surface-container-high text-on-surface'
                    : 'border-outline-subtle bg-transparent text-on-surface-muted hover:border-outline hover:text-on-surface'
                }`}
              >
                {preset}s
              </button>
            );
          })}
        </div>
      </div>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={targetSec}
        aria-valuenow={Math.min(targetSec, Math.floor(elapsedMs / 1000))}
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
      >
        <div
          className="h-full rounded-full bg-on-surface transition-[width] duration-100"
          style={{ width: `${progress * 100}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onAdjust(-15)}
          aria-label="Shorten rest by 15 seconds"
          className={controlClass}
        >
          -15s
        </button>
        <button
          type="button"
          onClick={() => onAdjust(15)}
          aria-label="Extend rest by 15 seconds"
          className={controlClass}
        >
          +15s
        </button>
        <button
          type="button"
          onClick={onPauseToggle}
          aria-pressed={paused}
          aria-label={paused ? 'Resume rest timer' : 'Pause rest timer'}
          className={controlClass}
        >
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          onClick={onReset}
          aria-label="Reset rest timer"
          className={controlClass}
        >
          Reset
        </button>
        <button
          type="button"
          onClick={onSkip}
          aria-label="Skip rest timer"
          className={controlClass}
        >
          Skip
        </button>
      </div>
    </section>
  );
}
