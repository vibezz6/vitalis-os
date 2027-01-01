'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useOS } from '@/components/OSProvider';
import {
  FOCUS_CLASS,
  INSET_CLASS,
  QUIET_PILL_CLASS,
  SECONDARY_PILL_CLASS,
} from '@/components/ui/tokens';
import {
  playQuietFocusChime,
  readFocusAlertPrefs,
  sendFocusCompleteNotification,
} from '@/lib/focus-alerts';
import type { ActiveFocusSession } from '@/types/os';

const STRIP_BTN_CLASS = SECONDARY_PILL_CLASS;
const QUIET_ACTION_CLASS = QUIET_PILL_CLASS;
const RATING_BTN_CLASS = `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS}`;
const SAVE_BTN_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline bg-surface-container-low px-3 font-body text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`;
const FOCUS_RATINGS = [1, 2, 3, 4, 5] as const;

function toNum(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

function formatElapsedClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (totalSeconds >= 3600) {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return formatMmSs(totalSeconds);
}

export function computeElapsedMs(focus: ActiveFocusSession, nowMs: number): number {
  if (focus.pausedAt) return focus.accumulatedMs;
  return focus.accumulatedMs + Math.max(0, nowMs - Date.parse(focus.startedAt));
}

export function formatFocusClock(focus: ActiveFocusSession, nowMs: number): string {
  const elapsedMs = computeElapsedMs(focus, nowMs);
  if ((focus.mode === 'countdown' || focus.mode === 'pomodoro') && focus.plannedMin) {
    const plannedMs = focus.plannedMin * 60_000;
    if (elapsedMs > plannedMs) {
      return `+${formatMmSs((elapsedMs - plannedMs) / 1000)}`;
    }
    return formatMmSs(Math.ceil((plannedMs - elapsedMs) / 1000));
  }
  return formatElapsedClock(elapsedMs);
}

function recoveryDotColor(score: number): string {
  if (score >= 67) return '#1FD66C';
  if (score >= 34) return '#F59E0B';
  return '#EF4444';
}

function getFocusNowSnapshot(): number {
  return Math.floor(Date.now() / 1000) * 1000;
}

function getFocusNowServerSnapshot(): number {
  return 0;
}

type LiveNowListener = () => void;

const liveNowListeners = new Set<LiveNowListener>();
let liveNowIntervalId: number | null = null;
let liveNowBoundWindow: Window | null = null;
let nativeSurfaceHidden = false;
let liveNowAttrObserver: MutationObserver | null = null;

function readMalexDesktopVisibility(event: Event): { hidden: boolean } | null {
  const detail = (event as CustomEvent<{ name?: string; payload?: { hidden?: boolean } } | undefined>)
    .detail;
  if (detail?.name !== 'visibility') return null;
  return { hidden: Boolean(detail.payload?.hidden) };
}

function isLiveNowSurfaceHidden(): boolean {
  if (typeof document === 'undefined') return true;
  return (
    document.visibilityState === 'hidden' ||
    document.documentElement.dataset.malexBg === '1' ||
    nativeSurfaceHidden
  );
}

function emitLiveNowTick(): void {
  for (const listener of liveNowListeners) listener();
}

function stopLiveNowInterval(): void {
  if (liveNowIntervalId == null) return;
  window.clearInterval(liveNowIntervalId);
  liveNowIntervalId = null;
}

function startLiveNowInterval(): void {
  if (typeof window === 'undefined') return;
  if (liveNowIntervalId != null) return;
  if (liveNowListeners.size === 0) return;
  if (isLiveNowSurfaceHidden()) return;
  liveNowIntervalId = window.setInterval(() => {
    if (isLiveNowSurfaceHidden()) {
      stopLiveNowInterval();
      return;
    }
    emitLiveNowTick();
  }, 1000);
}

function syncLiveNowClock(emitImmediate: boolean): void {
  if (liveNowListeners.size === 0) {
    stopLiveNowInterval();
    return;
  }
  if (isLiveNowSurfaceHidden()) {
    stopLiveNowInterval();
    return;
  }
  if (emitImmediate) emitLiveNowTick();
  startLiveNowInterval();
}

function onLiveNowVisibilityChange(): void {
  if (document.visibilityState === 'visible' && document.documentElement.dataset.malexBg !== '1') {
    nativeSurfaceHidden = false;
  }
  syncLiveNowClock(!isLiveNowSurfaceHidden());
}

function onLiveNowDesktopEvent(event: Event): void {
  const visibility = readMalexDesktopVisibility(event);
  if (!visibility) return;
  nativeSurfaceHidden = visibility.hidden;
  syncLiveNowClock(!visibility.hidden);
}

function bindLiveNowSurfaceListeners(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  if (liveNowBoundWindow === window) return;
  if (liveNowBoundWindow) {
    liveNowBoundWindow.document.removeEventListener('visibilitychange', onLiveNowVisibilityChange);
    liveNowBoundWindow.removeEventListener('malex-desktop', onLiveNowDesktopEvent);
    liveNowAttrObserver?.disconnect();
    liveNowAttrObserver = null;
  }
  liveNowBoundWindow = window;
  document.addEventListener('visibilitychange', onLiveNowVisibilityChange);
  window.addEventListener('malex-desktop', onLiveNowDesktopEvent);
  if (typeof MutationObserver !== 'undefined') {
    liveNowAttrObserver = new MutationObserver(() => {
      syncLiveNowClock(!isLiveNowSurfaceHidden());
    });
    liveNowAttrObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-malex-bg'],
    });
  }
}

function subscribeLiveNowClock(onStoreChange: LiveNowListener): () => void {
  bindLiveNowSurfaceListeners();
  liveNowListeners.add(onStoreChange);
  if (liveNowListeners.size === 1) {
    startLiveNowInterval();
  }
  return () => {
    liveNowListeners.delete(onStoreChange);
    if (liveNowListeners.size === 0) {
      stopLiveNowInterval();
    }
  };
}

export function useLiveNowMs(live: boolean): number {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!live) return () => undefined;
      return subscribeLiveNowClock(onStoreChange);
    },
    [live],
  );
  return useSyncExternalStore(subscribe, getFocusNowSnapshot, getFocusNowServerSnapshot);
}

function buildFaviconSvg(recoveryScore: number | null): string {
  const recoveryDot =
    recoveryScore != null
      ? `<circle cx="24.5" cy="24.5" r="3.25" fill="${recoveryDotColor(recoveryScore)}"/>`
      : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#0E0E0E"/><circle cx="16" cy="16" r="10" fill="none" stroke="#2A292D" stroke-width="1.5"/><circle cx="16" cy="16" r="3.5" fill="#E5E2E1"/>${recoveryDot}</svg>`;
}

export function AmbientTabController() {
  const pathname = usePathname();
  const { data, activeFocus, pauseFocus, resumeFocus, completeFocus, discardFocus } = useOS();
  const liveFocus = Boolean(activeFocus && !activeFocus.pausedAt);
  const nowMs = useLiveNowMs(liveFocus && pathname !== '/today');
  const [finishOpen, setFinishOpen] = useState(false);
  const [focusRating, setFocusRating] = useState<number | null>(null);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [focusShort, setFocusShort] = useState(false);
  const notifiedSessionIdRef = useRef<string | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const stripVisible = Boolean(activeFocus && pathname !== '/today');

  const fireFocusCompleteAlert = useCallback((session: ActiveFocusSession) => {
    if (notifiedSessionIdRef.current === session.id) return;
    notifiedSessionIdRef.current = session.id;
    const skipDesktopHiddenChime =
      document.documentElement.dataset.malexBg === '1' &&
      Boolean((window as { malexDesktop?: unknown }).malexDesktop);
    if (skipDesktopHiddenChime) return;
    const prefs = readFocusAlertPrefs();
    if (prefs.sound) playQuietFocusChime();
    if (prefs.notify && session.plannedMin != null) {
      sendFocusCompleteNotification(session.subject, session.plannedMin);
    }
  }, []);

  const activeFocusId = activeFocus?.id ?? null;
  const [trackedFocusId, setTrackedFocusId] = useState(activeFocusId);
  if (activeFocusId !== trackedFocusId) {
    setTrackedFocusId(activeFocusId);
    setFinishOpen(false);
    setFocusRating(null);
    setFocusError(null);
    setFocusShort(false);
  }

  const todayDate = data?.todayDate ?? null;
  const tasks = data?.tasks ?? [];
  const openMitCount =
    todayDate == null
      ? 0
      : tasks.filter(
          (task) =>
            task.status === 'todo' && task.is_priority && task.scheduled_date === todayDate,
        ).length;
  const recoveryScore = toNum(data?.currentVitals.primary?.recovery_score);
  const clockStr = activeFocus ? formatFocusClock(activeFocus, nowMs) : '';
  const elapsedMs = activeFocus ? computeElapsedMs(activeFocus, nowMs) : 0;
  const overtimeDone = Boolean(
    activeFocus &&
      activeFocus.mode !== 'stopwatch' &&
      activeFocus.plannedMin != null &&
      elapsedMs >= activeFocus.plannedMin * 60_000,
  );

  useEffect(() => {
    if (!activeFocus || activeFocus.pausedAt) return;
    if (activeFocus.mode === 'stopwatch' || activeFocus.plannedMin == null) return;
    if (elapsedMs < activeFocus.plannedMin * 60_000) return;
    fireFocusCompleteAlert(activeFocus);
  }, [activeFocus, elapsedMs, fireFocusCompleteAlert]);

  useEffect(() => {
    if (!activeFocus || activeFocus.pausedAt) return;
    if (activeFocus.mode === 'stopwatch' || activeFocus.plannedMin == null) return;
    const plannedMs = activeFocus.plannedMin * 60_000;
    const delayMs = Math.max(0, plannedMs - computeElapsedMs(activeFocus, Date.now()));
    const timeoutId = window.setTimeout(() => {
      fireFocusCompleteAlert(activeFocus);
    }, delayMs);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [activeFocus, fireFocusCompleteAlert]);

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const syncMalexBg = () => {
      const browserHidden = document.visibilityState !== 'visible';
      const hidden = browserHidden || nativeSurfaceHidden;
      document.documentElement.dataset.malexBg = hidden ? '1' : '0';
    };

    const onDesktopVisibility = (event: Event) => {
      const visibility = readMalexDesktopVisibility(event);
      if (!visibility) return;
      nativeSurfaceHidden = visibility.hidden;
      syncMalexBg();
    };

    if (document.documentElement.dataset.malexBg === '1' && document.visibilityState === 'visible') {
      nativeSurfaceHidden = true;
    }
    syncMalexBg();
    document.addEventListener('visibilitychange', syncMalexBg);
    window.addEventListener('malex-desktop', onDesktopVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncMalexBg);
      window.removeEventListener('malex-desktop', onDesktopVisibility);
    };
  }, []);

  useEffect(() => {
    if (pathname === '/today' && liveFocus) return;
    if (activeFocus) {
      document.title = activeFocus.pausedAt
        ? `Paused ${clockStr} · ${activeFocus.subject} · MalexOS`
        : `${clockStr} · ${activeFocus.subject} · MalexOS`;
      return;
    }
    if (recoveryScore != null) {
      document.title =
        openMitCount > 0
          ? `${Math.round(recoveryScore)}% · ${openMitCount} open · MalexOS`
          : `${Math.round(recoveryScore)}% · MalexOS`;
      return;
    }
    document.title = openMitCount > 0 ? `${openMitCount} open · MalexOS` : 'MalexOS';
  }, [activeFocus, clockStr, liveFocus, openMitCount, pathname, recoveryScore]);

  useEffect(() => {
    if (pathname !== '/today' || !activeFocus || activeFocus.pausedAt) return;

    const applyTodayTick = () => {
      const tickNow = Date.now();
      const nextClock = formatFocusClock(activeFocus, tickNow);
      document.title = `${nextClock} · ${activeFocus.subject} · MalexOS`;
      if (activeFocus.mode === 'stopwatch' || activeFocus.plannedMin == null) return;
      if (computeElapsedMs(activeFocus, tickNow) < activeFocus.plannedMin * 60_000) return;
      fireFocusCompleteAlert(activeFocus);
    };

    applyTodayTick();
    return subscribeLiveNowClock(applyTodayTick);
  }, [activeFocus, fireFocusCompleteAlert, pathname]);

  useEffect(() => {
    const rootStyle = typeof document !== 'undefined' ? document.documentElement?.style : undefined;

    const clearChromeHeight = () => {
      rootStyle?.removeProperty('--app-chrome-h');
    };

    if (!stripVisible) {
      clearChromeHeight();
      return;
    }

    const strip = stripRef.current;
    if (!strip) {
      clearChromeHeight();
      return;
    }

    const applyChromeHeight = () => {
      const stripHeight = Math.ceil(strip.getBoundingClientRect().height);
      rootStyle?.setProperty(
        '--app-chrome-h',
        `calc(var(--app-header-h, 87px) + ${stripHeight}px)`,
      );
    };

    applyChromeHeight();

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        clearChromeHeight();
      };
    }

    const observer = new ResizeObserver(() => {
      applyChromeHeight();
    });
    observer.observe(strip);
    return () => {
      observer.disconnect();
      clearChromeHeight();
    };
  }, [stripVisible]);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    if (!('setAppBadge' in navigator)) return;
    const nav = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    const applyBadge = async () => {
      try {
        if (openMitCount > 0) {
          await nav.setAppBadge?.(openMitCount);
        } else {
          await nav.clearAppBadge?.();
        }
      } catch {
        // Badge APIs can reject when the document is not installed or permitted.
      }
    };
    void applyBadge();
  }, [openMitCount]);

  useEffect(() => {
    const href = `data:image/svg+xml,${encodeURIComponent(buildFaviconSvg(recoveryScore))}`;
    let link = document.querySelector<HTMLLinkElement>(
      'link[rel="icon"][data-malex-dynamic="1"]',
    );
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      link.dataset.malexDynamic = '1';
      document.head.appendChild(link);
    }
    link.type = 'image/svg+xml';
    link.href = href;
  }, [recoveryScore]);

  if (!activeFocus || pathname === '/today') return null;

  const paused = Boolean(activeFocus.pausedAt);
  const session = activeFocus;

  function handleCompleteFocus(options?: { minDurationOverride?: number; focusRating?: number | null }) {
    setFocusError(null);
    setFocusShort(false);
    void completeFocus({
      focusRating: options?.focusRating ?? focusRating,
      minDurationOverride: options?.minDurationOverride,
    }).then((result) => {
      if (result.ok) {
        setFinishOpen(false);
        setFocusRating(null);
        return;
      }
      const elapsed = computeElapsedMs(session, Date.now());
      setFocusShort(elapsed < 30_000);
      setFocusError(result.error || 'Could not log this focus session.');
    });
  }

  function handleDiscardFocus() {
    discardFocus();
    setFinishOpen(false);
    setFocusRating(null);
    setFocusError(null);
    setFocusShort(false);
  }

  function handleCancelFinish() {
    setFinishOpen(false);
    setFocusRating(null);
    setFocusError(null);
    setFocusShort(false);
  }

  return (
    <div
      ref={stripRef}
      className="sticky top-[var(--app-header-h,73px)] z-20 w-full border-b border-outline-subtle bg-surface/95 backdrop-blur-md"
    >
      <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-8">
        <div className="flex min-w-0 items-center gap-2">
          {paused ? (
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-on-surface-muted"
              aria-hidden="true"
            />
          ) : (
            <span
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-on-surface motion-safe:animate-pulse"
              aria-hidden="true"
            />
          )}
          <span className="font-mono text-[16px] leading-none tabular-nums text-on-surface">{clockStr}</span>
          {overtimeDone ? (
            <span className="font-body text-[12px] text-on-surface-muted">Done</span>
          ) : null}
          <span className="truncate font-body text-[13px] text-on-surface-variant">
            {activeFocus.subject}
          </span>
          {paused ? (
            <span className="font-body text-[12px] text-on-surface-muted">Paused</span>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {finishOpen ? (
            <div className={`flex flex-wrap items-center gap-1.5 ${INSET_CLASS} px-2 py-1`}>
              <span className="px-1 font-body text-[12px] text-on-surface-variant">Focus</span>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Focus rating">
                {FOCUS_RATINGS.map((value) => {
                  const selected = focusRating === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`Rate focus ${value}`}
                      onClick={() => setFocusRating((current) => (current === value ? null : value))}
                      className={`${RATING_BTN_CLASS} ${
                        selected
                          ? 'border-outline bg-surface text-on-surface'
                          : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
                      }`}
                    >
                      {value}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => handleCompleteFocus({ focusRating })}
                className={SAVE_BTN_CLASS}
              >
                Save
              </button>
              <button type="button" onClick={handleCancelFinish} className={QUIET_ACTION_CLASS}>
                Cancel
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={paused ? resumeFocus : pauseFocus}
                className={STRIP_BTN_CLASS}
              >
                {paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFinishOpen(true);
                  setFocusError(null);
                  setFocusShort(false);
                }}
                className={STRIP_BTN_CLASS}
              >
                End & log
              </button>
              <Link href="/today" className={QUIET_PILL_CLASS}>
                Open Today
              </Link>
            </>
          )}
        </div>
      </div>
      {focusError ? (
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-2 sm:px-8">
          <p role="alert" className="font-body text-[12px] text-on-surface-variant">
            {focusError}
          </p>
          {focusShort ? (
            <>
              <button type="button" onClick={handleDiscardFocus} className={QUIET_ACTION_CLASS}>
                Discard
              </button>
              <button
                type="button"
                onClick={() => handleCompleteFocus({ minDurationOverride: 1, focusRating })}
                className={QUIET_ACTION_CLASS}
              >
                Log 1m
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
