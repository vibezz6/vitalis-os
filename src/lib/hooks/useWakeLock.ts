'use client';

import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

/**
 * Keeps the screen awake while `active` is true (e.g., live Focus timer or active Workout draft).
 * Releases automatically on pause, unmount, or pagehide, and re-acquires when returning to the tab.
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

    const release = () => {
      const current = sentinel;
      sentinel = null;
      if (current && !current.released) {
        void current.release().catch(() => undefined);
      }
    };

    const acquire = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (sentinel && !sentinel.released) return;
      void api
        .request('screen')
        .then((next) => {
          if (cancelled) {
            void next.release().catch(() => undefined);
            return;
          }
          sentinel = next;
        })
        .catch(() => {
          // Silently ignore unsupported or power-saver denials
        });
    };

    acquire();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
      else release();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', release);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [active]);
}
