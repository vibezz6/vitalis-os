'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  connectWhoopBleHeartRate,
  getHeartRateZone,
  isWebBluetoothSupported,
  type BleHeartRateSession,
  type HeartRateZoneInfo,
} from '@/lib/whoop/ble';
import type { DashboardPayload, MuscleGroup, TemplateExerciseItem } from '@/types/vitalis';

export interface BleState {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
  simulating: boolean;
  deviceName: string | null;
  liveBpm: number | null;
  bpmHistory: number[];
  zone: HeartRateZoneInfo | null;
  error: string | null;
}

interface VitalisContextValue {
  data: DashboardPayload | null;
  loading: boolean;
  error: string | null;
  syncingWhoop: boolean;
  whoopNotice: string | null;
  selectedMuscle: MuscleGroup | null;
  setSelectedMuscle: (m: MuscleGroup | null) => void;
  refresh: () => Promise<void>;
  syncWhoop: () => Promise<void>;
  logHydration: (
    amountMl: number,
    drinkType?: 'water' | 'electrolytes' | 'protein' | 'tea',
  ) => Promise<void>;
  undoHydration: (id?: string) => Promise<void>;
  toggleHabit: (habitKey: string) => Promise<void>;
  updateManifesto: (manifesto: string) => Promise<void>;
  saveTemplate: (payload: {
    name: string;
    description?: string;
    focus?: string;
    exercises: TemplateExerciseItem[];
  }) => Promise<boolean>;
  deleteTemplate: (id: string) => Promise<void>;
  createCustomExercise: (payload: {
    name: string;
    equipment: string;
    primary_muscle: MuscleGroup;
    default_sets: number;
    default_reps: string;
    weighted: boolean;
    cue?: string;
  }) => Promise<boolean>;
  ble: BleState;
  connectBle: () => Promise<void>;
  disconnectBle: () => void;
  startBleSimulation: () => void;
  triggerSimulatedSetSpike: () => void;
}

const VitalisContext = createContext<VitalisContextValue | null>(null);

function getInitialWhoopNotice(): string | null {
  if (typeof window === 'undefined') return null;
  const status = new URLSearchParams(window.location.search).get('whoop');
  if (status === 'connected') return 'WHOOP connected and synced live telemetry!';
  if (status === 'denied') return 'WHOOP authorization was canceled.';
  if (status === 'error' || status === 'invalid_state') {
    return 'WHOOP connection failed. Try connecting again.';
  }
  if (status === 'missing_config') {
    return 'Add WHOOP_CLIENT_ID and WHOOP_CLIENT_SECRET to enable WHOOP OAuth.';
  }
  return null;
}

export function VitalisProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncingWhoop, setSyncingWhoop] = useState(false);
  const [whoopNotice, setWhoopNotice] = useState<string | null>(() => getInitialWhoopNotice());
  const [selectedMuscle, setSelectedMuscle] = useState<MuscleGroup | null>(null);

  const bleSessionRef = useRef<BleHeartRateSession | null>(null);
  const simTimerRef = useRef<number | null>(null);
  const simTargetBpmRef = useRef<number>(110);
  const simCurrentBpmRef = useRef<number>(112);

  const [ble, setBle] = useState<BleState>(() => ({
    supported: isWebBluetoothSupported(),
    connected: false,
    connecting: false,
    simulating: false,
    deviceName: null,
    liveBpm: null,
    bpmHistory: [],
    zone: null,
    error: null,
  }));

  const maxHrRef = useRef(195);
  useEffect(() => {
    if (data?.profile?.max_hr) {
      maxHrRef.current = data.profile.max_hr;
    }
  }, [data?.profile?.max_hr]);

  const fetchDashboard = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      if (res.status === 401) {
        setData(null);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        throw new Error(`Dashboard request failed (${res.status})`);
      }
      const payload = (await res.json()) as DashboardPayload;
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load telemetry');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadInitial = async () => {
      try {
        const res = await fetch('/api/dashboard', { cache: 'no-store' });
        if (!active) return;
        if (res.status === 401) {
          setData(null);
          setLoading(false);
          return;
        }
        if (!res.ok) {
          throw new Error(`Dashboard request failed (${res.status})`);
        }
        const payload = (await res.json()) as DashboardPayload;
        if (!active) return;
        setData(payload);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load telemetry');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadInitial();
    return () => {
      active = false;
    };
  }, []);

  const syncWhoop = useCallback(async () => {
    setSyncingWhoop(true);
    setWhoopNotice(null);
    try {
      const res = await fetch('/api/whoop/sync', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as {
        syncedDays?: number;
        syncedWorkouts?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'WHOOP sync failed');
      }
      setWhoopNotice(
        `Synced ${json.syncedDays ?? 0} cycles & ${json.syncedWorkouts ?? 0} workouts from WHOOP.`,
      );
      await fetchDashboard();
    } catch (err) {
      setWhoopNotice(err instanceof Error ? err.message : 'WHOOP sync failed');
    } finally {
      setSyncingWhoop(false);
    }
  }, [fetchDashboard]);

  const logHydration = useCallback(
    async (
      amountMl: number,
      drinkType: 'water' | 'electrolytes' | 'protein' | 'tea' = 'water',
    ) => {
      const res = await fetch('/api/hydration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_ml: amountMl, drink_type: drinkType }),
      });
      if (res.ok) {
        await fetchDashboard();
      }
    },
    [fetchDashboard],
  );

  const undoHydration = useCallback(
    async (id?: string) => {
      const query = id ? `?id=${encodeURIComponent(id)}` : '';
      const res = await fetch(`/api/hydration${query}`, { method: 'DELETE' });
      if (res.ok) {
        await fetchDashboard();
      }
    },
    [fetchDashboard],
  );

  const toggleHabit = useCallback(
    async (habitKey: string) => {
      const res = await fetch('/api/habits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habit_key: habitKey }),
      });
      if (res.ok) {
        await fetchDashboard();
      }
    },
    [fetchDashboard],
  );

  const updateManifesto = useCallback(
    async (manifesto: string) => {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifesto }),
      });
      if (res.ok) {
        await fetchDashboard();
      }
    },
    [fetchDashboard],
  );

  const saveTemplate = useCallback(
    async (payload: {
      name: string;
      description?: string;
      focus?: string;
      exercises: TemplateExerciseItem[];
    }) => {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        await fetchDashboard();
        return true;
      }
      return false;
    },
    [fetchDashboard],
  );

  const deleteTemplate = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/templates?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await fetchDashboard();
      }
    },
    [fetchDashboard],
  );

  const createCustomExercise = useCallback(
    async (payload: {
      name: string;
      equipment: string;
      primary_muscle: MuscleGroup;
      default_sets: number;
      default_reps: string;
      weighted: boolean;
      cue?: string;
    }) => {
      const res = await fetch('/api/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        await fetchDashboard();
        return true;
      }
      return false;
    },
    [fetchDashboard],
  );

  const stopSimulation = useCallback(() => {
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
  }, []);

  const disconnectBle = useCallback(() => {
    stopSimulation();
    bleSessionRef.current?.disconnect();
    bleSessionRef.current = null;
    setBle((prev) => ({
      ...prev,
      connected: false,
      connecting: false,
      simulating: false,
      deviceName: null,
      liveBpm: null,
      zone: null,
    }));
  }, [stopSimulation]);

  const connectBle = useCallback(async () => {
    stopSimulation();
    setBle((prev) => ({ ...prev, connecting: true, error: null, simulating: false }));
    try {
      const session = await connectWhoopBleHeartRate(
        (bpm) => {
          const zone = getHeartRateZone(bpm, maxHrRef.current);
          setBle((prev) => ({
            ...prev,
            liveBpm: bpm,
            zone,
            bpmHistory: [...prev.bpmHistory.slice(-89), bpm],
          }));
        },
        () => {
          bleSessionRef.current = null;
          setBle((prev) => ({
            ...prev,
            connected: false,
            connecting: false,
            deviceName: null,
            liveBpm: null,
            zone: null,
          }));
        },
      );
      bleSessionRef.current = session;
      setBle((prev) => ({
        ...prev,
        connected: true,
        connecting: false,
        simulating: false,
        deviceName: session.deviceName,
        error: null,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth connection canceled';
      setBle((prev) => ({ ...prev, connecting: false, error: msg }));
    }
  }, [stopSimulation]);

  const startBleSimulation = useCallback(() => {
    bleSessionRef.current?.disconnect();
    bleSessionRef.current = null;
    stopSimulation();
    simCurrentBpmRef.current = 148;
    simTargetBpmRef.current = 104;

    const pushTick = (bpm: number) => {
      const rounded = Math.round(bpm);
      const zone = getHeartRateZone(rounded, maxHrRef.current);
      setBle((prev) => ({
        ...prev,
        connected: true,
        connecting: false,
        simulating: true,
        deviceName: 'Simulated WHOOP HR',
        liveBpm: rounded,
        zone,
        error: null,
        bpmHistory: [...prev.bpmHistory.slice(-89), rounded],
      }));
    };

    pushTick(simCurrentBpmRef.current);
    simTimerRef.current = window.setInterval(() => {
      const cur = simCurrentBpmRef.current;
      const target = simTargetBpmRef.current;
      const step = (target - cur) * 0.08 + (Math.random() - 0.5) * 1.4;
      simCurrentBpmRef.current = Math.max(54, Math.min(188, cur + step));
      pushTick(simCurrentBpmRef.current);
    }, 1000);
  }, [stopSimulation]);

  const triggerSimulatedSetSpike = useCallback(() => {
    if (!simTimerRef.current) return;
    // Simulates peaking after 15 pull-ups (156-164 BPM) then recovering naturally toward ~104 BPM
    simCurrentBpmRef.current = 158 + Math.round(Math.random() * 6);
    simTargetBpmRef.current = 102;
  }, []);

  useEffect(() => {
    return () => {
      stopSimulation();
      bleSessionRef.current?.disconnect();
    };
  }, [stopSimulation]);

  return (
    <VitalisContext.Provider
      value={{
        data,
        loading,
        error,
        syncingWhoop,
        whoopNotice,
        selectedMuscle,
        setSelectedMuscle,
        refresh: fetchDashboard,
        syncWhoop,
        logHydration,
        undoHydration,
        toggleHabit,
        updateManifesto,
        saveTemplate,
        deleteTemplate,
        createCustomExercise,
        ble,
        connectBle,
        disconnectBle,
        startBleSimulation,
        triggerSimulatedSetSpike,
      }}
    >
      {children}
    </VitalisContext.Provider>
  );
}

export function useVitalis() {
  const ctx = useContext(VitalisContext);
  if (!ctx) {
    throw new Error('useVitalis must be used inside VitalisProvider');
  }
  return ctx;
}
