'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  buildDayArchive,
  computePersonalInsights,
  isSubstantiveWhoopDay,
  resolveCurrentVitals,
  shiftDayDate,
} from '@/lib/analytics/insights';
import { getClientTimeZone, getClientTodayDate, msUntilNextMidnight } from '@/lib/format';
import type {
  DailyEntry,
  HydrationLog,
  OSPayload,
  OSRange,
  PersonalInsights,
  Profile,
  QuickNoteItem,
  StudySession,
  TimeOfDay,
  WhoopErrorCode,
} from '@/types/os';

export interface SyncResult {
  ok: boolean;
  code?: WhoopErrorCode;
  syncedDays?: number;
  syncedWorkouts?: number;
  error?: string;
}

export interface StudySessionInput {
  day_date: string;
  subject: string;
  topic?: string | null;
  duration_min: number;
  time_of_day?: TimeOfDay | null;
  focus_rating?: number | null;
  notes?: string | null;
}

export interface ProfileUpdateInput {
  display_name?: string;
  water_bottle_ml?: number;
  daily_water_goal_bottles?: number;
  timezone?: string;
  weight_lb?: number | null;
  height_in?: number | null;
  max_hr?: number;
  manifesto?: string;
}

interface OSContextValue {
  data: OSPayload | null;
  insights: PersonalInsights | null;
  loading: boolean;
  error: string | null;
  range: OSRange;
  setRange: (nextRange: OSRange) => void;
  syncing: boolean;
  syncMode: 'incremental' | 'backfill' | null;
  refresh: () => Promise<void>;
  syncWhoop: (mode?: 'incremental' | 'backfill') => Promise<SyncResult>;
  disconnectWhoop: () => Promise<{ ok: boolean; error?: string }>;
  logWater: (
    amountMl: number,
    dayDate?: string,
    drinkType?: 'water' | 'electrolytes' | 'protein' | 'tea',
  ) => Promise<{ ok: boolean; log?: HydrationLog; error?: string }>;
  undoWater: (dayDate?: string) => Promise<{ ok: boolean; removed?: HydrationLog; error?: string }>;
  hydrateInitialData: (payload: OSPayload | null) => void;
  appendQuickBullet: (
    dayDate: string,
    text: string,
  ) => Promise<{ ok: boolean; entry?: DailyEntry; bullet?: QuickNoteItem; error?: string }>;
  deleteQuickBullet: (
    dayDate: string,
    bulletId: string,
  ) => Promise<{ ok: boolean; entry?: DailyEntry; removed?: QuickNoteItem; error?: string }>;
  restoreQuickBullet: (
    dayDate: string,
    bullet: QuickNoteItem,
  ) => Promise<{ ok: boolean; entry?: DailyEntry; error?: string }>;
  applyEntryUpdate: (entry: DailyEntry) => void;
  enqueueJournalDay: <T>(dayDate: string, task: () => Promise<T>) => Promise<T>;
  logStudySession: (
    input: StudySessionInput,
  ) => Promise<{ ok: boolean; session?: StudySession; error?: string }>;
  deleteStudySession: (id: string) => Promise<{ ok: boolean; error?: string }>;
  updateProfile: (
    patch: ProfileUpdateInput,
  ) => Promise<{ ok: boolean; profile?: Profile; error?: string }>;
  signOut: () => Promise<void>;
}

const OSContext = createContext<OSContextValue | null>(null);
const PUBLIC_ROUTES = ['/login', '/privacy'];

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function rebuildDerived(base: OSPayload): OSPayload {
  const byDay: Record<string, number> = {};
  for (const row of base.hydration.logs) {
    byDay[row.day_date] = (byDay[row.day_date] ?? 0) + row.amount_ml;
  }
  const bottleSizeMl = base.profile.water_bottle_ml || 500;
  const goalBottles = base.profile.daily_water_goal_bottles || 7;
  const goalMl = bottleSizeMl * goalBottles;
  const todayMl = byDay[base.todayDate] ?? 0;

  const sevenDaysAgo = shiftDayDate(base.todayDate, -6);
  const weeklyStudyMinutes = base.studySessions
    .filter((s) => s.day_date >= sevenDaysAgo)
    .reduce((acc, s) => acc + s.duration_min, 0);

  const dayArchive = buildDayArchive({
    todayDate: base.todayDate,
    historyMetrics: base.allHistoryMetrics,
    whoopWorkouts: base.whoopWorkouts,
    workoutSessions: base.workoutSessions,
    hydrationByDay: byDay,
    dailyEntries: base.dailyEntries,
    studySessions: base.studySessions,
  });

  return {
    ...base,
    hydration: {
      ...base.hydration,
      bottleSizeMl,
      goalBottles,
      goalMl,
      todayMl,
      byDay,
    },
    dayArchive,
    stats: {
      ...base.stats,
      weeklyStudyMinutes,
    },
  };
}

export function OSProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isPublicRoute = PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

  const [serverData, setServerData] = useState<OSPayload | null>(null);
  const [loading, setLoading] = useState(!isPublicRoute);
  const [error, setError] = useState<string | null>(null);
  const [range, setRangeState] = useState<OSRange>(14);
  const [syncing, setSyncing] = useState(false);
  const [syncMode, setSyncMode] = useState<'incremental' | 'backfill' | null>(null);

  // Pending optimistic overlays (preserved across background server refreshes!)
  const [pendingWaterAdds, setPendingWaterAdds] = useState<HydrationLog[]>([]);
  const [pendingWaterDeletes, setPendingWaterDeletes] = useState<Set<string>>(new Set());
  const [pendingBullets, setPendingBullets] = useState<
    Array<{ dayDate: string; bullet: QuickNoteItem }>
  >([]);
  const [pendingBulletDeletes, setPendingBulletDeletes] = useState<Set<string>>(new Set());
  const [pendingStudyAdds, setPendingStudyAdds] = useState<StudySession[]>([]);
  const [pendingStudyDeletes, setPendingStudyDeletes] = useState<Set<string>>(new Set());

  const fetchSeqRef = useRef(0);
  const hydratedFromServerRef = useRef(false);
  const serverBootstrapSettledRef = useRef(false);
  const autoSyncTriggeredRef = useRef(false);
  const lastFetchedAtRef = useRef(0);
  const rangeTouchedRef = useRef(false);
  const waterQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const journalQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const profileQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  // Compose live optimistic view on top of latest server snapshot
  const data = useMemo<OSPayload | null>(() => {
    if (!serverData) return null;

    const existingWaterIds = new Set(serverData.hydration.logs.map((l) => l.id));
    const mergedWaterLogs = [
      ...pendingWaterAdds.filter((l) => !existingWaterIds.has(l.id)),
      ...serverData.hydration.logs,
    ].filter((l) => !pendingWaterDeletes.has(l.id));

    const existingStudyIds = new Set(serverData.studySessions.map((s) => s.id));
    const mergedStudy = [
      ...pendingStudyAdds.filter((s) => !existingStudyIds.has(s.id)),
      ...serverData.studySessions,
    ].filter((s) => !pendingStudyDeletes.has(s.id));

    let mergedEntries = serverData.dailyEntries;
    if (pendingBullets.length > 0 || pendingBulletDeletes.size > 0) {
      const byDate = new Map(
        mergedEntries.map((e) => [
          e.day_date,
          pendingBulletDeletes.size > 0
            ? {
                ...e,
                quick_notes: e.quick_notes.filter((q) => !pendingBulletDeletes.has(q.id)),
              }
            : e,
        ]),
      );
      for (const item of pendingBullets) {
        if (pendingBulletDeletes.has(item.bullet.id)) continue;
        const existing = byDate.get(item.dayDate);
        if (existing) {
          if (!existing.quick_notes.some((q) => q.id === item.bullet.id)) {
            byDate.set(item.dayDate, {
              ...existing,
              quick_notes: [...existing.quick_notes, item.bullet],
            });
          }
        } else {
          byDate.set(item.dayDate, {
            id: `pending-${item.dayDate}`,
            user_id: serverData.user.id,
            day_date: item.dayDate,
            quick_notes: [item.bullet],
            journal_markdown: '',
            day_rating: null,
            mood: null,
            energy_level: null,
            focus_level: null,
            tags: [],
            pinned: false,
            revision: 1,
            created_at: item.bullet.created_at,
            updated_at: item.bullet.created_at,
          });
        }
      }
      mergedEntries = Array.from(byDate.values()).sort((a, b) =>
        a.day_date < b.day_date ? 1 : -1,
      );
    }

    return rebuildDerived({
      ...serverData,
      hydration: {
        ...serverData.hydration,
        logs: mergedWaterLogs,
      },
      studySessions: mergedStudy,
      dailyEntries: mergedEntries,
    });
  }, [
    serverData,
    pendingWaterAdds,
    pendingWaterDeletes,
    pendingBullets,
    pendingBulletDeletes,
    pendingStudyAdds,
    pendingStudyDeletes,
  ]);

  // 0ms client-side insights recomputation when switching 14D / 30D / 90D
  const insights = useMemo<PersonalInsights | null>(() => {
    if (!data) return null;
    return computePersonalInsights({
      range,
      todayDate: data.todayDate,
      timezone: data.timezone,
      allMetrics: data.allHistoryMetrics,
      whoopWorkouts: data.whoopWorkouts,
      workoutSessions: data.workoutSessions,
      dailyEntries: data.dailyEntries,
      studySessions: data.studySessions,
      hydrationLogs: data.hydration.logs,
      goalMl: data.hydration.goalMl,
    });
  }, [data, range]);

  const fetchOS = useCallback(async () => {
    if (isPublicRoute) return;
    const seq = ++fetchSeqRef.current;
    const tz = getClientTimeZone();

    try {
      const res = await fetch(`/api/os?tz=${encodeURIComponent(tz)}`, { cache: 'no-store' });
      if (seq !== fetchSeqRef.current) return;

      if (res.status === 401) {
        setServerData(null);
        setLoading(false);
        router.push('/login');
        return;
      }
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Unable to load MalexOS data');
      }
      const payload = (await res.json()) as OSPayload;
      if (seq !== fetchSeqRef.current) return;

      lastFetchedAtRef.current = Date.now();
      if (!rangeTouchedRef.current) {
        const substantiveCount = payload.allHistoryMetrics.filter(isSubstantiveWhoopDay).length;
        setRangeState(substantiveCount >= 15 ? 30 : 14);
      }
      setServerData(payload);
      setError(null);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load MalexOS data');
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isPublicRoute, router]);

  const hydrateInitialData = useCallback(
    (payload: OSPayload | null) => {
      serverBootstrapSettledRef.current = true;
      if (!payload) {
        if (!isPublicRoute && !hydratedFromServerRef.current && fetchSeqRef.current === 0) {
          void fetchOS();
        }
        return;
      }
      if (hydratedFromServerRef.current) return;
      hydratedFromServerRef.current = true;
      lastFetchedAtRef.current = Date.now();
      if (!rangeTouchedRef.current) {
        const substantiveCount = payload.allHistoryMetrics.filter(isSubstantiveWhoopDay).length;
        setRangeState(substantiveCount >= 15 ? 30 : 14);
      }
      setServerData((prev) => prev ?? payload);
      setLoading(false);
      setError(null);
      if (!payload.profile.timezone && getClientTimeZone() !== payload.timezone) {
        void fetchOS();
      }
    },
    [fetchOS, isPublicRoute],
  );

  const syncWhoop = useCallback(
    async (mode: 'incremental' | 'backfill' = 'incremental'): Promise<SyncResult> => {
      setSyncing(true);
      setSyncMode(mode);
      try {
        const res = await fetch(`/api/whoop/sync?mode=${mode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: WhoopErrorCode;
          syncedDays?: number;
          syncedWorkouts?: number;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          // Refresh state so persistent server error badge updates accurately
          await fetchOS();
          return {
            ok: false,
            code: json.code,
            error: json.error || 'WHOOP sync could not complete.',
          };
        }
        await fetchOS();
        return {
          ok: true,
          syncedDays: json.syncedDays ?? 0,
          syncedWorkouts: json.syncedWorkouts ?? 0,
        };
      } catch (err) {
        return {
          ok: false,
          code: 'upstream_unavailable',
          error: err instanceof Error ? err.message : 'WHOOP sync could not complete.',
        };
      } finally {
        setSyncing(false);
        setSyncMode(null);
      }
    },
    [fetchOS],
  );

  // Initial load on protected routes (waits for streamed SSR bootstrap on first paint; fetches immediately on client nav)
  useEffect(() => {
    if (isPublicRoute) return;
    if (hydratedFromServerRef.current && Date.now() - lastFetchedAtRef.current < 15_000) {
      return;
    }
    if (serverBootstrapSettledRef.current) {
      void fetchOS();
      return;
    }
    const timer = window.setTimeout(() => {
      if (hydratedFromServerRef.current) return;
      void fetchOS();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [fetchOS, isPublicRoute]);

  // Non-blocking background WHOOP auto-sync whenever server reports stale
  useEffect(() => {
    if (isPublicRoute || !serverData?.whoop.isStale || autoSyncTriggeredRef.current || syncing) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (autoSyncTriggeredRef.current) return;
      autoSyncTriggeredRef.current = true;
      void syncWhoop('incremental').then((res) => {
        if (!res.ok && res.code !== 'sync_in_progress') {
          autoSyncTriggeredRef.current = false;
        }
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [isPublicRoute, serverData?.whoop.isStale, syncing, syncWhoop]);

  // Automatic local-midnight rollover so an open tab never writes to yesterday
  useEffect(() => {
    if (isPublicRoute || !serverData?.timezone) return;
    const waitMs = msUntilNextMidnight(serverData.timezone);
    const timer = window.setTimeout(() => {
      autoSyncTriggeredRef.current = false;
      void fetchOS();
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [fetchOS, isPublicRoute, serverData?.timezone, serverData?.todayDate]);

  // Refresh quietly when returning to tab after >10m or after midnight date rollover
  useEffect(() => {
    if (isPublicRoute) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const nowToday = getClientTodayDate(serverData?.timezone);
      const dayChanged = Boolean(serverData && serverData.todayDate !== nowToday);
      const staleView = Date.now() - lastFetchedAtRef.current > 10 * 60_000;
      if (dayChanged || staleView) {
        autoSyncTriggeredRef.current = false;
        void fetchOS();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [fetchOS, isPublicRoute, serverData]);

  const setRange = useCallback((nextRange: OSRange) => {
    rangeTouchedRef.current = true;
    setRangeState(nextRange);
  }, []);

  const enqueueJournalDay = useCallback(
    <T,>(dayDate: string, task: () => Promise<T>): Promise<T> => {
      const prev = journalQueuesRef.current.get(dayDate) ?? Promise.resolve();
      const next = prev.then(task, task);
      journalQueuesRef.current.set(
        dayDate,
        next.catch(() => undefined),
      );
      return next;
    },
    [],
  );

  const disconnectWhoop = useCallback(async () => {
    try {
      const res = await fetch('/api/whoop/disconnect', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Could not disconnect WHOOP.' };
      }
      setServerData((prev) =>
        prev
          ? {
              ...prev,
              whoop: {
                connected: false,
                lastSyncedAt: null,
                lastSyncAttemptAt: null,
                whoopUserId: null,
                isStale: false,
                lastSyncError: null,
                lastSyncErrorCode: null,
              },
            }
          : prev,
      );
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not disconnect WHOOP.' };
    }
  }, []);

  // Serialized, 0ms-optimistic water add with client UUID
  const logWater = useCallback(
    async (
      amountMl: number,
      dayDate?: string,
      drinkType: 'water' | 'electrolytes' | 'protein' | 'tea' = 'water',
    ) => {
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

      setPendingWaterAdds((prev) => [optimisticLog, ...prev]);

      const run = async () => {
        try {
          const res = await fetch('/api/hydration', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: clientId,
              amount_ml: amountMl,
              drink_type: drinkType,
              day_date: targetDay,
            }),
          });
          if (res.status === 401) {
            router.push('/login');
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            log?: HydrationLog;
            error?: string;
          };
          if (!res.ok || !json.log) {
            setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
            return { ok: false, error: json.error || 'Could not log water.' };
          }
          const savedLog = json.log;
          setServerData((prev) =>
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
          setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
          return { ok: true, log: savedLog };
        } catch {
          setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
          return { ok: false, error: 'Network error logging water.' };
        }
      };

      const prevQueue = waterQueuesRef.current.get(targetDay) ?? Promise.resolve();
      const nextPromise = prevQueue.then(run, run);
      waterQueuesRef.current.set(targetDay, nextPromise);
      return nextPromise;
    },
    [data, router, serverData?.timezone],
  );

  // Ordered, 0ms-optimistic undo of the latest water log on that day
  const undoWater = useCallback(
    async (dayDate?: string) => {
      const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
      const dayLogs = (data?.hydration.logs ?? []).filter((l) => l.day_date === targetDay);
      const targetLog = dayLogs[0];
      if (!targetLog) return { ok: false };

      setPendingWaterDeletes((prev) => {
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
            setPendingWaterDeletes((prev) => {
              const next = new Set(prev);
              next.delete(targetLog.id);
              return next;
            });
            return { ok: false, error: 'Could not undo water entry.' };
          }
          setServerData((prev) =>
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
          setPendingWaterAdds((prev) => prev.filter((l) => l.id !== targetLog.id));
          setPendingWaterDeletes((prev) => {
            const next = new Set(prev);
            next.delete(targetLog.id);
            return next;
          });
          return { ok: true, removed: targetLog };
        } catch {
          setPendingWaterDeletes((prev) => {
            const next = new Set(prev);
            next.delete(targetLog.id);
            return next;
          });
          return { ok: false, error: 'Network error undoing water.' };
        }
      };

      const prevQueue = waterQueuesRef.current.get(targetDay) ?? Promise.resolve();
      const nextPromise = prevQueue.then(run, run);
      waterQueuesRef.current.set(targetDay, nextPromise);
      return nextPromise;
    },
    [data, serverData?.timezone],
  );

  const applyEntryUpdate = useCallback((entry: DailyEntry) => {
    setServerData((prev) => {
      if (!prev) return prev;
      const filtered = prev.dailyEntries.filter((e) => e.day_date !== entry.day_date);
      const nextEntries = [entry, ...filtered].sort((a, b) =>
        a.day_date < b.day_date ? 1 : -1,
      );
      return { ...prev, dailyEntries: nextEntries };
    });
  }, []);

  // 0ms-optimistic quick bullet capture with client UUID
  const appendQuickBullet = useCallback(
    async (dayDate: string, text: string) => {
      const cleaned = text.replace(/^\s*[-•*]\s+/, '').trim();
      if (!cleaned) return { ok: false, error: 'Enter a note before saving.' };

      const bulletId = createClientId();
      const optimisticBullet: QuickNoteItem = {
        id: bulletId,
        text: cleaned,
        created_at: new Date().toISOString(),
        pending: true,
      };
      setPendingBullets((prev) => [...prev, { dayDate, bullet: optimisticBullet }]);

      return enqueueJournalDay(dayDate, async () => {
        try {
          const res = await fetch('/api/journal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'append_bullet',
              day_date: dayDate,
              text: cleaned,
              bullet_id: bulletId,
            }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            entry?: DailyEntry;
            error?: string;
          };
          if (!res.ok || !json.entry) {
            setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
            return { ok: false, error: json.error || 'Could not save quick note.' };
          }
          applyEntryUpdate(json.entry);
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
          return { ok: true, entry: json.entry, bullet: { id: bulletId, text: cleaned, created_at: optimisticBullet.created_at } };
        } catch {
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
          return { ok: false, error: 'Network error saving quick note.' };
        }
      });
    },
    [applyEntryUpdate, enqueueJournalDay],
  );

  // 0ms-optimistic quick bullet delete (routed through shared per-day queue)
  const deleteQuickBullet = useCallback(
    async (dayDate: string, bulletId: string) => {
      const existingEntry = data?.dailyEntries.find((e) => e.day_date === dayDate);
      const removed = existingEntry?.quick_notes.find((b) => b.id === bulletId);

      setPendingBulletDeletes((prev) => {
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
            setPendingBulletDeletes((prev) => {
              const next = new Set(prev);
              next.delete(bulletId);
              return next;
            });
            return { ok: false, error: json.error || 'Could not delete quick note.' };
          }
          applyEntryUpdate(json.entry);
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
          setPendingBulletDeletes((prev) => {
            const next = new Set(prev);
            next.delete(bulletId);
            return next;
          });
          return { ok: true, entry: json.entry, removed };
        } catch {
          setPendingBulletDeletes((prev) => {
            const next = new Set(prev);
            next.delete(bulletId);
            return next;
          });
          return { ok: false, error: 'Network error deleting quick note.' };
        }
      });
    },
    [applyEntryUpdate, data?.dailyEntries, enqueueJournalDay],
  );

  // 0ms-optimistic quick bullet restore (for Undo right after deleting on Home)
  const restoreQuickBullet = useCallback(
    async (dayDate: string, bullet: QuickNoteItem) => {
      const cleanBullet: QuickNoteItem = {
        id: bullet.id,
        text: bullet.text,
        created_at: bullet.created_at,
      };
      setPendingBulletDeletes((prev) => {
        const next = new Set(prev);
        next.delete(cleanBullet.id);
        return next;
      });
      setPendingBullets((prev) => [...prev, { dayDate, bullet: { ...cleanBullet, pending: true } }]);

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
            setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== cleanBullet.id));
            return { ok: false, error: json.error || 'Could not restore quick note.' };
          }
          applyEntryUpdate(json.entry);
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== cleanBullet.id));
          return { ok: true, entry: json.entry };
        } catch {
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== cleanBullet.id));
          return { ok: false, error: 'Network error restoring quick note.' };
        }
      });
    },
    [applyEntryUpdate, enqueueJournalDay],
  );

    // 0ms-optimistic study logging
  const logStudySession = useCallback(
    async (input: StudySessionInput) => {
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimisticSession: StudySession = {
        id: clientId,
        user_id: data?.user?.id || '',
        day_date: input.day_date,
        subject: input.subject.trim(),
        topic: input.topic?.trim() || null,
        duration_min: input.duration_min,
        started_at: nowIso,
        time_of_day: input.time_of_day ?? null,
        focus_rating: input.focus_rating ?? null,
        notes: input.notes?.trim() || null,
        created_at: nowIso,
      };

      setPendingStudyAdds((prev) => [optimisticSession, ...prev]);

      try {
        const res = await fetch('/api/study', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          session?: StudySession;
          error?: string;
        };
        if (!res.ok || !json.session) {
          setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
          return { ok: false, error: json.error || 'Could not save study block.' };
        }
        const saved = json.session;
        setServerData((prev) =>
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
        setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
        return { ok: true, session: saved };
      } catch {
        setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
        return { ok: false, error: 'Network error saving study block.' };
      }
    },
    [data],
  );

  const deleteStudySession = useCallback(async (id: string) => {
    setPendingStudyDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    try {
      const res = await fetch(`/api/study?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        setPendingStudyDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Could not delete study session.' };
      }
      setServerData((prev) =>
        prev
          ? {
              ...prev,
              studySessions: prev.studySessions.filter((s) => s.id !== id),
            }
          : prev,
      );
      setPendingStudyAdds((prev) => prev.filter((s) => s.id !== id));
      setPendingStudyDeletes((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      return { ok: true };
    } catch {
      setPendingStudyDeletes((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      return { ok: false, error: 'Network error deleting study session.' };
    }
  }, []);

  // Serialized profile updates so older writes never overwrite newer values
  const updateProfile = useCallback(async (patch: ProfileUpdateInput) => {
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
        setServerData((prev) => {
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
        return { ok: true, profile: savedProfile };
      } catch {
        return { ok: false, error: 'Network error saving profile settings.' };
      }
    };

    const next = profileQueueRef.current.then(run, run);
    profileQueueRef.current = next;
    return next;
  }, []);

  const signOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut().catch(() => null);
    autoSyncTriggeredRef.current = false;
    rangeTouchedRef.current = false;
    hydratedFromServerRef.current = false;
    setServerData(null);
    router.push('/login');
    router.refresh();
  }, [router]);

  const effectiveLoading = isPublicRoute ? false : loading || (!serverData && !error);

  const value = useMemo<OSContextValue>(
    () => ({
      data,
      insights,
      loading: effectiveLoading,
      error,
      range,
      setRange,
      syncing,
      syncMode,
      refresh: fetchOS,
      syncWhoop,
      disconnectWhoop,
      logWater,
      undoWater,
      hydrateInitialData,
      appendQuickBullet,
      deleteQuickBullet,
      restoreQuickBullet,
      applyEntryUpdate,
      enqueueJournalDay,
      logStudySession,
      deleteStudySession,
      updateProfile,
      signOut,
    }),
    [
      data,
      insights,
      effectiveLoading,
      error,
      range,
      setRange,
      syncing,
      syncMode,
      fetchOS,
      syncWhoop,
      disconnectWhoop,
      logWater,
      undoWater,
      hydrateInitialData,
      appendQuickBullet,
      deleteQuickBullet,
      restoreQuickBullet,
      applyEntryUpdate,
      enqueueJournalDay,
      logStudySession,
      deleteStudySession,
      updateProfile,
      signOut,
    ],
  );

  return <OSContext.Provider value={value}>{children}</OSContext.Provider>;
}

export function useOS(): OSContextValue {
  const ctx = useContext(OSContext);
  if (!ctx) {
    throw new Error('useOS must be used within OSProvider');
  }
  return ctx;
}
