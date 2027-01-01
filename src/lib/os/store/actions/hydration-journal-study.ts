import { resolveCurrentVitals } from '@/lib/analytics/insights';
import { isUuid } from '@/lib/api/http';
import { getClientTodayDate } from '@/lib/format';
import { notifyDataSynced } from '@/lib/os/broadcast';
import {
  enqueueDurableMutation,
  shouldClearDurableMutation,
} from '@/lib/os/mutation-journal';
import { sanitizePlannedMin } from '@/lib/os/store/focus-storage';
import {
  createClientId,
  refreshMutationCounts,
  settleDurableMutation,
  type OSStoreRuntime,
} from '@/lib/os/store/runtime';
import type {
  ProfileUpdateInput,
  StudySessionInput,
} from '@/lib/os/store/types';
import type {
  DailyEntry,
  HydrationLog,
  Profile,
  QuickNoteItem,
  StudySession,
} from '@/types/os';

export function createHydrationJournalStudyActions(rt: OSStoreRuntime) {
  const waterQueues = new Map<string, Promise<unknown>>();
  const journalQueues = new Map<string, Promise<unknown>>();
  let profileQueue: Promise<unknown> = Promise.resolve();
  let studyQueue: Promise<unknown> = Promise.resolve();

  const enqueueJournalDay = <T,>(dayDate: string, task: () => Promise<T>): Promise<T> => {
    const prev = journalQueues.get(dayDate) ?? Promise.resolve();
    const next = prev.then(task, task);
    journalQueues.set(
      dayDate,
      next.catch(() => undefined),
    );
    return next;
  };

  const disconnectWhoop = async () => {
    try {
      const res = await fetch('/api/whoop/disconnect', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Could not disconnect WHOOP.' };
      }
      rt.setServerData((prev) =>
        prev
          ? {
              ...prev,
              whoop: {
                connected: false,
                lastSyncedAt: null,
                lastSyncAttemptAt: null,
                lastWebhookAt: null,
                whoopUserId: null,
                isStale: false,
                lastSyncError: null,
                lastSyncErrorCode: null,
              },
            }
          : prev,
      );
      rt.markMutated();
      notifyDataSynced('whoop-disconnect');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not disconnect WHOOP.' };
    }
  };

  // Serialized, 0ms-optimistic water add with client UUID
  const logWater = async (
    amountMl: number,
    dayDate?: string,
    drinkType: 'water' | 'electrolytes' | 'protein' | 'tea' = 'water',
  ) => {
    const serverData = rt.getServerData();
    const data = rt.getData();
    const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
    const clientId = createClientId();
    const optimisticLog: HydrationLog = {
      id: clientId,
      user_id: data?.user?.id || '',
      day_date: targetDay,
      amount_ml: amountMl,
      drink_type: drinkType,
      logged_at: new Date().toISOString(),
    };

    rt.overlays.setPendingWaterAdds((prev) => [optimisticLog, ...prev]);
    const waterBody = {
      id: clientId,
      amount_ml: amountMl,
      drink_type: drinkType,
      day_date: targetDay,
    };
    enqueueDurableMutation({
      id: clientId,
      kind: 'hydration_log',
      endpoint: '/api/hydration',
      method: 'POST',
      body: waterBody,
    });
    refreshMutationCounts(rt.setMutationCounts);

    const run = async () => {
      try {
        const res = await fetch('/api/hydration', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(waterBody),
        });
        if (res.status === 401) {
          rt.pushLogin();
          settleDurableMutation(clientId, res.status, rt.setMutationCounts);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          log?: HydrationLog;
          error?: string;
        };
        if (!res.ok || !json.log) {
          settleDurableMutation(clientId, res.status, rt.setMutationCounts);
          if (shouldClearDurableMutation(res.status) || (res.ok && !json.log)) {
            rt.overlays.setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
          }
          return { ok: false, error: json.error || 'Could not log water.' };
        }
        const savedLog = json.log;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                hydration: {
                  ...prev.hydration,
                  logs: [
                    savedLog,
                    ...prev.hydration.logs.filter((l) => l.id !== savedLog.id),
                  ],
                },
              }
            : prev,
        );
        rt.overlays.setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
        settleDurableMutation(clientId, res.status, rt.setMutationCounts);
        rt.markMutated();
        notifyDataSynced('water-add');
        return { ok: true, log: savedLog };
      } catch {
        settleDurableMutation(clientId, null, rt.setMutationCounts);
        return { ok: false, error: 'Network error logging water.' };
      }
    };

    const prevQueue = waterQueues.get(targetDay) ?? Promise.resolve();
    const nextPromise = prevQueue.then(run, run);
    waterQueues.set(targetDay, nextPromise);
    return nextPromise;
  };

  // Ordered, 0ms-optimistic undo of the latest water log on that day
  const undoWater = async (dayDate?: string) => {
    const serverData = rt.getServerData();
    const data = rt.getData();
    const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
    const dayLogs = (data?.hydration.logs ?? []).filter((l) => l.day_date === targetDay);
    const targetLog = dayLogs[0];
    if (!targetLog) return { ok: false };

    rt.overlays.setPendingWaterDeletes((prev) => {
      const next = new Set(prev);
      next.add(targetLog.id);
      return next;
    });

    const run = async () => {
      try {
        const res = await fetch(
          `/api/hydration?id=${encodeURIComponent(targetLog.id)}`,
          { method: 'DELETE' },
        );
        if (!res.ok) {
          rt.overlays.setPendingWaterDeletes((prev) => {
            const next = new Set(prev);
            next.delete(targetLog.id);
            return next;
          });
          return { ok: false, error: 'Could not undo water entry.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                hydration: {
                  ...prev.hydration,
                  logs: prev.hydration.logs.filter((l) => l.id !== targetLog.id),
                },
              }
            : prev,
        );
        rt.overlays.setPendingWaterAdds((prev) => prev.filter((l) => l.id !== targetLog.id));
        rt.overlays.setPendingWaterDeletes((prev) => {
          const next = new Set(prev);
          next.delete(targetLog.id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('water-undo');
        return { ok: true, removed: targetLog };
      } catch {
        rt.overlays.setPendingWaterDeletes((prev) => {
          const next = new Set(prev);
          next.delete(targetLog.id);
          return next;
        });
        return { ok: false, error: 'Network error undoing water.' };
      }
    };

    const prevQueue = waterQueues.get(targetDay) ?? Promise.resolve();
    const nextPromise = prevQueue.then(run, run);
    waterQueues.set(targetDay, nextPromise);
    return nextPromise;
  };

  const applyEntryUpdate = (entry: DailyEntry) => {
    rt.markMutated();
    rt.setServerData((prev) => {
      if (!prev) return prev;
      const filtered = prev.dailyEntries.filter((e) => e.day_date !== entry.day_date);
      const nextEntries = [entry, ...filtered].sort((a, b) =>
        a.day_date < b.day_date ? 1 : -1,
      );
      return { ...prev, dailyEntries: nextEntries };
    });
    notifyDataSynced('entry-update');
  };

  // 0ms-optimistic quick bullet capture with client UUID
  const appendQuickBullet = async (dayDate: string, text: string) => {
    const cleaned = text.replace(/^\s*[-•*]\s+/, '').trim();
    if (!cleaned) return { ok: false, error: 'Enter a note before saving.' };

    const bulletId = createClientId();
    const optimisticBullet: QuickNoteItem = {
      id: bulletId,
      text: cleaned,
      created_at: new Date().toISOString(),
      pending: true,
    };
    rt.overlays.setPendingBullets((prev) => [...prev, { dayDate, bullet: optimisticBullet }]);
    const bulletBody = {
      action: 'append_bullet',
      day_date: dayDate,
      text: cleaned,
      bullet_id: bulletId,
    };
    enqueueDurableMutation({
      id: bulletId,
      kind: 'quick_bullet',
      endpoint: '/api/journal',
      method: 'POST',
      body: bulletBody,
    });
    refreshMutationCounts(rt.setMutationCounts);

    return enqueueJournalDay(dayDate, async () => {
      try {
        const res = await fetch('/api/journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bulletBody),
        });
        const json = (await res.json().catch(() => ({}))) as {
          entry?: DailyEntry;
          error?: string;
        };
        if (!res.ok || !json.entry) {
          settleDurableMutation(bulletId, res.status, rt.setMutationCounts);
          if (shouldClearDurableMutation(res.status) || (res.ok && !json.entry)) {
            rt.overlays.setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
          }
          return { ok: false, error: json.error || 'Could not save quick note.' };
        }
        applyEntryUpdate(json.entry);
        rt.overlays.setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
        settleDurableMutation(bulletId, res.status, rt.setMutationCounts);
        return {
          ok: true,
          entry: json.entry,
          bullet: { id: bulletId, text: cleaned, created_at: optimisticBullet.created_at },
        };
      } catch {
        settleDurableMutation(bulletId, null, rt.setMutationCounts);
        return { ok: false, error: 'Network error saving quick note.' };
      }
    });
  };

  // 0ms-optimistic quick bullet delete (routed through shared per-day queue)
  const deleteQuickBullet = async (dayDate: string, bulletId: string) => {
    const existingEntry = rt.getData()?.dailyEntries.find((e) => e.day_date === dayDate);
    const removed = existingEntry?.quick_notes.find((b) => b.id === bulletId);

    rt.overlays.setPendingBulletDeletes((prev) => {
      const next = new Set(prev);
      next.add(bulletId);
      return next;
    });

    return enqueueJournalDay(dayDate, async () => {
      try {
        const res = await fetch('/api/journal', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'delete_bullet',
            day_date: dayDate,
            bullet_id: bulletId,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          entry?: DailyEntry;
          error?: string;
        };
        if (!res.ok || !json.entry) {
          rt.overlays.setPendingBulletDeletes((prev) => {
            const next = new Set(prev);
            next.delete(bulletId);
            return next;
          });
          return { ok: false, error: json.error || 'Could not delete quick note.' };
        }
        applyEntryUpdate(json.entry);
        rt.overlays.setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
        rt.overlays.setPendingBulletDeletes((prev) => {
          const next = new Set(prev);
          next.delete(bulletId);
          return next;
        });
        return { ok: true, entry: json.entry, removed };
      } catch {
        rt.overlays.setPendingBulletDeletes((prev) => {
          const next = new Set(prev);
          next.delete(bulletId);
          return next;
        });
        return { ok: false, error: 'Network error deleting quick note.' };
      }
    });
  };

  // 0ms-optimistic quick bullet restore (for Undo right after deleting on Home)
  const restoreQuickBullet = async (dayDate: string, bullet: QuickNoteItem) => {
    const cleanBullet: QuickNoteItem = {
      id: bullet.id,
      text: bullet.text,
      created_at: bullet.created_at,
    };
    rt.overlays.setPendingBulletDeletes((prev) => {
      const next = new Set(prev);
      next.delete(cleanBullet.id);
      return next;
    });
    rt.overlays.setPendingBullets((prev) => [
      ...prev,
      { dayDate, bullet: { ...cleanBullet, pending: true } },
    ]);

    return enqueueJournalDay(dayDate, async () => {
      try {
        const res = await fetch('/api/journal', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'restore_bullet',
            day_date: dayDate,
            bullet: cleanBullet,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          entry?: DailyEntry;
          error?: string;
        };
        if (!res.ok || !json.entry) {
          rt.overlays.setPendingBullets((prev) =>
            prev.filter((p) => p.bullet.id !== cleanBullet.id),
          );
          return { ok: false, error: json.error || 'Could not restore quick note.' };
        }
        applyEntryUpdate(json.entry);
        rt.overlays.setPendingBullets((prev) =>
          prev.filter((p) => p.bullet.id !== cleanBullet.id),
        );
        return { ok: true, entry: json.entry };
      } catch {
        rt.overlays.setPendingBullets((prev) =>
          prev.filter((p) => p.bullet.id !== cleanBullet.id),
        );
        return { ok: false, error: 'Network error restoring quick note.' };
      }
    });
  };

  // 0ms-optimistic study logging, serialized so overlapping writes stay ordered
  const logStudySession = async (input: StudySessionInput) => {
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimisticSession: StudySession = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      day_date: input.day_date,
      subject: input.subject.trim(),
      topic: input.topic?.trim() || null,
      duration_min: input.duration_min,
      started_at: input.started_at || nowIso,
      time_of_day: input.time_of_day ?? null,
      focus_rating: input.focus_rating ?? null,
      notes: input.notes?.trim() || null,
      created_at: nowIso,
      kind: input.kind ?? 'study',
      task_id: input.task_id ?? null,
      mode: input.mode ?? null,
      planned_min: input.planned_min ?? null,
      goal_id: input.goal_id ?? null,
      is_lock_in: input.is_lock_in ?? false,
      verified_sec: input.verified_sec ?? null,
      trimmed_idle_sec: input.trimmed_idle_sec ?? 0,
      idle_pauses: input.idle_pauses ?? 0,
      app_breakdown: null,
      preset_key: input.preset_key ?? null,
    };

    rt.overlays.setPendingStudyAdds((prev) => [optimisticSession, ...prev]);
    const studyBody = {
      id: clientId,
      ...input,
      planned_min:
        input.planned_min === undefined
          ? undefined
          : sanitizePlannedMin(input.planned_min),
      task_id:
        input.task_id == null
          ? input.task_id
          : isUuid(input.task_id)
            ? input.task_id
            : null,
      goal_id:
        input.goal_id == null
          ? input.goal_id
          : isUuid(input.goal_id)
            ? input.goal_id
            : null,
    };
    enqueueDurableMutation({
      id: clientId,
      kind: 'study_log',
      endpoint: '/api/study',
      method: 'POST',
      body: studyBody as Record<string, unknown>,
    });
    refreshMutationCounts(rt.setMutationCounts);

    const run = async () => {
      try {
        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(studyBody),
        });
        const json = (await res.json().catch(() => ({}))) as {
          session?: StudySession;
          error?: string;
        };
        if (!res.ok || !json.session) {
          settleDurableMutation(clientId, res.status, rt.setMutationCounts);
          if (shouldClearDurableMutation(res.status) || (res.ok && !json.session)) {
            rt.overlays.setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
          }
          return { ok: false, error: json.error || 'Could not save study block.' };
        }
        const saved = json.session;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                studySessions: [
                  saved,
                  ...prev.studySessions.filter((s) => s.id !== saved.id),
                ],
              }
            : prev,
        );
        rt.overlays.setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
        settleDurableMutation(clientId, res.status, rt.setMutationCounts);
        rt.markMutated();
        notifyDataSynced('study-log');
        return { ok: true, session: saved };
      } catch {
        settleDurableMutation(clientId, null, rt.setMutationCounts);
        return { ok: false, error: 'Network error saving study block.' };
      }
    };

    const next = studyQueue.then(run, run);
    studyQueue = next;
    return next;
  };

  const deleteStudySession = async (id: string) => {
    rt.overlays.setPendingStudyDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    const run = async () => {
      try {
        const res = await fetch(`/api/study?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) {
          rt.overlays.setPendingStudyDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Could not delete study session.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                studySessions: prev.studySessions.filter((s) => s.id !== id),
              }
            : prev,
        );
        rt.overlays.setPendingStudyAdds((prev) => prev.filter((s) => s.id !== id));
        rt.overlays.setPendingStudyDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('study-delete');
        return { ok: true };
      } catch {
        rt.overlays.setPendingStudyDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting study session.' };
      }
    };

    const next = studyQueue.then(run, run);
    studyQueue = next;
    return next;
  };

  // Serialized profile updates so older writes never overwrite newer values
  const updateProfile = async (patch: ProfileUpdateInput) => {
    const run = async () => {
      try {
        const res = await fetch('/api/profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const json = (await res.json().catch(() => ({}))) as {
          profile?: Profile;
          error?: string;
        };
        if (!res.ok || !json.profile) {
          return { ok: false, error: json.error || 'Could not save profile settings.' };
        }
        const savedProfile = json.profile;
        rt.setServerData((prev) => {
          if (!prev) return prev;
          const nextTz = savedProfile.timezone || prev.timezone;
          const nextToday = getClientTodayDate(nextTz);
          return {
            ...prev,
            timezone: nextTz,
            todayDate: nextToday,
            currentVitals: resolveCurrentVitals(prev.allHistoryMetrics, nextToday),
            profile: savedProfile,
          };
        });
        rt.markMutated();
        notifyDataSynced('profile-update');
        return { ok: true, profile: savedProfile };
      } catch {
        return { ok: false, error: 'Network error saving profile settings.' };
      }
    };

    const next = profileQueue.then(run, run);
    profileQueue = next;
    return next;
  };

  return {
    disconnectWhoop,
    logWater,
    undoWater,
    applyEntryUpdate,
    enqueueJournalDay,
    appendQuickBullet,
    deleteQuickBullet,
    restoreQuickBullet,
    logStudySession,
    deleteStudySession,
    updateProfile,
  };
}
