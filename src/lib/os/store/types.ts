import type { HotHomeInsights } from '@/lib/analytics/insights';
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
  is_lock_in?: boolean;
  verified_sec?: number | null;
  trimmed_idle_sec?: number;
  idle_pauses?: number;
  preset_key?: string | null;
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
  simple_mode?: boolean;
  sleep_default_wake_hhmm?: string;
  sleep_keep_open_apps?: string[];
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
  tags?: string[];
  estimate_min?: number | null;
  recur_rule?: 'weekly' | null;
  recur_weekday?: number | null;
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
  isLockIn?: boolean;
  presetKey?: string | null;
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

export interface OSContextValue {
  data: OSPayload | null;
  insights: PersonalInsights | null;
  hotInsights: HotHomeInsights | null;
  loading: boolean;
  error: string | null;
  queuedMutationCount: number;
  failedMutationCount: number;
  focusSyncError: string | null;
  retryFailedMutations: () => Promise<void>;
  dismissFailedMutations: (id?: string) => void;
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
  reorderTasks: (ids: string[]) => Promise<{ ok: boolean; tasks?: Task[]; error?: string }>;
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


export type OSDataContextValue = Pick<
  OSContextValue,
  'data' | 'insights' | 'hotInsights'
>;

export type OSMetaContextValue = Pick<
  OSContextValue,
  | 'loading'
  | 'error'
  | 'queuedMutationCount'
  | 'failedMutationCount'
  | 'range'
  | 'setRange'
  | 'syncing'
  | 'syncMode'
>;

export type OSFocusContextValue = Pick<
  OSContextValue,
  | 'activeFocus'
  | 'focusSyncError'
  | 'startFocus'
  | 'pauseFocus'
  | 'resumeFocus'
  | 'discardFocus'
  | 'completeFocus'
>;

export type OSActionsContextValue = Omit<
  OSContextValue,
  | 'data'
  | 'insights'
  | 'hotInsights'
  | 'loading'
  | 'error'
  | 'queuedMutationCount'
  | 'failedMutationCount'
  | 'focusSyncError'
  | 'range'
  | 'syncing'
  | 'syncMode'
  | 'activeFocus'
>;
