import type { Dispatch, SetStateAction } from 'react';
import {
  readDurableMutationSummary,
  removeDurableMutation,
  shouldClearDurableMutation,
} from '@/lib/os/mutation-journal';
import type {
  ActiveFocusSession,
  Benchmark,
  BodyMetric,
  Commitment,
  Decision,
  Goal,
  GoalMilestone,
  Habit,
  HabitLog,
  HydrationLog,
  OSPayload,
  QuickNoteItem,
  Scratchpad,
  StudySession,
  Task,
  VaultItem,
} from '@/types/os';

export const PUBLIC_ROUTES = ['/login', '/privacy'] as const;
export const DATA_FRESHNESS_MS = 4_000;
export const STATUS_FETCH_COALESCE_MS = 1_500;
export const WHOOP_COOLDOWN_RESET_MS = 10 * 60_000;
export const STALE_FETCH_RETRY_MS = 300;

export type PersistFocusOptions = {
  omitExpectedId?: boolean;
};

export interface MutationCounts {
  pending: number;
  failed: number;
}

export type MutationCountsSetter = Dispatch<SetStateAction<MutationCounts>>;

export function isDesktopBackgrounded(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  return (
    Boolean(
      (window as Window & { malexDesktop?: { isDesktop?: boolean } }).malexDesktop?.isDesktop,
    ) && document.documentElement.dataset.malexBg === '1'
  );
}

export function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function enqueueKeyed<T>(
  queues: Map<string, Promise<unknown>>,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  queues.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}

export function sameScheduledDate(a: string | null, b: string | null): boolean {
  return (a ?? null) === (b ?? null);
}

export function refreshMutationCounts(setter: MutationCountsSetter): void {
  const summary = readDurableMutationSummary();
  setter((prev) =>
    prev.pending === summary.pendingCount && prev.failed === summary.failedCount
      ? prev
      : { pending: summary.pendingCount, failed: summary.failedCount },
  );
}

export function settleDurableMutation(
  id: string,
  status: number | null,
  setter: MutationCountsSetter,
): void {
  if (status != null && shouldClearDurableMutation(status)) {
    removeDurableMutation(id);
  }
  refreshMutationCounts(setter);
}

export interface PendingOverlaySetters {
  setPendingWaterAdds: Dispatch<SetStateAction<HydrationLog[]>>;
  setPendingWaterDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingBullets: Dispatch<SetStateAction<Array<{ dayDate: string; bullet: QuickNoteItem }>>>;
  setPendingBulletDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingStudyAdds: Dispatch<SetStateAction<StudySession[]>>;
  setPendingStudyDeletes: Dispatch<SetStateAction<Set<string>>>;
  upsertPendingTasks: (rows: Task[]) => void;
  clearPendingTasks: (ids: string[]) => void;
  setPendingTaskDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingHabitUpserts: Dispatch<SetStateAction<Habit[]>>;
  setPendingHabitLogUpserts: Dispatch<SetStateAction<HabitLog[]>>;
  setPendingGoalUpserts: Dispatch<SetStateAction<Goal[]>>;
  setPendingGoalDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingMilestoneUpserts: Dispatch<SetStateAction<GoalMilestone[]>>;
  setPendingMilestoneDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingScratchpad: Dispatch<SetStateAction<Scratchpad | null>>;
  setPendingVaultUpserts: Dispatch<SetStateAction<VaultItem[]>>;
  setPendingVaultDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingCommitmentUpserts: Dispatch<SetStateAction<Commitment[]>>;
  setPendingCommitmentDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingDecisionUpserts: Dispatch<SetStateAction<Decision[]>>;
  setPendingDecisionDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingBodyMetricUpserts: Dispatch<SetStateAction<BodyMetric[]>>;
  setPendingBodyMetricDeletes: Dispatch<SetStateAction<Set<string>>>;
  setPendingBenchmarkUpserts: Dispatch<SetStateAction<Benchmark[]>>;
  setPendingBenchmarkDeletes: Dispatch<SetStateAction<Set<string>>>;
}

export interface FocusRuntimeControl {
  getActiveFocus: () => ActiveFocusSession | null;
  getStoredFocus: () => ActiveFocusSession | null;
  getLastServerFocusId: () => string | null;
  setLastServerFocusId: (id: string | null) => void;
  setFocusLocalDirty: (dirty: boolean) => void;
  incrementFocusWriteCount: () => void;
  decrementFocusWriteCount: () => void;
  setUnconfirmedPutConflict: (conflict: boolean) => void;
  setUnconfirmedResyncId: (id: string | null) => void;
  setFocusSyncError: Dispatch<SetStateAction<string | null>>;
}

export interface OSStoreRuntime {
  getData: () => OSPayload | null;
  getServerData: () => OSPayload | null;
  setServerData: Dispatch<SetStateAction<OSPayload | null>>;
  setMutationCounts: MutationCountsSetter;
  markMutated: () => void;
  refreshOS: (force?: boolean) => Promise<void>;
  pushLogin: () => void;
  overlays: PendingOverlaySetters;
  focus: FocusRuntimeControl;
}
