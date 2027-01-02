import { createClient } from '@supabase/supabase-js';
import { computeLockInRecoveryGuidance, type LockInRecoveryGuidance } from '@/lib/lockin/presets';

export const MALEX_MATH_LAUNCH_URL = 'https://malex-app.vercel.app';
export const MALEX_MATH_TOTAL_NODES = 90;
export const MALEX_MATH_TIMEOUT_MS = 8_000;

function createDeadlineFetch(
  deadlineSignal: AbortSignal,
  baseFetch: typeof fetch = fetch,
): typeof fetch {
  return (input, init) => {
    if (deadlineSignal.aborted) {
      return Promise.reject(
        deadlineSignal.reason instanceof Error
          ? deadlineSignal.reason
          : new DOMException('Request timed out', 'TimeoutError'),
      );
    }
    const signal = init?.signal
      ? AbortSignal.any([init.signal, deadlineSignal])
      : deadlineSignal;
    return baseFetch(input, { ...init, signal });
  };
}

function emptyMalexMathSummary(options: {
  configured: boolean;
  reason: string;
  recoveryScore?: number | null;
}): MalexMathSummary {
  return {
    configured: options.configured,
    connected: false,
    reason: options.reason,
    launchUrl: MALEX_MATH_LAUNCH_URL,
    totalNodes: MALEX_MATH_TOTAL_NODES,
    masteredNodes: 0,
    learningNodes: 0,
    dueReviewsCount: 0,
    weakestDueNodes: [],
    todayXp: 0,
    weekXp: 0,
    accuracy7dPct: null,
    streakDays: 0,
    completedLabMissions: 0,
    lastStudiedAt: null,
    recentEvents: [],
    guidance: computeLockInRecoveryGuidance(options.recoveryScore, 0),
  };
}

export interface MalexMathDueNode {
  nodeId: string;
  masteryScore: number;
  lapses: number;
  dueAt: string;
}

export interface MalexMathRecentEvent {
  nodeId: string;
  kind: string;
  correct: boolean;
  xpEarned: number;
  createdAt: string;
}

export interface MalexMathSummary {
  configured: boolean;
  connected: boolean;
  reason?: string;
  launchUrl: string;
  totalNodes: number;
  masteredNodes: number;
  learningNodes: number;
  dueReviewsCount: number;
  weakestDueNodes: MalexMathDueNode[];
  todayXp: number;
  weekXp: number;
  accuracy7dPct: number | null;
  streakDays: number;
  completedLabMissions: number;
  lastStudiedAt: string | null;
  recentEvents: MalexMathRecentEvent[];
  guidance: LockInRecoveryGuidance;
}

interface MasteryRow {
  node_id: string;
  status: string;
  mastery_score: number;
  lapses: number;
  due_at: string | null;
  updated_at: string;
}

interface EventRow {
  node_id: string;
  kind: string;
  is_correct: boolean;
  xp_earned: number;
  created_at: string;
}

export function computeMathStreakDays(eventTimestampsMs: readonly number[], nowMs = Date.now()): number {
  if (eventTimestampsMs.length === 0) return 0;
  const daySet = new Set<string>();
  for (const ms of eventTimestampsMs) {
    if (!Number.isFinite(ms)) continue;
    daySet.add(new Date(ms).toISOString().slice(0, 10));
  }
  let streak = 0;
  let cursor = new Date(nowMs);
  const todayKey = cursor.toISOString().slice(0, 10);
  if (!daySet.has(todayKey)) {
    cursor = new Date(nowMs - 86_400_000);
  }
  while (daySet.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor = new Date(cursor.getTime() - 86_400_000);
  }
  return streak;
}

export function summarizeMalexMathData(input: {
  masteryRows: readonly MasteryRow[];
  eventRows: readonly EventRow[];
  completedLabMissions: number;
  recoveryScore?: number | null;
  nowMs?: number;
}): MalexMathSummary {
  const nowMs = input.nowMs ?? Date.now();
  const todayStartMs = Date.parse(`${new Date(nowMs).toISOString().slice(0, 10)}T00:00:00.000Z`);
  const sevenDaysAgoMs = nowMs - 7 * 86_400_000;

  let masteredNodes = 0;
  let learningNodes = 0;
  const dueNodes: MalexMathDueNode[] = [];

  for (const row of input.masteryRows) {
    if (row.status === 'mastered') masteredNodes += 1;
    else if (row.status === 'learning') learningNodes += 1;
    if (row.due_at) {
      const dueMs = Date.parse(row.due_at);
      if (Number.isFinite(dueMs) && dueMs <= nowMs) {
        dueNodes.push({
          nodeId: row.node_id,
          masteryScore: Number(row.mastery_score) || 0,
          lapses: Number(row.lapses) || 0,
          dueAt: row.due_at,
        });
      }
    }
  }

  dueNodes.sort((a, b) => a.masteryScore - b.masteryScore || b.lapses - a.lapses);

  let todayXp = 0;
  let weekXp = 0;
  let weekTotal = 0;
  let weekCorrect = 0;
  let lastStudiedAt: string | null = null;
  let lastStudiedMs = Number.NEGATIVE_INFINITY;
  const eventMsList: number[] = [];

  for (const ev of input.eventRows) {
    const ms = Date.parse(ev.created_at);
    if (!Number.isFinite(ms)) continue;
    eventMsList.push(ms);
    if (ms > lastStudiedMs) {
      lastStudiedMs = ms;
      lastStudiedAt = ev.created_at;
    }
    const xp = Number(ev.xp_earned) || 0;
    if (ms >= todayStartMs) todayXp += xp;
    if (ms >= sevenDaysAgoMs) {
      weekXp += xp;
      weekTotal += 1;
      if (ev.is_correct) weekCorrect += 1;
    }
  }

  const accuracy7dPct = weekTotal > 0 ? Math.round((weekCorrect / weekTotal) * 100) : null;
  const streakDays = computeMathStreakDays(eventMsList, nowMs);

  return {
    configured: true,
    connected: true,
    launchUrl: MALEX_MATH_LAUNCH_URL,
    totalNodes: MALEX_MATH_TOTAL_NODES,
    masteredNodes,
    learningNodes,
    dueReviewsCount: dueNodes.length,
    weakestDueNodes: dueNodes.slice(0, 5),
    todayXp,
    weekXp,
    accuracy7dPct,
    streakDays,
    completedLabMissions: input.completedLabMissions,
    lastStudiedAt,
    recentEvents: input.eventRows.slice(0, 10).map((ev) => ({
      nodeId: ev.node_id,
      kind: ev.kind,
      correct: Boolean(ev.is_correct),
      xpEarned: Number(ev.xp_earned) || 0,
      createdAt: ev.created_at,
    })),
    guidance: computeLockInRecoveryGuidance(input.recoveryScore, dueNodes.length),
  };
}

export async function fetchMalexMathBridgeSummary(options?: {
  ownerEmail?: string | null;
  recoveryScore?: number | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<MalexMathSummary> {
  const url = process.env.MALEX_MATH_SUPABASE_URL?.trim();
  const serviceKey = process.env.MALEX_MATH_SUPABASE_SERVICE_KEY?.trim();

  if (!url || !serviceKey) {
    return emptyMalexMathSummary({
      configured: false,
      reason: 'env_not_configured',
      recoveryScore: options?.recoveryScore,
    });
  }

  const timeoutMs = Math.max(50, options?.timeoutMs ?? MALEX_MATH_TIMEOUT_MS);
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new DOMException('Malex Math request timed out', 'TimeoutError');
      deadline.abort(err);
      reject(err);
    }, timeoutMs);
  });

  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: createDeadlineFetch(deadline.signal, options?.fetchImpl ?? fetch),
    },
  });

  const targetEmail = (
    process.env.MALEX_MATH_USER_EMAIL ||
    options?.ownerEmail ||
    process.env.ALLOWED_OWNER_EMAIL ||
    ''
  )
    .trim()
    .toLowerCase();

  const runWork = async (): Promise<MalexMathSummary> => {
    let targetUserId: string | null = process.env.MALEX_MATH_USER_ID?.trim() || null;

    if (!targetUserId && targetEmail) {
      for (let page = 1; page <= 5; page += 1) {
        const { data: usersPage, error: listErr } = await client.auth.admin.listUsers({
          page,
          perPage: 50,
        });
        if (listErr) {
          const isTimeout =
            deadline.signal.aborted ||
            listErr.name === 'TimeoutError' ||
            listErr.name === 'AbortError' ||
            /timeout|aborted/i.test(listErr.message);
          return emptyMalexMathSummary({
            configured: true,
            reason: isTimeout ? 'timeout' : 'network_error',
            recoveryScore: options?.recoveryScore,
          });
        }
        const users = usersPage?.users ?? [];
        const match = users.find((u) => u.email?.trim().toLowerCase() === targetEmail);
        if (match?.id) {
          targetUserId = match.id;
          break;
        }
        if (users.length < 50) break;
      }
    }

    if (!targetUserId) {
      return emptyMalexMathSummary({
        configured: true,
        reason: 'user_not_found',
        recoveryScore: options?.recoveryScore,
      });
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();

    const [masteryRes, eventsRes, labsRes] = await Promise.all([
      client
        .from('dm_node_mastery')
        .select('node_id, status, mastery_score, lapses, due_at, updated_at')
        .eq('user_id', targetUserId),
      client
        .from('dm_study_events')
        .select('node_id, kind, is_correct, xp_earned, created_at')
        .eq('user_id', targetUserId)
        .gte('created_at', thirtyDaysAgo)
        .order('created_at', { ascending: false })
        .limit(300),
      client
        .from('dm_lab_missions')
        .select('mission_id', { count: 'exact', head: true })
        .eq('user_id', targetUserId),
    ]);

    if (masteryRes.error || eventsRes.error) {
      const msg = masteryRes.error?.message || eventsRes.error?.message || 'query_failed';
      const isTimeout = deadline.signal.aborted || /timeout|aborted/i.test(msg);
      return emptyMalexMathSummary({
        configured: true,
        reason: isTimeout ? 'timeout' : msg,
        recoveryScore: options?.recoveryScore,
      });
    }

    return summarizeMalexMathData({
      masteryRows: (masteryRes.data ?? []) as MasteryRow[],
      eventRows: (eventsRes.data ?? []) as EventRow[],
      completedLabMissions: labsRes.count ?? 0,
      recoveryScore: options?.recoveryScore,
    });
  };

  try {
    return await Promise.race([runWork(), timeoutPromise]);
  } catch (err) {
    const isTimeout =
      deadline.signal.aborted ||
      (err instanceof Error &&
        (err.name === 'TimeoutError' ||
          err.name === 'AbortError' ||
          /timeout|aborted/i.test(err.message)));
    return emptyMalexMathSummary({
      configured: true,
      reason: isTimeout ? 'timeout' : 'network_error',
      recoveryScore: options?.recoveryScore,
    });
  } finally {
    if (timer != null) clearTimeout(timer);
  }
}
