export type MutationKind =
  | 'hydration_log'
  | 'quick_bullet'
  | 'task_create'
  | 'habit_toggle'
  | 'study_log';

export interface DurableMutation {
  id: string;
  kind: MutationKind;
  endpoint: string;
  method: 'POST' | 'PATCH';
  body: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  dedupeKey?: string;
  lastAttemptAt?: string;
  lastError?: string;
}

export interface DurableMutationSummary {
  pending: DurableMutation[];
  failed: DurableMutation[];
  totalCount: number;
  pendingCount: number;
  failedCount: number;
}

const STORAGE_KEY = 'malexos:mutation-journal:v1';
export const MAX_MUTATION_ATTEMPTS = 5;
export const MUTATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DETERMINISTIC_CLIENT_STATUSES = new Set([400, 409, 422]);

let flushing = false;
let needsFollowUpFlush = false;
let flushInFlight: Promise<void> | null = null;

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function isMutationKind(value: unknown): value is MutationKind {
  return (
    value === 'hydration_log' ||
    value === 'quick_bullet' ||
    value === 'task_create' ||
    value === 'habit_toggle' ||
    value === 'study_log'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseEntry(value: unknown): DurableMutation | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || value.id.length === 0) return null;
  if (!isMutationKind(value.kind)) return null;
  if (typeof value.endpoint !== 'string' || value.endpoint.length === 0) return null;
  if (value.method !== 'POST' && value.method !== 'PATCH') return null;
  if (!isRecord(value.body)) return null;
  if (typeof value.createdAt !== 'string' || value.createdAt.length === 0) return null;
  const attempts =
    typeof value.attempts === 'number' && Number.isFinite(value.attempts)
      ? Math.max(0, Math.floor(value.attempts))
      : 0;
  const parsed: DurableMutation = {
    id: value.id,
    kind: value.kind,
    endpoint: value.endpoint,
    method: value.method,
    body: value.body,
    createdAt: value.createdAt,
    attempts,
  };
  if (typeof value.dedupeKey === 'string' && value.dedupeKey.length > 0) {
    parsed.dedupeKey = value.dedupeKey;
  }
  if (typeof value.lastAttemptAt === 'string' && value.lastAttemptAt.length > 0) {
    parsed.lastAttemptAt = value.lastAttemptAt;
  }
  if (typeof value.lastError === 'string' && value.lastError.length > 0) {
    parsed.lastError = value.lastError;
  }
  return parsed;
}

function writeDurableMutations(entries: DurableMutation[]): void {
  if (!canUseStorage()) return;
  try {
    if (entries.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage can be unavailable in private browsing; in-memory callers still proceed.
  }
}

function readRawDurableMutations(): DurableMutation[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(parseEntry).filter((entry): entry is DurableMutation => entry != null);
  } catch {
    return [];
  }
}

export function isExpiredDurableMutation(
  entry: Pick<DurableMutation, 'createdAt'>,
  nowMs = Date.now(),
): boolean {
  const createdMs = Date.parse(entry.createdAt);
  if (!Number.isFinite(createdMs)) return true;
  return nowMs - createdMs > MUTATION_TTL_MS;
}

export function isFailedDurableMutation(entry: Pick<DurableMutation, 'attempts'>): boolean {
  return entry.attempts >= MAX_MUTATION_ATTEMPTS;
}

export function pruneExpiredDurableMutations(nowMs = Date.now()): DurableMutation[] {
  const raw = readRawDurableMutations();
  if (raw.length === 0) return [];
  const active = raw.filter((entry) => !isExpiredDurableMutation(entry, nowMs));
  if (active.length !== raw.length) {
    writeDurableMutations(active);
  }
  return active;
}

export function readDurableMutations(nowMs = Date.now()): DurableMutation[] {
  return pruneExpiredDurableMutations(nowMs);
}

export function readDurableMutationSummary(nowMs = Date.now()): DurableMutationSummary {
  const entries = pruneExpiredDurableMutations(nowMs);
  const pending: DurableMutation[] = [];
  const failed: DurableMutation[] = [];
  for (const entry of entries) {
    if (isFailedDurableMutation(entry)) {
      failed.push(entry);
    } else {
      pending.push(entry);
    }
  }
  return {
    pending,
    failed,
    totalCount: entries.length,
    pendingCount: pending.length,
    failedCount: failed.length,
  };
}

export function enqueueDurableMutation(
  entry: Omit<DurableMutation, 'createdAt' | 'attempts'> &
    Partial<Pick<DurableMutation, 'createdAt' | 'attempts' | 'lastAttemptAt' | 'lastError'>>,
): void {
  const next: DurableMutation = {
    id: entry.id,
    kind: entry.kind,
    endpoint: entry.endpoint,
    method: entry.method,
    body: entry.body,
    createdAt: entry.createdAt ?? new Date().toISOString(),
    attempts: entry.attempts ?? 0,
  };
  if (typeof entry.dedupeKey === 'string' && entry.dedupeKey.length > 0) {
    next.dedupeKey = entry.dedupeKey;
  }
  if (typeof entry.lastAttemptAt === 'string' && entry.lastAttemptAt.length > 0) {
    next.lastAttemptAt = entry.lastAttemptAt;
  }
  if (typeof entry.lastError === 'string' && entry.lastError.length > 0) {
    next.lastError = entry.lastError;
  }

  const current = readDurableMutations();
  if (next.dedupeKey) {
    const existingIndex = current.findIndex((row) => row.dedupeKey === next.dedupeKey);
    if (existingIndex >= 0) {
      const replaced = current.filter(
        (row, index) => index === existingIndex || row.id !== next.id,
      );
      const replaceAt = replaced.findIndex((row) => row.dedupeKey === next.dedupeKey);
      replaced[replaceAt] = next;
      writeDurableMutations(replaced);
      return;
    }
  }

  const withoutSameId = current.filter((row) => row.id !== next.id);
  withoutSameId.push(next);
  writeDurableMutations(withoutSameId);
}

export function removeDurableMutation(id: string): void {
  writeDurableMutations(readDurableMutations().filter((row) => row.id !== id));
}

export function dismissFailedDurableMutations(id?: string): number {
  const current = readDurableMutations();
  const next = id
    ? current.filter((row) => row.id !== id)
    : current.filter((row) => !isFailedDurableMutation(row));
  const removedCount = current.length - next.length;
  if (removedCount > 0) {
    writeDurableMutations(next);
  }
  return removedCount;
}

export async function retryFailedDurableMutations(onReplayed?: () => void): Promise<void> {
  const current = readDurableMutations();
  let resetAny = false;
  const resetEntries = current.map((row) => {
    if (!isFailedDurableMutation(row)) return row;
    resetAny = true;
    const next: DurableMutation = {
      id: row.id,
      kind: row.kind,
      endpoint: row.endpoint,
      method: row.method,
      body: row.body,
      createdAt: row.createdAt,
      attempts: 0,
    };
    if (row.dedupeKey) next.dedupeKey = row.dedupeKey;
    return next;
  });

  if (resetAny) {
    writeDurableMutations(resetEntries);
  }
  await flushDurableMutations(onReplayed);
}

export function shouldClearDurableMutation(status: number): boolean {
  if (status >= 200 && status < 300) return true;
  return DETERMINISTIC_CLIENT_STATUSES.has(status);
}

async function replayDurableMutations(onReplayed?: () => void): Promise<void> {
  const snapshot = pruneExpiredDurableMutations();
  let replayedAny = false;

  for (const entry of snapshot) {
    if (isFailedDurableMutation(entry)) continue;

    const current = readDurableMutations();
    const live =
      current.find((row) => row.id === entry.id) ??
      (entry.dedupeKey
        ? current.find((row) => row.dedupeKey === entry.dedupeKey)
        : undefined);
    if (!live || isFailedDurableMutation(live)) continue;

    const attemptAt = new Date().toISOString();
    const nextAttempt: DurableMutation = {
      ...live,
      attempts: live.attempts + 1,
      lastAttemptAt: attemptAt,
    };
    writeDurableMutations(current.map((row) => (row.id === live.id ? nextAttempt : row)));

    try {
      const res = await fetch(nextAttempt.endpoint, {
        method: nextAttempt.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextAttempt.body),
      });
      if (shouldClearDurableMutation(res.status)) {
        removeDurableMutation(nextAttempt.id);
        replayedAny = true;
      } else {
        const after = readDurableMutations();
        writeDurableMutations(
          after.map((row) =>
            row.id === nextAttempt.id
              ? { ...row, lastError: `HTTP ${res.status}` }
              : row,
          ),
        );
      }
    } catch {
      // Network errors keep the entry for the next online/mount flush.
      const after = readDurableMutations();
      writeDurableMutations(
        after.map((row) =>
          row.id === nextAttempt.id ? { ...row, lastError: 'Network error' } : row,
        ),
      );
    }
  }

  if (replayedAny) onReplayed?.();
}

export async function flushDurableMutations(onReplayed?: () => void): Promise<void> {
  if (typeof window === 'undefined') return;

  if (flushing) {
    needsFollowUpFlush = true;
    if (flushInFlight) await flushInFlight;
    if (needsFollowUpFlush && !flushing) {
      await flushDurableMutations(onReplayed);
    }
    return;
  }

  flushing = true;
  flushInFlight = (async () => {
    try {
      do {
        needsFollowUpFlush = false;
        await replayDurableMutations(onReplayed);
      } while (needsFollowUpFlush);
    } finally {
      flushing = false;
    }
  })();

  try {
    await flushInFlight;
  } finally {
    flushInFlight = null;
  }
}

export function installLifecycleFlush(onFlush: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }

  const onPageHide = () => {
    onFlush();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') onFlush();
  };
  const onFreeze = () => {
    onFlush();
  };

  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);
  document.addEventListener('freeze', onFreeze);

  return () => {
    window.removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('freeze', onFreeze);
  };
}
