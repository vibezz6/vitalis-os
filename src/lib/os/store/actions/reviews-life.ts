import { normalizeWeeklyReview } from '@/lib/analytics/insights';
import { notifyDataSynced } from '@/lib/os/broadcast';
import {
  sortBenchmarks,
  sortBodyMetrics,
  sortCommitments,
  sortDecisions,
} from '@/lib/os/overlays';
import {
  createClientId,
  enqueueKeyed,
  type OSStoreRuntime,
} from '@/lib/os/store/runtime';
import type {
  CreateBenchmarkInput,
  CreateCommitmentInput,
  CreateDecisionInput,
  CreateExperimentInput,
  LogBodyMetricInput,
  SaveWeeklyReviewInput,
  UpdateCommitmentPatch,
  UpdateDecisionPatch,
  UpdateExperimentPatch,
  UpdateWorkoutSessionInput,
} from '@/lib/os/store/types';
import type {
  Benchmark,
  BodyMetric,
  Commitment,
  Decision,
  Experiment,
  ExperimentDay,
  WeeklyReviewRow,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';

export function createReviewsLifeActions(rt: OSStoreRuntime) {
  let reviewsQueue: Promise<unknown> = Promise.resolve();
  let workoutQueue: Promise<unknown> = Promise.resolve();
  const experimentQueues = new Map<string, Promise<unknown>>();
  const commitmentQueues = new Map<string, Promise<unknown>>();
  const decisionQueues = new Map<string, Promise<unknown>>();
  const bodyMetricQueues = new Map<string, Promise<unknown>>();
  const benchmarkQueues = new Map<string, Promise<unknown>>();

  const saveWeeklyReview = async (input: SaveWeeklyReviewInput) => {
    const run = async () => {
      try {
        const res = await fetch('/api/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            week_start_date: input.weekStart,
            metrics: input.metrics,
            biggest_win: input.biggestWin,
            friction: input.friction,
            next_focus: input.nextFocus,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          review?: WeeklyReviewRow;
          error?: string;
        };
        if (!res.ok || !json.review) {
          return { ok: false, error: json.error || 'Could not save weekly review.' };
        }
        const saved = normalizeWeeklyReview(json.review);
        rt.setServerData((prev) => {
          if (!prev) return prev;
          const rest = (prev.weeklyReviews ?? []).filter(
            (review) => review.week_start_date !== saved.week_start_date && review.id !== saved.id,
          );
          return { ...prev, weeklyReviews: [saved, ...rest] };
        });
        rt.markMutated();
        notifyDataSynced('weekly-review');
        return { ok: true, review: saved };
      } catch {
        return { ok: false, error: 'Network error saving weekly review.' };
      }
    };

    const next = reviewsQueue.then(run, run);
    reviewsQueue = next;
    return next;
  };

  const createExperiment = async (input: CreateExperimentInput) => {
    const title = input.title.trim();
    if (!title) return { ok: false, error: 'Enter an experiment title.' };

    return enqueueKeyed(experimentQueues, 'experiments', async () => {
      try {
        const res = await fetch('/api/experiments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...input, title }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          experiment?: Experiment;
          error?: string;
        };
        if (!res.ok || !json.experiment) {
          return { ok: false, error: json.error || 'Could not create experiment.' };
        }
        const saved = json.experiment;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                experiments: [
                  saved,
                  ...(prev.experiments ?? []).filter((experiment) => experiment.id !== saved.id),
                ].sort((a, b) => (a.start_date < b.start_date ? 1 : -1)),
              }
            : prev,
        );
        rt.markMutated();
        notifyDataSynced('experiment');
        return { ok: true, experiment: saved };
      } catch {
        return { ok: false, error: 'Network error creating experiment.' };
      }
    });
  };

  const updateExperiment = async (id: string, patch: UpdateExperimentPatch) => {
    return enqueueKeyed(experimentQueues, `experiment:${id}`, async () => {
      try {
        const res = await fetch('/api/experiments', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update', id, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          experiment?: Experiment;
          error?: string;
        };
        if (!res.ok || !json.experiment) {
          return { ok: false, error: json.error || 'Could not update experiment.' };
        }
        const saved = json.experiment;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                experiments: (prev.experiments ?? []).map((experiment) =>
                  experiment.id === saved.id ? saved : experiment,
                ),
              }
            : prev,
        );
        rt.markMutated();
        notifyDataSynced('experiment');
        return { ok: true, experiment: saved };
      } catch {
        return { ok: false, error: 'Network error updating experiment.' };
      }
    });
  };

  const logExperimentDay = async (
    experimentId: string,
    dayDate: string,
    adhered: boolean,
    notes?: string | null,
  ) => {
    return enqueueKeyed(experimentQueues, `experiment:${experimentId}`, async () => {
      try {
        const res = await fetch('/api/experiments', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'log_day',
            experiment_id: experimentId,
            day_date: dayDate,
            adhered,
            notes: notes ?? null,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          day?: ExperimentDay;
          error?: string;
        };
        if (!res.ok || !json.day) {
          return { ok: false, error: json.error || 'Could not log experiment day.' };
        }
        const saved = json.day;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                experimentDays: [
                  saved,
                  ...(prev.experimentDays ?? []).filter(
                    (day) =>
                      day.id !== saved.id &&
                      !(
                        day.experiment_id === saved.experiment_id &&
                        day.day_date === saved.day_date
                      ),
                  ),
                ].sort((a, b) => (a.day_date < b.day_date ? 1 : -1)),
              }
            : prev,
        );
        rt.markMutated();
        notifyDataSynced('experiment-day');
        return { ok: true, day: saved };
      } catch {
        return { ok: false, error: 'Network error logging experiment day.' };
      }
    });
  };

  const deleteExperiment = async (id: string) => {
    return enqueueKeyed(experimentQueues, `experiment:${id}`, async () => {
      try {
        const res = await fetch(`/api/experiments?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          return { ok: false, error: json.error || 'Could not delete experiment.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                experiments: (prev.experiments ?? []).filter((experiment) => experiment.id !== id),
                experimentDays: (prev.experimentDays ?? []).filter(
                  (day) => day.experiment_id !== id,
                ),
              }
            : prev,
        );
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error deleting experiment.' };
      }
    });
  };

  const createCommitment = async (input: CreateCommitmentInput) => {
    const name = input.name.trim();
    if (!name) return { ok: false, error: 'Enter a commitment name.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: Commitment = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      name,
      amount_cents: input.amount_cents,
      cadence: input.cadence ?? 'monthly',
      category: input.category ?? 'tools',
      next_due_date: input.next_due_date,
      status: input.status ?? 'active',
      notes: input.notes?.trim() || null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingCommitmentUpserts((prev) => [
      ...prev.filter((row) => row.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(commitmentQueues, clientId, async () => {
      try {
        const res = await fetch('/api/commitments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input, name }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingCommitmentUpserts((prev) =>
            prev.filter((row) => row.id !== clientId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          commitment?: Commitment;
          error?: string;
        };
        if (!res.ok || !json.commitment) {
          rt.overlays.setPendingCommitmentUpserts((prev) =>
            prev.filter((row) => row.id !== clientId),
          );
          return { ok: false, error: json.error || 'Could not create commitment.' };
        }
        const saved = json.commitment;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                commitments: sortCommitments([
                  saved,
                  ...(prev.commitments ?? []).filter((row) => row.id !== saved.id),
                ]),
              }
            : prev,
        );
        rt.overlays.setPendingCommitmentUpserts((prev) =>
          prev.filter((row) => row.id !== clientId),
        );
        rt.markMutated();
        notifyDataSynced('commitment');
        return { ok: true, commitment: saved };
      } catch {
        rt.overlays.setPendingCommitmentUpserts((prev) =>
          prev.filter((row) => row.id !== clientId),
        );
        return { ok: false, error: 'Network error creating commitment.' };
      }
    });
  };

  const updateCommitment = async (id: string, patch: UpdateCommitmentPatch) => {
    const current = rt.getData()?.commitments.find((row) => row.id === id);
    if (!current) return { ok: false, error: 'Commitment not found.' };
    const optimistic: Commitment = {
      ...current,
      ...patch,
      name: patch.name != null ? patch.name.trim() : current.name,
      notes: patch.notes !== undefined ? patch.notes : current.notes,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingCommitmentUpserts((prev) => [
      ...prev.filter((row) => row.id !== id),
      optimistic,
    ]);

    return enqueueKeyed(commitmentQueues, id, async () => {
      try {
        const res = await fetch('/api/commitments', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          commitment?: Commitment;
          error?: string;
        };
        if (!res.ok || !json.commitment) {
          rt.overlays.setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
          return { ok: false, error: json.error || 'Could not update commitment.' };
        }
        const saved = json.commitment;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                commitments: sortCommitments(
                  (prev.commitments ?? []).map((row) => (row.id === saved.id ? saved : row)),
                ),
              }
            : prev,
        );
        rt.overlays.setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
        rt.markMutated();
        notifyDataSynced('commitment');
        return { ok: true, commitment: saved };
      } catch {
        rt.overlays.setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
        return { ok: false, error: 'Network error updating commitment.' };
      }
    });
  };

  const deleteCommitment = async (id: string) => {
    rt.overlays.setPendingCommitmentDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    return enqueueKeyed(commitmentQueues, id, async () => {
      try {
        const res = await fetch(`/api/commitments?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingCommitmentDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          rt.overlays.setPendingCommitmentDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: json.error || 'Could not delete commitment.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                commitments: (prev.commitments ?? []).filter((row) => row.id !== id),
              }
            : prev,
        );
        rt.overlays.setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
        rt.overlays.setPendingCommitmentDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingCommitmentDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting commitment.' };
      }
    });
  };

  const createDecision = async (input: CreateDecisionInput) => {
    const title = input.title.trim();
    const choice = input.choice.trim();
    if (!title) return { ok: false, error: 'Enter a decision title.' };
    if (!choice) return { ok: false, error: 'Enter the choice you made.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: Decision = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      decided_date: input.decided_date,
      title,
      context: input.context?.trim() || null,
      choice,
      expected_outcome: input.expected_outcome?.trim() || null,
      confidence: input.confidence ?? 3,
      review_date: input.review_date ?? null,
      status: 'open',
      actual_outcome: null,
      outcome_score: null,
      reviewed_at: null,
      goal_id: input.goal_id ?? null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingDecisionUpserts((prev) => [
      ...prev.filter((row) => row.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(decisionQueues, clientId, async () => {
      try {
        const res = await fetch('/api/decisions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input, title, choice }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingDecisionUpserts((prev) =>
            prev.filter((row) => row.id !== clientId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          decision?: Decision;
          error?: string;
        };
        if (!res.ok || !json.decision) {
          rt.overlays.setPendingDecisionUpserts((prev) =>
            prev.filter((row) => row.id !== clientId),
          );
          return { ok: false, error: json.error || 'Could not create decision.' };
        }
        const saved = json.decision;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                decisions: sortDecisions([
                  saved,
                  ...(prev.decisions ?? []).filter((row) => row.id !== saved.id),
                ]),
              }
            : prev,
        );
        rt.overlays.setPendingDecisionUpserts((prev) =>
          prev.filter((row) => row.id !== clientId),
        );
        rt.markMutated();
        notifyDataSynced('decision');
        return { ok: true, decision: saved };
      } catch {
        rt.overlays.setPendingDecisionUpserts((prev) =>
          prev.filter((row) => row.id !== clientId),
        );
        return { ok: false, error: 'Network error creating decision.' };
      }
    });
  };

  const updateDecision = async (id: string, patch: UpdateDecisionPatch) => {
    const current = rt.getData()?.decisions.find((row) => row.id === id);
    if (!current) return { ok: false, error: 'Decision not found.' };
    const nextStatus = patch.status ?? current.status;
    const optimistic: Decision = {
      ...current,
      ...patch,
      title: patch.title != null ? patch.title.trim() : current.title,
      choice: patch.choice != null ? patch.choice.trim() : current.choice,
      context: patch.context !== undefined ? patch.context : current.context,
      expected_outcome:
        patch.expected_outcome !== undefined ? patch.expected_outcome : current.expected_outcome,
      actual_outcome:
        patch.actual_outcome !== undefined ? patch.actual_outcome : current.actual_outcome,
      reviewed_at:
        nextStatus === 'reviewed'
          ? current.reviewed_at || new Date().toISOString()
          : nextStatus === 'open'
            ? null
            : current.reviewed_at,
      updated_at: new Date().toISOString(),
    };
    rt.overlays.setPendingDecisionUpserts((prev) => [
      ...prev.filter((row) => row.id !== id),
      optimistic,
    ]);

    return enqueueKeyed(decisionQueues, id, async () => {
      try {
        const res = await fetch('/api/decisions', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, ...patch }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          decision?: Decision;
          error?: string;
        };
        if (!res.ok || !json.decision) {
          rt.overlays.setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
          return { ok: false, error: json.error || 'Could not update decision.' };
        }
        const saved = json.decision;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                decisions: sortDecisions(
                  (prev.decisions ?? []).map((row) => (row.id === saved.id ? saved : row)),
                ),
              }
            : prev,
        );
        rt.overlays.setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
        rt.markMutated();
        notifyDataSynced('decision');
        return { ok: true, decision: saved };
      } catch {
        rt.overlays.setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
        return { ok: false, error: 'Network error updating decision.' };
      }
    });
  };

  const deleteDecision = async (id: string) => {
    rt.overlays.setPendingDecisionDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    return enqueueKeyed(decisionQueues, id, async () => {
      try {
        const res = await fetch(`/api/decisions?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingDecisionDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          rt.overlays.setPendingDecisionDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: json.error || 'Could not delete decision.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                decisions: (prev.decisions ?? []).filter((row) => row.id !== id),
              }
            : prev,
        );
        rt.overlays.setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
        rt.overlays.setPendingDecisionDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingDecisionDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting decision.' };
      }
    });
  };

  const logBodyMetric = async (input: LogBodyMetricInput) => {
    if (input.weight_lb == null && input.body_fat_pct == null) {
      return { ok: false, error: 'Enter weight or body fat.' };
    }
    const data = rt.getData();
    const existing = (data?.bodyMetrics ?? []).find((row) => row.day_date === input.day_date);
    const clientId = existing?.id ?? createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: BodyMetric = {
      id: clientId,
      user_id: data?.user?.id || '',
      day_date: input.day_date,
      weight_lb:
        input.weight_lb !== undefined && input.weight_lb !== null
          ? input.weight_lb
          : (existing?.weight_lb ?? null),
      body_fat_pct:
        input.body_fat_pct !== undefined && input.body_fat_pct !== null
          ? input.body_fat_pct
          : (existing?.body_fat_pct ?? null),
      source: existing?.source === 'manual' ? 'manual' : (existing?.source ?? 'manual'),
      notes:
        input.notes !== undefined ? input.notes?.trim() || null : (existing?.notes ?? null),
      created_at: existing?.created_at ?? nowIso,
      updated_at: nowIso,
    };
    rt.overlays.setPendingBodyMetricUpserts((prev) => [
      ...prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
      optimistic,
    ]);

    return enqueueKeyed(bodyMetricQueues, input.day_date, async () => {
      try {
        const res = await fetch('/api/body-metrics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            day_date: input.day_date,
            ...(input.weight_lb !== undefined ? { weight_lb: input.weight_lb } : {}),
            ...(input.body_fat_pct !== undefined ? { body_fat_pct: input.body_fat_pct } : {}),
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingBodyMetricUpserts((prev) =>
            prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          bodyMetric?: BodyMetric;
          error?: string;
        };
        if (!res.ok || !json.bodyMetric) {
          rt.overlays.setPendingBodyMetricUpserts((prev) =>
            prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
          );
          return { ok: false, error: json.error || 'Could not log body metric.' };
        }
        const saved = json.bodyMetric;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                bodyMetrics: sortBodyMetrics([
                  saved,
                  ...(prev.bodyMetrics ?? []).filter(
                    (row) => row.id !== saved.id && row.day_date !== saved.day_date,
                  ),
                ]),
              }
            : prev,
        );
        rt.overlays.setPendingBodyMetricUpserts((prev) =>
          prev.filter((row) => row.id !== clientId && row.day_date !== saved.day_date),
        );
        rt.markMutated();
        notifyDataSynced('body-metric');
        return { ok: true, bodyMetric: saved };
      } catch {
        rt.overlays.setPendingBodyMetricUpserts((prev) =>
          prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
        );
        return { ok: false, error: 'Network error logging body metric.' };
      }
    });
  };

  const deleteBodyMetric = async (id: string) => {
    const current = rt.getData()?.bodyMetrics.find((row) => row.id === id);
    const queueKey = current?.day_date ?? id;
    rt.overlays.setPendingBodyMetricDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    return enqueueKeyed(bodyMetricQueues, queueKey, async () => {
      try {
        const res = await fetch(`/api/body-metrics?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingBodyMetricDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          rt.overlays.setPendingBodyMetricDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: json.error || 'Could not delete body metric.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                bodyMetrics: (prev.bodyMetrics ?? []).filter((row) => row.id !== id),
              }
            : prev,
        );
        rt.overlays.setPendingBodyMetricUpserts((prev) => prev.filter((row) => row.id !== id));
        rt.overlays.setPendingBodyMetricDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingBodyMetricDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting body metric.' };
      }
    });
  };

  const createBenchmark = async (input: CreateBenchmarkInput) => {
    const name = input.name.trim();
    if (!name) return { ok: false, error: 'Enter a benchmark name.' };
    const clientId = createClientId();
    const nowIso = new Date().toISOString();
    const optimistic: Benchmark = {
      id: clientId,
      user_id: rt.getData()?.user?.id || '',
      name,
      metric_value: input.metric_value,
      unit: input.unit ?? 'reps',
      higher_is_better: input.higher_is_better ?? true,
      day_date: input.day_date,
      notes: input.notes?.trim() || null,
      created_at: nowIso,
    };
    rt.overlays.setPendingBenchmarkUpserts((prev) => [
      ...prev.filter((row) => row.id !== clientId),
      optimistic,
    ]);

    return enqueueKeyed(benchmarkQueues, clientId, async () => {
      try {
        const res = await fetch('/api/benchmarks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: clientId, ...input, name }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingBenchmarkUpserts((prev) =>
            prev.filter((row) => row.id !== clientId),
          );
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          benchmark?: Benchmark;
          error?: string;
        };
        if (!res.ok || !json.benchmark) {
          rt.overlays.setPendingBenchmarkUpserts((prev) =>
            prev.filter((row) => row.id !== clientId),
          );
          return { ok: false, error: json.error || 'Could not log benchmark.' };
        }
        const saved = json.benchmark;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                benchmarks: sortBenchmarks([
                  saved,
                  ...(prev.benchmarks ?? []).filter((row) => row.id !== saved.id),
                ]),
              }
            : prev,
        );
        rt.overlays.setPendingBenchmarkUpserts((prev) =>
          prev.filter((row) => row.id !== clientId),
        );
        rt.markMutated();
        notifyDataSynced('benchmark');
        return { ok: true, benchmark: saved };
      } catch {
        rt.overlays.setPendingBenchmarkUpserts((prev) =>
          prev.filter((row) => row.id !== clientId),
        );
        return { ok: false, error: 'Network error logging benchmark.' };
      }
    });
  };

  const deleteBenchmark = async (id: string) => {
    rt.overlays.setPendingBenchmarkDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    return enqueueKeyed(benchmarkQueues, id, async () => {
      try {
        const res = await fetch(`/api/benchmarks?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (res.status === 401) {
          rt.pushLogin();
          rt.overlays.setPendingBenchmarkDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Session expired.' };
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          rt.overlays.setPendingBenchmarkDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: json.error || 'Could not delete benchmark.' };
        }
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                benchmarks: (prev.benchmarks ?? []).filter((row) => row.id !== id),
              }
            : prev,
        );
        rt.overlays.setPendingBenchmarkUpserts((prev) => prev.filter((row) => row.id !== id));
        rt.overlays.setPendingBenchmarkDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        rt.markMutated();
        notifyDataSynced('mutation');
        return { ok: true };
      } catch {
        rt.overlays.setPendingBenchmarkDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting benchmark.' };
      }
    });
  };

  const updateWorkoutSession = async (input: UpdateWorkoutSessionInput) => {
    const title = input.title.trim();
    if (!title) return { ok: false, error: 'Enter a session title.' };
    if (input.sets.length === 0) {
      return { ok: false, error: 'Keep at least one set before saving.' };
    }

    const run = async () => {
      try {
        const res = await fetch('/api/workouts', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: input.id,
            title,
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
            sets: input.sets,
          }),
        });
        if (res.status === 401) {
          rt.pushLogin();
          return { ok: false, error: 'Session expired.' };
        }
        const json = (await res.json().catch(() => ({}))) as {
          session?: WorkoutSession & { sets: WorkoutSet[] };
          error?: string;
        };
        if (!res.ok || !json.session) {
          return { ok: false, error: json.error || 'Could not update workout session.' };
        }
        const saved = json.session;
        rt.setServerData((prev) =>
          prev
            ? {
                ...prev,
                workoutSessions: prev.workoutSessions.map((session) =>
                  session.id === saved.id ? saved : session,
                ),
              }
            : prev,
        );
        rt.markMutated();
        notifyDataSynced('workout');
        await rt.refreshOS(true);
        return { ok: true, session: saved };
      } catch {
        return { ok: false, error: 'Network error updating workout session.' };
      }
    };

    const next = workoutQueue.then(run, run);
    workoutQueue = next;
    return next;
  };

  return {
    saveWeeklyReview,
    createExperiment,
    updateExperiment,
    logExperimentDay,
    deleteExperiment,
    createCommitment,
    updateCommitment,
    deleteCommitment,
    createDecision,
    updateDecision,
    deleteDecision,
    logBodyMetric,
    deleteBodyMetric,
    createBenchmark,
    deleteBenchmark,
    updateWorkoutSession,
  };
}
