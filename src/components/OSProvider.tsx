'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  computeHotHomeInsights,
  computePersonalInsights,
  isSubstantiveWhoopDay,
  normalizeWeeklyReview,
  parseActiveFocus,
  resolveCurrentVitals,
  type HotHomeInsights,
} from '@/lib/analytics/insights';
import {
  broadcastSyncNotice,
  notifyDataSynced,
  reconcileActiveFocus,
  subscribeSyncNotices,
  tryClaimWhoopAutoSyncLease,
} from '@/lib/os/broadcast';
import {
  enqueueDurableMutation,
  flushDurableMutations,
  installLifecycleFlush,
  readDurableMutations,
  removeDurableMutation,
  shouldClearDurableMutation,
} from '@/lib/os/mutation-journal';
import {
  applyPendingOverlays,
  habitLogKey,
  mergeTaskRows,
  optimisticVaultReview,
  sortBenchmarks,
  sortBodyMetrics,
  sortCommitments,
  sortDecisions,
} from '@/lib/os/overlays';
import {
  formatDateInTimeZone,
  getClientTimeZone,
  getClientTodayDate,
  getHourInTimeZone,
  getTimeOfDayFromHour,
  getTimeOfDayNow,
  isValidTimeZone,
  msUntilNextMidnight,
} from '@/lib/format';
import type {
  ActiveFocusSession,
  Benchmark,
  BenchmarkUnit,
  BodyMetric,
  Commitment,
  CommitmentCadence,
  CommitmentCategory,
  CommitmentStatus,
  DailyEntry,
  Decision,
  DecisionStatus,
  ExerciseUnit,
  Experiment,
  ExperimentDay,
  ExperimentStatus,
  FocusKind,
  FocusMode,
  Goal,
  GoalDomain,
  GoalMilestone,
  Habit,
  HabitCadence,
  HabitLog,
  HabitTimeOfDay,
  HydrationLog,
  LoadType,
  MuscleGroup,
  OSPayload,
  OSRange,
  PersonalInsights,
  Profile,
  QuickNoteItem,
  Scratchpad,
  StudySession,
  Task,
  TimeOfDay,
  VaultItem,
  VaultKind,
  VaultReviewAction,
  VaultStatus,
  WeeklyReview,
  WeeklyReviewMetrics,
  WeeklyReviewRow,
  WhoopErrorCode,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';

export interface SyncResult {
  ok: boolean;
  code?: WhoopErrorCode;
  syncedDays?: number;
  syncedWorkouts?: number;
  truncated?: boolean;
  error?: string;
}

export interface StudySessionInput {
  day_date: string;
  subject: string;
  topic?: string | null;
  duration_min: number;
  time_of_day?: TimeOfDay | null;
  focus_rating?: number | null;
  notes?: string | null;
  kind?: FocusKind;
  task_id?: string | null;
  goal_id?: string | null;
  mode?: FocusMode | null;
  planned_min?: number | null;
  started_at?: string;
}

export interface ProfileUpdateInput {
  display_name?: string;
  water_bottle_ml?: number;
  daily_water_goal_bottles?: number;
  timezone?: string;
  weight_lb?: number | null;
  height_in?: number | null;
  max_hr?: number;
  manifesto?: string;
  travel_until?: string | null;
}

export interface CreateTaskInput {
  title: string;
  notes?: string | null;
  scheduled_date?: string | null;
  due_date?: string | null;
  is_priority?: boolean;
  priority_slot?: 1 | 2 | 3 | null;
  goal_id?: string | null;
  category?: string | null;
  estimate_min?: number | null;
}

export interface UpdateTaskPatch {
  title?: string;
  notes?: string | null;
  scheduled_date?: string | null;
  due_date?: string | null;
  goal_id?: string | null;
  status?: 'todo' | 'archived';
}

export interface CreateHabitInput {
  name: string;
  cadence?: HabitCadence;
  target_days_per_week?: number;
  time_of_day?: HabitTimeOfDay | null;
}

export interface CreateGoalInput {
  title: string;
  domain?: GoalDomain;
  target_date?: string | null;
  metric_label?: string | null;
  current_value?: number;
  target_value?: number | null;
  unit?: string | null;
  notes?: string | null;
}

export interface UpdateGoalPatch {
  title?: string;
  domain?: GoalDomain;
  target_date?: string | null;
  metric_label?: string | null;
  current_value?: number;
  target_value?: number | null;
  unit?: string | null;
  status?: Goal['status'];
  notes?: string | null;
}

export interface StartFocusInput {
  subject: string;
  mode: FocusMode;
  plannedMin?: number | null;
  kind?: FocusKind;
  taskId?: string | null;
  goalId?: string | null;
}

export interface CompleteFocusOptions {
  focusRating?: number | null;
  notes?: string | null;
  subjectOverride?: string;
  minDurationOverride?: number;
  allowShort?: boolean;
  goalId?: string | null;
}

export interface UpdateHabitPatch {
  name?: string;
  cadence?: HabitCadence;
  target_days_per_week?: number;
  time_of_day?: HabitTimeOfDay | null;
  archived?: boolean;
}

export interface CreateVaultItemInput {
  title: string;
  url?: string | null;
  kind?: VaultKind;
  notes?: string | null;
  goal_id?: string | null;
}

export interface UpdateVaultItemPatch {
  title?: string;
  url?: string | null;
  kind?: VaultKind;
  notes?: string | null;
  goal_id?: string | null;
}

export interface SaveWeeklyReviewInput {
  weekStart: string;
  metrics: WeeklyReviewMetrics;
  biggestWin: string | null;
  friction: string | null;
  nextFocus: string | null;
}

export interface CreateExperimentInput {
  title: string;
  hypothesis?: string | null;
  protocol?: string | null;
  start_date: string;
  duration_days?: number;
  baseline_days?: number;
  washout_days?: number;
}

export interface UpdateExperimentPatch {
  title?: string;
  hypothesis?: string | null;
  protocol?: string | null;
  status?: ExperimentStatus;
  conclusion?: string | null;
}

export interface CreateCommitmentInput {
  name: string;
  amount_cents: number;
  cadence?: CommitmentCadence;
  category?: CommitmentCategory;
  next_due_date: string;
  status?: CommitmentStatus;
  notes?: string | null;
}

export interface UpdateCommitmentPatch {
  name?: string;
  amount_cents?: number;
  cadence?: CommitmentCadence;
  category?: CommitmentCategory;
  next_due_date?: string;
  status?: CommitmentStatus;
  notes?: string | null;
}

export interface CreateDecisionInput {
  decided_date: string;
  title: string;
  context?: string | null;
  choice: string;
  expected_outcome?: string | null;
  confidence?: number;
  review_date?: string | null;
  goal_id?: string | null;
}

export interface UpdateDecisionPatch {
  title?: string;
  context?: string | null;
  choice?: string;
  expected_outcome?: string | null;
  confidence?: number;
  review_date?: string | null;
  status?: DecisionStatus;
  actual_outcome?: string | null;
  outcome_score?: number | null;
  goal_id?: string | null;
}

export interface LogBodyMetricInput {
  day_date: string;
  weight_lb?: number | null;
  body_fat_pct?: number | null;
  notes?: string | null;
}

export interface CreateBenchmarkInput {
  name: string;
  metric_value: number;
  unit?: BenchmarkUnit;
  higher_is_better?: boolean;
  day_date: string;
  notes?: string | null;
}

export interface UpdateWorkoutSessionInput {
  id: string;
  title: string;
  notes?: string | null;
  sets: Array<{
    exercise_slug: string;
    exercise_name: string;
    equipment: string;
    muscle_group: MuscleGroup;
    load_type: LoadType;
    unit: ExerciseUnit;
    set_number: number;
    reps: number;
    weight_lb: number;
    rpe?: number | null;
    is_warmup?: boolean;
  }>;
}

interface OSContextValue {
  data: OSPayload | null;
  insights: PersonalInsights | null;
  hotInsights: HotHomeInsights | null;
  loading: boolean;
  error: string | null;
  queuedMutationCount: number;
  focusSyncError: string | null;
  range: OSRange;
  setRange: (nextRange: OSRange) => void;
  syncing: boolean;
  syncMode: 'incremental' | 'backfill' | null;
  refresh: (force?: boolean) => Promise<void>;
  syncWhoop: (mode?: 'incremental' | 'backfill') => Promise<SyncResult>;
  disconnectWhoop: () => Promise<{ ok: boolean; error?: string }>;
  logWater: (
    amountMl: number,
    dayDate?: string,
    drinkType?: 'water' | 'electrolytes' | 'protein' | 'tea',
  ) => Promise<{ ok: boolean; log?: HydrationLog; error?: string }>;
  undoWater: (dayDate?: string) => Promise<{ ok: boolean; removed?: HydrationLog; error?: string }>;
  hydrateInitialData: (payload: OSPayload | null) => void;
  appendQuickBullet: (
    dayDate: string,
    text: string,
  ) => Promise<{ ok: boolean; entry?: DailyEntry; bullet?: QuickNoteItem; error?: string }>;
  deleteQuickBullet: (
    dayDate: string,
    bulletId: string,
  ) => Promise<{ ok: boolean; entry?: DailyEntry; removed?: QuickNoteItem; error?: string }>;
  restoreQuickBullet: (
    dayDate: string,
    bullet: QuickNoteItem,
  ) => Promise<{ ok: boolean; entry?: DailyEntry; error?: string }>;
  applyEntryUpdate: (entry: DailyEntry) => void;
  enqueueJournalDay: <T>(dayDate: string, task: () => Promise<T>) => Promise<T>;
  logStudySession: (
    input: StudySessionInput,
  ) => Promise<{ ok: boolean; session?: StudySession; error?: string }>;
  deleteStudySession: (id: string) => Promise<{ ok: boolean; error?: string }>;
  updateProfile: (
    patch: ProfileUpdateInput,
  ) => Promise<{ ok: boolean; profile?: Profile; error?: string }>;
  createTask: (input: CreateTaskInput) => Promise<{ ok: boolean; task?: Task; error?: string }>;
  toggleTaskComplete: (
    taskId: string,
    done: boolean,
    completedDayDate?: string,
  ) => Promise<{ ok: boolean; task?: Task; error?: string }>;
  setTaskPriority: (
    taskId: string,
    slot: 1 | 2 | 3 | null,
    scheduledDate: string | null,
  ) => Promise<{ ok: boolean; task?: Task; error?: string }>;
  updateTask: (
    taskId: string,
    patch: UpdateTaskPatch,
  ) => Promise<{ ok: boolean; task?: Task; error?: string }>;
  deleteTask: (taskId: string) => Promise<{ ok: boolean; error?: string }>;
  rolloverOpenTasks: (
    todayDate?: string,
  ) => Promise<{ ok: boolean; tasks?: Task[]; error?: string }>;
  createHabit: (input: CreateHabitInput) => Promise<{ ok: boolean; habit?: Habit; error?: string }>;
  archiveHabit: (
    habitId: string,
    archived?: boolean,
  ) => Promise<{ ok: boolean; habit?: Habit; error?: string }>;
  updateHabit: (
    habitId: string,
    patch: UpdateHabitPatch,
  ) => Promise<{ ok: boolean; habit?: Habit; conflict?: boolean; error?: string }>;
  toggleHabit: (
    habitId: string,
    dayDate?: string,
    nextCompleted?: boolean,
  ) => Promise<{ ok: boolean; log?: HabitLog; error?: string }>;
  createGoal: (input: CreateGoalInput) => Promise<{ ok: boolean; goal?: Goal; error?: string }>;
  incrementGoal: (
    goalId: string,
    delta: number,
  ) => Promise<{ ok: boolean; goal?: Goal; error?: string }>;
  updateGoal: (
    goalId: string,
    patch: UpdateGoalPatch,
  ) => Promise<{ ok: boolean; goal?: Goal; error?: string }>;
  deleteGoal: (goalId: string) => Promise<{ ok: boolean; error?: string }>;
  createGoalMilestone: (
    goalId: string,
    title: string,
    targetDate?: string | null,
  ) => Promise<{ ok: boolean; milestone?: GoalMilestone; error?: string }>;
  toggleGoalMilestone: (
    milestoneId: string,
    done: boolean,
    doneDayDate?: string,
  ) => Promise<{ ok: boolean; milestone?: GoalMilestone; error?: string }>;
  updateGoalMilestone: (
    milestoneId: string,
    goalId: string,
    patch: { title?: string; target_date?: string | null },
  ) => Promise<{ ok: boolean; milestone?: GoalMilestone; error?: string }>;
  deleteGoalMilestone: (milestoneId: string) => Promise<{ ok: boolean; error?: string }>;
  saveScratchpad: (
    body: string,
  ) => Promise<{ ok: boolean; scratchpad?: Scratchpad; error?: string }>;
  createVaultItem: (
    input: CreateVaultItemInput,
  ) => Promise<{ ok: boolean; item?: VaultItem; error?: string }>;
  updateVaultItem: (
    id: string,
    patch: UpdateVaultItemPatch,
  ) => Promise<{ ok: boolean; item?: VaultItem; error?: string }>;
  setVaultItemStatus: (
    id: string,
    status: VaultStatus,
    dayDate?: string,
  ) => Promise<{ ok: boolean; item?: VaultItem; error?: string }>;
  deleteVaultItem: (id: string) => Promise<{ ok: boolean; error?: string }>;
  saveWeeklyReview: (
    input: SaveWeeklyReviewInput,
  ) => Promise<{ ok: boolean; review?: WeeklyReview; error?: string }>;
  createExperiment: (
    input: CreateExperimentInput,
  ) => Promise<{ ok: boolean; experiment?: Experiment; error?: string }>;
  updateExperiment: (
    id: string,
    patch: UpdateExperimentPatch,
  ) => Promise<{ ok: boolean; experiment?: Experiment; error?: string }>;
  logExperimentDay: (
    experimentId: string,
    dayDate: string,
    adhered: boolean,
    notes?: string | null,
  ) => Promise<{ ok: boolean; day?: ExperimentDay; error?: string }>;
  deleteExperiment: (id: string) => Promise<{ ok: boolean; error?: string }>;
  createCommitment: (
    input: CreateCommitmentInput,
  ) => Promise<{ ok: boolean; commitment?: Commitment; error?: string }>;
  updateCommitment: (
    id: string,
    patch: UpdateCommitmentPatch,
  ) => Promise<{ ok: boolean; commitment?: Commitment; error?: string }>;
  deleteCommitment: (id: string) => Promise<{ ok: boolean; error?: string }>;
  createDecision: (
    input: CreateDecisionInput,
  ) => Promise<{ ok: boolean; decision?: Decision; error?: string }>;
  updateDecision: (
    id: string,
    patch: UpdateDecisionPatch,
  ) => Promise<{ ok: boolean; decision?: Decision; error?: string }>;
  deleteDecision: (id: string) => Promise<{ ok: boolean; error?: string }>;
  logBodyMetric: (
    input: LogBodyMetricInput,
  ) => Promise<{ ok: boolean; bodyMetric?: BodyMetric; error?: string }>;
  deleteBodyMetric: (id: string) => Promise<{ ok: boolean; error?: string }>;
  createBenchmark: (
    input: CreateBenchmarkInput,
  ) => Promise<{ ok: boolean; benchmark?: Benchmark; error?: string }>;
  deleteBenchmark: (id: string) => Promise<{ ok: boolean; error?: string }>;
  advanceVaultReview: (
    id: string,
    reviewAction: VaultReviewAction,
    dayDate?: string,
    takeaway?: string | null,
  ) => Promise<{ ok: boolean; item?: VaultItem; error?: string }>;
  updateWorkoutSession: (
    input: UpdateWorkoutSessionInput,
  ) => Promise<{ ok: boolean; session?: WorkoutSession & { sets: WorkoutSet[] }; error?: string }>;
  activeFocus: ActiveFocusSession | null;
  startFocus: (input: StartFocusInput) => void;
  pauseFocus: () => void;
  resumeFocus: () => void;
  discardFocus: () => void;
  completeFocus: (
    options?: CompleteFocusOptions,
  ) => Promise<{ ok: boolean; session?: StudySession; error?: string }>;
  signOut: () => Promise<void>;
}

const OSContext = createContext<OSContextValue | null>(null);
const PUBLIC_ROUTES = ['/login', '/privacy'];
const ACTIVE_FOCUS_KEY = 'malexos:active-focus:v1';
const ACTIVE_FOCUS_DISMISSED_KEY = 'malexos:active-focus-dismissed:v1';
const ACTIVE_FOCUS_UNCONFIRMED_KEY = 'malexos:active-focus-unconfirmed:v1';
const ACTIVE_FOCUS_EVENT = 'malexos:active-focus';
const DATA_FRESHNESS_MS = 4_000;
const STATUS_FETCH_COALESCE_MS = 1_500;
const WHOOP_COOLDOWN_RESET_MS = 10 * 60_000;
const STALE_FETCH_RETRY_MS = 300;

type PersistFocusOptions = {
  omitExpectedId?: boolean;
};

function isDesktopBackgrounded(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  return (
    Boolean((window as Window & { malexDesktop?: { isDesktop?: boolean } }).malexDesktop?.isDesktop) &&
    document.documentElement.dataset.malexBg === '1'
  );
}

function sameFocusSession(
  a: ActiveFocusSession | null,
  b: ActiveFocusSession | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.startedAt === b.startedAt &&
    a.pausedAt === b.pausedAt &&
    a.accumulatedMs === b.accumulatedMs &&
    a.mode === b.mode &&
    a.plannedMin === b.plannedMin &&
    a.kind === b.kind &&
    a.subject === b.subject &&
    a.taskId === b.taskId &&
    (a.goalId ?? null) === (b.goalId ?? null)
  );
}

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function enqueueKeyed<T>(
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

function writeLocalActiveFocus(session: ActiveFocusSession | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!session) window.localStorage.removeItem(ACTIVE_FOCUS_KEY);
    else window.localStorage.setItem(ACTIVE_FOCUS_KEY, JSON.stringify(session));
  } catch {
    // Storage can be unavailable in private browsing; in-memory state still works.
  }
  try {
    window.dispatchEvent(new Event(ACTIVE_FOCUS_EVENT));
  } catch {
    // Ignore environments where Event dispatch is unavailable.
  }
}

function writeDismissedFocusId(id: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!id) window.localStorage.removeItem(ACTIVE_FOCUS_DISMISSED_KEY);
    else window.localStorage.setItem(ACTIVE_FOCUS_DISMISSED_KEY, id);
  } catch {
    // Storage can be unavailable in private browsing; in-memory state still works.
  }
  try {
    window.dispatchEvent(new Event(ACTIVE_FOCUS_EVENT));
  } catch {
    // Ignore environments where Event dispatch is unavailable.
  }
}

function readUnconfirmedFocusId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_FOCUS_UNCONFIRMED_KEY);
    const trimmed = raw?.trim() ?? '';
    return trimmed || null;
  } catch {
    return null;
  }
}

function writeUnconfirmedFocusId(id: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!id) window.localStorage.removeItem(ACTIVE_FOCUS_UNCONFIRMED_KEY);
    else window.localStorage.setItem(ACTIVE_FOCUS_UNCONFIRMED_KEY, id);
  } catch {
    // Storage can be unavailable in private browsing; in-memory state still works.
  }
}

function readStoredActiveFocus(): ActiveFocusSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_FOCUS_KEY);
    return raw ? parseActiveFocus(raw) : null;
  } catch {
    return null;
  }
}

function subscribeActiveFocus(onStoreChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === ACTIVE_FOCUS_KEY ||
      event.key === ACTIVE_FOCUS_DISMISSED_KEY ||
      event.key === null
    ) {
      onStoreChange();
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(ACTIVE_FOCUS_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(ACTIVE_FOCUS_EVENT, onStoreChange);
  };
}

function getActiveFocusSnapshot(): string {
  try {
    return window.localStorage.getItem(ACTIVE_FOCUS_KEY) ?? '';
  } catch {
    return '';
  }
}

function getActiveFocusServerSnapshot(): string {
  return '';
}

function getDismissedFocusSnapshot(): string {
  try {
    return window.localStorage.getItem(ACTIVE_FOCUS_DISMISSED_KEY) ?? '';
  } catch {
    return '';
  }
}

function getDismissedFocusServerSnapshot(): string {
  return '';
}

function elapsedFocusMs(session: ActiveFocusSession, now = Date.now()): number {
  if (session.pausedAt) return Math.max(0, session.accumulatedMs);
  const started = Date.parse(session.startedAt);
  const extra = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  return Math.max(0, session.accumulatedMs + extra);
}

function sameScheduledDate(a: string | null, b: string | null): boolean {
  return (a ?? null) === (b ?? null);
}

function isUuid(value: string | null | undefined): value is string {
  return Boolean(
    value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
  );
}

function sanitizePlannedMin(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > 720) return null;
  return rounded;
}

function sanitizeFocusSession(session: ActiveFocusSession): ActiveFocusSession {
  return {
    ...session,
    accumulatedMs: Math.min(86_400_000, Math.max(0, session.accumulatedMs)),
    plannedMin: sanitizePlannedMin(session.plannedMin),
    subject: session.subject.trim().slice(0, 80),
    taskId: isUuid(session.taskId) ? session.taskId : null,
    goalId: isUuid(session.goalId) ? session.goalId : null,
  };
}

function refreshQueuedMutationCount(setter: (count: number) => void) {
  setter(readDurableMutations().length);
}

function settleDurableMutation(
  id: string,
  status: number | null,
  setter: (count: number) => void,
) {
  if (status != null && shouldClearDurableMutation(status)) {
    removeDurableMutation(id);
  }
  refreshQueuedMutationCount(setter);
}

export function OSProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isPublicRoute = PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

  const [serverData, setServerData] = useState<OSPayload | null>(null);
  const [loading, setLoading] = useState(!isPublicRoute);
  const [error, setError] = useState<string | null>(null);
  const [range, setRangeState] = useState<OSRange>(14);
  const [syncing, setSyncing] = useState(false);
  const [syncMode, setSyncMode] = useState<'incremental' | 'backfill' | null>(null);
  const [liveDayTick, setLiveDayTick] = useState(0);
  const [surfaceResumeTick, setSurfaceResumeTick] = useState(0);
  const [queuedMutationCount, setQueuedMutationCount] = useState(0);
  const [focusSyncError, setFocusSyncError] = useState<string | null>(null);
  const storedFocusRaw = useSyncExternalStore(
    subscribeActiveFocus,
    getActiveFocusSnapshot,
    getActiveFocusServerSnapshot,
  );
  const storedFocus = useMemo(
    () => (storedFocusRaw ? parseActiveFocus(storedFocusRaw) : null),
    [storedFocusRaw],
  );
  const storedDismissedId = useSyncExternalStore(
    subscribeActiveFocus,
    getDismissedFocusSnapshot,
    getDismissedFocusServerSnapshot,
  );

  // Pending optimistic overlays (preserved across background server refreshes!)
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

  const fetchSeqRef = useRef(0);
  const fetchOSRef = useRef<(force?: boolean) => Promise<void>>(async () => undefined);
  const hydratedFromServerRef = useRef(false);
  const serverBootstrapSettledRef = useRef(false);
  const lastAutoSyncAttemptMsRef = useRef<number>(0);
  const lastFetchedAtRef = useRef(0);
  const lastFetchStartedAtRef = useRef(0);
  const fetchInFlightRef = useRef(false);
  const hiddenAtMsRef = useRef(0);
  const syncingRef = useRef(false);
  const serverDataRef = useRef<OSPayload | null>(null);
  const dataRef = useRef<OSPayload | null>(null);
  const rolloverOpenTasksRef = useRef<
    (todayDate?: string) => Promise<{ ok: boolean; tasks?: Task[]; error?: string }>
  >(async () => ({ ok: false }));
  const lastMutationAtRef = useRef(0);
  const staleFetchRetryTimerRef = useRef<number | null>(null);
  const focusWriteInFlightRef = useRef(false);
  const focusWriteCountRef = useRef(0);
  const focusLocalDirtyRef = useRef(false);
  const lastServerFocusIdRef = useRef<string | null>(null);
  const unconfirmedPutConflictRef = useRef(false);
  const unconfirmedResyncIdRef = useRef<string | null>(null);
  const storedFocusRef = useRef<ActiveFocusSession | null>(null);
  const storedDismissedIdRef = useRef('');
  const rangeTouchedRef = useRef(false);
  const waterQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const journalQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const profileQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const studyQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const taskQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const habitQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const goalQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const vaultQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const reviewsQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const experimentQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const commitmentQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const decisionQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const bodyMetricQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const benchmarkQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const workoutQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const scratchpadQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const scratchpadSeqRef = useRef(0);
  const focusQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const serverFocus = useMemo(
    () => parseActiveFocus(serverData?.activeFocus ?? null),
    [serverData?.activeFocus],
  );
  const activeFocus = useMemo(() => {
    if (storedFocus) return storedFocus;
    if (serverFocus && serverFocus.id !== storedDismissedId) return serverFocus;
    return null;
  }, [serverFocus, storedDismissedId, storedFocus]);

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

  const persistFocusRef = useRef<
    (session: ActiveFocusSession | null, options?: PersistFocusOptions) => void
  >(() => undefined);
  const activeFocusRef = useRef<ActiveFocusSession | null>(null);

  const persistFocus = useCallback((
    session: ActiveFocusSession | null,
    options?: PersistFocusOptions,
  ) => {
    const safeSession = session ? sanitizeFocusSession(session) : null;
    const previousId = activeFocusRef.current?.id ?? storedFocusRef.current?.id ?? null;
    writeLocalActiveFocus(safeSession);
    lastMutationAtRef.current = Date.now();
    focusLocalDirtyRef.current = true;
    focusWriteCountRef.current += 1;
    focusWriteInFlightRef.current = true;
    const run = async () => {
      try {
        const putBody: { activeFocus: ActiveFocusSession; expectedId?: string | null } = {
          activeFocus: safeSession as ActiveFocusSession,
        };
        if (safeSession && !options?.omitExpectedId) {
          if (lastServerFocusIdRef.current === safeSession.id) {
            putBody.expectedId = safeSession.id;
          } else {
            putBody.expectedId = null;
          }
        }
        const confirmedClearId =
          previousId && lastServerFocusIdRef.current === previousId ? previousId : null;
        const res = safeSession
          ? await fetch('/api/focus', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(putBody),
            })
          : await fetch(
              confirmedClearId
                ? `/api/focus?expectedId=${encodeURIComponent(confirmedClearId)}`
                : '/api/focus',
              { method: 'DELETE' },
            );
        if (res.status === 409) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          setFocusSyncError(json.error || 'Focus session changed on another surface.');
          if (!safeSession) {
            writeDismissedFocusId(null);
            writeUnconfirmedFocusId(null);
            focusLocalDirtyRef.current = false;
            void fetchOSRef.current(true);
            return;
          }
          const ownsUnconfirmedStart = readUnconfirmedFocusId() === safeSession.id;
          if (ownsUnconfirmedStart) {
            unconfirmedPutConflictRef.current = true;
            void fetchOSRef.current(true);
            return;
          }
          focusLocalDirtyRef.current = false;
          void fetchOSRef.current(true);
          return;
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          setFocusSyncError(json.error || 'Could not sync the active focus session.');
          if (!safeSession) {
            writeDismissedFocusId(null);
            focusLocalDirtyRef.current = false;
            void fetchOSRef.current(true);
          }
          return;
        }
        lastMutationAtRef.current = Date.now();
        setFocusSyncError(null);
        focusLocalDirtyRef.current = false;
        lastServerFocusIdRef.current = safeSession ? safeSession.id : null;
        writeUnconfirmedFocusId(null);
        unconfirmedResyncIdRef.current = null;
        if (!safeSession) {
          writeDismissedFocusId(previousId);
        }
        notifyDataSynced(safeSession ? 'focus-updated' : 'focus-cleared', 'focus');
      } catch {
        setFocusSyncError('Network error syncing the active focus session.');
        if (!safeSession) {
          writeDismissedFocusId(null);
          focusLocalDirtyRef.current = false;
          void fetchOSRef.current(true);
        }
      } finally {
        focusWriteCountRef.current = Math.max(0, focusWriteCountRef.current - 1);
        focusWriteInFlightRef.current = focusWriteCountRef.current > 0;
      }
    };
    const next = focusQueueRef.current.then(run, run);
    focusQueueRef.current = next;
  }, []);

  const applyActiveFocus = useCallback(
    (session: ActiveFocusSession | null, persist: boolean) => {
      if (session) writeDismissedFocusId(null);
      if (persist) persistFocus(session);
      else writeLocalActiveFocus(session ? sanitizeFocusSession(session) : null);
      setServerData((prev) => (prev ? { ...prev, activeFocus: session } : prev));
    },
    [persistFocus],
  );

  // Compose live optimistic view on top of latest server snapshot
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

  useEffect(() => {
    serverDataRef.current = serverData;
  }, [serverData]);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    syncingRef.current = syncing;
  }, [syncing]);

  const insightTodayDate = data?.todayDate;
  const insightTimezone = data?.timezone;
  const insightMetrics = data?.allHistoryMetrics;
  const insightWhoopWorkouts = data?.whoopWorkouts;
  const insightWorkoutSessions = data?.workoutSessions;
  const insightDailyEntries = data?.dailyEntries;
  const insightStudySessions = data?.studySessions;
  const insightHydrationLogs = data?.hydration.logs;
  const insightGoalMl = data?.hydration.goalMl;
  const insightTasks = data?.tasks;
  const insightHabits = data?.habits;
  const insightHabitLogs = data?.habitLogs;
  const insightTravelFrom = data?.profile.travel_from;
  const insightTravelUntil = data?.profile.travel_until;
  const insightGoals = data?.goals;

  // 0ms client-side insights recomputation when switching 14D / 30D / 90D
  const insights = useMemo<PersonalInsights | null>(() => {
    if (
      insightTodayDate == null ||
      insightTimezone == null ||
      insightMetrics == null ||
      insightWhoopWorkouts == null ||
      insightWorkoutSessions == null ||
      insightDailyEntries == null ||
      insightStudySessions == null ||
      insightHydrationLogs == null ||
      insightGoalMl == null ||
      insightTasks == null ||
      insightHabits == null ||
      insightHabitLogs == null ||
      insightGoals == null
    ) {
      return null;
    }
    return computePersonalInsights({
      range,
      todayDate: insightTodayDate,
      timezone: insightTimezone,
      allMetrics: insightMetrics,
      whoopWorkouts: insightWhoopWorkouts,
      workoutSessions: insightWorkoutSessions,
      dailyEntries: insightDailyEntries,
      studySessions: insightStudySessions,
      hydrationLogs: insightHydrationLogs,
      goalMl: insightGoalMl,
      tasks: insightTasks,
      habits: insightHabits,
      habitLogs: insightHabitLogs,
      travelFrom: insightTravelFrom,
      travelUntil: insightTravelUntil,
      goals: insightGoals,
    });
  }, [
    range,
    insightTodayDate,
    insightTimezone,
    insightMetrics,
    insightWhoopWorkouts,
    insightWorkoutSessions,
    insightDailyEntries,
    insightStudySessions,
    insightHydrationLogs,
    insightGoalMl,
    insightTasks,
    insightHabits,
    insightHabitLogs,
    insightTravelFrom,
    insightTravelUntil,
    insightGoals,
  ]);

  const hotInsights = useMemo<HotHomeInsights | null>(() => {
    if (insightTodayDate == null || insightMetrics == null) return null;
    return computeHotHomeInsights({
      todayDate: insightTodayDate,
      allMetrics: insightMetrics,
    });
  }, [insightTodayDate, insightMetrics]);

  const fetchOS = useCallback(async (force = false) => {
    // Every call starts a fresh request so `refresh()` / `refresh(true)` still
    // supersede an in-flight load. `force` is accepted for existing callers.
    void force;
    if (isPublicRoute) return;
    lastFetchStartedAtRef.current = Date.now();
    fetchInFlightRef.current = true;
    const seq = ++fetchSeqRef.current;
    const tz = getClientTimeZone();
    const startedAt = Date.now();

    try {
      const res = await fetch(`/api/os?tz=${encodeURIComponent(tz)}`, { cache: 'no-store' });
      if (seq !== fetchSeqRef.current) return;

      if (res.status === 401) {
        setServerData(null);
        setLoading(false);
        router.push('/login');
        return;
      }
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Unable to load MalexOS data');
      }
      const payload = (await res.json()) as OSPayload;
      if (seq !== fetchSeqRef.current) return;

      if (lastMutationAtRef.current > startedAt) {
        if (staleFetchRetryTimerRef.current != null) {
          window.clearTimeout(staleFetchRetryTimerRef.current);
        }
        staleFetchRetryTimerRef.current = window.setTimeout(() => {
          staleFetchRetryTimerRef.current = null;
          void fetchOSRef.current(true);
        }, STALE_FETCH_RETRY_MS);
        return;
      }
      if (staleFetchRetryTimerRef.current != null) {
        window.clearTimeout(staleFetchRetryTimerRef.current);
        staleFetchRetryTimerRef.current = null;
      }

      lastFetchedAtRef.current = Date.now();
      const confirmedFocus = parseActiveFocus(payload.activeFocus ?? null);
      lastServerFocusIdRef.current = confirmedFocus?.id ?? payload.activeFocus?.id ?? null;
      if (unconfirmedPutConflictRef.current) {
        unconfirmedPutConflictRef.current = false;
        if (confirmedFocus) {
          focusLocalDirtyRef.current = false;
          writeUnconfirmedFocusId(null);
          unconfirmedResyncIdRef.current = null;
        } else {
          const local = storedFocusRef.current ?? readStoredActiveFocus();
          const unconfirmedId = readUnconfirmedFocusId();
          if (local && unconfirmedId && local.id === unconfirmedId) {
            unconfirmedResyncIdRef.current = local.id;
            persistFocusRef.current(local, { omitExpectedId: true });
          } else {
            focusLocalDirtyRef.current = false;
          }
        }
      } else if (confirmedFocus) {
        writeUnconfirmedFocusId(null);
        unconfirmedResyncIdRef.current = null;
      }
      if (!rangeTouchedRef.current) {
        const substantiveCount = payload.allHistoryMetrics.filter(isSubstantiveWhoopDay).length;
        setRangeState(substantiveCount >= 15 ? 30 : 14);
      }
      setServerData(payload);
      setError(null);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load MalexOS data');
    } finally {
      if (seq === fetchSeqRef.current) {
        fetchInFlightRef.current = false;
        setLoading(false);
      }
    }
  }, [isPublicRoute, router]);

  useEffect(() => {
    fetchOSRef.current = fetchOS;
  }, [fetchOS]);

  const hydrateInitialData = useCallback(
    (payload: OSPayload | null) => {
      serverBootstrapSettledRef.current = true;
      if (!payload) {
        if (!isPublicRoute && !hydratedFromServerRef.current && fetchSeqRef.current === 0) {
          void fetchOS();
        }
        return;
      }
      if (hydratedFromServerRef.current) return;
      hydratedFromServerRef.current = true;
      lastFetchedAtRef.current = Date.now();
      const hydratedFocus = parseActiveFocus(payload.activeFocus ?? null);
      lastServerFocusIdRef.current = hydratedFocus?.id ?? null;
      if (hydratedFocus) writeUnconfirmedFocusId(null);
      if (!rangeTouchedRef.current) {
        const substantiveCount = payload.allHistoryMetrics.filter(isSubstantiveWhoopDay).length;
        setRangeState(substantiveCount >= 15 ? 30 : 14);
      }
      setServerData((prev) => prev ?? payload);
      setLoading(false);
      setError(null);
      if (!payload.profile.timezone && getClientTimeZone() !== payload.timezone) {
        void fetchOS(true);
      }
    },
    [fetchOS, isPublicRoute],
  );

  const syncWhoop = useCallback(
    async (mode: 'incremental' | 'backfill' = 'incremental'): Promise<SyncResult> => {
      setSyncing(true);
      setSyncMode(mode);
      broadcastSyncNotice('whoop_sync_started');
      try {
        const res = await fetch(`/api/whoop/sync?mode=${mode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: WhoopErrorCode;
          syncedDays?: number;
          syncedWorkouts?: number;
          truncated?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          // Refresh state so persistent server error badge updates accurately
          await fetchOS(true);
          return {
            ok: false,
            code: json.code,
            truncated: json.truncated,
            error: json.error || 'WHOOP sync could not complete.',
          };
        }
        await fetchOS(true);
        lastMutationAtRef.current = Date.now();
        return {
          ok: true,
          syncedDays: json.syncedDays ?? 0,
          syncedWorkouts: json.syncedWorkouts ?? 0,
          truncated: json.truncated,
        };
      } catch (err) {
        return {
          ok: false,
          code: 'upstream_unavailable',
          error: err instanceof Error ? err.message : 'WHOOP sync could not complete.',
        };
      } finally {
        setSyncing(false);
        setSyncMode(null);
        notifyDataSynced('whoop-sync', 'whoop');
      }
    },
    [fetchOS],
  );

  // Initial load on protected routes (waits for streamed SSR bootstrap on first paint; fetches immediately on client nav)
  useEffect(() => {
    if (isPublicRoute) return;
    if (hydratedFromServerRef.current && Date.now() - lastFetchedAtRef.current < 15_000) {
      return;
    }
    if (serverBootstrapSettledRef.current) {
      void fetchOS();
      return;
    }
    const timer = window.setTimeout(() => {
      if (hydratedFromServerRef.current) return;
      void fetchOS();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [fetchOS, isPublicRoute]);

  // Persist the browser timezone so SSR first paint can match it on the next load
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const clientTz = getClientTimeZone();
    if (!isValidTimeZone(clientTz)) return;
    document.cookie = `malexos_tz=${encodeURIComponent(clientTz)}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }, [serverData?.timezone]);

  // Non-blocking background WHOOP auto-sync whenever server reports stale
  useEffect(() => {
    if (
      isPublicRoute ||
      !serverData?.whoop.connected ||
      !serverData.whoop.isStale ||
      syncing ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible' ||
      document.documentElement.dataset.malexBg === '1'
    ) {
      return;
    }
    const cooldownMs = 5 * 60_000;
    const elapsed = Date.now() - lastAutoSyncAttemptMsRef.current;
    if (elapsed < cooldownMs) {
      const retry = window.setTimeout(() => {
        if (
          document.visibilityState !== 'visible' ||
          document.documentElement.dataset.malexBg === '1' ||
          syncingRef.current ||
          Date.now() - lastAutoSyncAttemptMsRef.current < cooldownMs
        ) {
          return;
        }
        if (!tryClaimWhoopAutoSyncLease()) return;
        lastAutoSyncAttemptMsRef.current = Date.now();
        void syncWhoop('incremental');
      }, cooldownMs - elapsed);
      return () => window.clearTimeout(retry);
    }
    const timer = window.setTimeout(() => {
      if (
        document.visibilityState !== 'visible' ||
        document.documentElement.dataset.malexBg === '1' ||
        syncingRef.current
      ) {
        return;
      }
      if (Date.now() - lastAutoSyncAttemptMsRef.current < cooldownMs) return;
      if (!tryClaimWhoopAutoSyncLease()) return;
      lastAutoSyncAttemptMsRef.current = Date.now();
      void syncWhoop('incremental');
    }, 900);
    return () => window.clearTimeout(timer);
  }, [
    isPublicRoute,
    liveDayTick,
    serverData?.whoop.connected,
    serverData?.whoop.isStale,
    surfaceResumeTick,
    syncing,
    syncWhoop,
  ]);

  // Automatic local-midnight rollover so an open tab never writes to yesterday
  useEffect(() => {
    if (isPublicRoute || !serverData?.timezone) return;
    const waitMs = msUntilNextMidnight(serverData.timezone);
    const timer = window.setTimeout(() => {
      setLiveDayTick((tick) => tick + 1);
      lastAutoSyncAttemptMsRef.current = 0;
      void fetchOS(true);
      const nextToday = getClientTodayDate(
        dataRef.current?.timezone ?? serverDataRef.current?.timezone,
      );
      const tasks = dataRef.current?.tasks ?? serverDataRef.current?.tasks ?? [];
      const hasOverdueOpenTasks = tasks.some(
        (task) =>
          task.status === 'todo' &&
          task.scheduled_date != null &&
          task.scheduled_date < nextToday,
      );
      if (hasOverdueOpenTasks) {
        void rolloverOpenTasksRef.current(nextToday);
      }
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [fetchOS, isPublicRoute, liveDayTick, serverData?.timezone, serverData?.todayDate]);

  // Calm 30-minute freshness poll while the always-open tab stays visible
  useEffect(() => {
    if (isPublicRoute) return;
    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        document.documentElement.dataset.malexBg !== '1' &&
        !syncingRef.current
      ) {
        void fetchOS(true);
      }
    }, 30 * 60_000);
    return () => window.clearInterval(intervalId);
  }, [fetchOS, isPublicRoute]);

  // Refresh when returning to attention if the last fetch is older than 4s
  useEffect(() => {
    if (isPublicRoute) return;

    const resumeVisibleSurface = () => {
      const hiddenForMs =
        hiddenAtMsRef.current > 0 ? Date.now() - hiddenAtMsRef.current : 0;
      hiddenAtMsRef.current = 0;
      if (hiddenForMs > WHOOP_COOLDOWN_RESET_MS) {
        lastAutoSyncAttemptMsRef.current = 0;
      }
      const nowToday = getClientTodayDate(serverData?.timezone);
      const dayChanged = Boolean(serverData && serverData.todayDate !== nowToday);
      if (dayChanged) {
        setLiveDayTick((tick) => tick + 1);
        lastAutoSyncAttemptMsRef.current = 0;
      }
      const recentlyFetchedOrInFlight =
        Date.now() - Math.max(lastFetchedAtRef.current, lastFetchStartedAtRef.current) <
        DATA_FRESHNESS_MS;
      if (dayChanged || !recentlyFetchedOrInFlight) {
        void fetchOS(true);
      }
      if (serverDataRef.current?.whoop?.isStale) {
        setSurfaceResumeTick((tick) => tick + 1);
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtMsRef.current = Date.now();
        return;
      }
      if (document.visibilityState !== 'visible') return;
      if (isDesktopBackgrounded()) return;
      resumeVisibleSurface();
    };

    const onWindowFocus = () => {
      if (document.visibilityState !== 'visible') return;
      if (isDesktopBackgrounded()) return;
      resumeVisibleSurface();
    };

    const onPageShow = () => {
      if (document.visibilityState !== 'visible') return;
      if (isDesktopBackgrounded()) return;
      resumeVisibleSurface();
    };

    const onDesktopVisibility = (event: Event) => {
      const detail = (
        event as CustomEvent<
          { name?: string; payload?: { hidden?: boolean; hibernating?: boolean } } | undefined
        >
      ).detail;
      if (detail?.name !== 'visibility') return;
      if (detail.payload?.hidden) {
        hiddenAtMsRef.current = Date.now();
        if (detail.payload.hibernating) {
          void flushDurableMutations();
        }
        return;
      }
      resumeVisibleSurface();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('malex-desktop', onDesktopVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('malex-desktop', onDesktopVisibility);
    };
  }, [fetchOS, isPublicRoute, serverData]);

  // Native Menu Bar / Spotlight / OCR events refresh the live WKWebView window
  useEffect(() => {
    if (isPublicRoute) return;
    let debounceTimer: number | undefined;

    const refreshLive = () => {
      void fetchOSRef.current(true);
    };

    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ name?: string } | undefined>).detail;
      const name = detail?.name;
      if (name !== 'status' && name !== 'actionCompleted' && name !== 'ocrSaved') return;

      const isQuickAction = name === 'actionCompleted' || name === 'ocrSaved';
      if (isQuickAction) {
        if (debounceTimer != null) {
          window.clearTimeout(debounceTimer);
          debounceTimer = undefined;
        }
        refreshLive();
        return;
      }

      if (debounceTimer != null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        if (
          document.visibilityState === 'visible' &&
          document.documentElement.dataset.malexBg !== '1'
        ) {
          const fetchStartedAgo = Date.now() - lastFetchStartedAtRef.current;
          const fetchedAgo = Date.now() - lastFetchedAtRef.current;
          if (
            fetchStartedAgo < STATUS_FETCH_COALESCE_MS &&
            (fetchInFlightRef.current || fetchedAgo < STATUS_FETCH_COALESCE_MS)
          ) {
            return;
          }
          refreshLive();
        }
      }, 300);
    };

    window.addEventListener('malex-desktop', handler);
    return () => {
      window.removeEventListener('malex-desktop', handler);
      if (debounceTimer != null) window.clearTimeout(debounceTimer);
    };
  }, [isPublicRoute]);

  // Server-authoritative focus reconciliation after every successful payload
  useEffect(() => {
    if (isPublicRoute || !serverData) return;
    const unconfirmedLocalId = readUnconfirmedFocusId();
    const reconciled = reconcileActiveFocus({
      local: storedFocus,
      server: serverFocus,
      lastServerId: lastServerFocusIdRef.current,
      dismissedId: storedDismissedId || null,
      hasLocalWriteInFlight: focusWriteInFlightRef.current,
      hasLocalUnsavedChanges: focusLocalDirtyRef.current,
      unconfirmedLocalId,
    });
    const nextLocal = reconciled ? sanitizeFocusSession(reconciled) : null;
    if (!sameFocusSession(nextLocal, storedFocus)) {
      writeLocalActiveFocus(nextLocal);
    }
    if (
      serverFocus === null &&
      nextLocal &&
      unconfirmedLocalId &&
      nextLocal.id === unconfirmedLocalId &&
      !focusWriteInFlightRef.current &&
      unconfirmedResyncIdRef.current !== nextLocal.id
    ) {
      unconfirmedResyncIdRef.current = nextLocal.id;
      persistFocus(nextLocal);
    }
  }, [isPublicRoute, persistFocus, serverData, serverFocus, storedDismissedId, storedFocus]);

  useEffect(() => {
    persistFocusRef.current = persistFocus;
  }, [persistFocus]);

  useEffect(() => {
    activeFocusRef.current = activeFocus;
  }, [activeFocus]);

  useEffect(() => {
    storedFocusRef.current = storedFocus;
    storedDismissedIdRef.current = storedDismissedId;
  }, [storedDismissedId, storedFocus]);

  useEffect(() => {
    if (isPublicRoute) return;
    refreshQueuedMutationCount(setQueuedMutationCount);

    const replayQueued = () => {
      void flushDurableMutations(() => {
        refreshQueuedMutationCount(setQueuedMutationCount);
        void fetchOSRef.current(true);
        lastMutationAtRef.current = Date.now();
        notifyDataSynced('durable-replay');
      }).then(() => {
        refreshQueuedMutationCount(setQueuedMutationCount);
      });
    };

    replayQueued();
    const onOnline = () => {
      replayQueued();
    };
    window.addEventListener('online', onOnline);

    const unsubscribeSync = subscribeSyncNotices((type) => {
      if (type === 'whoop_sync_started') {
        lastAutoSyncAttemptMsRef.current = Date.now();
        return;
      }
      if (type === 'data_updated' || type === 'whoop_sync_done') {
        void fetchOSRef.current(true);
      }
    });

    const cleanupLifecycle = installLifecycleFlush(() => {
      if (focusLocalDirtyRef.current) {
        persistFocusRef.current(activeFocusRef.current);
      }
      void flushDurableMutations();
    });

    return () => {
      window.removeEventListener('online', onOnline);
      unsubscribeSync();
      cleanupLifecycle();
      if (staleFetchRetryTimerRef.current != null) {
        window.clearTimeout(staleFetchRetryTimerRef.current);
        staleFetchRetryTimerRef.current = null;
      }
    };
  }, [isPublicRoute]);

  const setRange = useCallback((nextRange: OSRange) => {
    rangeTouchedRef.current = true;
    setRangeState(nextRange);
  }, []);

  const enqueueJournalDay = useCallback(
    <T,>(dayDate: string, task: () => Promise<T>): Promise<T> => {
      const prev = journalQueuesRef.current.get(dayDate) ?? Promise.resolve();
      const next = prev.then(task, task);
      journalQueuesRef.current.set(
        dayDate,
        next.catch(() => undefined),
      );
      return next;
    },
    [],
  );

  const disconnectWhoop = useCallback(async () => {
    try {
      const res = await fetch('/api/whoop/disconnect', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Could not disconnect WHOOP.' };
      }
      setServerData((prev) =>
        prev
          ? {
              ...prev,
              whoop: {
                connected: false,
                lastSyncedAt: null,
                lastSyncAttemptAt: null,
                lastWebhookAt: null,
                whoopUserId: null,
                isStale: false,
                lastSyncError: null,
                lastSyncErrorCode: null,
              },
            }
          : prev,
      );
      lastMutationAtRef.current = Date.now();
      notifyDataSynced('whoop-disconnect');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not disconnect WHOOP.' };
    }
  }, []);

  // Serialized, 0ms-optimistic water add with client UUID
  const logWater = useCallback(
    async (
      amountMl: number,
      dayDate?: string,
      drinkType: 'water' | 'electrolytes' | 'protein' | 'tea' = 'water',
    ) => {
      const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
      const clientId = createClientId();
      const optimisticLog: HydrationLog = {
        id: clientId,
        user_id: data?.user?.id || '',
        day_date: targetDay,
        amount_ml: amountMl,
        drink_type: drinkType,
        logged_at: new Date().toISOString(),
      };

      setPendingWaterAdds((prev) => [optimisticLog, ...prev]);
      const waterBody = {
        id: clientId,
        amount_ml: amountMl,
        drink_type: drinkType,
        day_date: targetDay,
      };
      enqueueDurableMutation({
        id: clientId,
        kind: 'hydration_log',
        endpoint: '/api/hydration',
        method: 'POST',
        body: waterBody,
      });
      refreshQueuedMutationCount(setQueuedMutationCount);

      const run = async () => {
        try {
          const res = await fetch('/api/hydration', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(waterBody),
          });
          if (res.status === 401) {
            router.push('/login');
            settleDurableMutation(clientId, res.status, setQueuedMutationCount);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            log?: HydrationLog;
            error?: string;
          };
          if (!res.ok || !json.log) {
            settleDurableMutation(clientId, res.status, setQueuedMutationCount);
            if (shouldClearDurableMutation(res.status) || (res.ok && !json.log)) {
              setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
            }
            return { ok: false, error: json.error || 'Could not log water.' };
          }
          const savedLog = json.log;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  hydration: {
                    ...prev.hydration,
                    logs: [
                      savedLog,
                      ...prev.hydration.logs.filter((l) => l.id !== savedLog.id),
                    ],
                  },
                }
              : prev,
          );
          setPendingWaterAdds((prev) => prev.filter((l) => l.id !== clientId));
          settleDurableMutation(clientId, res.status, setQueuedMutationCount);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('water-add');
          return { ok: true, log: savedLog };
        } catch {
          settleDurableMutation(clientId, null, setQueuedMutationCount);
          return { ok: false, error: 'Network error logging water.' };
        }
      };

      const prevQueue = waterQueuesRef.current.get(targetDay) ?? Promise.resolve();
      const nextPromise = prevQueue.then(run, run);
      waterQueuesRef.current.set(targetDay, nextPromise);
      return nextPromise;
    },
    [data, router, serverData?.timezone],
  );

  // Ordered, 0ms-optimistic undo of the latest water log on that day
  const undoWater = useCallback(
    async (dayDate?: string) => {
      const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
      const dayLogs = (data?.hydration.logs ?? []).filter((l) => l.day_date === targetDay);
      const targetLog = dayLogs[0];
      if (!targetLog) return { ok: false };

      setPendingWaterDeletes((prev) => {
        const next = new Set(prev);
        next.add(targetLog.id);
        return next;
      });

      const run = async () => {
        try {
          const res = await fetch(
            `/api/hydration?id=${encodeURIComponent(targetLog.id)}`,
            { method: 'DELETE' },
          );
          if (!res.ok) {
            setPendingWaterDeletes((prev) => {
              const next = new Set(prev);
              next.delete(targetLog.id);
              return next;
            });
            return { ok: false, error: 'Could not undo water entry.' };
          }
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  hydration: {
                    ...prev.hydration,
                    logs: prev.hydration.logs.filter((l) => l.id !== targetLog.id),
                  },
                }
              : prev,
          );
          setPendingWaterAdds((prev) => prev.filter((l) => l.id !== targetLog.id));
          setPendingWaterDeletes((prev) => {
            const next = new Set(prev);
            next.delete(targetLog.id);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('water-undo');
          return { ok: true, removed: targetLog };
        } catch {
          setPendingWaterDeletes((prev) => {
            const next = new Set(prev);
            next.delete(targetLog.id);
            return next;
          });
          return { ok: false, error: 'Network error undoing water.' };
        }
      };

      const prevQueue = waterQueuesRef.current.get(targetDay) ?? Promise.resolve();
      const nextPromise = prevQueue.then(run, run);
      waterQueuesRef.current.set(targetDay, nextPromise);
      return nextPromise;
    },
    [data, serverData?.timezone],
  );

  const applyEntryUpdate = useCallback((entry: DailyEntry) => {
    lastMutationAtRef.current = Date.now();
    setServerData((prev) => {
      if (!prev) return prev;
      const filtered = prev.dailyEntries.filter((e) => e.day_date !== entry.day_date);
      const nextEntries = [entry, ...filtered].sort((a, b) =>
        a.day_date < b.day_date ? 1 : -1,
      );
      return { ...prev, dailyEntries: nextEntries };
    });
    notifyDataSynced('entry-update');
  }, []);

  // 0ms-optimistic quick bullet capture with client UUID
  const appendQuickBullet = useCallback(
    async (dayDate: string, text: string) => {
      const cleaned = text.replace(/^\s*[-•*]\s+/, '').trim();
      if (!cleaned) return { ok: false, error: 'Enter a note before saving.' };

      const bulletId = createClientId();
      const optimisticBullet: QuickNoteItem = {
        id: bulletId,
        text: cleaned,
        created_at: new Date().toISOString(),
        pending: true,
      };
      setPendingBullets((prev) => [...prev, { dayDate, bullet: optimisticBullet }]);
      const bulletBody = {
        action: 'append_bullet',
        day_date: dayDate,
        text: cleaned,
        bullet_id: bulletId,
      };
      enqueueDurableMutation({
        id: bulletId,
        kind: 'quick_bullet',
        endpoint: '/api/journal',
        method: 'POST',
        body: bulletBody,
      });
      refreshQueuedMutationCount(setQueuedMutationCount);

      return enqueueJournalDay(dayDate, async () => {
        try {
          const res = await fetch('/api/journal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bulletBody),
          });
          const json = (await res.json().catch(() => ({}))) as {
            entry?: DailyEntry;
            error?: string;
          };
          if (!res.ok || !json.entry) {
            settleDurableMutation(bulletId, res.status, setQueuedMutationCount);
            if (shouldClearDurableMutation(res.status) || (res.ok && !json.entry)) {
              setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
            }
            return { ok: false, error: json.error || 'Could not save quick note.' };
          }
          applyEntryUpdate(json.entry);
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
          settleDurableMutation(bulletId, res.status, setQueuedMutationCount);
          return { ok: true, entry: json.entry, bullet: { id: bulletId, text: cleaned, created_at: optimisticBullet.created_at } };
        } catch {
          settleDurableMutation(bulletId, null, setQueuedMutationCount);
          return { ok: false, error: 'Network error saving quick note.' };
        }
      });
    },
    [applyEntryUpdate, enqueueJournalDay],
  );

  // 0ms-optimistic quick bullet delete (routed through shared per-day queue)
  const deleteQuickBullet = useCallback(
    async (dayDate: string, bulletId: string) => {
      const existingEntry = data?.dailyEntries.find((e) => e.day_date === dayDate);
      const removed = existingEntry?.quick_notes.find((b) => b.id === bulletId);

      setPendingBulletDeletes((prev) => {
        const next = new Set(prev);
        next.add(bulletId);
        return next;
      });

      return enqueueJournalDay(dayDate, async () => {
        try {
          const res = await fetch('/api/journal', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'delete_bullet',
              day_date: dayDate,
              bullet_id: bulletId,
            }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            entry?: DailyEntry;
            error?: string;
          };
          if (!res.ok || !json.entry) {
            setPendingBulletDeletes((prev) => {
              const next = new Set(prev);
              next.delete(bulletId);
              return next;
            });
            return { ok: false, error: json.error || 'Could not delete quick note.' };
          }
          applyEntryUpdate(json.entry);
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== bulletId));
          setPendingBulletDeletes((prev) => {
            const next = new Set(prev);
            next.delete(bulletId);
            return next;
          });
          return { ok: true, entry: json.entry, removed };
        } catch {
          setPendingBulletDeletes((prev) => {
            const next = new Set(prev);
            next.delete(bulletId);
            return next;
          });
          return { ok: false, error: 'Network error deleting quick note.' };
        }
      });
    },
    [applyEntryUpdate, data?.dailyEntries, enqueueJournalDay],
  );

  // 0ms-optimistic quick bullet restore (for Undo right after deleting on Home)
  const restoreQuickBullet = useCallback(
    async (dayDate: string, bullet: QuickNoteItem) => {
      const cleanBullet: QuickNoteItem = {
        id: bullet.id,
        text: bullet.text,
        created_at: bullet.created_at,
      };
      setPendingBulletDeletes((prev) => {
        const next = new Set(prev);
        next.delete(cleanBullet.id);
        return next;
      });
      setPendingBullets((prev) => [...prev, { dayDate, bullet: { ...cleanBullet, pending: true } }]);

      return enqueueJournalDay(dayDate, async () => {
        try {
          const res = await fetch('/api/journal', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'restore_bullet',
              day_date: dayDate,
              bullet: cleanBullet,
            }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            entry?: DailyEntry;
            error?: string;
          };
          if (!res.ok || !json.entry) {
            setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== cleanBullet.id));
            return { ok: false, error: json.error || 'Could not restore quick note.' };
          }
          applyEntryUpdate(json.entry);
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== cleanBullet.id));
          return { ok: true, entry: json.entry };
        } catch {
          setPendingBullets((prev) => prev.filter((p) => p.bullet.id !== cleanBullet.id));
          return { ok: false, error: 'Network error restoring quick note.' };
        }
      });
    },
    [applyEntryUpdate, enqueueJournalDay],
  );

  // 0ms-optimistic study logging, serialized so overlapping writes stay ordered
  const logStudySession = useCallback(
    async (input: StudySessionInput) => {
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimisticSession: StudySession = {
        id: clientId,
        user_id: data?.user?.id || '',
        day_date: input.day_date,
        subject: input.subject.trim(),
        topic: input.topic?.trim() || null,
        duration_min: input.duration_min,
        started_at: input.started_at || nowIso,
        time_of_day: input.time_of_day ?? null,
        focus_rating: input.focus_rating ?? null,
        notes: input.notes?.trim() || null,
        created_at: nowIso,
        kind: input.kind ?? 'study',
        task_id: input.task_id ?? null,
        mode: input.mode ?? null,
        planned_min: input.planned_min ?? null,
        goal_id: input.goal_id ?? null,
      };

      setPendingStudyAdds((prev) => [optimisticSession, ...prev]);
      const studyBody = {
        id: clientId,
        ...input,
        planned_min:
          input.planned_min === undefined
            ? undefined
            : sanitizePlannedMin(input.planned_min),
        task_id:
          input.task_id == null
            ? input.task_id
            : isUuid(input.task_id)
              ? input.task_id
              : null,
        goal_id:
          input.goal_id == null
            ? input.goal_id
            : isUuid(input.goal_id)
              ? input.goal_id
              : null,
      };
      enqueueDurableMutation({
        id: clientId,
        kind: 'study_log',
        endpoint: '/api/study',
        method: 'POST',
        body: studyBody as Record<string, unknown>,
      });
      refreshQueuedMutationCount(setQueuedMutationCount);

      const run = async () => {
        try {
          const res = await fetch('/api/study', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(studyBody),
          });
          const json = (await res.json().catch(() => ({}))) as {
            session?: StudySession;
            error?: string;
          };
          if (!res.ok || !json.session) {
            settleDurableMutation(clientId, res.status, setQueuedMutationCount);
            if (shouldClearDurableMutation(res.status) || (res.ok && !json.session)) {
              setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
            }
            return { ok: false, error: json.error || 'Could not save study block.' };
          }
          const saved = json.session;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  studySessions: [
                    saved,
                    ...prev.studySessions.filter((s) => s.id !== saved.id),
                  ],
                }
              : prev,
          );
          setPendingStudyAdds((prev) => prev.filter((s) => s.id !== clientId));
          settleDurableMutation(clientId, res.status, setQueuedMutationCount);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('study-log');
          return { ok: true, session: saved };
        } catch {
          settleDurableMutation(clientId, null, setQueuedMutationCount);
          return { ok: false, error: 'Network error saving study block.' };
        }
      };

      const next = studyQueueRef.current.then(run, run);
      studyQueueRef.current = next;
      return next;
    },
    [data],
  );

  const deleteStudySession = useCallback(async (id: string) => {
    setPendingStudyDeletes((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    const run = async () => {
      try {
        const res = await fetch(`/api/study?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) {
          setPendingStudyDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Could not delete study session.' };
        }
        setServerData((prev) =>
          prev
            ? {
                ...prev,
                studySessions: prev.studySessions.filter((s) => s.id !== id),
              }
            : prev,
        );
        setPendingStudyAdds((prev) => prev.filter((s) => s.id !== id));
        setPendingStudyDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        lastMutationAtRef.current = Date.now();
        notifyDataSynced('study-delete');
        return { ok: true };
      } catch {
        setPendingStudyDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        return { ok: false, error: 'Network error deleting study session.' };
      }
    };

    const next = studyQueueRef.current.then(run, run);
    studyQueueRef.current = next;
    return next;
  }, []);

  // Serialized profile updates so older writes never overwrite newer values
  const updateProfile = useCallback(async (patch: ProfileUpdateInput) => {
    const run = async () => {
      try {
        const res = await fetch('/api/profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const json = (await res.json().catch(() => ({}))) as {
          profile?: Profile;
          error?: string;
        };
        if (!res.ok || !json.profile) {
          return { ok: false, error: json.error || 'Could not save profile settings.' };
        }
        const savedProfile = json.profile;
        setServerData((prev) => {
          if (!prev) return prev;
          const nextTz = savedProfile.timezone || prev.timezone;
          const nextToday = getClientTodayDate(nextTz);
          return {
            ...prev,
            timezone: nextTz,
            todayDate: nextToday,
            currentVitals: resolveCurrentVitals(prev.allHistoryMetrics, nextToday),
            profile: savedProfile,
          };
        });
        lastMutationAtRef.current = Date.now();
        notifyDataSynced('profile-update');
        return { ok: true, profile: savedProfile };
      } catch {
        return { ok: false, error: 'Network error saving profile settings.' };
      }
    };

    const next = profileQueueRef.current.then(run, run);
    profileQueueRef.current = next;
    return next;
  }, []);

  const createTask = useCallback(
    async (input: CreateTaskInput) => {
      const title = input.title.trim();
      if (!title) return { ok: false, error: 'Enter a task title.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const slot = input.priority_slot ?? null;
      const optimistic: Task = {
        id: clientId,
        user_id: data?.user?.id || '',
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
        tags: [],
        sort_order: 0,
        estimate_min: input.estimate_min ?? null,
        recur_rule: null,
        recur_weekday: null,
        recur_parent_id: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      upsertPendingTasks([optimistic]);
      const taskBody = { id: clientId, ...input, title };
      enqueueDurableMutation({
        id: clientId,
        kind: 'task_create',
        endpoint: '/api/tasks',
        method: 'POST',
        body: taskBody as Record<string, unknown>,
      });
      refreshQueuedMutationCount(setQueuedMutationCount);

      return enqueueKeyed(taskQueuesRef.current, clientId, async () => {
        try {
          const res = await fetch('/api/tasks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(taskBody),
          });
          if (res.status === 401) {
            router.push('/login');
            settleDurableMutation(clientId, res.status, setQueuedMutationCount);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            task?: Task;
            tasks?: Task[];
            error?: string;
          };
          if (!res.ok || !json.task) {
            settleDurableMutation(clientId, res.status, setQueuedMutationCount);
            if (shouldClearDurableMutation(res.status) || (res.ok && !json.task)) {
              clearPendingTasks([clientId]);
            }
            return { ok: false, error: json.error || 'Could not create task.' };
          }
          const saved = json.task;
          const savedRows = json.tasks && json.tasks.length > 0 ? json.tasks : [saved];
          setServerData((prev) =>
            prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, savedRows) } : prev,
          );
          clearPendingTasks([clientId, ...savedRows.map((row) => row.id)]);
          settleDurableMutation(clientId, res.status, setQueuedMutationCount);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('task-create');
          return { ok: true, task: saved };
        } catch {
          settleDurableMutation(clientId, null, setQueuedMutationCount);
          return { ok: false, error: 'Network error creating task.' };
        }
      });
    },
    [clearPendingTasks, data?.user?.id, router, upsertPendingTasks],
  );

  const toggleTaskComplete = useCallback(
    async (taskId: string, done: boolean, completedDayDate?: string) => {
      const current = data?.tasks.find((task) => task.id === taskId);
      if (!current) return { ok: false, error: 'Task not found.' };
      const dayDate = completedDayDate || getClientTodayDate(serverData?.timezone);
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
      upsertPendingTasks([optimistic]);

      return enqueueKeyed(taskQueuesRef.current, taskId, async () => {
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
            router.push('/login');
            clearPendingTasks([taskId]);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            task?: Task;
            spawnedTask?: Task | null;
            removedSpawnId?: string | null;
            error?: string;
          };
          if (!res.ok || !json.task) {
            clearPendingTasks([taskId]);
            return { ok: false, error: json.error || 'Could not update task.' };
          }
          const saved = json.task;
          setServerData((prev) => {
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
          clearPendingTasks(json.removedSpawnId ? [taskId, json.removedSpawnId] : [taskId]);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('task');
          return { ok: true, task: saved };
        } catch {
          clearPendingTasks([taskId]);
          return { ok: false, error: 'Network error updating task.' };
        }
      });
    },
    [clearPendingTasks, data?.tasks, router, serverData?.timezone, upsertPendingTasks],
  );

  const setTaskPriority = useCallback(
    async (taskId: string, slot: 1 | 2 | 3 | null, scheduledDate: string | null) => {
      const current = data?.tasks.find((task) => task.id === taskId);
      if (!current) return { ok: false, error: 'Task not found.' };
      const nowIso = new Date().toISOString();
      const displaced =
        slot == null
          ? []
          : (data?.tasks ?? []).filter(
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
      upsertPendingTasks([optimistic, ...displacedOptimistic]);
      const touchedIds = [taskId, ...displaced.map((task) => task.id)];

      return enqueueKeyed(taskQueuesRef.current, 'priority', async () => {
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
            router.push('/login');
            clearPendingTasks(touchedIds);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            task?: Task;
            tasks?: Task[];
            error?: string;
          };
          if (!res.ok || (!json.task && !json.tasks)) {
            clearPendingTasks(touchedIds);
            return { ok: false, error: json.error || 'Could not update task priority.' };
          }
          const savedRows =
            json.tasks && json.tasks.length > 0
              ? json.tasks
              : json.task
                ? [json.task, ...displacedOptimistic]
                : [];
          setServerData((prev) =>
            prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, savedRows) } : prev,
          );
          clearPendingTasks([...touchedIds, ...savedRows.map((row) => row.id)]);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('task');
          return { ok: true, task: json.task ?? savedRows[0] };
        } catch {
          clearPendingTasks(touchedIds);
          return { ok: false, error: 'Network error updating task priority.' };
        }
      });
    },
    [clearPendingTasks, data?.tasks, router, upsertPendingTasks],
  );

  const updateTask = useCallback(
    async (taskId: string, patch: UpdateTaskPatch) => {
      const current = data?.tasks.find((task) => task.id === taskId);
      if (!current) return { ok: false, error: 'Task not found.' };
      const nowIso = new Date().toISOString();
      const optimistic: Task = {
        ...current,
        ...patch,
        title: patch.title != null ? patch.title.trim() : current.title,
        notes: patch.notes !== undefined ? patch.notes : current.notes,
        updated_at: nowIso,
      };
      upsertPendingTasks([optimistic]);

      return enqueueKeyed(taskQueuesRef.current, taskId, async () => {
        try {
          const res = await fetch('/api/tasks', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update', id: taskId, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
            clearPendingTasks([taskId]);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { task?: Task; error?: string };
          if (!res.ok || !json.task) {
            clearPendingTasks([taskId]);
            return { ok: false, error: json.error || 'Could not update task.' };
          }
          const saved = json.task;
          setServerData((prev) =>
            prev
              ? { ...prev, tasks: prev.tasks.map((task) => (task.id === saved.id ? saved : task)) }
              : prev,
          );
          clearPendingTasks([taskId]);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('task');
          return { ok: true, task: saved };
        } catch {
          clearPendingTasks([taskId]);
          return { ok: false, error: 'Network error updating task.' };
        }
      });
    },
    [clearPendingTasks, data?.tasks, router, upsertPendingTasks],
  );

  const deleteTask = useCallback(
    async (taskId: string) => {
      setPendingTaskDeletes((prev) => {
        const next = new Set(prev);
        next.add(taskId);
        return next;
      });

      return enqueueKeyed(taskQueuesRef.current, taskId, async () => {
        try {
          const res = await fetch(`/api/tasks?id=${encodeURIComponent(taskId)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingTaskDeletes((prev) => {
              const next = new Set(prev);
              next.delete(taskId);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            setPendingTaskDeletes((prev) => {
              const next = new Set(prev);
              next.delete(taskId);
              return next;
            });
            return { ok: false, error: 'Could not delete task.' };
          }
          setServerData((prev) =>
            prev ? { ...prev, tasks: prev.tasks.filter((task) => task.id !== taskId) } : prev,
          );
          clearPendingTasks([taskId]);
          setPendingTaskDeletes((prev) => {
            const next = new Set(prev);
            next.delete(taskId);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingTaskDeletes((prev) => {
            const next = new Set(prev);
            next.delete(taskId);
            return next;
          });
          return { ok: false, error: 'Network error deleting task.' };
        }
      });
    },
    [clearPendingTasks, router],
  );

  const rolloverOpenTasks = useCallback(
    async (todayDate?: string) => {
      const targetDay = todayDate || getClientTodayDate(serverData?.timezone);
      return enqueueKeyed(taskQueuesRef.current, 'rollover', async () => {
        try {
          const res = await fetch('/api/tasks', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'rollover', today: targetDay }),
          });
          if (res.status === 401) {
            router.push('/login');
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
          setServerData((prev) =>
            prev ? { ...prev, tasks: mergeTaskRows(prev.tasks, saved) } : prev,
          );
          clearPendingTasks(saved.map((task) => task.id));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('task');
          return { ok: true, tasks: saved };
        } catch {
          return { ok: false, error: 'Network error rolling over tasks.' };
        }
      });
    },
    [clearPendingTasks, router, serverData?.timezone],
  );

  useEffect(() => {
    rolloverOpenTasksRef.current = rolloverOpenTasks;
  }, [rolloverOpenTasks]);

  const createHabit = useCallback(
    async (input: CreateHabitInput) => {
      const name = input.name.trim();
      if (!name) return { ok: false, error: 'Enter a habit name.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const cadence = input.cadence ?? 'daily';
      const optimistic: Habit = {
        id: clientId,
        user_id: data?.user?.id || '',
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
      setPendingHabitUpserts((prev) => [...prev.filter((habit) => habit.id !== clientId), optimistic]);

      return enqueueKeyed(habitQueuesRef.current, `habit:${clientId}`, async () => {
        try {
          const res = await fetch('/api/habits', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: clientId, ...input, name }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== clientId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { habit?: Habit; error?: string };
          if (!res.ok || !json.habit) {
            setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== clientId));
            return { ok: false, error: json.error || 'Could not create habit.' };
          }
          const saved = json.habit;
          setServerData((prev) =>
            prev
              ? { ...prev, habits: [...prev.habits.filter((habit) => habit.id !== saved.id), saved] }
              : prev,
          );
          setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== clientId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('habit');
          return { ok: true, habit: saved };
        } catch {
          setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== clientId));
          return { ok: false, error: 'Network error creating habit.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const archiveHabit = useCallback(
    async (habitId: string, archived = true) => {
      const current = data?.habits.find((habit) => habit.id === habitId);
      if (!current) return { ok: false, error: 'Habit not found.' };
      const optimistic: Habit = {
        ...current,
        archived,
        updated_at: new Date().toISOString(),
      };
      setPendingHabitUpserts((prev) => [...prev.filter((habit) => habit.id !== habitId), optimistic]);

      return enqueueKeyed(habitQueuesRef.current, `habit:${habitId}`, async () => {
        try {
          const res = await fetch('/api/habits', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: habitId, archived }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { habit?: Habit; error?: string };
          if (!res.ok || !json.habit) {
            setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
            return { ok: false, error: json.error || 'Could not archive habit.' };
          }
          const saved = json.habit;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  habits: prev.habits.map((habit) => (habit.id === saved.id ? saved : habit)),
                }
              : prev,
          );
          setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('habit');
          return { ok: true, habit: saved };
        } catch {
          setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
          return { ok: false, error: 'Network error archiving habit.' };
        }
      });
    },
    [data?.habits, router],
  );

  const updateHabit = useCallback(
    async (habitId: string, patch: UpdateHabitPatch) => {
      const current = data?.habits.find((habit) => habit.id === habitId);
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
      setPendingHabitUpserts((prev) => [...prev.filter((habit) => habit.id !== habitId), optimistic]);

      return enqueueKeyed(habitQueuesRef.current, `habit:${habitId}`, async () => {
        try {
          const res = await fetch('/api/habits', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: habitId, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { habit?: Habit; error?: string };
          if (!res.ok || !json.habit) {
            setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
            return {
              ok: false,
              conflict: res.status === 409,
              error: json.error || 'Could not update habit.',
            };
          }
          const saved = json.habit;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  habits: prev.habits.map((habit) => (habit.id === saved.id ? saved : habit)),
                }
              : prev,
          );
          setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('habit');
          return { ok: true, habit: saved };
        } catch {
          setPendingHabitUpserts((prev) => prev.filter((habit) => habit.id !== habitId));
          return { ok: false, error: 'Network error updating habit.' };
        }
      });
    },
    [data?.habits, router],
  );

  const toggleHabit = useCallback(
    async (habitId: string, dayDate?: string, nextCompleted?: boolean) => {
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
      setPendingHabitLogUpserts((prev) => [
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
      refreshQueuedMutationCount(setQueuedMutationCount);

      return enqueueKeyed(habitQueuesRef.current, `habit:${habitId}`, async () => {
        try {
          const res = await fetch('/api/habits/logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(habitBody),
          });
          if (res.status === 401) {
            router.push('/login');
            settleDurableMutation(mutationId, res.status, setQueuedMutationCount);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { log?: HabitLog; error?: string };
          if (!res.ok || !json.log) {
            settleDurableMutation(mutationId, res.status, setQueuedMutationCount);
            if (shouldClearDurableMutation(res.status) || (res.ok && !json.log)) {
              setPendingHabitLogUpserts((prev) => prev.filter((log) => habitLogKey(log) !== key));
            }
            return { ok: false, error: json.error || 'Could not update habit.' };
          }
          const saved = json.log;
          setServerData((prev) =>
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
          setPendingHabitLogUpserts((prev) => prev.filter((log) => habitLogKey(log) !== key));
          settleDurableMutation(mutationId, res.status, setQueuedMutationCount);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('habit-toggle');
          return { ok: true, log: saved };
        } catch {
          settleDurableMutation(mutationId, null, setQueuedMutationCount);
          return { ok: false, error: 'Network error updating habit.' };
        }
      });
    },
    [data?.habitLogs, data?.user?.id, router, serverData?.timezone],
  );

  const createGoal = useCallback(
    async (input: CreateGoalInput) => {
      const title = input.title.trim();
      if (!title) return { ok: false, error: 'Enter a goal title.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimistic: Goal = {
        id: clientId,
        user_id: data?.user?.id || '',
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
      setPendingGoalUpserts((prev) => [...prev.filter((goal) => goal.id !== clientId), optimistic]);

      return enqueueKeyed(goalQueuesRef.current, `goal:${clientId}`, async () => {
        try {
          const res = await fetch('/api/goals', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: clientId, ...input, title }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { goal?: Goal; error?: string };
          if (!res.ok || !json.goal) {
            setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
            return { ok: false, error: json.error || 'Could not create goal.' };
          }
          const saved = json.goal;
          setServerData((prev) =>
            prev
              ? { ...prev, goals: [saved, ...prev.goals.filter((goal) => goal.id !== saved.id)] }
              : prev,
          );
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('goal');
          return { ok: true, goal: saved };
        } catch {
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== clientId));
          return { ok: false, error: 'Network error creating goal.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const incrementGoal = useCallback(
    async (goalId: string, delta: number) => {
      const current = data?.goals.find((goal) => goal.id === goalId);
      if (!current) return { ok: false, error: 'Goal not found.' };
      const nextValue = Math.max(0, Number(current.current_value) + delta);
      const optimistic: Goal = {
        ...current,
        current_value: nextValue,
        updated_at: new Date().toISOString(),
      };
      setPendingGoalUpserts((prev) => [...prev.filter((goal) => goal.id !== goalId), optimistic]);

      return enqueueKeyed(goalQueuesRef.current, `goal:${goalId}`, async () => {
        try {
          const res = await fetch('/api/goals', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'increment_goal', id: goalId, delta }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { goal?: Goal; error?: string };
          if (!res.ok || !json.goal) {
            setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
            return { ok: false, error: json.error || 'Could not update goal.' };
          }
          const saved = json.goal;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  goals: prev.goals.map((goal) => (goal.id === saved.id ? saved : goal)),
                }
              : prev,
          );
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('goal');
          return { ok: true, goal: saved };
        } catch {
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          return { ok: false, error: 'Network error updating goal.' };
        }
      });
    },
    [data?.goals, router],
  );

  const updateGoal = useCallback(
    async (goalId: string, patch: UpdateGoalPatch) => {
      const current = data?.goals.find((goal) => goal.id === goalId);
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
      setPendingGoalUpserts((prev) => [...prev.filter((goal) => goal.id !== goalId), optimistic]);

      return enqueueKeyed(goalQueuesRef.current, `goal:${goalId}`, async () => {
        try {
          const res = await fetch('/api/goals', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_goal', id: goalId, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { goal?: Goal; error?: string };
          if (!res.ok || !json.goal) {
            setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
            return { ok: false, error: json.error || 'Could not update goal.' };
          }
          const saved = json.goal;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  goals: prev.goals.map((goal) => (goal.id === saved.id ? saved : goal)),
                }
              : prev,
          );
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('goal');
          return { ok: true, goal: saved };
        } catch {
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          return { ok: false, error: 'Network error updating goal.' };
        }
      });
    },
    [data?.goals, router],
  );

  const deleteGoal = useCallback(
    async (goalId: string) => {
      setPendingGoalDeletes((prev) => {
        const next = new Set(prev);
        next.add(goalId);
        return next;
      });

      return enqueueKeyed(goalQueuesRef.current, `goal:${goalId}`, async () => {
        try {
          const res = await fetch(`/api/goals?id=${encodeURIComponent(goalId)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingGoalDeletes((prev) => {
              const next = new Set(prev);
              next.delete(goalId);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            setPendingGoalDeletes((prev) => {
              const next = new Set(prev);
              next.delete(goalId);
              return next;
            });
            return { ok: false, error: 'Could not delete goal.' };
          }
          setServerData((prev) =>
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
          setPendingGoalUpserts((prev) => prev.filter((goal) => goal.id !== goalId));
          setPendingGoalDeletes((prev) => {
            const next = new Set(prev);
            next.delete(goalId);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingGoalDeletes((prev) => {
            const next = new Set(prev);
            next.delete(goalId);
            return next;
          });
          return { ok: false, error: 'Network error deleting goal.' };
        }
      });
    },
    [router],
  );

  const createGoalMilestone = useCallback(
    async (goalId: string, title: string, targetDate?: string | null) => {
      const cleaned = title.trim();
      if (!cleaned) return { ok: false, error: 'Enter a milestone title.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimistic: GoalMilestone = {
        id: clientId,
        user_id: data?.user?.id || '',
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
      setPendingMilestoneUpserts((prev) => [
        ...prev.filter((milestone) => milestone.id !== clientId),
        optimistic,
      ]);

      return enqueueKeyed(goalQueuesRef.current, `goal:${goalId}`, async () => {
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
            router.push('/login');
            setPendingMilestoneUpserts((prev) =>
              prev.filter((milestone) => milestone.id !== clientId),
            );
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            milestone?: GoalMilestone;
            error?: string;
          };
          if (!res.ok || !json.milestone) {
            setPendingMilestoneUpserts((prev) =>
              prev.filter((milestone) => milestone.id !== clientId),
            );
            return { ok: false, error: json.error || 'Could not create milestone.' };
          }
          const saved = json.milestone;
          setServerData((prev) =>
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
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== clientId),
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('milestone');
          return { ok: true, milestone: saved };
        } catch {
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== clientId),
          );
          return { ok: false, error: 'Network error creating milestone.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const toggleGoalMilestone = useCallback(
    async (milestoneId: string, done: boolean, doneDayDate?: string) => {
      const current = data?.goalMilestones.find((milestone) => milestone.id === milestoneId);
      if (!current) return { ok: false, error: 'Milestone not found.' };
      const dayDate = doneDayDate || getClientTodayDate(serverData?.timezone);
      const nowIso = new Date().toISOString();
      const optimistic: GoalMilestone = {
        ...current,
        done,
        done_at: done ? nowIso : null,
        done_day_date: done ? dayDate : null,
        updated_at: nowIso,
      };
      setPendingMilestoneUpserts((prev) => [
        ...prev.filter((milestone) => milestone.id !== milestoneId),
        optimistic,
      ]);

      return enqueueKeyed(goalQueuesRef.current, `goal:${current.goal_id}`, async () => {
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
            router.push('/login');
            setPendingMilestoneUpserts((prev) =>
              prev.filter((milestone) => milestone.id !== milestoneId),
            );
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            milestone?: GoalMilestone;
            error?: string;
          };
          if (!res.ok || !json.milestone) {
            setPendingMilestoneUpserts((prev) =>
              prev.filter((milestone) => milestone.id !== milestoneId),
            );
            return { ok: false, error: json.error || 'Could not update milestone.' };
          }
          const saved = json.milestone;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  goalMilestones: prev.goalMilestones.map((milestone) =>
                    milestone.id === saved.id ? saved : milestone,
                  ),
                }
              : prev,
          );
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('milestone');
          return { ok: true, milestone: saved };
        } catch {
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          return { ok: false, error: 'Network error updating milestone.' };
        }
      });
    },
    [data?.goalMilestones, router, serverData?.timezone],
  );

  const updateGoalMilestone = useCallback(
    async (
      milestoneId: string,
      goalId: string,
      patch: { title?: string; target_date?: string | null },
    ) => {
      const current = data?.goalMilestones.find((milestone) => milestone.id === milestoneId);
      if (!current) return { ok: false, error: 'Milestone not found.' };
      const optimistic: GoalMilestone = {
        ...current,
        title: patch.title != null ? patch.title.trim() : current.title,
        target_date: patch.target_date !== undefined ? patch.target_date : current.target_date,
        updated_at: new Date().toISOString(),
      };
      setPendingMilestoneUpserts((prev) => [
        ...prev.filter((milestone) => milestone.id !== milestoneId),
        optimistic,
      ]);

      return enqueueKeyed(goalQueuesRef.current, `goal:${goalId}`, async () => {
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
            router.push('/login');
            setPendingMilestoneUpserts((prev) =>
              prev.filter((milestone) => milestone.id !== milestoneId),
            );
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            milestone?: GoalMilestone;
            error?: string;
          };
          if (!res.ok || !json.milestone) {
            setPendingMilestoneUpserts((prev) =>
              prev.filter((milestone) => milestone.id !== milestoneId),
            );
            return { ok: false, error: json.error || 'Could not update milestone.' };
          }
          const saved = json.milestone;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  goalMilestones: prev.goalMilestones.map((milestone) =>
                    milestone.id === saved.id ? saved : milestone,
                  ),
                }
              : prev,
          );
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('milestone');
          return { ok: true, milestone: saved };
        } catch {
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          return { ok: false, error: 'Network error updating milestone.' };
        }
      });
    },
    [data?.goalMilestones, router],
  );

  const deleteGoalMilestone = useCallback(
    async (milestoneId: string) => {
      const current = data?.goalMilestones.find((milestone) => milestone.id === milestoneId);
      const queueKey = current ? `goal:${current.goal_id}` : `milestone:${milestoneId}`;
      setPendingMilestoneDeletes((prev) => {
        const next = new Set(prev);
        next.add(milestoneId);
        return next;
      });

      return enqueueKeyed(goalQueuesRef.current, queueKey, async () => {
        try {
          const res = await fetch(
            `/api/goals?id=${encodeURIComponent(milestoneId)}&type=milestone`,
            { method: 'DELETE' },
          );
          if (res.status === 401) {
            router.push('/login');
            setPendingMilestoneDeletes((prev) => {
              const next = new Set(prev);
              next.delete(milestoneId);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            setPendingMilestoneDeletes((prev) => {
              const next = new Set(prev);
              next.delete(milestoneId);
              return next;
            });
            return { ok: false, error: 'Could not delete milestone.' };
          }
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  goalMilestones: prev.goalMilestones.filter(
                    (milestone) => milestone.id !== milestoneId,
                  ),
                }
              : prev,
          );
          setPendingMilestoneUpserts((prev) =>
            prev.filter((milestone) => milestone.id !== milestoneId),
          );
          setPendingMilestoneDeletes((prev) => {
            const next = new Set(prev);
            next.delete(milestoneId);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingMilestoneDeletes((prev) => {
            const next = new Set(prev);
            next.delete(milestoneId);
            return next;
          });
          return { ok: false, error: 'Network error deleting milestone.' };
        }
      });
    },
    [data?.goalMilestones, router],
  );

  const saveScratchpad = useCallback(
    async (body: string) => {
      const seq = ++scratchpadSeqRef.current;
      const optimistic: Scratchpad = {
        user_id: data?.user?.id || serverData?.user.id || '',
        body,
        updated_at: new Date().toISOString(),
      };
      setPendingScratchpad(optimistic);

      const run = async () => {
        try {
          const res = await fetch('/api/scratchpad', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body }),
          });
          if (res.status === 401) {
            router.push('/login');
            if (scratchpadSeqRef.current === seq) setPendingScratchpad(null);
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            scratchpad?: Scratchpad;
            error?: string;
          };
          if (!res.ok || !json.scratchpad) {
            if (scratchpadSeqRef.current === seq) setPendingScratchpad(null);
            return { ok: false, error: json.error || 'Could not save scratchpad.' };
          }
          const saved = json.scratchpad;
          setServerData((prev) => (prev ? { ...prev, scratchpad: saved } : prev));
          if (scratchpadSeqRef.current === seq) setPendingScratchpad(null);
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('scratchpad');
          return { ok: true, scratchpad: saved };
        } catch {
          if (scratchpadSeqRef.current === seq) setPendingScratchpad(null);
          return { ok: false, error: 'Network error saving scratchpad.' };
        }
      };

      const next = scratchpadQueueRef.current.then(run, run);
      scratchpadQueueRef.current = next;
      return next;
    },
    [data?.user?.id, router, serverData?.user.id],
  );

  const createVaultItem = useCallback(
    async (input: CreateVaultItemInput) => {
      const title = input.title.trim();
      if (!title) return { ok: false, error: 'Enter a vault title.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimistic: VaultItem = {
        id: clientId,
        user_id: data?.user?.id || '',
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
      setPendingVaultUpserts((prev) => [...prev.filter((item) => item.id !== clientId), optimistic]);

      return enqueueKeyed(vaultQueuesRef.current, clientId, async () => {
        try {
          const res = await fetch('/api/vault', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: clientId, ...input, title }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== clientId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
          if (!res.ok || !json.item) {
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== clientId));
            return { ok: false, error: json.error || 'Could not save vault item.' };
          }
          const saved = json.item;
          setServerData((prev) =>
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
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== clientId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('vault');
          return { ok: true, item: saved };
        } catch {
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== clientId));
          return { ok: false, error: 'Network error saving vault item.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const updateVaultItem = useCallback(
    async (id: string, patch: UpdateVaultItemPatch) => {
      const current = data?.vaultItems.find((item) => item.id === id);
      if (!current) return { ok: false, error: 'Vault item not found.' };
      const optimistic: VaultItem = {
        ...current,
        ...patch,
        title: patch.title != null ? patch.title.trim() : current.title,
        url: patch.url !== undefined ? patch.url?.trim() || null : current.url,
        notes: patch.notes !== undefined ? patch.notes : current.notes,
        updated_at: new Date().toISOString(),
      };
      setPendingVaultUpserts((prev) => [...prev.filter((item) => item.id !== id), optimistic]);

      return enqueueKeyed(vaultQueuesRef.current, id, async () => {
        try {
          const res = await fetch('/api/vault', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update', id, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
          if (!res.ok || !json.item) {
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
            return { ok: false, error: json.error || 'Could not update vault item.' };
          }
          const saved = json.item;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  vaultItems: (prev.vaultItems ?? []).map((item) =>
                    item.id === saved.id ? saved : item,
                  ),
                }
              : prev,
          );
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('vault');
          return { ok: true, item: saved };
        } catch {
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: 'Network error updating vault item.' };
        }
      });
    },
    [data?.vaultItems, router],
  );

  const setVaultItemStatus = useCallback(
    async (id: string, status: VaultStatus, dayDate?: string) => {
      const current = data?.vaultItems.find((item) => item.id === id);
      if (!current) return { ok: false, error: 'Vault item not found.' };
      const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
      const nowIso = new Date().toISOString();
      const optimistic: VaultItem = {
        ...current,
        status,
        started_at: status === 'queued' ? null : current.started_at || nowIso,
        completed_at: status === 'done' ? nowIso : null,
        completed_day_date: status === 'done' ? targetDay : null,
        updated_at: nowIso,
      };
      setPendingVaultUpserts((prev) => [...prev.filter((item) => item.id !== id), optimistic]);

      return enqueueKeyed(vaultQueuesRef.current, id, async () => {
        try {
          const res = await fetch('/api/vault', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'status', id, status, day_date: targetDay }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
          if (!res.ok || !json.item) {
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
            return { ok: false, error: json.error || 'Could not update vault item.' };
          }
          const saved = json.item;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  vaultItems: (prev.vaultItems ?? []).map((item) =>
                    item.id === saved.id ? saved : item,
                  ),
                }
              : prev,
          );
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('vault');
          return { ok: true, item: saved };
        } catch {
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: 'Network error updating vault item.' };
        }
      });
    },
    [data?.vaultItems, router, serverData?.timezone],
  );

  const deleteVaultItem = useCallback(
    async (id: string) => {
      setPendingVaultDeletes((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      return enqueueKeyed(vaultQueuesRef.current, id, async () => {
        try {
          const res = await fetch(`/api/vault?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
          if (res.status === 401) {
            router.push('/login');
            setPendingVaultDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            setPendingVaultDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: 'Could not delete vault item.' };
          }
          setServerData((prev) =>
            prev
              ? { ...prev, vaultItems: (prev.vaultItems ?? []).filter((item) => item.id !== id) }
              : prev,
          );
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          setPendingVaultDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingVaultDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Network error deleting vault item.' };
        }
      });
    },
    [router],
  );

  const saveWeeklyReview = useCallback(
    async (input: SaveWeeklyReviewInput) => {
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
            router.push('/login');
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
          setServerData((prev) => {
            if (!prev) return prev;
            const rest = (prev.weeklyReviews ?? []).filter(
              (review) => review.week_start_date !== saved.week_start_date && review.id !== saved.id,
            );
            return { ...prev, weeklyReviews: [saved, ...rest] };
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('weekly-review');
          return { ok: true, review: saved };
        } catch {
          return { ok: false, error: 'Network error saving weekly review.' };
        }
      };

      const next = reviewsQueueRef.current.then(run, run);
      reviewsQueueRef.current = next;
      return next;
    },
    [router],
  );

  const createExperiment = useCallback(
    async (input: CreateExperimentInput) => {
      const title = input.title.trim();
      if (!title) return { ok: false, error: 'Enter an experiment title.' };

      return enqueueKeyed(experimentQueuesRef.current, 'experiments', async () => {
        try {
          const res = await fetch('/api/experiments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...input, title }),
          });
          if (res.status === 401) {
            router.push('/login');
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
          setServerData((prev) =>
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
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('experiment');
          return { ok: true, experiment: saved };
        } catch {
          return { ok: false, error: 'Network error creating experiment.' };
        }
      });
    },
    [router],
  );

  const updateExperiment = useCallback(
    async (id: string, patch: UpdateExperimentPatch) => {
      return enqueueKeyed(experimentQueuesRef.current, `experiment:${id}`, async () => {
        try {
          const res = await fetch('/api/experiments', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update', id, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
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
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  experiments: (prev.experiments ?? []).map((experiment) =>
                    experiment.id === saved.id ? saved : experiment,
                  ),
                }
              : prev,
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('experiment');
          return { ok: true, experiment: saved };
        } catch {
          return { ok: false, error: 'Network error updating experiment.' };
        }
      });
    },
    [router],
  );

  const logExperimentDay = useCallback(
    async (experimentId: string, dayDate: string, adhered: boolean, notes?: string | null) => {
      return enqueueKeyed(experimentQueuesRef.current, `experiment:${experimentId}`, async () => {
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
            router.push('/login');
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
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  experimentDays: [
                    saved,
                    ...(prev.experimentDays ?? []).filter(
                      (day) =>
                        day.id !== saved.id &&
                        !(
                          day.experiment_id === saved.experiment_id && day.day_date === saved.day_date
                        ),
                    ),
                  ].sort((a, b) => (a.day_date < b.day_date ? 1 : -1)),
                }
              : prev,
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('experiment-day');
          return { ok: true, day: saved };
        } catch {
          return { ok: false, error: 'Network error logging experiment day.' };
        }
      });
    },
    [router],
  );

  const deleteExperiment = useCallback(
    async (id: string) => {
      return enqueueKeyed(experimentQueuesRef.current, `experiment:${id}`, async () => {
        try {
          const res = await fetch(`/api/experiments?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            return { ok: false, error: json.error || 'Could not delete experiment.' };
          }
          setServerData((prev) =>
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
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          return { ok: false, error: 'Network error deleting experiment.' };
        }
      });
    },
    [router],
  );

  const createCommitment = useCallback(
    async (input: CreateCommitmentInput) => {
      const name = input.name.trim();
      if (!name) return { ok: false, error: 'Enter a commitment name.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimistic: Commitment = {
        id: clientId,
        user_id: data?.user?.id || '',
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
      setPendingCommitmentUpserts((prev) => [
        ...prev.filter((row) => row.id !== clientId),
        optimistic,
      ]);

      return enqueueKeyed(commitmentQueuesRef.current, clientId, async () => {
        try {
          const res = await fetch('/api/commitments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: clientId, ...input, name }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== clientId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            commitment?: Commitment;
            error?: string;
          };
          if (!res.ok || !json.commitment) {
            setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== clientId));
            return { ok: false, error: json.error || 'Could not create commitment.' };
          }
          const saved = json.commitment;
          setServerData((prev) =>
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
          setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== clientId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('commitment');
          return { ok: true, commitment: saved };
        } catch {
          setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== clientId));
          return { ok: false, error: 'Network error creating commitment.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const updateCommitment = useCallback(
    async (id: string, patch: UpdateCommitmentPatch) => {
      const current = data?.commitments.find((row) => row.id === id);
      if (!current) return { ok: false, error: 'Commitment not found.' };
      const optimistic: Commitment = {
        ...current,
        ...patch,
        name: patch.name != null ? patch.name.trim() : current.name,
        notes: patch.notes !== undefined ? patch.notes : current.notes,
        updated_at: new Date().toISOString(),
      };
      setPendingCommitmentUpserts((prev) => [...prev.filter((row) => row.id !== id), optimistic]);

      return enqueueKeyed(commitmentQueuesRef.current, id, async () => {
        try {
          const res = await fetch('/api/commitments', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            commitment?: Commitment;
            error?: string;
          };
          if (!res.ok || !json.commitment) {
            setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
            return { ok: false, error: json.error || 'Could not update commitment.' };
          }
          const saved = json.commitment;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  commitments: sortCommitments(
                    (prev.commitments ?? []).map((row) => (row.id === saved.id ? saved : row)),
                  ),
                }
              : prev,
          );
          setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('commitment');
          return { ok: true, commitment: saved };
        } catch {
          setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
          return { ok: false, error: 'Network error updating commitment.' };
        }
      });
    },
    [data?.commitments, router],
  );

  const deleteCommitment = useCallback(
    async (id: string) => {
      setPendingCommitmentDeletes((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      return enqueueKeyed(commitmentQueuesRef.current, id, async () => {
        try {
          const res = await fetch(`/api/commitments?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingCommitmentDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            setPendingCommitmentDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: json.error || 'Could not delete commitment.' };
          }
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  commitments: (prev.commitments ?? []).filter((row) => row.id !== id),
                }
              : prev,
          );
          setPendingCommitmentUpserts((prev) => prev.filter((row) => row.id !== id));
          setPendingCommitmentDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingCommitmentDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Network error deleting commitment.' };
        }
      });
    },
    [router],
  );

  const createDecision = useCallback(
    async (input: CreateDecisionInput) => {
      const title = input.title.trim();
      const choice = input.choice.trim();
      if (!title) return { ok: false, error: 'Enter a decision title.' };
      if (!choice) return { ok: false, error: 'Enter the choice you made.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimistic: Decision = {
        id: clientId,
        user_id: data?.user?.id || '',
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
      setPendingDecisionUpserts((prev) => [...prev.filter((row) => row.id !== clientId), optimistic]);

      return enqueueKeyed(decisionQueuesRef.current, clientId, async () => {
        try {
          const res = await fetch('/api/decisions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: clientId, ...input, title, choice }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== clientId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            decision?: Decision;
            error?: string;
          };
          if (!res.ok || !json.decision) {
            setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== clientId));
            return { ok: false, error: json.error || 'Could not create decision.' };
          }
          const saved = json.decision;
          setServerData((prev) =>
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
          setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== clientId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('decision');
          return { ok: true, decision: saved };
        } catch {
          setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== clientId));
          return { ok: false, error: 'Network error creating decision.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const updateDecision = useCallback(
    async (id: string, patch: UpdateDecisionPatch) => {
      const current = data?.decisions.find((row) => row.id === id);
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
      setPendingDecisionUpserts((prev) => [...prev.filter((row) => row.id !== id), optimistic]);

      return enqueueKeyed(decisionQueuesRef.current, id, async () => {
        try {
          const res = await fetch('/api/decisions', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, ...patch }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            decision?: Decision;
            error?: string;
          };
          if (!res.ok || !json.decision) {
            setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
            return { ok: false, error: json.error || 'Could not update decision.' };
          }
          const saved = json.decision;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  decisions: sortDecisions(
                    (prev.decisions ?? []).map((row) => (row.id === saved.id ? saved : row)),
                  ),
                }
              : prev,
          );
          setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('decision');
          return { ok: true, decision: saved };
        } catch {
          setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
          return { ok: false, error: 'Network error updating decision.' };
        }
      });
    },
    [data?.decisions, router],
  );

  const deleteDecision = useCallback(
    async (id: string) => {
      setPendingDecisionDeletes((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      return enqueueKeyed(decisionQueuesRef.current, id, async () => {
        try {
          const res = await fetch(`/api/decisions?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingDecisionDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            setPendingDecisionDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: json.error || 'Could not delete decision.' };
          }
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  decisions: (prev.decisions ?? []).filter((row) => row.id !== id),
                }
              : prev,
          );
          setPendingDecisionUpserts((prev) => prev.filter((row) => row.id !== id));
          setPendingDecisionDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingDecisionDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Network error deleting decision.' };
        }
      });
    },
    [router],
  );

  const logBodyMetric = useCallback(
    async (input: LogBodyMetricInput) => {
      if (input.weight_lb == null && input.body_fat_pct == null) {
        return { ok: false, error: 'Enter weight or body fat.' };
      }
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
      setPendingBodyMetricUpserts((prev) => [
        ...prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
        optimistic,
      ]);

      return enqueueKeyed(bodyMetricQueuesRef.current, input.day_date, async () => {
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
            router.push('/login');
            setPendingBodyMetricUpserts((prev) =>
              prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
            );
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            bodyMetric?: BodyMetric;
            error?: string;
          };
          if (!res.ok || !json.bodyMetric) {
            setPendingBodyMetricUpserts((prev) =>
              prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
            );
            return { ok: false, error: json.error || 'Could not log body metric.' };
          }
          const saved = json.bodyMetric;
          setServerData((prev) =>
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
          setPendingBodyMetricUpserts((prev) =>
            prev.filter((row) => row.id !== clientId && row.day_date !== saved.day_date),
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('body-metric');
          return { ok: true, bodyMetric: saved };
        } catch {
          setPendingBodyMetricUpserts((prev) =>
            prev.filter((row) => row.id !== clientId && row.day_date !== input.day_date),
          );
          return { ok: false, error: 'Network error logging body metric.' };
        }
      });
    },
    [data?.bodyMetrics, data?.user?.id, router],
  );

  const deleteBodyMetric = useCallback(
    async (id: string) => {
      const current = data?.bodyMetrics.find((row) => row.id === id);
      const queueKey = current?.day_date ?? id;
      setPendingBodyMetricDeletes((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      return enqueueKeyed(bodyMetricQueuesRef.current, queueKey, async () => {
        try {
          const res = await fetch(`/api/body-metrics?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingBodyMetricDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            setPendingBodyMetricDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: json.error || 'Could not delete body metric.' };
          }
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  bodyMetrics: (prev.bodyMetrics ?? []).filter((row) => row.id !== id),
                }
              : prev,
          );
          setPendingBodyMetricUpserts((prev) => prev.filter((row) => row.id !== id));
          setPendingBodyMetricDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingBodyMetricDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Network error deleting body metric.' };
        }
      });
    },
    [data?.bodyMetrics, router],
  );

  const createBenchmark = useCallback(
    async (input: CreateBenchmarkInput) => {
      const name = input.name.trim();
      if (!name) return { ok: false, error: 'Enter a benchmark name.' };
      const clientId = createClientId();
      const nowIso = new Date().toISOString();
      const optimistic: Benchmark = {
        id: clientId,
        user_id: data?.user?.id || '',
        name,
        metric_value: input.metric_value,
        unit: input.unit ?? 'reps',
        higher_is_better: input.higher_is_better ?? true,
        day_date: input.day_date,
        notes: input.notes?.trim() || null,
        created_at: nowIso,
      };
      setPendingBenchmarkUpserts((prev) => [...prev.filter((row) => row.id !== clientId), optimistic]);

      return enqueueKeyed(benchmarkQueuesRef.current, clientId, async () => {
        try {
          const res = await fetch('/api/benchmarks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: clientId, ...input, name }),
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingBenchmarkUpserts((prev) => prev.filter((row) => row.id !== clientId));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as {
            benchmark?: Benchmark;
            error?: string;
          };
          if (!res.ok || !json.benchmark) {
            setPendingBenchmarkUpserts((prev) => prev.filter((row) => row.id !== clientId));
            return { ok: false, error: json.error || 'Could not log benchmark.' };
          }
          const saved = json.benchmark;
          setServerData((prev) =>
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
          setPendingBenchmarkUpserts((prev) => prev.filter((row) => row.id !== clientId));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('benchmark');
          return { ok: true, benchmark: saved };
        } catch {
          setPendingBenchmarkUpserts((prev) => prev.filter((row) => row.id !== clientId));
          return { ok: false, error: 'Network error logging benchmark.' };
        }
      });
    },
    [data?.user?.id, router],
  );

  const deleteBenchmark = useCallback(
    async (id: string) => {
      setPendingBenchmarkDeletes((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      return enqueueKeyed(benchmarkQueuesRef.current, id, async () => {
        try {
          const res = await fetch(`/api/benchmarks?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.status === 401) {
            router.push('/login');
            setPendingBenchmarkDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: 'Session expired.' };
          }
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            setPendingBenchmarkDeletes((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            return { ok: false, error: json.error || 'Could not delete benchmark.' };
          }
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  benchmarks: (prev.benchmarks ?? []).filter((row) => row.id !== id),
                }
              : prev,
          );
          setPendingBenchmarkUpserts((prev) => prev.filter((row) => row.id !== id));
          setPendingBenchmarkDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('mutation');
          return { ok: true };
        } catch {
          setPendingBenchmarkDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          return { ok: false, error: 'Network error deleting benchmark.' };
        }
      });
    },
    [router],
  );

  const advanceVaultReview = useCallback(
    async (
      id: string,
      reviewAction: VaultReviewAction,
      dayDate?: string,
      takeaway?: string | null,
    ) => {
      const current = data?.vaultItems.find((item) => item.id === id);
      if (!current) return { ok: false, error: 'Vault item not found.' };
      const targetDay = dayDate || getClientTodayDate(serverData?.timezone);
      const optimistic = optimisticVaultReview(current, reviewAction, targetDay, takeaway);
      setPendingVaultUpserts((prev) => [...prev.filter((item) => item.id !== id), optimistic]);

      return enqueueKeyed(vaultQueuesRef.current, id, async () => {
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
            router.push('/login');
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
            return { ok: false, error: 'Session expired.' };
          }
          const json = (await res.json().catch(() => ({}))) as { item?: VaultItem; error?: string };
          if (!res.ok || !json.item) {
            setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
            return { ok: false, error: json.error || 'Could not update vault review.' };
          }
          const saved = json.item;
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  vaultItems: (prev.vaultItems ?? []).map((item) =>
                    item.id === saved.id ? saved : item,
                  ),
                }
              : prev,
          );
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('vault');
          return { ok: true, item: saved };
        } catch {
          setPendingVaultUpserts((prev) => prev.filter((item) => item.id !== id));
          return { ok: false, error: 'Network error updating vault review.' };
        }
      });
    },
    [data?.vaultItems, router, serverData?.timezone],
  );

  const updateWorkoutSession = useCallback(
    async (input: UpdateWorkoutSessionInput) => {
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
            router.push('/login');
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
          setServerData((prev) =>
            prev
              ? {
                  ...prev,
                  workoutSessions: prev.workoutSessions.map((session) =>
                    session.id === saved.id ? saved : session,
                  ),
                }
              : prev,
          );
          lastMutationAtRef.current = Date.now();
          notifyDataSynced('workout');
          await fetchOSRef.current(true);
          return { ok: true, session: saved };
        } catch {
          return { ok: false, error: 'Network error updating workout session.' };
        }
      };

      const next = workoutQueueRef.current.then(run, run);
      workoutQueueRef.current = next;
      return next;
    },
    [router],
  );

  const startFocus = useCallback(
    (input: StartFocusInput) => {
      const subject = input.subject.trim().slice(0, 80);
      if (!subject) return;
      const linkedGoalId =
        input.goalId ??
        (input.taskId ? data?.tasks.find((task) => task.id === input.taskId)?.goal_id ?? null : null);
      const session: ActiveFocusSession = sanitizeFocusSession({
        id: createClientId(),
        startedAt: new Date().toISOString(),
        pausedAt: null,
        accumulatedMs: 0,
        mode: input.mode,
        plannedMin: input.plannedMin ?? null,
        kind: input.kind ?? 'study',
        subject,
        taskId: input.taskId ?? null,
        goalId: linkedGoalId,
      });
      writeDismissedFocusId(null);
      writeUnconfirmedFocusId(session.id);
      applyActiveFocus(session, true);
    },
    [applyActiveFocus, data?.tasks],
  );

  const pauseFocus = useCallback(() => {
    if (!activeFocus || activeFocus.pausedAt) return;
    const next: ActiveFocusSession = {
      ...activeFocus,
      accumulatedMs: elapsedFocusMs(activeFocus),
      pausedAt: new Date().toISOString(),
    };
    applyActiveFocus(next, true);
  }, [activeFocus, applyActiveFocus]);

  const resumeFocus = useCallback(() => {
    if (!activeFocus || !activeFocus.pausedAt) return;
    const next: ActiveFocusSession = {
      ...activeFocus,
      startedAt: new Date().toISOString(),
      pausedAt: null,
    };
    applyActiveFocus(next, true);
  }, [activeFocus, applyActiveFocus]);

  const discardFocus = useCallback(() => {
    const outgoingId = activeFocus?.id ?? storedFocus?.id ?? null;
    if (outgoingId) writeDismissedFocusId(outgoingId);
    writeUnconfirmedFocusId(null);
    applyActiveFocus(null, true);
  }, [activeFocus, applyActiveFocus, storedFocus]);

  const completeFocus = useCallback(
    async (options?: CompleteFocusOptions) => {
      if (!activeFocus) return { ok: false, error: 'No active focus session.' };
      const current = activeFocus;
      const elapsedMs = elapsedFocusMs(current);
      if (elapsedMs < 30_000 && !options?.minDurationOverride && !options?.allowShort) {
        return {
          ok: false,
          error: 'Focus session is under 30 seconds — keep running, discard, or log 1 min explicitly.',
        };
      }
      const rawMin = options?.minDurationOverride ?? Math.round(elapsedMs / 60_000);
      const durationMin = Math.max(1, Math.min(720, rawMin));
      const timezone = serverData?.timezone;
      const tz = isValidTimeZone(timezone) ? timezone : getClientTimeZone();
      const startedMs = Date.parse(current.startedAt);
      const startedValid = Number.isFinite(startedMs);
      const sessionDayDate = startedValid
        ? formatDateInTimeZone(new Date(current.startedAt), tz)
        : data?.todayDate ?? getClientTodayDate(tz);
      const sessionTimeOfDay = startedValid
        ? getTimeOfDayFromHour(getHourInTimeZone(current.startedAt, tz))
        : getTimeOfDayNow(tz);
      const subject = ((options?.subjectOverride ?? current.subject).trim() || current.subject).slice(
        0,
        80,
      );
      const goalId =
        options?.goalId ??
        current.goalId ??
        (current.taskId
          ? data?.tasks.find((task) => task.id === current.taskId)?.goal_id ?? null
          : null);
      const result = await logStudySession({
        day_date: sessionDayDate,
        subject,
        duration_min: durationMin,
        time_of_day: sessionTimeOfDay,
        focus_rating: options?.focusRating ?? null,
        notes: options?.notes ?? null,
        kind: current.kind,
        mode: current.mode,
        planned_min: sanitizePlannedMin(current.plannedMin),
        task_id: isUuid(current.taskId) ? current.taskId : null,
        goal_id: isUuid(goalId) ? goalId : null,
        started_at: new Date(Date.now() - elapsedMs).toISOString(),
      });
      if (!result.ok) return result;
      writeDismissedFocusId(current.id);
      writeUnconfirmedFocusId(null);
      applyActiveFocus(null, true);
      return result;
    },
    [activeFocus, applyActiveFocus, data?.tasks, data?.todayDate, logStudySession, serverData?.timezone],
  );

  const signOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut().catch(() => null);
    lastAutoSyncAttemptMsRef.current = 0;
    rangeTouchedRef.current = false;
    hydratedFromServerRef.current = false;
    writeLocalActiveFocus(null);
    writeDismissedFocusId(null);
    writeUnconfirmedFocusId(null);
    setServerData(null);
    router.push('/login');
    router.refresh();
  }, [router]);

  const effectiveLoading = isPublicRoute ? false : loading || (!serverData && !error);

  const value = useMemo<OSContextValue>(
    () => ({
      data,
      insights,
      hotInsights,
      loading: effectiveLoading,
      error,
      queuedMutationCount,
      focusSyncError,
      range,
      setRange,
      syncing,
      syncMode,
      refresh: fetchOS,
      syncWhoop,
      disconnectWhoop,
      logWater,
      undoWater,
      hydrateInitialData,
      appendQuickBullet,
      deleteQuickBullet,
      restoreQuickBullet,
      applyEntryUpdate,
      enqueueJournalDay,
      logStudySession,
      deleteStudySession,
      updateProfile,
      createTask,
      toggleTaskComplete,
      setTaskPriority,
      updateTask,
      deleteTask,
      rolloverOpenTasks,
      createHabit,
      archiveHabit,
      updateHabit,
      toggleHabit,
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
      advanceVaultReview,
      updateWorkoutSession,
      activeFocus,
      startFocus,
      pauseFocus,
      resumeFocus,
      discardFocus,
      completeFocus,
      signOut,
    }),
    [
      data,
      insights,
      hotInsights,
      effectiveLoading,
      error,
      queuedMutationCount,
      focusSyncError,
      range,
      setRange,
      syncing,
      syncMode,
      fetchOS,
      syncWhoop,
      disconnectWhoop,
      logWater,
      undoWater,
      hydrateInitialData,
      appendQuickBullet,
      deleteQuickBullet,
      restoreQuickBullet,
      applyEntryUpdate,
      enqueueJournalDay,
      logStudySession,
      deleteStudySession,
      updateProfile,
      createTask,
      toggleTaskComplete,
      setTaskPriority,
      updateTask,
      deleteTask,
      rolloverOpenTasks,
      createHabit,
      archiveHabit,
      updateHabit,
      toggleHabit,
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
      advanceVaultReview,
      updateWorkoutSession,
      activeFocus,
      startFocus,
      pauseFocus,
      resumeFocus,
      discardFocus,
      completeFocus,
      signOut,
    ],
  );

  return <OSContext.Provider value={value}>{children}</OSContext.Provider>;
}

export function useOS(): OSContextValue {
  const ctx = useContext(OSContext);
  if (!ctx) {
    throw new Error('useOS must be used within OSProvider');
  }
  return ctx;
}
