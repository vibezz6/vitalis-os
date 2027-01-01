import { getClientTodayDate } from '@/lib/format';
import { notifyDataSynced } from '@/lib/os/broadcast';
import { optimisticVaultReview } from '@/lib/os/overlays';
import {
  createClientId,
  enqueueKeyed,
  type OSStoreRuntime,
} from '@/lib/os/store/runtime';
import type {
  CreateGoalInput,
  CreateVaultItemInput,
  UpdateGoalPatch,
  UpdateVaultItemPatch,
} from '@/lib/os/store/types';
import type {
  Goal,
  GoalMilestone,
  Scratchpad,
  VaultItem,
  VaultReviewAction,
  VaultStatus,
} from '@/types/os';

export function createGoalsVaultActions(rt: OSStoreRuntime) {
  const goalQueues = new Map<string, Promise<unknown>>();
  const vaultQueues = new Map<string, Promise<unknown>>();
  let scratchpadQueue: Promise<unknown> = Promise.resolve();
  let scratchpadSeq = 0;

  const createGoal = async (input: CreateGoalInput) => {
    const title = input.title.trim();
    if (!title) return { ok: false, error: 'Enter a goal title.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: Goal = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      title,
      domain: input.domain ?? 'personal',
      target_date: input.target_date ?? null,
      metric_label: input.metric_label ?? null,
      current_value: input.current_value ?? 0,
      target_value: input.target_value ?? null,
      unit: input.unit ?? null,
      status: 'active',
      notes: input.notes ?? null,
      sort_order: 0,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingGoalUpserts((prev) => [
      ...prev.filter((goal) => goal.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(goalQueues, `goal:${clientId}`, async () => {
      try {
        const res = await fetch('/api/goals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input, title }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { goal?: Goal; error?: string };
        if (!res.ok || !json.goal) {
          rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
          return { ok: false, error: json.error || 'Could not create goal.' };
        }
        const saved = json.goal;
        rt.setServerData((prev) =>
          prev
            ? { ...prev, goals: [saved, ...prev.goals.filter((goal) => goal.id !== saved.id)] }
            : prev,
        );
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
        rt.markMutated();
        notifyDataSynced('goal');
        return { ok: true, goal: saved };
      } catch {
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
        return { ok: false, error: 'Network error creating goal.' };
      }
    });
  };

  const incrementGoal = async (goalId: string, delta: number) => {
    const current = rt.getData()?.goals.find((goal) => goal.id === goalId);
    if (!current) return { ok: false, error: 'Goal not found.' };
    const nextValue = Math.max(0, Number(current.current_value) + delta);
    const optimistic: Goal = {
      ...current,
      current_value: nextValue,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingGoalUpserts((prev) => [
      ...prev.filter((goal) => goal.id !== goalId),
      optimistic,
    ]);

    return enqueueKeyed(goalQueues, `goal:${goalId}`, async () => {
      try {
        const res = await fetch('/api/goals', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'increment_goal', id: goalId, delta }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { goal?: Goal; error?: string };
        if (!res.ok || !json.goal) {
          rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          return { ok: false, error: json.error || 'Could not update goal.' };
        }
        const saved = json.goal;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goals: prev.goals.map((goal) => (goal.id === saved.id ? saved : goal)),
              }
            : prev,
        );
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
        rt.markMutated();
        notifyDataSynced('goal');
        return { ok: true, goal: saved };
      } catch {
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
        return { ok: false, error: 'Network error updating goal.' };
      }
    });
  };

  const updateGoal = async (goalId: string, patch: UpdateGoalPatch) => {
    const current = rt.getData()?.goals.find((goal) => goal.id === goalId);
    if (!current) return { ok: false, error: 'Goal not found.' };
    const nextStatus = patch.status ?? current.status;
    const optimistic: Goal = {
      ...current,
      ...patch,
      title: patch.title != null ? patch.title.trim() : current.title,
      status: nextStatus,
      completed_at:
        nextStatus === 'completed' ? current.completed_at || new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingGoalUpserts((prev) => [
      ...prev.filter((goal) => goal.id !== goalId),
      optimistic,
    ]);

    return enqueueKeyed(goalQueues, `goal:${goalId}`, async () => {
      try {
        const res = await fetch('/api/goals', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update_goal', id: goalId, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { goal?: Goal; error?: string };
        if (!res.ok || !json.goal) {
          rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          return { ok: false, error: json.error || 'Could not update goal.' };
        }
        const saved = json.goal;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goals: prev.goals.map((goal) => (goal.id === saved.id ? saved : goal)),
              }
            : prev,
        );
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
        rt.markMutated();
        notifyDataSynced('goal');
        return { ok: true, goal: saved };
      } catch {
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
        return { ok: false, error: 'Network error updating goal.' };
      }
    });
  };

  const deleteGoal = async (goalId: string) => {
    rt.overlays.setPendingGoalDeletes((prev) => {
      const next = new Set(prev);
      next.add(goalId);
      return next;
    });

    return enqueueKeyed(goalQueues, `goal:${goalId}`, async () => {
      try {
        const res = await fetch(`/api/goals?id=${encodeURIComponent(goalId)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingGoalDeletes((prev) => {
            const next = new Set(prev);
            next.delete(goalId);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          rt.overlays.setPendingGoalDeletes((prev) => {
            const next = new Set(prev);
            next.delete(goalId);
            return next;
          });
          return { ok: false, error: 'Could not delete goal.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goals: prev.goals.filter((goal) => goal.id !== goalId),
                goalMilestones: prev.goalMilestones.filter(
                  (milestone) => milestone.goal_id !== goalId,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
        rt.overlays.setPendingGoalDeletes((prev) => {
          const next = new Set(prev);
          next.delete(goalId);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingGoalDeletes((prev) => {
          const next = new Set(prev);
          next.delete(goalId);
          return next;
        });
        return { ok: false, error: 'Network error deleting goal.' };
      }
    });
  };

  const createGoalMilestone = async (
    goalId: string,
    title: string,
    targetDate?: string | null,
  ) => {
    const cleaned = title.trim();
    if (!cleaned) return { ok: false, error: 'Enter a milestone title.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: GoalMilestone = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      goal_id: goalId,
      title: cleaned,
      target_date: targetDate ?? null,
      done: false,
      done_at: null,
      done_day_date: null,
      sort_order: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingMilestoneUpserts((prev) => [
      ...prev.filter((milestone) => milestone.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(goalQueues, `goal:${goalId}`, async () => {
      try {
        const res = await fetch('/api/goals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create_milestone',
            id: clientId,
            goal_id: goalId,
            title: cleaned,
            target_date: targetDate ?? null,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== clientId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          milestone?: GoalMilestone;
          error?: string;
        };
        if (!res.ok || !json.milestone) {
          rt.overlays.setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== clientId),
          );
          return { ok: false, error: json.error || 'Could not create milestone.' };
        }
        const saved = json.milestone;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goalMilestones: [
                  ...prev.goalMilestones.filter((milestone) => milestone.id !== saved.id),
                  saved,
                ],
              }
            : prev,
        );
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== clientId),
        );
        rt.markMutated();
        notifyDataSynced('milestone');
        return { ok: true, milestone: saved };
      } catch {
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== clientId),
        );
        return { ok: false, error: 'Network error creating milestone.' };
      }
    });
  };

  const toggleGoalMilestone = async (
    milestoneId: string,
    done: boolean,
    doneDayDate?: string,
  ) => {
    const current = rt.getData()?.goalMilestones.find((milestone) => milestone.id === milestoneId);
    if (!current) return { ok: false, error: 'Milestone not found.' };
    const dayDate = doneDayDate || getClientTodayDate(rt.getServerData()?.timezone);
    const nowIso = new Date().toISOString();
    const optimistic: GoalMilestone = {
      ...current,
      done,
      done_at: done ? nowIso : null,
      done_day_date: done ? dayDate : null,
      updated_at: nowIso,
    };
    rt.overlays.setPendingMilestoneUpserts((prev) => [
      ...prev.filter((milestone) => milestone.id !== milestoneId),
      optimistic,
    ]);

    return enqueueKeyed(goalQueues, `goal:${current.goal_id}`, async () => {
      try {
        const res = await fetch('/api/goals', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'toggle_milestone',
            id: milestoneId,
            done,
            done_day_date: dayDate,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          milestone?: GoalMilestone;
          error?: string;
        };
        if (!res.ok || !json.milestone) {
          rt.overlays.setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          return { ok: false, error: json.error || 'Could not update milestone.' };
        }
        const saved = json.milestone;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goalMilestones: prev.goalMilestones.map((milestone) =>
                  milestone.id === saved.id ? saved : milestone,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== milestoneId),
        );
        rt.markMutated();
        notifyDataSynced('milestone');
        return { ok: true, milestone: saved };
      } catch {
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== milestoneId),
        );
        return { ok: false, error: 'Network error updating milestone.' };
      }
    });
  };

  const updateGoalMilestone = async (
    milestoneId: string,
    goalId: string,
    patch: { title?: string; target_date?: string | null },
  ) => {
    const current = rt.getData()?.goalMilestones.find((milestone) => milestone.id === milestoneId);
    if (!current) return { ok: false, error: 'Milestone not found.' };
    const optimistic: GoalMilestone = {
      ...current,
      title: patch.title != null ? patch.title.trim() : current.title,
      target_date: patch.target_date !== undefined ? patch.target_date : current.target_date,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingMilestoneUpserts((prev) => [
      ...prev.filter((milestone) => milestone.id !== milestoneId),
      optimistic,
    ]);

    return enqueueKeyed(goalQueues, `goal:${goalId}`, async () => {
      try {
        const res = await fetch('/api/goals', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_milestone',
            id: milestoneId,
            ...patch,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          milestone?: GoalMilestone;
          error?: string;
        };
        if (!res.ok || !json.milestone) {
          rt.overlays.setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          return { ok: false, error: json.error || 'Could not update milestone.' };
        }
        const saved = json.milestone;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goalMilestones: prev.goalMilestones.map((milestone) =>
                  milestone.id === saved.id ? saved : milestone,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== milestoneId),
        );
        rt.markMutated();
        notifyDataSynced('milestone');
        return { ok: true, milestone: saved };
      } catch {
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== milestoneId),
        );
        return { ok: false, error: 'Network error updating milestone.' };
      }
    });
  };

  const deleteGoalMilestone = async (milestoneId: string) => {
    const current = rt.getData()?.goalMilestones.find((milestone) => milestone.id === milestoneId);
    const queueKey = current ? `goal:${current.goal_id}` : `milestone:${milestoneId}`;
    rt.overlays.setPendingMilestoneDeletes((prev) => {
      const next = new Set(prev);
      next.add(milestoneId);
      return next;
    });

    return enqueueKeyed(goalQueues, queueKey, async () => {
      try {
        const res = await fetch(
          `/api/goals?id=${encodeURIComponent(milestoneId)}&type=milestone`,
          { method: 'DELETE' },
        );
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingMilestoneDeletes((prev) => {
            const next = new Set(prev);
            next.delete(milestoneId);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          rt.overlays.setPendingMilestoneDeletes((prev) => {
            const next = new Set(prev);
            next.delete(milestoneId);
            return next;
          });
          return { ok: false, error: 'Could not delete milestone.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                goalMilestones: prev.goalMilestones.filter(
                  (milestone) => milestone.id !== milestoneId,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingMilestoneUpserts((prev) =>
          prev.filter((milestone) => milestone.id !== milestoneId),
        );
        rt.overlays.setPendingMilestoneDeletes((prev) => {
          const next = new Set(prev);
          next.delete(milestoneId);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingMilestoneDeletes((prev) => {
          const next = new Set(prev);
          next.delete(milestoneId);
          return next;
        });
        return { ok: false, error: 'Network error deleting milestone.' };
      }
    });
  };

  const saveScratchpad = async (body: string) => {
    const seq = ++scratchpadSeq;
    const optimistic: Scratchpad = {
      user_id: rt.getData()?.user?.id || rt.getServerData()?.user.id || '',
      body,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingScratchpad(optimistic);

    const run = async () => {
      try {
        const res = await fetch('/api/scratchpad', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          if (scratchpadSeq === seq) rt.overlays.setPendingScratchpad(null);
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          scratchpad?: Scratchpad;
          error?: string;
        };
        if (!res.ok || !json.scratchpad) {
          if (scratchpadSeq === seq) rt.overlays.setPendingScratchpad(null);
          return { ok: false, error: json.error || 'Could not save scratchpad.' };
        }
        const saved = json.scratchpad;
        rt.setServerData((prev) => (prev ? { ...prev, scratchpad: saved } : prev));
        if (scratchpadSeq === seq) rt.overlays.setPendingScratchpad(null);
        rt.markMutated();
        notifyDataSynced('scratchpad');
        return { ok: true, scratchpad: saved };
      } catch {
        if (scratchpadSeq === seq) rt.overlays.setPendingScratchpad(null);
        return { ok: false, error: 'Network error saving scratchpad.' };
      }
    };

    const next = scratchpadQueue.then(run, run);
    scratchpadQueue = next;
    return next;
  };

  const createVaultItem = async (input: CreateVaultItemInput) => {
    const title = input.title.trim();
    if (!title) return { ok: false, error: 'Enter a saved link title.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: VaultItem = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      title,
      url: input.url?.trim() || null,
      kind: input.kind ?? 'article',
      status: 'queued',
      notes: input.notes?.trim() || null,
      goal_id: input.goal_id ?? null,
      sort_order: 0,
      started_at: null,
      completed_at: null,
      completed_day_date: null,
      takeaway: null,
      review_stage: 0,
      next_review_date: null,
      deleted_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingVaultUpserts((prev) => [
      ...prev.filter((item) => item.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(vaultQueues, clientId, async () => {
      try {
        const res = await fetch('/api/vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input, title }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingVaultUpserts((prev) =>
            prev.filter((item) => item.id !== clientId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
        if (!res.ok || !json.item) {
          rt.overlays.setPendingVaultUpserts((prev) =>
            prev.filter((item) => item.id !== clientId),
          );
          return { ok: false, error: json.error || 'Could not save link.' };
        }
        const saved = json.item;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                vaultItems: [
                  saved,
                  ...(prev.vaultItems ?? []).filter((item) => item.id !== saved.id),
                ],
              }
            : prev,
        );
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== clientId));
        rt.markMutated();
        notifyDataSynced('vault');
        return { ok: true, item: saved };
      } catch {
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== clientId));
        return { ok: false, error: 'Network error saving link.' };
      }
    });
  };

  const updateVaultItem = async (id: string, patch: UpdateVaultItemPatch) => {
    const current = rt.getData()?.vaultItems.find((item) => item.id === id);
    if (!current) return { ok: false, error: 'Saved link not found.' };
    const optimistic: VaultItem = {
      ...current,
      ...patch,
      title: patch.title != null ? patch.title.trim() : current.title,
      url: patch.url !== undefined ? patch.url?.trim() || null : current.url,
      notes: patch.notes !== undefined ? patch.notes : current.notes,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingVaultUpserts((prev) => [
      ...prev.filter((item) => item.id !== id),
      optimistic,
    ]);

    return enqueueKeyed(vaultQueues, id, async () => {
      try {
        const res = await fetch('/api/vault', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update', id, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
        if (!res.ok || !json.item) {
          rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: json.error || 'Could not update saved link.' };
        }
        const saved = json.item;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                vaultItems: (prev.vaultItems ?? []).map((item) =>
                  item.id === saved.id ? saved : item,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        rt.markMutated();
        notifyDataSynced('vault');
        return { ok: true, item: saved };
      } catch {
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        return { ok: false, error: 'Network error updating saved link.' };
      }
    });
  };

  const setVaultItemStatus = async (id: string, status: VaultStatus, dayDate?: string) => {
    const current = rt.getData()?.vaultItems.find((item) => item.id === id);
    if (!current) return { ok: false, error: 'Saved link not found.' };
    const targetDay = dayDate || getClientTodayDate(rt.getServerData()?.timezone);
    const nowIso = new Date().toISOString();
    const optimistic: VaultItem = {
      ...current,
      status,
      started_at: status === 'queued' ? null : current.started_at || nowIso,
      completed_at: status === 'done' ? nowIso : null,
      completed_day_date: status === 'done' ? targetDay : null,
      updated_at: nowIso,
    };
    rt.overlays.setPendingVaultUpserts((prev) => [
      ...prev.filter((item) => item.id !== id),
      optimistic,
    ]);

    return enqueueKeyed(vaultQueues, id, async () => {
      try {
        const res = await fetch('/api/vault', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'status', id, status, day_date: targetDay }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
        if (!res.ok || !json.item) {
          rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: json.error || 'Could not update saved link.' };
        }
        const saved = json.item;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                vaultItems: (prev.vaultItems ?? []).map((item) =>
                  item.id === saved.id ? saved : item,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        rt.markMutated();
        notifyDataSynced('vault');
        return { ok: true, item: saved };
      } catch {
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        return { ok: false, error: 'Network error updating saved link.' };
      }
    });
  };

  const deleteVaultItem = async (id: string) => {
    rt.overlays.setPendingVaultDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    return enqueueKeyed(vaultQueues, id, async () => {
      try {
        const res = await fetch(`/api/vault?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingVaultDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          rt.overlays.setPendingVaultDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Could not delete saved link.' };
        }
        rt.setServerData((prev) =>
          prev
            ? { ...prev, vaultItems: (prev.vaultItems ?? []).filter((item) => item.id !== id) }
            : prev,
        );
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        rt.overlays.setPendingVaultDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingVaultDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting saved link.' };
      }
    });
  };

  const advanceVaultReview = async (
    id: string,
    reviewAction: VaultReviewAction,
    dayDate?: string,
    takeaway?: string | null,
  ) => {
    const current = rt.getData()?.vaultItems.find((item) => item.id === id);
    if (!current) return { ok: false, error: 'Saved link not found.' };
    const targetDay = dayDate || getClientTodayDate(rt.getServerData()?.timezone);
    const optimistic = optimisticVaultReview(current, reviewAction, targetDay, takeaway);
    rt.overlays.setPendingVaultUpserts((prev) => [
      ...prev.filter((item) => item.id !== id),
      optimistic,
    ]);

    return enqueueKeyed(vaultQueues, id, async () => {
      try {
        const res = await fetch('/api/vault', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'review',
            id,
            review_action: reviewAction,
            day_date: targetDay,
            ...(takeaway !== undefined ? { takeaway } : {}),
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
        if (!res.ok || !json.item) {
          rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: json.error || 'Could not update saved link review.' };
        }
        const saved = json.item;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                vaultItems: (prev.vaultItems ?? []).map((item) =>
                  item.id === saved.id ? saved : item,
                ),
              }
            : prev,
        );
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        rt.markMutated();
        notifyDataSynced('vault');
        return { ok: true, item: saved };
      } catch {
        rt.overlays.setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
        return { ok: false, error: 'Network error updating saved link review.' };
      }
    });
  };

  return {
    createGoal,
    incrementGoal,
    updateGoal,
    deleteGoal,
    createGoalMilestone,
    toggleGoalMilestone,
    updateGoalMilestone,
    deleteGoalMilestone,
    saveScratchpad,
    createVaultItem,
    updateVaultItem,
    setVaultItemStatus,
    deleteVaultItem,
    advanceVaultReview,
  };
}
