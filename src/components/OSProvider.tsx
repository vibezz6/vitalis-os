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
import { getClientTodayDate } from '@/lib/format';
import type { OSPayload, OSRange, TimeOfDay } from '@/types/os';

interface SyncResult {
  ok: boolean;
  syncedDays?: number;
  syncedWorkouts?: number;
  error?: string;
}

interface StudySessionInput {
  day_date: string;
  subject: string;
  topic?: string | null;
  duration_min: number;
  time_of_day?: TimeOfDay | null;
  focus_rating?: number | null;
  notes?: string | null;
}

interface OSContextValue {
  data: OSPayload | null;
  loading: boolean;
  error: string | null;
  range: OSRange;
  setRange: (nextRange: OSRange) => void;
  syncing: boolean;
  syncMode: 'incremental' | 'backfill' | null;
  refresh: (opts?: { range?: OSRange; autoSync?: boolean }) => Promise<void>;
  syncWhoop: (mode?: 'incremental' | 'backfill') => Promise<SyncResult>;
  logWater: (
    amountMl: number,
    dayDate?: string,
    drinkType?: 'water' | 'electrolytes' | 'protein' | 'tea',
  ) => Promise<boolean>;
  undoWater: (dayDate?: string) => Promise<boolean>;
  appendQuickBullet: (dayDate: string, text: string) => Promise<boolean>;
  logStudySession: (input: StudySessionInput) => Promise<boolean>;
  deleteStudySession: (id: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const OSContext = createContext<OSContextValue | null>(null);

const PUBLIC_ROUTES = ['/login', '/privacy'];

export function OSProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [data, setData] = useState<OSPayload | null>(null);
  const isPublicRoute = PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
  const [loading, setLoading] = useState(!isPublicRoute);
  const [error, setError] = useState<string | null>(null);
  const [range, setRangeState] = useState<OSRange>(30);
  const [syncing, setSyncing] = useState(false);
  const [syncMode, setSyncMode] = useState<'incremental' | 'backfill' | null>(null);
  const didInitialLoad = useRef(false);

  const fetchOS = useCallback(
    async (opts?: { range?: OSRange; autoSync?: boolean }) => {
      if (isPublicRoute) {
        setLoading(false);
        return;
      }
      const targetRange = opts?.range ?? range;
      const autoSync = opts?.autoSync ? '1' : '0';
      const today = getClientTodayDate();

      try {
        const res = await fetch(
          `/api/os?range=${targetRange}&today=${encodeURIComponent(today)}&autoSync=${autoSync}`,
          { cache: 'no-store' },
        );
        if (res.status === 401) {
          setData(null);
          setLoading(false);
          router.push('/login');
          return;
        }
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || 'Unable to load MalexOS data');
        }
        const payload = (await res.json()) as OSPayload;
        setData(payload);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load MalexOS data');
      } finally {
        setLoading(false);
      }
    },
    [isPublicRoute, range, router],
  );

  useEffect(() => {
    if (isPublicRoute) {
      return;
    }
    const autoSync = !didInitialLoad.current;
    didInitialLoad.current = true;
    const timer = window.setTimeout(() => {
      void fetchOS({ range, autoSync });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchOS, isPublicRoute, range]);

  const setRange = useCallback((nextRange: OSRange) => {
    setRangeState(nextRange);
  }, []);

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
          syncedDays?: number;
          syncedWorkouts?: number;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          return { ok: false, error: json.error || 'WHOOP sync failed' };
        }
        await fetchOS({ range, autoSync: false });
        return {
          ok: true,
          syncedDays: json.syncedDays ?? 0,
          syncedWorkouts: json.syncedWorkouts ?? 0,
        };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'WHOOP sync failed' };
      } finally {
        setSyncing(false);
        setSyncMode(null);
      }
    },
    [fetchOS, range],
  );

  const logWater = useCallback(
    async (
      amountMl: number,
      dayDate?: string,
      drinkType: 'water' | 'electrolytes' | 'protein' | 'tea' = 'water',
    ): Promise<boolean> => {
      const targetDay = dayDate || getClientTodayDate();
      const res = await fetch('/api/hydration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_ml: amountMl, drink_type: drinkType, day_date: targetDay }),
      });
      if (!res.ok) return false;
      await fetchOS({ range, autoSync: false });
      return true;
    },
    [fetchOS, range],
  );

  const undoWater = useCallback(
    async (dayDate?: string): Promise<boolean> => {
      const targetDay = dayDate || getClientTodayDate();
      const res = await fetch(`/api/hydration?day_date=${encodeURIComponent(targetDay)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return false;
      await fetchOS({ range, autoSync: false });
      return true;
    },
    [fetchOS, range],
  );

  const appendQuickBullet = useCallback(
    async (dayDate: string, text: string): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed) return false;
      const res = await fetch('/api/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'append_bullet', day_date: dayDate, text: trimmed }),
      });
      if (!res.ok) return false;
      await fetchOS({ range, autoSync: false });
      return true;
    },
    [fetchOS, range],
  );

  const logStudySession = useCallback(
    async (input: StudySessionInput): Promise<boolean> => {
      const res = await fetch('/api/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) return false;
      await fetchOS({ range, autoSync: false });
      return true;
    },
    [fetchOS, range],
  );

  const deleteStudySession = useCallback(
    async (id: string): Promise<boolean> => {
      const res = await fetch(`/api/study?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return false;
      await fetchOS({ range, autoSync: false });
      return true;
    },
    [fetchOS, range],
  );

  const signOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    setData(null);
    router.push('/login');
    router.refresh();
  }, [router]);

  const value = useMemo<OSContextValue>(
    () => ({
      data,
      loading: isPublicRoute ? false : loading,
      error,
      range,
      setRange,
      syncing,
      syncMode,
      refresh: fetchOS,
      syncWhoop,
      logWater,
      undoWater,
      appendQuickBullet,
      logStudySession,
      deleteStudySession,
      signOut,
    }),
    [
      data,
      isPublicRoute,
      loading,
      error,
      range,
      setRange,
      syncing,
      syncMode,
      fetchOS,
      syncWhoop,
      logWater,
      undoWater,
      appendQuickBullet,
      logStudySession,
      deleteStudySession,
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
