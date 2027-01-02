'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  computeHotHomeInsights,
  computePersonalInsights,
  isSubstantiveWhoopDay,
  parseActiveFocus,
  type HotHomeInsights,
} from '@/lib/analytics/insights';
import {
  broadcastSyncNotice,
  notifyDataSynced,
  reconcileActiveFocus,
  subscribeSyncNotices,
  tryClaimWhoopAutoSyncLease,
} from '@/lib/os/broadcast';
import {
  dismissFailedDurableMutations,
  flushDurableMutations,
  installLifecycleFlush,
  retryFailedDurableMutations,
} from '@/lib/os/mutation-journal';
import {
  getClientTimeZone,
  getClientTodayDate,
  isValidTimeZone,
  msUntilNextMidnight,
} from '@/lib/format';
import {
  getActiveFocusServerSnapshot,
  getActiveFocusSnapshot,
  getDismissedFocusServerSnapshot,
  getDismissedFocusSnapshot,
  readStoredActiveFocus,
  readUnconfirmedFocusId,
  sameFocusSession,
  sanitizeFocusSession,
  subscribeActiveFocus,
  writeDismissedFocusId,
  writeLocalActiveFocus,
  writeUnconfirmedFocusId,
} from '@/lib/os/store/focus-storage';
import {
  DATA_FRESHNESS_MS,
  PUBLIC_ROUTES,
  STALE_FETCH_RETRY_MS,
  STATUS_FETCH_COALESCE_MS,
  WHOOP_COOLDOWN_RESET_MS,
  isDesktopBackgrounded,
  refreshMutationCounts,
  type MutationCounts,
} from '@/lib/os/store/runtime';
import { usePendingOverlays } from '@/lib/os/store/usePendingOverlays';
import { createOSDomainStore } from '@/lib/os/store/create-store';
import {
  clearCacheEntry,
  persistCacheEntry,
  restoreCacheEntry,
} from '@/lib/cache/idb-query-cache';
import { writeStoredSimpleMode } from '@/lib/ui/simple-mode';
import { postDesktopBridgeMessage } from '@/lib/desktop/bridge';
import type {
  ActiveFocusSession,
  OSPayload,
  OSRange,
  PersonalInsights,
  WhoopErrorCode,
} from '@/types/os';
import type {
  OSActionsContextValue,
  OSContextValue,
  OSDataContextValue,
  OSFocusContextValue,
  OSMetaContextValue,
  SyncResult,
} from '@/lib/os/store/types';

export type {
  CompleteFocusOptions,
  CreateBenchmarkInput,
  CreateCommitmentInput,
  CreateDecisionInput,
  CreateExperimentInput,
  CreateGoalInput,
  CreateHabitInput,
  CreateTaskInput,
  CreateVaultItemInput,
  LogBodyMetricInput,
  OSActionsContextValue,
  OSContextValue,
  OSDataContextValue,
  OSFocusContextValue,
  OSMetaContextValue,
  ProfileUpdateInput,
  SaveWeeklyReviewInput,
  StartFocusInput,
  StudySessionInput,
  SyncResult,
  UpdateCommitmentPatch,
  UpdateDecisionPatch,
  UpdateExperimentPatch,
  UpdateGoalPatch,
  UpdateHabitPatch,
  UpdateTaskPatch,
  UpdateVaultItemPatch,
  UpdateWorkoutSessionInput,
} from '@/lib/os/store/types';

const OSContext = createContext<OSContextValue | null>(null);
const OSDataContext = createContext<OSDataContextValue | null>(null);
const OSMetaContext = createContext<OSMetaContextValue | null>(null);
const OSFocusContext = createContext<OSFocusContextValue | null>(null);
const OSActionsContext = createContext<OSActionsContextValue | null>(null);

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
  const [liveDayTick, setLiveDayTick] = useState(0);
  const [surfaceResumeTick, setSurfaceResumeTick] = useState(0);
  const [mutationCounts, setMutationCounts] = useState<MutationCounts>({
    pending: 0,
    failed: 0,
  });
  const queuedMutationCount = mutationCounts.pending;
  const failedMutationCount = mutationCounts.failed;
  const [focusSyncError, setFocusSyncError] = useState<string | null>(null);

  const storedFocusRaw = useSyncExternalStore(
    subscribeActiveFocus,
    getActiveFocusSnapshot,
    getActiveFocusServerSnapshot,
  );
  const storedFocus = useMemo(
    () => (storedFocusRaw ? parseActiveFocus(storedFocusRaw) : null),
    [storedFocusRaw],
  );
  const storedDismissedId = useSyncExternalStore(
    subscribeActiveFocus,
    getDismissedFocusSnapshot,
    getDismissedFocusServerSnapshot,
  );

  const serverFocus = useMemo(
    () => parseActiveFocus(serverData?.activeFocus ?? null),
    [serverData?.activeFocus],
  );
  const activeFocus = useMemo(() => {
    if (storedFocus) return storedFocus;
    if (serverFocus && serverFocus.id !== storedDismissedId) return serverFocus;
    return null;
  }, [serverFocus, storedDismissedId, storedFocus]);

  const { data, setters: overlaySetters } = usePendingOverlays(serverData, activeFocus, liveDayTick);

  // Domain store instantiated once per provider mount for permanent action identity stability.
  const [domainStore] = useState(() =>
    createOSDomainStore({
      setServerData,
      setMutationCounts,
      setFocusSyncError,
      overlays: overlaySetters,
    }),
  );

  const routerRef = useRef(router);
  const isPublicRouteRef = useRef(isPublicRoute);
  const fetchSeqRef = useRef(0);
  const fetchAbortControllerRef = useRef<AbortController | null>(null);
  const fetchOSRef = useRef<(force?: boolean) => Promise<void>>(async () => undefined);
  const hydratedFromServerRef = useRef(false);
  const serverBootstrapSettledRef = useRef(false);
  const lastAutoSyncAttemptMsRef = useRef<number>(0);
  const lastFetchedAtRef = useRef(0);
  const lastFetchStartedAtRef = useRef(0);
  const fetchInFlightRef = useRef(false);
  const hiddenAtMsRef = useRef(0);
  const syncingRef = useRef(false);
  const serverDataRef = useRef<OSPayload | null>(null);
  const dataRef = useRef<OSPayload | null>(null);
  const lastMutationAtRef = useRef(0);
  const staleFetchRetryTimerRef = useRef<number | null>(null);
  const storedFocusRef = useRef<ActiveFocusSession | null>(null);
  const activeFocusRef = useRef<ActiveFocusSession | null>(null);
  const rangeTouchedRef = useRef(false);

  const markMutated = useCallback(() => {
    lastMutationAtRef.current = Date.now();
  }, []);

  const pushLogin = useCallback(() => {
    routerRef.current.push('/login');
  }, []);

  const fetchOS = useCallback(
    async (force = false) => {
      // Every call starts a fresh request so `refresh()` / `refresh(true)` still
      // supersede an in-flight load. `force` is accepted for existing callers.
      void force;
      if (isPublicRouteRef.current) return;
      lastFetchStartedAtRef.current = Date.now();
      fetchInFlightRef.current = true;
      fetchAbortControllerRef.current?.abort();
      const controller = new AbortController();
      fetchAbortControllerRef.current = controller;
      const seq = ++fetchSeqRef.current;
      const tz = getClientTimeZone();
      const startedAt = Date.now();

      try {
        const res = await fetch(`/api/os?tz=${encodeURIComponent(tz)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== fetchSeqRef.current) return;

        if (res.status === 401) {
          setServerData(null);
          setLoading(false);
          routerRef.current.push('/login');
          return;
        }
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || 'Unable to load MalexOS data');
        }
        const payload = (await res.json()) as OSPayload;
        if (controller.signal.aborted || seq !== fetchSeqRef.current) return;

        if (lastMutationAtRef.current > startedAt) {
          if (staleFetchRetryTimerRef.current != null) {
            window.clearTimeout(staleFetchRetryTimerRef.current);
          }
          staleFetchRetryTimerRef.current = window.setTimeout(() => {
            staleFetchRetryTimerRef.current = null;
            void fetchOSRef.current(true);
          }, STALE_FETCH_RETRY_MS);
          return;
        }
        if (staleFetchRetryTimerRef.current != null) {
          window.clearTimeout(staleFetchRetryTimerRef.current);
          staleFetchRetryTimerRef.current = null;
        }

        lastFetchedAtRef.current = Date.now();
        const confirmedFocus = parseActiveFocus(payload.activeFocus ?? null);
        domainStore.setLastServerFocusId(confirmedFocus?.id ?? payload.activeFocus?.id ?? null);
        if (domainStore.getFocusState().unconfirmedPutConflict) {
          domainStore.setUnconfirmedPutConflict(false);
          if (confirmedFocus) {
            domainStore.setFocusLocalDirty(false);
            writeUnconfirmedFocusId(null);
            domainStore.setUnconfirmedResyncId(null);
          } else {
            const local = storedFocusRef.current ?? readStoredActiveFocus();
            const unconfirmedId = readUnconfirmedFocusId();
            if (local && unconfirmedId && local.id === unconfirmedId) {
              domainStore.setUnconfirmedResyncId(local.id);
              domainStore.actions.persistFocus(local, { omitExpectedId: true });
            } else {
              domainStore.setFocusLocalDirty(false);
            }
          }
        } else if (confirmedFocus) {
          writeUnconfirmedFocusId(null);
          domainStore.setUnconfirmedResyncId(null);
        }
        if (!rangeTouchedRef.current) {
          const substantiveCount = payload.allHistoryMetrics.filter(isSubstantiveWhoopDay).length;
          setRangeState(substantiveCount >= 15 ? 30 : 14);
        }
        setServerData(payload);
        setError(null);
        void persistCacheEntry('os-snapshot:v1', payload).catch(() => {});
      } catch (err) {
        if (controller.signal.aborted || seq !== fetchSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load MalexOS data');
      } finally {
        if (fetchAbortControllerRef.current === controller) {
          fetchAbortControllerRef.current = null;
        }
        if (seq === fetchSeqRef.current) {
          fetchInFlightRef.current = false;
          setLoading(false);
        }
      }
    },
    [domainStore],
  );

  useEffect(() => {
    routerRef.current = router;
    isPublicRouteRef.current = isPublicRoute;
  }, [isPublicRoute, router]);

  useEffect(() => {
    serverDataRef.current = serverData;
    dataRef.current = data;
    activeFocusRef.current = activeFocus;
    storedFocusRef.current = storedFocus;
    fetchOSRef.current = fetchOS;
    domainStore.syncSnapshot({
      data,
      serverData,
      activeFocus,
      storedFocus,
      pushLogin,
      refreshOS: fetchOS,
      markMutated,
    });
  }, [activeFocus, data, domainStore, fetchOS, markMutated, pushLogin, serverData, storedFocus]);

  useEffect(() => {
    syncingRef.current = syncing;
  }, [syncing]);

  const insightTodayDate = data?.todayDate;
  const insightTimezone = data?.timezone;
  const insightMetrics = data?.allHistoryMetrics;
  const insightWhoopWorkouts = data?.whoopWorkouts;
  const insightWorkoutSessions = data?.workoutSessions;
  const insightDailyEntries = data?.dailyEntries;
  const insightStudySessions = data?.studySessions;
  const insightHydrationLogs = data?.hydration.logs;
  const insightGoalMl = data?.hydration.goalMl;
  const insightTasks = data?.tasks;
  const insightHabits = data?.habits;
  const insightHabitLogs = data?.habitLogs;
  const insightTravelFrom = data?.profile.travel_from;
  const insightTravelUntil = data?.profile.travel_until;
  const insightGoals = data?.goals;

  // 0ms client-side insights recomputation when switching 14D / 30D / 90D
  const insights = useMemo<PersonalInsights | null>(() => {
    if (
      insightTodayDate == null ||
      insightTimezone == null ||
      insightMetrics == null ||
      insightWhoopWorkouts == null ||
      insightWorkoutSessions == null ||
      insightDailyEntries == null ||
      insightStudySessions == null ||
      insightHydrationLogs == null ||
      insightGoalMl == null ||
      insightTasks == null ||
      insightHabits == null ||
      insightHabitLogs == null ||
      insightGoals == null
    ) {
      return null;
    }
    return computePersonalInsights({
      range,
      todayDate: insightTodayDate,
      timezone: insightTimezone,
      allMetrics: insightMetrics,
      whoopWorkouts: insightWhoopWorkouts,
      workoutSessions: insightWorkoutSessions,
      dailyEntries: insightDailyEntries,
      studySessions: insightStudySessions,
      hydrationLogs: insightHydrationLogs,
      goalMl: insightGoalMl,
      tasks: insightTasks,
      habits: insightHabits,
      habitLogs: insightHabitLogs,
      travelFrom: insightTravelFrom,
      travelUntil: insightTravelUntil,
      goals: insightGoals,
    });
  }, [
    range,
    insightTodayDate,
    insightTimezone,
    insightMetrics,
    insightWhoopWorkouts,
    insightWorkoutSessions,
    insightDailyEntries,
    insightStudySessions,
    insightHydrationLogs,
    insightGoalMl,
    insightTasks,
    insightHabits,
    insightHabitLogs,
    insightTravelFrom,
    insightTravelUntil,
    insightGoals,
  ]);

  const hotInsights = useMemo<HotHomeInsights | null>(() => {
    if (insightTodayDate == null || insightMetrics == null) return null;
    return computeHotHomeInsights({
      todayDate: insightTodayDate,
      allMetrics: insightMetrics,
    });
  }, [insightTodayDate, insightMetrics]);

  const hydrateInitialData = useCallback(
    (payload: OSPayload | null) => {
      serverBootstrapSettledRef.current = true;
      if (!payload) {
        if (!isPublicRouteRef.current && !hydratedFromServerRef.current && fetchSeqRef.current === 0) {
          void fetchOS();
        }
        return;
      }
      if (hydratedFromServerRef.current) return;
      hydratedFromServerRef.current = true;
      lastFetchedAtRef.current = Date.now();
      const hydratedFocus = parseActiveFocus(payload.activeFocus ?? null);
      domainStore.setLastServerFocusId(hydratedFocus?.id ?? null);
      if (hydratedFocus) writeUnconfirmedFocusId(null);
      if (!rangeTouchedRef.current) {
        const substantiveCount = payload.allHistoryMetrics.filter(isSubstantiveWhoopDay).length;
        setRangeState(substantiveCount >= 15 ? 30 : 14);
      }
      setServerData((prev) => prev ?? payload);
      setLoading(false);
      setError(null);
      void persistCacheEntry('os-snapshot:v1', payload).catch(() => {});
      if (!payload.profile.timezone && getClientTimeZone() !== payload.timezone) {
        void fetchOS(true);
      }
    },
    [domainStore, fetchOS],
  );

  const syncWhoop = useCallback(
    async (mode: 'incremental' | 'backfill' = 'incremental'): Promise<SyncResult> => {
      setSyncing(true);
      setSyncMode(mode);
      broadcastSyncNotice('whoop_sync_started');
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
          truncated?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          // Refresh state so persistent server error badge updates accurately
          await fetchOS(true);
          return {
            ok: false,
            code: json.code,
            truncated: json.truncated,
            error: json.error || 'WHOOP sync could not complete.',
          };
        }
        await fetchOS(true);
        lastMutationAtRef.current = Date.now();
        return {
          ok: true,
          syncedDays: json.syncedDays ?? 0,
          syncedWorkouts: json.syncedWorkouts ?? 0,
          truncated: json.truncated,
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
        notifyDataSynced('whoop-sync', 'whoop');
      }
    },
    [fetchOS],
  );

  const setRange = useCallback((nextRange: OSRange) => {
    rangeTouchedRef.current = true;
    setRangeState(nextRange);
  }, []);

  const retryFailedMutations = useCallback(async () => {
    await retryFailedDurableMutations(() => {
      refreshMutationCounts(setMutationCounts);
      void fetchOSRef.current(true);
      lastMutationAtRef.current = Date.now();
      notifyDataSynced('durable-replay');
    });
    refreshMutationCounts(setMutationCounts);
  }, []);

  const dismissFailedMutations = useCallback((id?: string) => {
    dismissFailedDurableMutations(id);
    refreshMutationCounts(setMutationCounts);
  }, []);

  const signOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut().catch(() => null);
    lastAutoSyncAttemptMsRef.current = 0;
    rangeTouchedRef.current = false;
    hydratedFromServerRef.current = false;
    writeLocalActiveFocus(null);
    writeDismissedFocusId(null);
    writeUnconfirmedFocusId(null);
    void clearCacheEntry('os-snapshot:v1').catch(() => {});
    setServerData(null);
    routerRef.current.push('/login');
    routerRef.current.refresh();
  }, []);

  // Instant cold-boot IndexedDB cache hydration before network settles (single-user offline-first polish)
  useEffect(() => {
    if (isPublicRoute || hydratedFromServerRef.current || serverDataRef.current) return;
    let active = true;
    void restoreCacheEntry<OSPayload>('os-snapshot:v1', 1000 * 60 * 60 * 24 * 3)
      .then((cached) => {
        if (!active || !cached || hydratedFromServerRef.current || serverDataRef.current) return;
        setServerData((prev) => prev ?? cached);
        setLoading(false);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isPublicRoute]);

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

  // Persist the browser timezone so SSR first paint can match it on the next load
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const clientTz = getClientTimeZone();
    if (!isValidTimeZone(clientTz)) return;
    document.cookie = `malexos_tz=${encodeURIComponent(clientTz)}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }, [serverData?.timezone]);

  // Non-blocking background WHOOP auto-sync whenever server reports stale
  useEffect(() => {
    if (
      isPublicRoute ||
      !serverData?.whoop.connected ||
      !serverData.whoop.isStale ||
      syncing ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible' ||
      document.documentElement.dataset.malexBg === '1'
    ) {
      return;
    }
    const cooldownMs = 5 * 60_000;
    const elapsed = Date.now() - lastAutoSyncAttemptMsRef.current;
    if (elapsed < cooldownMs) {
      const retry = window.setTimeout(() => {
        if (
          document.visibilityState !== 'visible' ||
          document.documentElement.dataset.malexBg === '1' ||
          syncingRef.current ||
          Date.now() - lastAutoSyncAttemptMsRef.current < cooldownMs
        ) {
          return;
        }
        if (!tryClaimWhoopAutoSyncLease()) return;
        lastAutoSyncAttemptMsRef.current = Date.now();
        void syncWhoop('incremental');
      }, cooldownMs - elapsed);
      return () => window.clearTimeout(retry);
    }
    const timer = window.setTimeout(() => {
      if (
        document.visibilityState !== 'visible' ||
        document.documentElement.dataset.malexBg === '1' ||
        syncingRef.current
      ) {
        return;
      }
      if (Date.now() - lastAutoSyncAttemptMsRef.current < cooldownMs) return;
      if (!tryClaimWhoopAutoSyncLease()) return;
      lastAutoSyncAttemptMsRef.current = Date.now();
      void syncWhoop('incremental');
    }, 900);
    return () => window.clearTimeout(timer);
  }, [
    isPublicRoute,
    liveDayTick,
    serverData?.whoop.connected,
    serverData?.whoop.isStale,
    surfaceResumeTick,
    syncing,
    syncWhoop,
  ]);

  // Automatic local-midnight rollover so an open tab never writes to yesterday
  useEffect(() => {
    if (isPublicRoute || !serverData?.timezone) return;
    const waitMs = msUntilNextMidnight(serverData.timezone);
    const timer = window.setTimeout(() => {
      setLiveDayTick((tick) => tick + 1);
      lastAutoSyncAttemptMsRef.current = 0;
      void fetchOS(true);
      const nextToday = getClientTodayDate(
        dataRef.current?.timezone ?? serverDataRef.current?.timezone,
      );
      const tasks = dataRef.current?.tasks ?? serverDataRef.current?.tasks ?? [];
      const hasOverdueOpenTasks = tasks.some(
        (task) =>
          task.status === 'todo' &&
          task.scheduled_date != null &&
          task.scheduled_date < nextToday,
      );
      if (hasOverdueOpenTasks) {
        void domainStore.actions.rolloverOpenTasks(nextToday);
      }
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [
    domainStore,
    fetchOS,
    isPublicRoute,
    liveDayTick,
    serverData?.timezone,
    serverData?.todayDate,
  ]);

  // Calm 30-minute freshness poll while the always-open tab stays visible
  useEffect(() => {
    if (isPublicRoute) return;
    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        document.documentElement.dataset.malexBg !== '1' &&
        !syncingRef.current
      ) {
        void fetchOS(true);
      }
    }, 30 * 60_000);
    return () => window.clearInterval(intervalId);
  }, [fetchOS, isPublicRoute]);

  // Refresh when returning to attention if the last fetch is older than 4s
  useEffect(() => {
    if (isPublicRoute) return;

    const resumeVisibleSurface = () => {
      const hiddenForMs = hiddenAtMsRef.current > 0 ? Date.now() - hiddenAtMsRef.current : 0;
      hiddenAtMsRef.current = 0;
      if (hiddenForMs > WHOOP_COOLDOWN_RESET_MS) {
        lastAutoSyncAttemptMsRef.current = 0;
      }
      const currentServer = serverDataRef.current;
      const nowToday = getClientTodayDate(currentServer?.timezone);
      const dayChanged = Boolean(currentServer && currentServer.todayDate !== nowToday);
      if (dayChanged) {
        setLiveDayTick((tick) => tick + 1);
        lastAutoSyncAttemptMsRef.current = 0;
      }
      const recentlyFetchedOrInFlight =
        Date.now() - Math.max(lastFetchedAtRef.current, lastFetchStartedAtRef.current) <
        DATA_FRESHNESS_MS;
      if (dayChanged || !recentlyFetchedOrInFlight) {
        void fetchOS(true);
      }
      if (currentServer?.whoop?.isStale) {
        setSurfaceResumeTick((tick) => tick + 1);
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtMsRef.current = Date.now();
        return;
      }
      if (document.visibilityState !== 'visible') return;
      if (isDesktopBackgrounded()) return;
      resumeVisibleSurface();
    };

    const onWindowFocus = () => {
      if (document.visibilityState !== 'visible') return;
      if (isDesktopBackgrounded()) return;
      resumeVisibleSurface();
    };

    const onPageShow = () => {
      if (document.visibilityState !== 'visible') return;
      if (isDesktopBackgrounded()) return;
      resumeVisibleSurface();
    };

    const onDesktopVisibility = (event: Event) => {
      const detail = (
        event as CustomEvent<
          { name?: string; payload?: { hidden?: boolean; hibernating?: boolean } } | undefined
        >
      ).detail;
      if (detail?.name !== 'visibility') return;
      if (detail.payload?.hidden) {
        hiddenAtMsRef.current = Date.now();
        if (detail.payload.hibernating) {
          void flushDurableMutations();
        }
        return;
      }
      resumeVisibleSurface();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('malex-desktop', onDesktopVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('malex-desktop', onDesktopVisibility);
    };
  }, [fetchOS, isPublicRoute]);

  // Native Menu Bar / Spotlight / OCR events refresh the live WKWebView window
  useEffect(() => {
    if (isPublicRoute) return;
    let debounceTimer: number | undefined;

    const refreshLive = () => {
      void fetchOSRef.current(true);
    };

    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<
          { name?: string; enabled?: boolean; payload?: { enabled?: boolean } } | undefined
        >
      ).detail;
      const name = detail?.name;
      if (name === 'simpleModeChanged') {
        const enabled = Boolean(detail?.enabled ?? detail?.payload?.enabled);
        writeStoredSimpleMode(enabled);
        setServerData((prev) =>
          prev ? { ...prev, profile: { ...prev.profile, simple_mode: enabled } } : prev,
        );
        return;
      }
      if (name !== 'status' && name !== 'actionCompleted' && name !== 'ocrSaved') return;

      const isQuickAction = name === 'actionCompleted' || name === 'ocrSaved';
      if (isQuickAction) {
        if (debounceTimer != null) {
          window.clearTimeout(debounceTimer);
          debounceTimer = undefined;
        }
        refreshLive();
        return;
      }

      if (debounceTimer != null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        if (
          document.visibilityState === 'visible' &&
          document.documentElement.dataset.malexBg !== '1'
        ) {
          const fetchStartedAgo = Date.now() - lastFetchStartedAtRef.current;
          const fetchedAgo = Date.now() - lastFetchedAtRef.current;
          if (
            fetchStartedAgo < STATUS_FETCH_COALESCE_MS &&
            (fetchInFlightRef.current || fetchedAgo < STATUS_FETCH_COALESCE_MS)
          ) {
            return;
          }
          refreshLive();
        }
      }, 300);
    };

    window.addEventListener('malex-desktop', handler);
    return () => {
      window.removeEventListener('malex-desktop', handler);
      if (debounceTimer != null) window.clearTimeout(debounceTimer);
    };
  }, [isPublicRoute]);

  // Keep local Simple Mode snapshot & native macOS app synced with server profile truth
  useEffect(() => {
    if (serverData?.profile?.simple_mode == null) return;
    const enabled = Boolean(serverData.profile.simple_mode);
    writeStoredSimpleMode(enabled);
    postDesktopBridgeMessage('syncSimpleModeFromWeb', { enabled });
  }, [serverData?.profile?.simple_mode]);

  // Server-authoritative focus reconciliation after every successful payload
  useEffect(() => {
    if (isPublicRoute || !serverData) return;
    const unconfirmedLocalId = readUnconfirmedFocusId();
    const focusState = domainStore.getFocusState();
    const reconciled = reconcileActiveFocus({
      local: storedFocus,
      server: serverFocus,
      lastServerId: focusState.lastServerFocusId,
      dismissedId: storedDismissedId || null,
      hasLocalWriteInFlight: focusState.focusWriteInFlight,
      hasLocalUnsavedChanges: focusState.focusLocalDirty,
      unconfirmedLocalId,
    });
    const nextLocal = reconciled ? sanitizeFocusSession(reconciled) : null;
    if (!sameFocusSession(nextLocal, storedFocus)) {
      writeLocalActiveFocus(nextLocal);
    }
    if (
      serverFocus === null &&
      nextLocal &&
      unconfirmedLocalId &&
      nextLocal.id === unconfirmedLocalId &&
      !focusState.focusWriteInFlight &&
      focusState.unconfirmedResyncId !== nextLocal.id
    ) {
      domainStore.setUnconfirmedResyncId(nextLocal.id);
      domainStore.actions.persistFocus(nextLocal);
    }
  }, [domainStore, isPublicRoute, serverData, serverFocus, storedDismissedId, storedFocus]);

  // Offline mutation queue replay, cross-tab sync notices, and pagehide flush
  useEffect(() => {
    if (isPublicRoute) return;
    refreshMutationCounts(setMutationCounts);

    const replayQueued = () => {
      void flushDurableMutations(() => {
        refreshMutationCounts(setMutationCounts);
        void fetchOSRef.current(true);
        lastMutationAtRef.current = Date.now();
        notifyDataSynced('durable-replay');
      }).then(() => {
        refreshMutationCounts(setMutationCounts);
      });
    };

    replayQueued();
    const onOnline = () => {
      replayQueued();
    };
    window.addEventListener('online', onOnline);

    const unsubscribeSync = subscribeSyncNotices((type) => {
      if (type === 'whoop_sync_started') {
        lastAutoSyncAttemptMsRef.current = Date.now();
        return;
      }
      if (type === 'data_updated' || type === 'whoop_sync_done') {
        void fetchOSRef.current(true);
      }
    });

    const cleanupLifecycle = installLifecycleFlush(() => {
      if (domainStore.getFocusState().focusLocalDirty) {
        domainStore.actions.persistFocus(activeFocusRef.current);
      }
      void flushDurableMutations();
    });

    return () => {
      window.removeEventListener('online', onOnline);
      unsubscribeSync();
      cleanupLifecycle();
      fetchAbortControllerRef.current?.abort();
      fetchAbortControllerRef.current = null;
      if (staleFetchRetryTimerRef.current != null) {
        window.clearTimeout(staleFetchRetryTimerRef.current);
        staleFetchRetryTimerRef.current = null;
      }
    };
  }, [domainStore, isPublicRoute]);

  const effectiveLoading = isPublicRoute ? false : loading || (!serverData && !error);
  const domainActions = domainStore.actions;

  const actionsValue = useMemo<OSActionsContextValue>(
    () => ({
      setRange,
      refresh: fetchOS,
      syncWhoop,
      disconnectWhoop: domainActions.disconnectWhoop,
      logWater: domainActions.logWater,
      undoWater: domainActions.undoWater,
      hydrateInitialData,
      appendQuickBullet: domainActions.appendQuickBullet,
      deleteQuickBullet: domainActions.deleteQuickBullet,
      restoreQuickBullet: domainActions.restoreQuickBullet,
      applyEntryUpdate: domainActions.applyEntryUpdate,
      enqueueJournalDay: domainActions.enqueueJournalDay,
      logStudySession: domainActions.logStudySession,
      deleteStudySession: domainActions.deleteStudySession,
      updateProfile: domainActions.updateProfile,
      createTask: domainActions.createTask,
      toggleTaskComplete: domainActions.toggleTaskComplete,
      setTaskPriority: domainActions.setTaskPriority,
      updateTask: domainActions.updateTask,
      deleteTask: domainActions.deleteTask,
      reorderTasks: domainActions.reorderTasks,
      rolloverOpenTasks: domainActions.rolloverOpenTasks,
      createHabit: domainActions.createHabit,
      archiveHabit: domainActions.archiveHabit,
      updateHabit: domainActions.updateHabit,
      toggleHabit: domainActions.toggleHabit,
      createGoal: domainActions.createGoal,
      incrementGoal: domainActions.incrementGoal,
      updateGoal: domainActions.updateGoal,
      deleteGoal: domainActions.deleteGoal,
      createGoalMilestone: domainActions.createGoalMilestone,
      toggleGoalMilestone: domainActions.toggleGoalMilestone,
      updateGoalMilestone: domainActions.updateGoalMilestone,
      deleteGoalMilestone: domainActions.deleteGoalMilestone,
      saveScratchpad: domainActions.saveScratchpad,
      createVaultItem: domainActions.createVaultItem,
      updateVaultItem: domainActions.updateVaultItem,
      setVaultItemStatus: domainActions.setVaultItemStatus,
      deleteVaultItem: domainActions.deleteVaultItem,
      saveWeeklyReview: domainActions.saveWeeklyReview,
      createExperiment: domainActions.createExperiment,
      updateExperiment: domainActions.updateExperiment,
      logExperimentDay: domainActions.logExperimentDay,
      deleteExperiment: domainActions.deleteExperiment,
      createCommitment: domainActions.createCommitment,
      updateCommitment: domainActions.updateCommitment,
      deleteCommitment: domainActions.deleteCommitment,
      createDecision: domainActions.createDecision,
      updateDecision: domainActions.updateDecision,
      deleteDecision: domainActions.deleteDecision,
      logBodyMetric: domainActions.logBodyMetric,
      deleteBodyMetric: domainActions.deleteBodyMetric,
      createBenchmark: domainActions.createBenchmark,
      deleteBenchmark: domainActions.deleteBenchmark,
      advanceVaultReview: domainActions.advanceVaultReview,
      updateWorkoutSession: domainActions.updateWorkoutSession,
      retryFailedMutations,
      dismissFailedMutations,
      startFocus: domainActions.startFocus,
      pauseFocus: domainActions.pauseFocus,
      resumeFocus: domainActions.resumeFocus,
      discardFocus: domainActions.discardFocus,
      completeFocus: domainActions.completeFocus,
      signOut,
    }),
    [
      dismissFailedMutations,
      domainActions,
      fetchOS,
      hydrateInitialData,
      retryFailedMutations,
      setRange,
      signOut,
      syncWhoop,
    ],
  );

  const dataValue = useMemo<OSDataContextValue>(
    () => ({
      data,
      insights,
      hotInsights,
    }),
    [data, insights, hotInsights],
  );

  const metaValue = useMemo<OSMetaContextValue>(
    () => ({
      loading: effectiveLoading,
      error,
      queuedMutationCount,
      failedMutationCount,
      range,
      setRange,
      syncing,
      syncMode,
    }),
    [
      effectiveLoading,
      error,
      queuedMutationCount,
      failedMutationCount,
      range,
      setRange,
      syncing,
      syncMode,
    ],
  );

  const focusValue = useMemo<OSFocusContextValue>(
    () => ({
      activeFocus,
      focusSyncError,
      startFocus: domainActions.startFocus,
      pauseFocus: domainActions.pauseFocus,
      resumeFocus: domainActions.resumeFocus,
      discardFocus: domainActions.discardFocus,
      completeFocus: domainActions.completeFocus,
    }),
    [activeFocus, focusSyncError, domainActions],
  );

  const value = useMemo<OSContextValue>(
    () => ({
      ...actionsValue,
      ...dataValue,
      ...metaValue,
      activeFocus,
      focusSyncError,
    }),
    [actionsValue, dataValue, metaValue, activeFocus, focusSyncError],
  );

  return (
    <OSActionsContext.Provider value={actionsValue}>
      <OSMetaContext.Provider value={metaValue}>
        <OSFocusContext.Provider value={focusValue}>
          <OSDataContext.Provider value={dataValue}>
            <OSContext.Provider value={value}>{children}</OSContext.Provider>
          </OSDataContext.Provider>
        </OSFocusContext.Provider>
      </OSMetaContext.Provider>
    </OSActionsContext.Provider>
  );
}

export function useOS(): OSContextValue {
  const ctx = useContext(OSContext);
  if (!ctx) {
    throw new Error('useOS must be used within OSProvider');
  }
  return ctx;
}

export function useOSData(): OSDataContextValue {
  const ctx = useContext(OSDataContext);
  if (!ctx) {
    throw new Error('useOSData must be used within OSProvider');
  }
  return ctx;
}

export function useOSActions(): OSActionsContextValue {
  const ctx = useContext(OSActionsContext);
  if (!ctx) {
    throw new Error('useOSActions must be used within OSProvider');
  }
  return ctx;
}

export function useOSFocus(): OSFocusContextValue {
  const ctx = useContext(OSFocusContext);
  if (!ctx) {
    throw new Error('useOSFocus must be used within OSProvider');
  }
  return ctx;
}

export function useOSMeta(): OSMetaContextValue {
  const ctx = useContext(OSMetaContext);
  if (!ctx) {
    throw new Error('useOSMeta must be used within OSProvider');
  }
  return ctx;
}
