'use client';

import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

interface MalexDesktopVisibilityDetail {
  name?: string;
  payload?: {
    hidden?: boolean;
    hibernating?: boolean;
  };
}

/**
 * True when the document is backgrounded in the browser or the native desktop
 * shell has marked the surface hidden via `data-malex-bg="1"`.
 */
export function isSurfaceHidden(): boolean {
  if (typeof document === 'undefined') return true;
  return (
    document.visibilityState !== 'visible' || document.documentElement.dataset.malexBg === '1'
  );
}

function readMalexDesktopVisibility(event: Event): MalexDesktopVisibilityDetail | null {
  const detail = (event as CustomEvent<MalexDesktopVisibilityDetail | undefined>).detail;
  if (detail?.name !== 'visibility') return null;
  return detail;
}

/**
 * Keeps the screen awake while `active` is true (e.g., live Focus timer or active Workout draft).
 * Releases automatically on pause, unmount, pagehide, tab hide, or native desktop window hide,
 * and re-acquires when the surface is shown again.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined') return;
    const api = (
      navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      }
    ).wakeLock;
    if (!api?.request) return;

    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    let acquiring = false;

    const release = () => {
      const current = sentinel;
      sentinel = null;
      if (current && !current.released) {
        void current.release().catch(() => undefined);
      }
    };

    const acquire = () => {
      if (acquiring || cancelled || isSurfaceHidden() || (sentinel && !sentinel.released)) return;
      acquiring = true;
      void api
        .request('screen')
        .then((next) => {
          acquiring = false;
          if (cancelled || isSurfaceHidden() || (sentinel && !sentinel.released)) {
            void next.release().catch(() => undefined);
            return;
          }
          sentinel = next;
        })
        .catch(() => {
          acquiring = false;
        });
    };

    const syncToSurface = () => {
      if (isSurfaceHidden()) release();
      else acquire();
    };

    const onDesktopVisibility = (event: Event) => {
      const detail = readMalexDesktopVisibility(event);
      if (!detail) return;
      if (detail.payload?.hidden) {
        release();
        return;
      }
      acquire();
    };

    acquire();

    document.addEventListener('visibilitychange', syncToSurface);
    window.addEventListener('malex-desktop', onDesktopVisibility);
    window.addEventListener('pagehide', release);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', syncToSurface);
      window.removeEventListener('malex-desktop', onDesktopVisibility);
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [active]);
}
