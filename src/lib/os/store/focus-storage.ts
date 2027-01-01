import { parseActiveFocus } from '@/lib/analytics/insights';
import { isUuid } from '@/lib/api/http';
import type { ActiveFocusSession } from '@/types/os';

export const ACTIVE_FOCUS_KEY = 'malexos:active-focus:v1';
export const ACTIVE_FOCUS_DISMISSED_KEY = 'malexos:active-focus-dismissed:v1';
export const ACTIVE_FOCUS_UNCONFIRMED_KEY = 'malexos:active-focus-unconfirmed:v1';
export const ACTIVE_FOCUS_EVENT = 'malexos:active-focus';

export function sameFocusSession(
  a: ActiveFocusSession | null,
  b: ActiveFocusSession | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.startedAt === b.startedAt &&
    a.pausedAt === b.pausedAt &&
    a.accumulatedMs === b.accumulatedMs &&
    a.mode === b.mode &&
    a.plannedMin === b.plannedMin &&
    a.kind === b.kind &&
    a.subject === b.subject &&
    a.taskId === b.taskId &&
    (a.goalId ?? null) === (b.goalId ?? null) &&
    Boolean(a.isLockIn) === Boolean(b.isLockIn) &&
    (a.presetKey ?? null) === (b.presetKey ?? null)
  );
}

export function writeLocalActiveFocus(session: ActiveFocusSession | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!session) window.localStorage.removeItem(ACTIVE_FOCUS_KEY);
    else window.localStorage.setItem(ACTIVE_FOCUS_KEY, JSON.stringify(session));
  } catch {
    // Storage can be unavailable in private browsing; in-memory state still works.
  }
  try {
    window.dispatchEvent(new Event(ACTIVE_FOCUS_EVENT));
  } catch {
    // Ignore environments where Event dispatch is unavailable.
  }
}

export function writeDismissedFocusId(id: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!id) window.localStorage.removeItem(ACTIVE_FOCUS_DISMISSED_KEY);
    else window.localStorage.setItem(ACTIVE_FOCUS_DISMISSED_KEY, id);
  } catch {
    // Storage can be unavailable in private browsing; in-memory state still works.
  }
  try {
    window.dispatchEvent(new Event(ACTIVE_FOCUS_EVENT));
  } catch {
    // Ignore environments where Event dispatch is unavailable.
  }
}

export function readUnconfirmedFocusId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_FOCUS_UNCONFIRMED_KEY);
    const trimmed = raw?.trim() ?? '';
    return trimmed || null;
  } catch {
    return null;
  }
}

export function writeUnconfirmedFocusId(id: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!id) window.localStorage.removeItem(ACTIVE_FOCUS_UNCONFIRMED_KEY);
    else window.localStorage.setItem(ACTIVE_FOCUS_UNCONFIRMED_KEY, id);
  } catch {
    // Storage can be unavailable in private browsing; in-memory state still works.
  }
}

export function readStoredActiveFocus(): ActiveFocusSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_FOCUS_KEY);
    return raw ? parseActiveFocus(raw) : null;
  } catch {
    return null;
  }
}

export function subscribeActiveFocus(onStoreChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === ACTIVE_FOCUS_KEY ||
      event.key === ACTIVE_FOCUS_DISMISSED_KEY ||
      event.key === null
    ) {
      onStoreChange();
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(ACTIVE_FOCUS_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(ACTIVE_FOCUS_EVENT, onStoreChange);
  };
}

export function getActiveFocusSnapshot(): string {
  try {
    return window.localStorage.getItem(ACTIVE_FOCUS_KEY) ?? '';
  } catch {
    return '';
  }
}

export function getActiveFocusServerSnapshot(): string {
  return '';
}

export function getDismissedFocusSnapshot(): string {
  try {
    return window.localStorage.getItem(ACTIVE_FOCUS_DISMISSED_KEY) ?? '';
  } catch {
    return '';
  }
}

export function getDismissedFocusServerSnapshot(): string {
  return '';
}

export function sanitizePlannedMin(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > 720) return null;
  return rounded;
}

export function sanitizeFocusSession(session: ActiveFocusSession): ActiveFocusSession {
  return {
    ...session,
    accumulatedMs: Math.min(86_400_000, Math.max(0, session.accumulatedMs)),
    plannedMin: sanitizePlannedMin(session.plannedMin),
    subject: session.subject.trim().slice(0, 80),
    taskId: isUuid(session.taskId) ? session.taskId : null,
    goalId: isUuid(session.goalId) ? session.goalId : null,
  };
}
