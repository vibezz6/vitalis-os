'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { postDesktopBridgeMessage } from '@/lib/desktop/bridge';

const SIMPLE_MODE_STORAGE_KEY = 'malexos:simple-mode:v1';
const SIMPLE_MODE_EVENT = 'malexos:simple-mode-change';

function subscribeSimpleMode(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIMPLE_MODE_STORAGE_KEY || event.key === null) callback();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(SIMPLE_MODE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(SIMPLE_MODE_EVENT, callback);
  };
}

export function readStoredSimpleMode(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SIMPLE_MODE_STORAGE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch {
    return null;
  }
}

export function writeStoredSimpleMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIMPLE_MODE_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore private-mode storage restrictions
  }
  window.dispatchEvent(new Event(SIMPLE_MODE_EVENT));
}

function getClientSnapshot(): number {
  const val = readStoredSimpleMode();
  return val === true ? 1 : val === false ? 0 : -1;
}

function getServerSnapshot(): number {
  return -1;
}

export function useSimpleMode(): {
  simpleMode: boolean;
  setSimpleMode: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  toggleSimpleMode: () => Promise<{ ok: boolean; error?: string }>;
} {
  const { data } = useOSData();
  const { updateProfile } = useOSActions();
  const localSnap = useSyncExternalStore(
    subscribeSimpleMode,
    getClientSnapshot,
    getServerSnapshot,
  );

  // Instant optimistic local value when present; falls back to server profile truth.
  const simpleMode =
    localSnap === 1 ? true : localSnap === 0 ? false : Boolean(data?.profile?.simple_mode);

  const setSimpleMode = useCallback(
    async (enabled: boolean) => {
      writeStoredSimpleMode(enabled);
      postDesktopBridgeMessage('setSimpleMode', { enabled });
      const res = await updateProfile({ simple_mode: enabled });
      if (!res.ok) {
        // Revert optimistic value on failure if server truth differs
        const serverVal = Boolean(data?.profile?.simple_mode);
        writeStoredSimpleMode(serverVal);
        postDesktopBridgeMessage('setSimpleMode', { enabled: serverVal });
      }
      return res;
    },
    [data?.profile?.simple_mode, updateProfile],
  );

  const toggleSimpleMode = useCallback(
    () => setSimpleMode(!simpleMode),
    [setSimpleMode, simpleMode],
  );

  return { simpleMode, setSimpleMode, toggleSimpleMode };
}
