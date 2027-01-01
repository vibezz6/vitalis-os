'use client';

import { useCallback, useMemo, useState } from 'react';
import { applyPendingOverlays } from '@/lib/os/overlays';
import { getClientTodayDate } from '@/lib/format';
import type { PendingOverlaySetters } from '@/lib/os/store/runtime';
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

export function usePendingOverlays(
  serverData: OSPayload | null,
  activeFocus: ActiveFocusSession | null,
  liveDayTick: number,
): { data: OSPayload | null; setters: PendingOverlaySetters } {
  const [pendingWaterAdds, setPendingWaterAdds] = useState<HydrationLog[]>([]);
  const [pendingWaterDeletes, setPendingWaterDeletes] = useState<Set<string>>(new Set());
  const [pendingBullets, setPendingBullets] = useState<
    Array<{ dayDate: string; bullet: QuickNoteItem }>
  >([]);
  const [pendingBulletDeletes, setPendingBulletDeletes] = useState<Set<string>>(new Set());
  const [pendingStudyAdds, setPendingStudyAdds] = useState<StudySession[]>([]);
  const [pendingStudyDeletes, setPendingStudyDeletes] = useState<Set<string>>(new Set());
  const [pendingTaskUpserts, setPendingTaskUpserts] = useState<Task[]>([]);
  const [pendingTaskDeletes, setPendingTaskDeletes] = useState<Set<string>>(new Set());
  const [pendingHabitUpserts, setPendingHabitUpserts] = useState<Habit[]>([]);
  const [pendingHabitLogUpserts, setPendingHabitLogUpserts] = useState<HabitLog[]>([]);
  const [pendingGoalUpserts, setPendingGoalUpserts] = useState<Goal[]>([]);
  const [pendingGoalDeletes, setPendingGoalDeletes] = useState<Set<string>>(new Set());
  const [pendingMilestoneUpserts, setPendingMilestoneUpserts] = useState<GoalMilestone[]>([]);
  const [pendingMilestoneDeletes, setPendingMilestoneDeletes] = useState<Set<string>>(new Set());
  const [pendingScratchpad, setPendingScratchpad] = useState<Scratchpad | null>(null);
  const [pendingVaultUpserts, setPendingVaultUpserts] = useState<VaultItem[]>([]);
  const [pendingVaultDeletes, setPendingVaultDeletes] = useState<Set<string>>(new Set());
  const [pendingCommitmentUpserts, setPendingCommitmentUpserts] = useState<Commitment[]>([]);
  const [pendingCommitmentDeletes, setPendingCommitmentDeletes] = useState<Set<string>>(new Set());
  const [pendingDecisionUpserts, setPendingDecisionUpserts] = useState<Decision[]>([]);
  const [pendingDecisionDeletes, setPendingDecisionDeletes] = useState<Set<string>>(new Set());
  const [pendingBodyMetricUpserts, setPendingBodyMetricUpserts] = useState<BodyMetric[]>([]);
  const [pendingBodyMetricDeletes, setPendingBodyMetricDeletes] = useState<Set<string>>(new Set());
  const [pendingBenchmarkUpserts, setPendingBenchmarkUpserts] = useState<Benchmark[]>([]);
  const [pendingBenchmarkDeletes, setPendingBenchmarkDeletes] = useState<Set<string>>(new Set());

  const upsertPendingTasks = useCallback((rows: Task[]) => {
    setPendingTaskUpserts((prev) => {
      const byId = new Map(prev.map((row) => [row.id, row]));
      for (const row of rows) byId.set(row.id, row);
      return Array.from(byId.values());
    });
  }, []);

  const clearPendingTasks = useCallback((ids: string[]) => {
    const idSet = new Set(ids);
    setPendingTaskUpserts((prev) => prev.filter((row) => !idSet.has(row.id)));
  }, []);

  const setters = useMemo<PendingOverlaySetters>(
    () => ({
      setPendingWaterAdds,
      setPendingWaterDeletes,
      setPendingBullets,
      setPendingBulletDeletes,
      setPendingStudyAdds,
      setPendingStudyDeletes,
      upsertPendingTasks,
      clearPendingTasks,
      setPendingTaskDeletes,
      setPendingHabitUpserts,
      setPendingHabitLogUpserts,
      setPendingGoalUpserts,
      setPendingGoalDeletes,
      setPendingMilestoneUpserts,
      setPendingMilestoneDeletes,
      setPendingScratchpad,
      setPendingVaultUpserts,
      setPendingVaultDeletes,
      setPendingCommitmentUpserts,
      setPendingCommitmentDeletes,
      setPendingDecisionUpserts,
      setPendingDecisionDeletes,
      setPendingBodyMetricUpserts,
      setPendingBodyMetricDeletes,
      setPendingBenchmarkUpserts,
      setPendingBenchmarkDeletes,
    }),
    [clearPendingTasks, upsertPendingTasks],
  );

  const data = useMemo<OSPayload | null>(() => {
    if (!serverData) return null;
    void liveDayTick;
    return applyPendingOverlays({
      serverData,
      todayDate: getClientTodayDate(serverData.timezone),
      activeFocus,
      pending: {
        pendingWaterAdds,
        pendingWaterDeletes,
        pendingBullets,
        pendingBulletDeletes,
        pendingStudyAdds,
        pendingStudyDeletes,
        pendingTaskUpserts,
        pendingTaskDeletes,
        pendingHabitUpserts,
        pendingHabitLogUpserts,
        pendingGoalUpserts,
        pendingGoalDeletes,
        pendingMilestoneUpserts,
        pendingMilestoneDeletes,
        pendingScratchpad,
        pendingVaultUpserts,
        pendingVaultDeletes,
        pendingCommitmentUpserts,
        pendingCommitmentDeletes,
        pendingDecisionUpserts,
        pendingDecisionDeletes,
        pendingBodyMetricUpserts,
        pendingBodyMetricDeletes,
        pendingBenchmarkUpserts,
        pendingBenchmarkDeletes,
      },
    });
  }, [
    serverData,
    pendingWaterAdds,
    pendingWaterDeletes,
    pendingBullets,
    pendingBulletDeletes,
    pendingStudyAdds,
    pendingStudyDeletes,
    pendingTaskUpserts,
    pendingTaskDeletes,
    pendingHabitUpserts,
    pendingHabitLogUpserts,
    pendingGoalUpserts,
    pendingGoalDeletes,
    pendingMilestoneUpserts,
    pendingMilestoneDeletes,
    pendingScratchpad,
    pendingVaultUpserts,
    pendingVaultDeletes,
    pendingCommitmentUpserts,
    pendingCommitmentDeletes,
    pendingDecisionUpserts,
    pendingDecisionDeletes,
    pendingBodyMetricUpserts,
    pendingBodyMetricDeletes,
    pendingBenchmarkUpserts,
    pendingBenchmarkDeletes,
    activeFocus,
    liveDayTick,
  ]);

  return { data, setters };
}
