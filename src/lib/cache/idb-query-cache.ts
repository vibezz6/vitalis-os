import { QueryClient } from '@tanstack/react-query';
import { openDB, type IDBPDatabase } from 'idb';

const DB_NAME = 'malexos-local-cache-v33';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_OUTBOX = 'outbox';

export interface PersistedOutboxMutation {
  clientMutationId: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body: Record<string, unknown>;
  createdAtMs: number;
  attempts: number;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getLocalCacheDB(): Promise<IDBPDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: 'clientMutationId' });
        }
      },
    });
  }
  return dbPromise.catch(() => null);
}

export function createMalexQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 1000 * 60 * 60 * 24 * 7, // 7 days
        staleTime: 60_000,
        networkMode: 'offlineFirst',
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: {
        networkMode: 'offlineFirst',
        retry: 2,
      },
    },
  });
}

export async function persistCacheEntry<T>(key: string, value: T): Promise<void> {
  const db = await getLocalCacheDB();
  if (!db) return;
  await db.put(STORE_KV, { savedAtMs: Date.now(), value }, key);
}

export async function restoreCacheEntry<T>(
  key: string,
  maxAgeMs = 1000 * 60 * 60 * 24 * 7,
): Promise<T | null> {
  const db = await getLocalCacheDB();
  if (!db) return null;
  const entry = (await db.get(STORE_KV, key)) as { savedAtMs?: number; value?: T } | undefined;
  if (!entry || typeof entry.savedAtMs !== 'number') return null;
  if (Date.now() - entry.savedAtMs > maxAgeMs) return null;
  return entry.value ?? null;
}

export async function enqueueIdbOutboxMutation(mutation: Omit<PersistedOutboxMutation, 'createdAtMs' | 'attempts'>): Promise<void> {
  const db = await getLocalCacheDB();
  if (!db) return;
  const record: PersistedOutboxMutation = {
    ...mutation,
    createdAtMs: Date.now(),
    attempts: 0,
  };
  await db.put(STORE_OUTBOX, record);
}

export async function listIdbOutboxMutations(): Promise<PersistedOutboxMutation[]> {
  const db = await getLocalCacheDB();
  if (!db) return [];
  const all = (await db.getAll(STORE_OUTBOX)) as PersistedOutboxMutation[];
  return all.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function clearCacheEntry(key: string): Promise<void> {
  const db = await getLocalCacheDB();
  if (!db) return;
  await db.delete(STORE_KV, key);
}

export async function removeIdbOutboxMutation(clientMutationId: string): Promise<void> {
  const db = await getLocalCacheDB();
  if (!db) return;
  await db.delete(STORE_OUTBOX, clientMutationId);
}
