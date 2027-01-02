import { getClientTodayDate } from '@/lib/format';
import { notifyDataSynced } from '@/lib/os/broadcast';
import {
  enqueueDurableMutation,
  shouldClearDurableMutation,
} from '@/lib/os/mutation-journal';
import { habitLogKey, mergeTaskRows } from '@/lib/os/overlays';
import {
  createClientId,
  enqueueKeyed,
  refreshMutationCounts,
  sameScheduledDate,
  settleDurableMutation,
  type OSStoreRuntime,
} from '@/lib/os/store/runtime';
import type {
  CreateHabitInput,
  CreateTaskInput,
  UpdateHabitPatch,
  UpdateTaskPatch,
} from '@/lib/os/store/types';
import type { Habit, HabitLog, Task } from '@/types/os';

export function createTasksHabitsActions(rt: OSStoreRuntime) {
  const taskQueues = new Map<string, Promise<unknown>>();
  const habitQueues = new Map<string, Promise<unknown>>();

  const createTask = async (input: CreateTaskInput) => {
    const title = input.title.trim();
    if (!title) return { ok: false, error: 'Enter a task title.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const slot = input.priority_slot ?? null;
    const optimistic: Task = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      title,
      notes: input.notes?.trim() || null,
      status: 'todo',
      is_priority: Boolean(input.is_priority && slot),
      priority_slot: input.is_priority && slot ? slot : null,
      due_date: input.due_date ?? null,
      scheduled_date: input.scheduled_date ?? null,
      completed_at: null,
      completed_day_date: null,
      goal_id: input.goal_id ?? null,
      category: input.category ?? null,
      tags: input.tags ?? [],
      sort_order: 0,
      estimate_min: input.estimate_min ?? null,
      recur_rule: input.recur_rule ?? null,
      recur_weekday: input.recur_weekday ?? null,
      recur_parent_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.upsertPendingTasks([optimistic]);
    const taskBody = { id: clientId, ...input, title };
    enqueueDurableMutation({
      id: clientId,
      kind: 'task_create',
      endpoint: '/api/tasks',
      method: 'POST',
      body: taskBody as Record<string, unknown>,
    });
    refreshMutationCounts(rt.setMutationCounts);

    return enqueueKeyed(taskQueues, clientId, async () => {
      try {
        const res = await fetch('/api/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(taskBody),
        });
        if (res.status === 401) {
          rt.pushLogin();
          settleDurableMutation(clientId, res.status, rt.setMutationCounts);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          task?: Task;
          tasks?: Task[];
          error?: string;
        };
        if (!res.ok || !json.task) {
          settleDurableMutation(clientId, res.status, rt.setMutationCounts);
          if (shouldClearDurableMutation(res.status) || (res.ok && !json.task)) {
            rt.overlays.clearPendingTasks([clientId]);
          }
          return { ok: false, error: json.error || 'Could not create task.' };
        }
        const saved = json.task;
        const savedRows = json.tasks && json.tasks.length > 0 ? json.tasks : [saved];
        rt.setServerData((prev) =>
          prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, savedRows) } : prev,
        );
        rt.overlays.clearPendingTasks([clientId, ...savedRows.map((row) => row.id)]);
        settleDurableMutation(clientId, res.status, rt.setMutationCounts);
        rt.markMutated();
        notifyDataSynced('task-create');
        return { ok: true, task: saved };
      } catch {
        settleDurableMutation(clientId, null, rt.setMutationCounts);
        return { ok: false, error: 'Network error creating task.' };
      }
    });
  };

  const toggleTaskComplete = async (
    taskId: string,
    done: boolean,
    completedDayDate?: string,
  ) => {
    const current = rt.getData()?.tasks.find((task) => task.id === taskId);
    if (!current) return { ok: false, error: 'Task not found.' };
    const dayDate = completedDayDate || getClientTodayDate(rt.getServerData()?.timezone);
    const nowIso = new Date().toISOString();
    const optimistic: Task = done
      ? {
          ...current,
          status: 'done',
          completed_at: nowIso,
          completed_day_date: dayDate,
          updated_at: nowIso,
        }
      : {
          ...current,
          status: 'todo',
          completed_at: null,
          completed_day_date: null,
          updated_at: nowIso,
        };
    rt.overlays.upsertPendingTasks([optimistic]);

    return enqueueKeyed(taskQueues, taskId, async () => {
      try {
        const res = await fetch('/api/tasks', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'complete',
            id: taskId,
            done,
            completed_day_date: dayDate,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.clearPendingTasks([taskId]);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          task?: Task;
          spawnedTask?: Task | null;
          removedSpawnId?: string | null;
          error?: string;
        };
        if (!res.ok || !json.task) {
          rt.overlays.clearPendingTasks([taskId]);
          return { ok: false, error: json.error || 'Could not update task.' };
        }
        const saved = json.task;
        rt.setServerData((prev) => {
          if (!prev) return prev;
          let nextTasks = prev.tasks.map((task) => (task.id === saved.id ? saved : task));
          if (json.spawnedTask) {
            nextTasks = mergeTaskRows(nextTasks, [json.spawnedTask]);
          }
          if (json.removedSpawnId) {
            nextTasks = nextTasks.filter((task) => task.id !== json.removedSpawnId);
          }
          return { ...prev, tasks: nextTasks };
        });
        rt.overlays.clearPendingTasks(
          json.removedSpawnId ? [taskId, json.removedSpawnId] : [taskId],
        );
        rt.markMutated();
        notifyDataSynced('task');
        return { ok: true, task: saved };
      } catch {
        rt.overlays.clearPendingTasks([taskId]);
        return { ok: false, error: 'Network error updating task.' };
      }
    });
  };

  const setTaskPriority = async (
    taskId: string,
    slot: 1 | 2 | 3 | null,
    scheduledDate: string | null,
  ) => {
    const tasks = rt.getData()?.tasks ?? [];
    const current = tasks.find((task) => task.id === taskId);
    if (!current) return { ok: false, error: 'Task not found.' };
    const nowIso = new Date().toISOString();
    const displaced =
      slot == null
        ? []
        : tasks.filter(
            (task) =>
              task.id !== taskId &&
              task.status === 'todo' &&
              task.is_priority &&
              task.priority_slot === slot &&
              sameScheduledDate(task.scheduled_date, scheduledDate),
          );
    const optimistic: Task = {
      ...current,
      is_priority: slot != null,
      priority_slot: slot,
      scheduled_date: scheduledDate,
      updated_at: nowIso,
    };
    const displacedOptimistic = displaced.map((task) => ({
      ...task,
      is_priority: false,
      priority_slot: null,
      updated_at: nowIso,
    }));
    rt.overlays.upsertPendingTasks([optimistic, ...displacedOptimistic]);
    const touchedIds = [taskId, ...displaced.map((task) => task.id)];

    return enqueueKeyed(taskQueues, 'priority', async () => {
      try {
        const res = await fetch('/api/tasks', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'priority',
            id: taskId,
            slot,
            scheduled_date: scheduledDate,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.clearPendingTasks(touchedIds);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          task?: Task;
          tasks?: Task[];
          error?: string;
        };
        if (!res.ok || (!json.task && !json.tasks)) {
          rt.overlays.clearPendingTasks(touchedIds);
          return { ok: false, error: json.error || 'Could not update task priority.' };
        }
        const savedRows =
          json.tasks && json.tasks.length > 0
            ? json.tasks
            : json.task
              ? [json.task, ...displacedOptimistic]
              : [];
        rt.setServerData((prev) =>
          prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, savedRows) } : prev,
        );
        rt.overlays.clearPendingTasks([...touchedIds, ...savedRows.map((row) => row.id)]);
        rt.markMutated();
        notifyDataSynced('task');
        return { ok: true, task: json.task ?? savedRows[0] };
      } catch {
        rt.overlays.clearPendingTasks(touchedIds);
        return { ok: false, error: 'Network error updating task priority.' };
      }
    });
  };

  const updateTask = async (taskId: string, patch: UpdateTaskPatch) => {
    const current = rt.getData()?.tasks.find((task) => task.id === taskId);
    if (!current) return { ok: false, error: 'Task not found.' };
    const nowIso = new Date().toISOString();
    const optimistic: Task = {
      ...current,
      ...patch,
      title: patch.title != null ? patch.title.trim() : current.title,
      notes: patch.notes !== undefined ? patch.notes : current.notes,
      updated_at: nowIso,
    };
    rt.overlays.upsertPendingTasks([optimistic]);

    return enqueueKeyed(taskQueues, taskId, async () => {
      try {
        const res = await fetch('/api/tasks', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update', id: taskId, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.clearPendingTasks([taskId]);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { task?: Task; error?: string };
        if (!res.ok || !json.task) {
          rt.overlays.clearPendingTasks([taskId]);
          return { ok: false, error: json.error || 'Could not update task.' };
        }
        const saved = json.task;
        rt.setServerData((prev) =>
          prev
            ? { ...prev, tasks: prev.tasks.map((task) => (task.id === saved.id ? saved : task)) }
            : prev,
        );
        rt.overlays.clearPendingTasks([taskId]);
        rt.markMutated();
        notifyDataSynced('task');
        return { ok: true, task: saved };
      } catch {
        rt.overlays.clearPendingTasks([taskId]);
        return { ok: false, error: 'Network error updating task.' };
      }
    });
  };

  const deleteTask = async (taskId: string) => {
    rt.overlays.setPendingTaskDeletes((prev) => {
      const next = new Set(prev);
      next.add(taskId);
      return next;
    });

    return enqueueKeyed(taskQueues, taskId, async () => {
      try {
        const res = await fetch(`/api/tasks?id=${encodeURIComponent(taskId)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingTaskDeletes((prev) => {
            const next = new Set(prev);
            next.delete(taskId);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          rt.overlays.setPendingTaskDeletes((prev) => {
            const next = new Set(prev);
            next.delete(taskId);
            return next;
          });
          return { ok: false, error: 'Could not delete task.' };
        }
        rt.setServerData((prev) =>
          prev ? { ...prev, tasks: prev.tasks.filter((task) => task.id !== taskId) } : prev,
        );
        rt.overlays.clearPendingTasks([taskId]);
        rt.overlays.setPendingTaskDeletes((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingTaskDeletes((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        return { ok: false, error: 'Network error deleting task.' };
      }
    });
  };

  const reorderTasks = async (ids: string[]) => {
    if (ids.length === 0) return { ok: true, tasks: [] };
    const tasks = rt.getData()?.tasks ?? [];
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const nowIso = new Date().toISOString();
    const optimistic: Task[] = [];
    ids.forEach((id, idx) => {
      const existing = byId.get(id);
      if (existing) optimistic.push({ ...existing, sort_order: idx, updated_at: nowIso });
    });
    if (optimistic.length > 0) rt.overlays.upsertPendingTasks(optimistic);

    return enqueueKeyed(taskQueues, 'reorder', async () => {
      try {
        const res = await fetch('/api/tasks', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reorder', ids }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.clearPendingTasks(ids);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          tasks?: Task[];
          error?: string;
        };
        if (!res.ok) {
          rt.overlays.clearPendingTasks(ids);
          return { ok: false, error: json.error || 'Could not reorder tasks.' };
        }
        const saved = json.tasks && json.tasks.length > 0 ? json.tasks : optimistic;
        rt.setServerData((prev) =>
          prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, saved) } : prev,
        );
        rt.overlays.clearPendingTasks(ids);
        rt.markMutated();
        notifyDataSynced('task');
        return { ok: true, tasks: saved };
      } catch {
        rt.overlays.clearPendingTasks(ids);
        return { ok: false, error: 'Network error reordering tasks.' };
      }
    });
  };

  const rolloverOpenTasks = async (todayDate?: string) => {
    const targetDay = todayDate || getClientTodayDate(rt.getServerData()?.timezone);
    return enqueueKeyed(taskQueues, 'rollover', async () => {
      try {
        const res = await fetch('/api/tasks', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'rollover', today: targetDay }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          tasks?: Task[];
          error?: string;
        };
        if (!res.ok || !json.tasks) {
          return { ok: false, error: json.error || 'Could not roll over open tasks.' };
        }
        const saved = json.tasks;
        rt.setServerData((prev) =>
          prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, saved) } : prev,
        );
        rt.overlays.clearPendingTasks(saved.map((task) => task.id));
        rt.markMutated();
        notifyDataSynced('task');
        return { ok: true, tasks: saved };
      } catch {
        return { ok: false, error: 'Network error rolling over tasks.' };
      }
    });
  };

  const createHabit = async (input: CreateHabitInput) => {
    const name = input.name.trim();
    if (!name) return { ok: false, error: 'Enter a habit name.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const cadence = input.cadence ?? 'daily';
    const optimistic: Habit = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      name,
      cadence,
      target_days_per_week:
        cadence === 'daily' ? 7 : Math.min(7, Math.max(1, input.target_days_per_week ?? 3)),
      time_of_day: input.time_of_day ?? null,
      archived: false,
      sort_order: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingHabitUpserts((prev) => [
      ...prev.filter((habit) => habit.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(habitQueues, `habit:${clientId}`, async () => {
      try {
        const res = await fetch('/api/habits', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input, name }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingHabitUpserts((prev) =>
            prev.filter((habit) => habit.id !== clientId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { habit?: Habit; error?: string };
        if (!res.ok || !json.habit) {
          rt.overlays.setPendingHabitUpserts((prev) =>
            prev.filter((habit) => habit.id !== clientId),
          );
          return { ok: false, error: json.error || 'Could not create habit.' };
        }
        const saved = json.habit;
        rt.setServerData((prev) =>
          prev
            ? { ...prev, habits: [...prev.habits.filter((habit) => habit.id !== saved.id), saved] }
            : prev,
        );
        rt.overlays.setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== clientId));
        rt.markMutated();
        notifyDataSynced('habit');
        return { ok: true, habit: saved };
      } catch {
        rt.overlays.setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== clientId));
        return { ok: false, error: 'Network error creating habit.' };
      }
    });
  };

  const archiveHabit = async (habitId: string, archived = true) => {
    const current = rt.getData()?.habits.find((habit) => habit.id === habitId);
    if (!current) return { ok: false, error: 'Habit not found.' };
    const optimistic: Habit = {
      ...current,
      archived,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingHabitUpserts((prev) => [
      ...prev.filter((habit) => habit.id !== habitId),
      optimistic,
    ]);

    return enqueueKeyed(habitQueues, `habit:${habitId}`, async () => {
      try {
        const res = await fetch('/api/habits', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: habitId, archived }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingHabitUpserts((prev) =>
            prev.filter((habit) => habit.id !== habitId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { habit?: Habit; error?: string };
        if (!res.ok || !json.habit) {
          rt.overlays.setPendingHabitUpserts((prev) =>
            prev.filter((habit) => habit.id !== habitId),
          );
          return { ok: false, error: json.error || 'Could not archive habit.' };
        }
        const saved = json.habit;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                habits: prev.habits.map((habit) => (habit.id === saved.id ? saved : habit)),
              }
            : prev,
        );
        rt.overlays.setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
        rt.markMutated();
        notifyDataSynced('habit');
        return { ok: true, habit: saved };
      } catch {
        rt.overlays.setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
        return { ok: false, error: 'Network error archiving habit.' };
      }
    });
  };

  const updateHabit = async (habitId: string, patch: UpdateHabitPatch) => {
    const current = rt.getData()?.habits.find((habit) => habit.id === habitId);
    if (!current) return { ok: false, error: 'Habit not found.' };
    const nextCadence = patch.cadence ?? current.cadence;
    const optimistic: Habit = {
      ...current,
      ...patch,
      name: patch.name != null ? patch.name.trim() : current.name,
      cadence: nextCadence,
      target_days_per_week:
        nextCadence === 'daily'
          ? 7
          : Math.min(7, Math.max(1, patch.target_days_per_week ?? current.target_days_per_week)),
      time_of_day: patch.time_of_day !== undefined ? patch.time_of_day : current.time_of_day,
      archived: patch.archived ?? current.archived,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingHabitUpserts((prev) => [
      ...prev.filter((habit) => habit.id !== habitId),
      optimistic,
    ]);

    return enqueueKeyed(habitQueues, `habit:${habitId}`, async () => {
      try {
        const res = await fetch('/api/habits', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: habitId, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingHabitUpserts((prev) =>
            prev.filter((habit) => habit.id !== habitId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { habit?: Habit; error?: string };
        if (!res.ok || !json.habit) {
          rt.overlays.setPendingHabitUpserts((prev) =>
            prev.filter((habit) => habit.id !== habitId),
          );
          return {
            ok: false,
            conflict: res.status === 409,
            error: json.error || 'Could not update habit.',
          };
        }
        const saved = json.habit;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                habits: prev.habits.map((habit) => (habit.id === saved.id ? saved : habit)),
              }
            : prev,
        );
        rt.overlays.setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
        rt.markMutated();
        notifyDataSynced('habit');
        return { ok: true, habit: saved };
      } catch {
        rt.overlays.setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
        return { ok: false, error: 'Network error updating habit.' };
      }
    });
  };

  const toggleHabit = async (
    habitId: string,
    dayDate?: string,
    nextCompleted?: boolean,
  ) => {
    const serverData = rt.getServerData();
    const data = rt.getData();
    const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
    const existing = (data?.habitLogs ?? []).find(
      (log) => log.habit_id === habitId && log.day_date === targetDay,
    );
    const currentCompleted = existing?.completed === true;
    const completed = nextCompleted ?? !currentCompleted;
    const clientId = existing?.id || createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: HabitLog = {
      id: clientId,
      user_id: data?.user?.id || '',
      habit_id: habitId,
      habit_key: habitId,
      day_date: targetDay,
      completed,
      exempt_reason: null,
      logged_at: nowIso,
      note: existing?.note ?? null,
      updated_at: nowIso,
    };
    const key = `${habitId}:${targetDay}`;
    rt.overlays.setPendingHabitLogUpserts((prev) => [
      ...prev.filter((log) => habitLogKey(log) !== key),
      optimistic,
    ]);
    const habitBody = {
      id: clientId,
      habit_id: habitId,
      day_date: targetDay,
      completed,
    };
    const mutationId = createClientId();
    enqueueDurableMutation({
      id: mutationId,
      kind: 'habit_toggle',
      endpoint: '/api/habits/logs',
      method: 'POST',
      body: habitBody,
      dedupeKey: `habit:${habitId}:${targetDay}`,
    });
    refreshMutationCounts(rt.setMutationCounts);

    return enqueueKeyed(habitQueues, `habit:${habitId}`, async () => {
      try {
        const res = await fetch('/api/habits/logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(habitBody),
        });
        if (res.status === 401) {
          rt.pushLogin();
          settleDurableMutation(mutationId, res.status, rt.setMutationCounts);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { log?: HabitLog; error?: string };
        if (!res.ok || !json.log) {
          settleDurableMutation(mutationId, res.status, rt.setMutationCounts);
          if (shouldClearDurableMutation(res.status) || (res.ok && !json.log)) {
            rt.overlays.setPendingHabitLogUpserts((prev) =>
              prev.filter((log) => habitLogKey(log) !== key),
            );
          }
          return { ok: false, error: json.error || 'Could not update habit.' };
        }
        const saved = json.log;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                habitLogs: [
                  saved,
                  ...prev.habitLogs.filter(
                    (log) => habitLogKey(log) !== habitLogKey(saved) && log.id !== saved.id,
                  ),
                ],
              }
            : prev,
        );
        rt.overlays.setPendingHabitLogUpserts((prev) =>
          prev.filter((log) => habitLogKey(log) !== key),
        );
        settleDurableMutation(mutationId, res.status, rt.setMutationCounts);
        rt.markMutated();
        notifyDataSynced('habit-toggle');
        return { ok: true, log: saved };
      } catch {
        settleDurableMutation(mutationId, null, rt.setMutationCounts);
        return { ok: false, error: 'Network error updating habit.' };
      }
    });
  };

  return {
    createTask,
    toggleTaskComplete,
    setTaskPriority,
    updateTask,
    deleteTask,
    reorderTasks,
    rolloverOpenTasks,
    createHabit,
    archiveHabit,
    updateHabit,
    toggleHabit,
  };
}
