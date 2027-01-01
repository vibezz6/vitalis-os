import type { ActiveFocusSession } from '@/types/os';

export function pad2(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0');
}

export function elapsedFocusMs(session: ActiveFocusSession, nowMs = Date.now()): number {
  if (session.pausedAt) return Math.max(0, session.accumulatedMs);
  const started = Date.parse(session.startedAt);
  const extra = Number.isFinite(started) ? Math.max(0, nowMs - started) : 0;
  return Math.max(0, session.accumulatedMs + extra);
}

export function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function formatElapsedClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (totalSeconds >= 3600) {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return formatMmSs(totalSeconds);
}

export function formatFocusClock(focus: ActiveFocusSession, nowMs = Date.now()): string {
  const elapsedMs = elapsedFocusMs(focus, nowMs);
  if ((focus.mode === 'countdown' || focus.mode === 'pomodoro') && focus.plannedMin) {
    const plannedMs = focus.plannedMin * 60_000;
    if (elapsedMs > plannedMs) {
      return `+${formatMmSs((elapsedMs - plannedMs) / 1000)}`;
    }
    return formatMmSs(Math.ceil((plannedMs - elapsedMs) / 1000));
  }
  return formatElapsedClock(elapsedMs);
}
