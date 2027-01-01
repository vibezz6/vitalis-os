import { isUuid } from '@/lib/api/http';
import { postDesktopBridgeMessage } from '@/lib/desktop/bridge';
import { elapsedFocusMs } from '@/lib/focus/clock';
import {
  formatDateInTimeZone,
  getClientTimeZone,
  getClientTodayDate,
  getHourInTimeZone,
  getTimeOfDayFromHour,
  getTimeOfDayNow,
  isValidTimeZone,
} from '@/lib/format';
import { notifyDataSynced } from '@/lib/os/broadcast';
import {
  readUnconfirmedFocusId,
  sanitizeFocusSession,
  sanitizePlannedMin,
  writeDismissedFocusId,
  writeLocalActiveFocus,
  writeUnconfirmedFocusId,
} from '@/lib/os/store/focus-storage';
import {
  createClientId,
  type OSStoreRuntime,
  type PersistFocusOptions,
} from '@/lib/os/store/runtime';
import type {
  CompleteFocusOptions,
  OSActionsContextValue,
  StartFocusInput,
} from '@/lib/os/store/types';
import type { ActiveFocusSession } from '@/types/os';

export function createFocusActions(
  rt: OSStoreRuntime,
  logStudySession: OSActionsContextValue['logStudySession'],
) {
  let focusQueue: Promise<unknown> = Promise.resolve();

  const persistFocus = (
    session: ActiveFocusSession | null,
    options?: PersistFocusOptions,
  ) => {
    const safeSession = session ? sanitizeFocusSession(session) : null;
    const previousId =
      rt.focus.getActiveFocus()?.id ?? rt.focus.getStoredFocus()?.id ?? null;
    writeLocalActiveFocus(safeSession);
    rt.markMutated();
    rt.focus.setFocusLocalDirty(true);
    rt.focus.incrementFocusWriteCount();
    const run = async () => {
      try {
        const putBody: { activeFocus: ActiveFocusSession; expectedId?: string | null } = {
          activeFocus: safeSession as ActiveFocusSession,
        };
        if (safeSession && !options?.omitExpectedId) {
          if (rt.focus.getLastServerFocusId() === safeSession.id) {
            putBody.expectedId = safeSession.id;
          } else {
            putBody.expectedId = null;
          }
        }
        const confirmedClearId =
          previousId && rt.focus.getLastServerFocusId() === previousId ? previousId : null;
        const res = safeSession
          ? await fetch('/api/focus', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(putBody),
            })
          : await fetch(
              confirmedClearId
                ? `/api/focus?expectedId=${encodeURIComponent(confirmedClearId)}`
                : '/api/focus',
              { method: 'DELETE' },
            );
        if (res.status === 409) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          rt.focus.setFocusSyncError(json.error || 'Focus session changed on another surface.');
          if (!safeSession) {
            writeDismissedFocusId(null);
            writeUnconfirmedFocusId(null);
            rt.focus.setFocusLocalDirty(false);
            void rt.refreshOS(true);
            return;
          }
          const ownsUnconfirmedStart = readUnconfirmedFocusId() === safeSession.id;
          if (ownsUnconfirmedStart) {
            rt.focus.setUnconfirmedPutConflict(true);
            void rt.refreshOS(true);
            return;
          }
          rt.focus.setFocusLocalDirty(false);
          void rt.refreshOS(true);
          return;
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          rt.focus.setFocusSyncError(json.error || 'Could not sync the active focus session.');
          if (!safeSession) {
            writeDismissedFocusId(null);
            rt.focus.setFocusLocalDirty(false);
            void rt.refreshOS(true);
          }
          return;
        }
        rt.markMutated();
        rt.focus.setFocusSyncError(null);
        rt.focus.setFocusLocalDirty(false);
        rt.focus.setLastServerFocusId(safeSession ? safeSession.id : null);
        writeUnconfirmedFocusId(null);
        rt.focus.setUnconfirmedResyncId(null);
        if (!safeSession) {
          writeDismissedFocusId(previousId);
        }
        notifyDataSynced(safeSession ? 'focus-updated' : 'focus-cleared', 'focus');
      } catch {
        rt.focus.setFocusSyncError('Network error syncing the active focus session.');
        if (!safeSession) {
          writeDismissedFocusId(null);
          rt.focus.setFocusLocalDirty(false);
          void rt.refreshOS(true);
        }
      } finally {
        rt.focus.decrementFocusWriteCount();
      }
    };
    const next = focusQueue.then(run, run);
    focusQueue = next;
  };

  const applyActiveFocus = (session: ActiveFocusSession | null, persist: boolean) => {
    if (session) writeDismissedFocusId(null);
    if (persist) persistFocus(session);
    else writeLocalActiveFocus(session ? sanitizeFocusSession(session) : null);
    rt.setServerData((prev) => (prev ? { ...prev, activeFocus: session } : prev));
  };

  const startFocus = (input: StartFocusInput) => {
    const subject = input.subject.trim().slice(0, 80);
    if (!subject) return;
    const tasks = rt.getData()?.tasks ?? [];
    const linkedGoalId =
      input.goalId ??
      (input.taskId ? tasks.find((task) => task.id === input.taskId)?.goal_id ?? null : null);
    const session: ActiveFocusSession = sanitizeFocusSession({
      id: createClientId(),
      startedAt: new Date().toISOString(),
      pausedAt: null,
      accumulatedMs: 0,
      mode: input.mode,
      plannedMin: input.plannedMin ?? null,
      kind: input.kind ?? 'study',
      subject,
      taskId: input.taskId ?? null,
      goalId: linkedGoalId,
      ...(input.isLockIn !== undefined ? { isLockIn: input.isLockIn } : {}),
      ...(input.presetKey !== undefined ? { presetKey: input.presetKey } : {}),
    });
    writeDismissedFocusId(null);
    writeUnconfirmedFocusId(session.id);
    applyActiveFocus(session, true);
    postDesktopBridgeMessage('lockInStart', {
      id: session.id,
      subject: session.subject,
      kind: session.kind,
      mode: session.mode,
      plannedMin: session.plannedMin,
    });
  };

  const pauseFocus = () => {
    const activeFocus = rt.focus.getActiveFocus();
    if (!activeFocus || activeFocus.pausedAt) return;
    const next: ActiveFocusSession = {
      ...activeFocus,
      accumulatedMs: elapsedFocusMs(activeFocus),
      pausedAt: new Date().toISOString(),
    };
    applyActiveFocus(next, true);
    postDesktopBridgeMessage('lockInPause', { id: activeFocus.id });
  };

  const resumeFocus = () => {
    const activeFocus = rt.focus.getActiveFocus();
    if (!activeFocus || !activeFocus.pausedAt) return;
    const next: ActiveFocusSession = {
      ...activeFocus,
      startedAt: new Date().toISOString(),
      pausedAt: null,
    };
    applyActiveFocus(next, true);
    postDesktopBridgeMessage('lockInResume', { id: activeFocus.id });
  };

  const discardFocus = () => {
    const outgoingId =
      rt.focus.getActiveFocus()?.id ?? rt.focus.getStoredFocus()?.id ?? null;
    if (outgoingId) writeDismissedFocusId(outgoingId);
    writeUnconfirmedFocusId(null);
    applyActiveFocus(null, true);
    postDesktopBridgeMessage('lockInStop', { id: outgoingId });
  };

  const completeFocus = async (options?: CompleteFocusOptions) => {
    const activeFocus = rt.focus.getActiveFocus();
    if (!activeFocus) return { ok: false, error: 'No active focus session.' };
    const current = activeFocus;
    const elapsedMs = elapsedFocusMs(current);
    if (elapsedMs < 30_000 && !options?.minDurationOverride && !options?.allowShort) {
      return {
        ok: false,
        error:
          'Focus session is under 30 seconds — keep running, discard, or log 1 min explicitly.',
      };
    }
    const rawMin = options?.minDurationOverride ?? Math.round(elapsedMs / 60_000);
    const durationMin = Math.max(1, Math.min(720, rawMin));
    const timezone = rt.getServerData()?.timezone;
    const tz = isValidTimeZone(timezone) ? timezone : getClientTimeZone();
    const startedMs = Date.parse(current.startedAt);
    const startedValid = Number.isFinite(startedMs);
    const data = rt.getData();
    const sessionDayDate = startedValid
      ? formatDateInTimeZone(new Date(current.startedAt), tz)
      : data?.todayDate ?? getClientTodayDate(tz);
    const sessionTimeOfDay = startedValid
      ? getTimeOfDayFromHour(getHourInTimeZone(current.startedAt, tz))
      : getTimeOfDayNow(tz);
    const subject = ((options?.subjectOverride ?? current.subject).trim() || current.subject).slice(
      0,
      80,
    );
    const goalId =
      options?.goalId ??
      current.goalId ??
      (current.taskId
        ? data?.tasks.find((task) => task.id === current.taskId)?.goal_id ?? null
        : null);
    const result = await logStudySession({
      day_date: sessionDayDate,
      subject,
      duration_min: durationMin,
      time_of_day: sessionTimeOfDay,
      focus_rating: options?.focusRating ?? null,
      notes: options?.notes ?? null,
      kind: current.kind,
      mode: current.mode,
      planned_min: sanitizePlannedMin(current.plannedMin),
      task_id: isUuid(current.taskId) ? current.taskId : null,
      goal_id: isUuid(goalId) ? goalId : null,
      started_at: new Date(Date.now() - elapsedMs).toISOString(),
      is_lock_in: current.isLockIn ?? true,
      verified_sec: Math.min(86_400, Math.max(0, Math.round(elapsedMs / 1000))),
      preset_key: current.presetKey ?? null,
    });
    if (!result.ok) return result;
    writeDismissedFocusId(current.id);
    writeUnconfirmedFocusId(null);
    applyActiveFocus(null, true);
    postDesktopBridgeMessage('lockInStop', { id: current.id });
    return result;
  };

  return {
    persistFocus,
    applyActiveFocus,
    startFocus,
    pauseFocus,
    resumeFocus,
    discardFocus,
    completeFocus,
  };
}
