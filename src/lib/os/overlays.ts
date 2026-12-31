import {
  buildDayArchive,
  computeHabitAdherenceWindow,
  resolveCurrentVitals,
  shiftDayDate,
} from '@/lib/analytics/insights';
import type {
  ActiveFocusSession,
  Benchmark,
  BodyMetric,
  Commitment,
  DailyEntry,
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
  VaultReviewAction,
} from '@/types/os';

export interface PendingOverlayState {
  pendingWaterAdds: HydrationLog[];
  pendingWaterDeletes: Set<string>;
  pendingBullets: Array<{ dayDate: string; bullet: QuickNoteItem }>;
  pendingBulletDeletes: Set<string>;
  pendingStudyAdds: StudySession[];
  pendingStudyDeletes: Set<string>;
  pendingTaskUpserts: Task[];
  pendingTaskDeletes: Set<string>;
  pendingHabitUpserts: Habit[];
  pendingHabitLogUpserts: HabitLog[];
  pendingGoalUpserts: Goal[];
  pendingGoalDeletes: Set<string>;
  pendingMilestoneUpserts: GoalMilestone[];
  pendingMilestoneDeletes: Set<string>;
  pendingScratchpad: Scratchpad | null;
  pendingVaultUpserts: VaultItem[];
  pendingVaultDeletes: Set<string>;
  pendingCommitmentUpserts: Commitment[];
  pendingCommitmentDeletes: Set<string>;
  pendingDecisionUpserts: Decision[];
  pendingDecisionDeletes: Set<string>;
  pendingBodyMetricUpserts: BodyMetric[];
  pendingBodyMetricDeletes: Set<string>;
  pendingBenchmarkUpserts: Benchmark[];
  pendingBenchmarkDeletes: Set<string>;
}

export function mergeById<T extends { id: string }>(
  server: T[],
  upserts: T[],
  deletes: Set<string>,
): T[] {
  const byId = new Map<string, T>();
  for (const row of server) byId.set(row.id, row);
  for (const row of upserts) byId.set(row.id, row);
  return Array.from(byId.values()).filter((row) => !deletes.has(row.id));
}

export function habitLogKey(log: Pick<HabitLog, 'habit_id' | 'day_date'>): string {
  return `${log.habit_id}:${log.day_date}`;
}

export function mergeHabitLogs(server: HabitLog[], upserts: HabitLog[]): HabitLog[] {
  const byKey = new Map<string, HabitLog>();
  for (const log of server) byKey.set(habitLogKey(log), log);
  for (const log of upserts) byKey.set(habitLogKey(log), log);
  return Array.from(byKey.values()).sort((a, b) => (a.day_date < b.day_date ? 1 : -1));
}

export function mergeTaskRows(existing: Task[], rows: Task[]): Task[] {
  const byId = new Map(existing.map((task) => [task.id, task]));
  for (const row of rows) byId.set(row.id, row);
  return Array.from(byId.values());
}

export function sortCommitments(rows: Commitment[]): Commitment[] {
  return [...rows].sort((a, b) =>
    a.next_due_date < b.next_due_date ? -1 : a.next_due_date > b.next_due_date ? 1 : 0,
  );
}

export function sortDecisions(rows: Decision[]): Decision[] {
  return [...rows].sort((a, b) => (a.decided_date < b.decided_date ? 1 : -1));
}

export function sortBodyMetrics(rows: BodyMetric[]): BodyMetric[] {
  return [...rows].sort((a, b) => (a.day_date < b.day_date ? 1 : -1));
}

export function sortBenchmarks(rows: Benchmark[]): Benchmark[] {
  return [...rows].sort((a, b) => (a.day_date < b.day_date ? 1 : -1));
}

export function mergeBodyMetrics(
  server: BodyMetric[],
  upserts: BodyMetric[],
  deletes: Set<string>,
): BodyMetric[] {
  const byDay = new Map<string, BodyMetric>();
  for (const row of server) {
    if (!deletes.has(row.id)) byDay.set(row.day_date, row);
  }
  for (const row of upserts) {
    if (!deletes.has(row.id)) byDay.set(row.day_date, row);
  }
  return sortBodyMetrics(Array.from(byDay.values()));
}

export function optimisticVaultReview(
  current: VaultItem,
  reviewAction: VaultReviewAction,
  dayDate: string,
  takeaway: string | null | undefined,
): VaultItem {
  let reviewStage = current.review_stage;
  let nextReviewDate: string | null = current.next_review_date;
  if (reviewAction === 'schedule') {
    reviewStage = 1;
    nextReviewDate = shiftDayDate(dayDate, 1);
  } else if (reviewAction === 'later') {
    reviewStage = Math.max(1, current.review_stage);
    nextReviewDate = shiftDayDate(dayDate, 3);
  } else if (reviewAction === 'dismiss') {
    nextReviewDate = null;
  } else if (current.review_stage <= 1) {
    reviewStage = 2;
    nextReviewDate = shiftDayDate(dayDate, 7);
  } else if (current.review_stage === 2) {
    reviewStage = 3;
    nextReviewDate = shiftDayDate(dayDate, 21);
  } else if (current.review_stage === 3) {
    reviewStage = 4;
    nextReviewDate = shiftDayDate(dayDate, 60);
  } else {
    reviewStage = 4;
    nextReviewDate = null;
  }

  return {
    ...current,
    review_stage: reviewStage,
    next_review_date: nextReviewDate,
    takeaway: takeaway !== undefined ? takeaway?.trim() || null : current.takeaway,
    updated_at: new Date().toISOString(),
  };
}

export function rebuildDerived(base: OSPayload, liveFocus: ActiveFocusSession | null): OSPayload {
  const byDay: Record<string, number> = {};
  for (const row of base.hydration.logs) {
    byDay[row.day_date] = (byDay[row.day_date] ?? 0) + row.amount_ml;
  }
  const bottleSizeMl = base.profile.water_bottle_ml || 500;
  const goalBottles = base.profile.daily_water_goal_bottles || 7;
  const goalMl = bottleSizeMl * goalBottles;
  const todayMl = byDay[base.todayDate] ?? 0;

  const sevenDaysAgo = shiftDayDate(base.todayDate, -6);
  const weeklyFocusMinutes = base.studySessions
    .filter((s) => s.day_date >= sevenDaysAgo)
    .reduce((acc, s) => acc + s.duration_min, 0);
  const weeklyStudyMinutes = base.studySessions
    .filter((s) => s.day_date >= sevenDaysAgo && s.kind === 'study')
    .reduce((acc, s) => acc + s.duration_min, 0);
  const weeklyTasksCompleted = base.tasks.filter(
    (task) =>
      task.status === 'done' &&
      task.completed_day_date != null &&
      task.completed_day_date >= sevenDaysAgo,
  ).length;
  const habitAdherence7d = computeHabitAdherenceWindow({
    habits: base.habits,
    habitLogs: base.habitLogs,
    startDate: sevenDaysAgo,
    endDate: base.todayDate,
    timezone: base.timezone,
    travelFrom: base.profile.travel_from,
    travelUntil: base.profile.travel_until,
  }).rate;

  const dayArchive = buildDayArchive({
    todayDate: base.todayDate,
    historyMetrics: base.allHistoryMetrics,
    whoopWorkouts: base.whoopWorkouts,
    workoutSessions: base.workoutSessions,
    hydrationByDay: byDay,
    dailyEntries: base.dailyEntries,
    studySessions: base.studySessions,
    tasks: base.tasks,
    habitLogs: base.habitLogs,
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
    activeFocus: liveFocus,
    dayArchive,
    stats: {
      ...base.stats,
      weeklyStudyMinutes,
      weeklyFocusMinutes,
      weeklyTasksCompleted,
      habitAdherence7d,
    },
  };
}

export function applyPendingOverlays(params: {
  serverData: OSPayload;
  pending: PendingOverlayState;
  activeFocus: ActiveFocusSession | null;
  todayDate: string;
}): OSPayload {
  const { serverData, pending, activeFocus, todayDate } = params;

  const existingWaterIds = new Set(serverData.hydration.logs.map((l) => l.id));
  const mergedWaterLogs = [
    ...pending.pendingWaterAdds.filter((l) => !existingWaterIds.has(l.id)),
    ...serverData.hydration.logs,
  ].filter((l) => !pending.pendingWaterDeletes.has(l.id));

  const existingStudyIds = new Set(serverData.studySessions.map((s) => s.id));
  const mergedStudy = [
    ...pending.pendingStudyAdds.filter((s) => !existingStudyIds.has(s.id)),
    ...serverData.studySessions,
  ].filter((s) => !pending.pendingStudyDeletes.has(s.id));

  let mergedEntries = serverData.dailyEntries;
  if (pending.pendingBullets.length > 0 || pending.pendingBulletDeletes.size > 0) {
    const byDate = new Map(
      mergedEntries.map((e) => [
        e.day_date,
        pending.pendingBulletDeletes.size > 0
          ? {
              ...e,
              quick_notes: e.quick_notes.filter((q) => !pending.pendingBulletDeletes.has(q.id)),
            }
          : e,
      ]),
    );
    for (const item of pending.pendingBullets) {
      if (pending.pendingBulletDeletes.has(item.bullet.id)) continue;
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
          ritual_morning_done_at: null,
          ritual_evening_done_at: null,
          evening_wins: null,
          evening_open_loops: null,
          tomorrow_mit_drafts: [],
          deleted_at: null,
          created_at: item.bullet.created_at,
          updated_at: item.bullet.created_at,
        } satisfies DailyEntry);
      }
    }
    mergedEntries = Array.from(byDate.values()).sort((a, b) =>
      a.day_date < b.day_date ? 1 : -1,
    );
  }

  const mergedTasks = mergeById(
    serverData.tasks ?? [],
    pending.pendingTaskUpserts,
    pending.pendingTaskDeletes,
  ).sort((a, b) => a.sort_order - b.sort_order || (a.created_at < b.created_at ? 1 : -1));
  const mergedHabits = mergeById(serverData.habits ?? [], pending.pendingHabitUpserts, new Set()).sort(
    (a, b) => a.sort_order - b.sort_order || (a.created_at < b.created_at ? -1 : 1),
  );
  const mergedHabitLogs = mergeHabitLogs(serverData.habitLogs ?? [], pending.pendingHabitLogUpserts);
  const mergedGoals = mergeById(
    serverData.goals ?? [],
    pending.pendingGoalUpserts,
    pending.pendingGoalDeletes,
  ).sort((a, b) => a.sort_order - b.sort_order || (a.created_at < b.created_at ? 1 : -1));
  const deletedGoalIds = pending.pendingGoalDeletes;
  const mergedMilestones = mergeById(
    serverData.goalMilestones ?? [],
    pending.pendingMilestoneUpserts,
    pending.pendingMilestoneDeletes,
  )
    .filter((milestone) => !deletedGoalIds.has(milestone.goal_id))
    .sort((a, b) => a.sort_order - b.sort_order || (a.created_at < b.created_at ? -1 : 1));
  const mergedVault = mergeById(
    serverData.vaultItems ?? [],
    pending.pendingVaultUpserts,
    pending.pendingVaultDeletes,
  ).sort((a, b) => a.sort_order - b.sort_order || (a.created_at < b.created_at ? 1 : -1));

  return rebuildDerived(
    {
      ...serverData,
      todayDate,
      currentVitals: resolveCurrentVitals(serverData.allHistoryMetrics, todayDate),
      hydration: {
        ...serverData.hydration,
        logs: mergedWaterLogs,
      },
      studySessions: mergedStudy,
      dailyEntries: mergedEntries,
      tasks: mergedTasks,
      habits: mergedHabits,
      habitLogs: mergedHabitLogs,
      goals: mergedGoals,
      goalMilestones: mergedMilestones,
      scratchpad: pending.pendingScratchpad ?? serverData.scratchpad ?? null,
      vaultItems: mergedVault,
      weeklyReviews: serverData.weeklyReviews ?? [],
      experiments: serverData.experiments ?? [],
      experimentDays: serverData.experimentDays ?? [],
      commitments: sortCommitments(
        mergeById(
          serverData.commitments ?? [],
          pending.pendingCommitmentUpserts,
          pending.pendingCommitmentDeletes,
        ),
      ),
      decisions: sortDecisions(
        mergeById(
          serverData.decisions ?? [],
          pending.pendingDecisionUpserts,
          pending.pendingDecisionDeletes,
        ),
      ),
      bodyMetrics: mergeBodyMetrics(
        serverData.bodyMetrics ?? [],
        pending.pendingBodyMetricUpserts,
        pending.pendingBodyMetricDeletes,
      ),
      benchmarks: sortBenchmarks(
        mergeById(
          serverData.benchmarks ?? [],
          pending.pendingBenchmarkUpserts,
          pending.pendingBenchmarkDeletes,
        ),
      ),
    },
    activeFocus,
  );
}
