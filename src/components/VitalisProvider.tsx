'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  connectWhoopBleHeartRate,
  getHeartRateZone,
  isWebBluetoothSupported,
  type BleHeartRateSession,
  type HeartRateZoneInfo,
} from '@/lib/whoop/ble';
import type { DashboardPayload, MuscleGroup } from '@/types/vitalis';

export interface BleState {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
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
  logHydration: (amountMl: number, drinkType?: 'water' | 'electrolytes' | 'protein' | 'tea') => Promise<void>;
  undoHydration: (id?: string) => Promise<void>;
  ble: BleState;
  connectBle: () => Promise<void>;
  disconnectBle: () => void;
}

const VitalisContext = createContext<VitalisContextValue | null>(null);

export function VitalisProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncingWhoop, setSyncingWhoop] = useState(false);
  const [whoopNotice, setWhoopNotice] = useState<string | null>(null);
  const [selectedMuscle, setSelectedMuscle] = useState<MuscleGroup | null>(null);

  const bleSessionRef = useRef<BleHeartRateSession | null>(null);
  const [ble, setBle] = useState<BleState>({
    supported: false,
    connected: false,
    connecting: false,
    deviceName: null,
    liveBpm: null,
    bpmHistory: [],
    zone: null,
    error: null,
  });

  useEffect(() => {
    setBle((prev) => ({ ...prev, supported: isWebBluetoothSupported() }));
  }, []);

  const maxHrRef = useRef(195);
  useEffect(() => {
    if (data?.profile?.max_hr) {
      maxHrRef.current = data.profile.max_hr;
    }
  }, [data?.profile?.max_hr]);

  const refresh = useCallback(async () => {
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
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const status = new URLSearchParams(window.location.search).get('whoop');
    if (status === 'connected') {
      setWhoopNotice('WHOOP connected and synced live telemetry!');
    } else if (status === 'denied') {
      setWhoopNotice('WHOOP authorization was canceled.');
    } else if (status === 'error' || status === 'invalid_state') {
      setWhoopNotice('WHOOP connection failed. Try connecting again.');
    } else if (status === 'missing_config') {
      setWhoopNotice('Add WHOOP_CLIENT_ID and WHOOP_CLIENT_SECRET to enable WHOOP OAuth.');
    }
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
      await refresh();
    } catch (err) {
      setWhoopNotice(err instanceof Error ? err.message : 'WHOOP sync failed');
    } finally {
      setSyncingWhoop(false);
    }
  }, [refresh]);

  const logHydration = useCallback(
    async (amountMl: number, drinkType: 'water' | 'electrolytes' | 'protein' | 'tea' = 'water') => {
      const res = await fetch('/api/hydration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_ml: amountMl, drink_type: drinkType }),
      });
      if (res.ok) {
        await refresh();
      }
    },
    [refresh],
  );

  const undoHydration = useCallback(
    async (id?: string) => {
      const query = id ? `?id=${encodeURIComponent(id)}` : '';
      const res = await fetch(`/api/hydration${query}`, { method: 'DELETE' });
      if (res.ok) {
        await refresh();
      }
    },
    [refresh],
  );

  const connectBle = useCallback(async () => {
    setBle((prev) => ({ ...prev, connecting: true, error: null }));
    try {
      const session = await connectWhoopBleHeartRate(
        (bpm) => {
          const zone = getHeartRateZone(bpm, maxHrRef.current);
          setBle((prev) => ({
            ...prev,
            liveBpm: bpm,
            zone,
            bpmHistory: [...prev.bpmHistory.slice(-59), bpm],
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
        deviceName: session.deviceName,
        error: null,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth connection canceled';
      setBle((prev) => ({ ...prev, connecting: false, error: msg }));
    }
  }, []);

  const disconnectBle = useCallback(() => {
    bleSessionRef.current?.disconnect();
    bleSessionRef.current = null;
    setBle((prev) => ({
      ...prev,
      connected: false,
      connecting: false,
      deviceName: null,
      liveBpm: null,
      zone: null,
    }));
  }, []);

  useEffect(() => {
    return () => {
      bleSessionRef.current?.disconnect();
    };
  }, []);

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
        refresh,
        syncWhoop,
        logHydration,
        undoHydration,
        ble,
        connectBle,
        disconnectBle,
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
