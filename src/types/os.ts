import type { Tables } from './database';

export type MuscleGroup = 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'legs';

export type EquipmentType =
  | 'pullup-station'
  | 'dip-station'
  | 'dumbbells'
  | 'weighted-squat'
  | 'bodyweight';

export type LoadType = 'bodyweight' | 'added' | 'per_hand' | 'total';
export type ExerciseUnit = 'reps' | 'sec';

export type RecoveryZone = 'green' | 'amber' | 'red' | 'unknown';

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

export type FocusKind = 'study' | 'deep_work' | 'reading' | 'building';
export type FocusMode = 'stopwatch' | 'pomodoro' | 'countdown';
export type GoalDomain = 'health' | 'work' | 'learning' | 'finance' | 'personal';
export type GoalStatus = 'active' | 'completed' | 'paused';
export type HabitCadence = 'daily' | 'weekly';
export type HabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night' | 'anytime';
export type TaskStatus = 'todo' | 'done' | 'archived';
export type VaultKind = 'article' | 'video' | 'book' | 'tool' | 'reference';
export type VaultStatus = 'queued' | 'active' | 'done';

export type OSRange = 14 | 30 | 90;

export type InsightReadiness = 'locked' | 'provisional' | 'ready';

export type WhoopErrorCode =
  | 'reconnect_required'
  | 'rate_limited'
  | 'upstream_unavailable'
  | 'save_failed'
  | 'sync_in_progress'
  | 'truncated'
  | 'unknown';

export type Profile = Tables<'profiles'>;
export type WhoopDailyMetric = Tables<'whoop_daily_metrics'>;
export type WhoopWorkout = Tables<'whoop_workouts'>;
export type WorkoutSession = Tables<'workout_sessions'>;
export type WorkoutSet = Tables<'workout_sets'>;
export type HydrationLog = Tables<'hydration_logs'>;
export type WorkoutTemplateRow = Tables<'workout_templates'>;
export type CustomExerciseRow = Tables<'custom_exercises'>;
export type PersonalRecord = Tables<'personal_records'>;
export type StudySession = Tables<'study_sessions'>;
export type DailyEntryRow = Tables<'daily_entries'>;
export type Task = Tables<'tasks'>;
export type Habit = Tables<'habits'>;
export type HabitLog = Tables<'habit_logs'>;
export type Goal = Tables<'goals'>;
export type GoalMilestone = Tables<'goal_milestones'>;
export type Scratchpad = Tables<'scratchpad'>;
export type VaultItem = Tables<'vault_items'>;
export type WeeklyReviewRow = Tables<'weekly_reviews'>;
export type ExperimentStatus = 'active' | 'completed' | 'abandoned';
export type Experiment = Tables<'experiments'>;
export type ExperimentDay = Tables<'experiment_days'>;
export type CommitmentCadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type CommitmentCategory = 'health' | 'tools' | 'housing' | 'learning' | 'domains' | 'life';
export type CommitmentStatus = 'active' | 'paused' | 'canceled';
export type Commitment = Tables<'commitments'>;
export type DecisionStatus = 'open' | 'reviewed';
export type Decision = Tables<'decisions'>;
export type BodyMetric = Tables<'body_metrics'>;
export type BenchmarkUnit = 'reps' | 'sec' | 'min' | 'lb' | 'mi' | 'km' | 'm';
export type Benchmark = Tables<'benchmarks'>;
export type SleepSanctuarySession = Tables<'sleep_sanctuary_sessions'>;
export type SleepWakeSource = 'active' | 'alarm' | 'whoop_early' | 'manual' | 'cancelled';
export type VaultReviewAction = 'schedule' | 'keep' | 'later' | 'dismiss';

export interface WeeklyReviewHorizonSnapshot {
  goalId: string;
  title: string;
  focusMinutes: number;
  tasksDone: number;
  tasksOpen: number;
}

export interface WeeklyReviewMetrics {
  weekStart: string;
  weekEnd: string;
  avgRecovery: number | null;
  recoveryDays: number;
  avgSleepMin: number | null;
  sleepDays: number;
  avgStrain: number | null;
  strainDays: number;
  waterGoalDays: number;
  waterLoggedDays: number;
  totalWaterBottles: number;
  workoutsCount: number;
  tasksCompleted: number;
  mitCompleted: number;
  mitPlanned: number;
  protocolCompleted: number;
  protocolEligible: number;
  protocolRate: number | null;
  focusMinutes: number;
  focusSessions: number;
  vaultCompleted: number;
  horizons: WeeklyReviewHorizonSnapshot[];
}

export interface WeeklyReview extends Omit<WeeklyReviewRow, 'metrics'> {
  metrics: WeeklyReviewMetrics;
}

export interface HorizonExecutionSummary {
  goalId: string;
  focusMinutes: number;
  focusSessions: number;
  tasksDone: number;
  tasksOpen: number;
}

export interface ActiveFocusSession {
  id: string;
  startedAt: string;
  pausedAt: string | null;
  accumulatedMs: number;
  mode: FocusMode;
  plannedMin: number | null;
  kind: FocusKind;
  subject: string;
  taskId: string | null;
  goalId?: string | null;
  isLockIn?: boolean;
  presetKey?: string | null;
}

export interface QuickNoteItem {
  id: string;
  text: string;
  created_at: string;
  pending?: boolean;
}

export interface DailyEntry extends Omit<DailyEntryRow, 'quick_notes'> {
  quick_notes: QuickNoteItem[];
}

export interface TemplateExerciseItem {
  slug: string;
  name: string;
  equipment: EquipmentType;
  muscle_group: MuscleGroup;
  load_type?: LoadType;
  unit?: ExerciseUnit;
  target_sets: number;
  target_reps: number;
  target_weight_lb: number;
  rest_seconds: number;
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  description: string | null;
  focus: string | null;
  isBuiltIn: boolean;
  exercises: TemplateExerciseItem[];
}

export interface MuscleRecency {
  group: MuscleGroup;
  label: string;
  daysSinceTrained: number | null;
  hoursSinceTrained: number | null;
  lastTrainedDate: string | null;
  recentSets7d: number;
}

export interface ExerciseGhost {
  exerciseSlug: string;
  lastDate: string;
  setsSummary: string;
  bestReps: number;
  bestWeightLb: number;
  unit: ExerciseUnit;
  loadType: LoadType;
  lastSets: Array<{ reps: number; weightLb: number }>;
}

export interface BaselineMetric {
  latest: number | null;
  baseline30d: number | null;
  delta: number | null;
  sampleDays: number;
  state: InsightReadiness;
}

export interface PersonalBaselines {
  hrv: BaselineMetric;
  rhr: BaselineMetric;
  sleepMin: BaselineMetric;
  respiratoryRate: BaselineMetric;
  recovery: BaselineMetric;
  strain: BaselineMetric;
}

export interface StrainLoadSummary {
  avg7d: number | null;
  avg28d: number | null;
  days7d: number;
  days28d: number;
  state: InsightReadiness;
  label: string;
}

export interface CalibrationProgress {
  scoredRecoveryDays: number;
  scoredSleepDays: number;
  scoredStrainDays: number;
  isCalibrating: boolean;
  priorBaselineDays: number;
  baselineTargetDays: number;
  provisionalTargetDays: number;
  isBaselineReady: boolean;
}

export interface SleepArchitectureSummary {
  avgDurationMin: number | null;
  avgDeepMin: number | null;
  avgRemMin: number | null;
  avgLightMin: number | null;
  avgAwakeMin: number | null;
  avgEfficiency: number | null;
  avgConsistency: number | null;
  avgNeedMin: number | null;
  latestDebtMin: number | null;
  avgCycles: number | null;
  avgDisturbances: number | null;
  sampleDays: number;
}

export interface WorkoutTimingBucket {
  bucket: TimeOfDay;
  label: string;
  workoutCount: number;
  pairedDays: number;
  avgStrain: number | null;
  avgNextDayRecovery: number | null;
  avgNextDayHrvDelta: number | null;
  avgNextDayRhrDelta: number | null;
  avgNightDeepRemMin: number | null;
  avgNightEfficiency: number | null;
  avgNextDayRating: number | null;
}

export interface StudyTimeOfDayStat {
  bucket: TimeOfDay;
  label: string;
  sessionCount: number;
  totalMinutes: number;
  avgFocus: number | null;
}

export interface StudySubjectStat {
  subject: string;
  sessionCount: number;
  totalMinutes: number;
  avgFocus: number | null;
}

export interface SleepStudyCorrelation {
  state: InsightReadiness;
  minGroupSamples: number;
  highSleepDays: number;
  lowSleepDays: number;
  highSleepStudyDays: number;
  lowSleepStudyDays: number;
  highSleepAvgStudyMin: number | null;
  lowSleepAvgStudyMin: number | null;
  highSleepAvgFocus: number | null;
  lowSleepAvgFocus: number | null;
  highSleepAvgDayRating: number | null;
  lowSleepAvgDayRating: number | null;
  totalStudyMinutes: number;
  totalStudySessions: number;
  studyOnlyMinutes: number;
  studyOnlySessions: number;
  avgStudyFocus: number | null;
  byTimeOfDay: StudyTimeOfDayStat[];
  bySubject: StudySubjectStat[];
  bestStudyWindow: TimeOfDay | null;
  summary: string;
}

export interface HydrationCorrelation {
  state: InsightReadiness;
  minGroupSamples: number;
  loggedDays: number;
  highHydrationDays: number;
  lowHydrationDays: number;
  highHydrationNextRecovery: number | null;
  lowHydrationNextRecovery: number | null;
  highHydrationNextRhr: number | null;
  lowHydrationNextRhr: number | null;
  summary: string;
}

export interface HabitRecoveryImpactItem {
  habitId: string;
  name: string;
  state: InsightReadiness;
  nCompleted: number;
  nSkipped: number;
  avgNextRecoveryCompleted: number | null;
  avgNextRecoverySkipped: number | null;
  deltaRecovery: number | null;
  avgNextSleepMinCompleted: number | null;
  avgNextSleepMinSkipped: number | null;
  deltaSleepMin: number | null;
  summary: string;
}

export interface HabitRecoveryImpact {
  state: InsightReadiness;
  habits: HabitRecoveryImpactItem[];
}

export interface RecoveryZoneExecutionRow {
  zone: 'green' | 'amber' | 'red';
  days: number;
  avgFocusMin: number | null;
  avgTasksCompleted: number | null;
  avgHabitCompletionPct: number | null;
  habitLoggedDays: number;
}

export interface RecoveryZoneExecution {
  state: InsightReadiness;
  zones: RecoveryZoneExecutionRow[];
  summary: string;
}

export interface ExecutionConsistency {
  state: InsightReadiness;
  habitAdherence7d: { completed: number; eligible: number; rate: number | null };
  habitAdherence30d: { completed: number; eligible: number; rate: number | null };
  tasksCompleted7d: number;
  tasksCompleted30d: number;
  mitCompleted7d: number;
  mitPlanned7d: number;
  focusMinutes7d: number;
  focusMinutes30d: number;
  focusDays7d: number;
  openRolloverCount: number;
  summary: string;
}

export interface CircadianFocusWindow {
  bestBucket: TimeOfDay | null;
  label: string | null;
  avgFocus: number | null;
  ratedSessions: number;
  totalMinutes: number;
  minRequired: number;
}

export interface InsightUnlockHint {
  id: string;
  label: string;
  remaining: string;
}

export interface ExperimentPhaseStats {
  days: number;
  adheredDays: number;
  avgRecovery: number | null;
  avgHrv: number | null;
  avgRhr: number | null;
  avgSleepMin: number | null;
  avgFocusMin: number | null;
  mitCompletionRate: number | null;
  protocolRate: number | null;
}

export interface ExperimentReport {
  experimentId: string;
  phase: 'upcoming' | 'active' | 'washout' | 'finished';
  dayNumber: number;
  baselineStart: string;
  baselineEnd: string;
  interventionEnd: string;
  washoutEnd: string;
  baseline: ExperimentPhaseStats;
  intervention: ExperimentPhaseStats;
  washout: ExperimentPhaseStats;
  deltas: {
    recovery: number | null;
    hrv: number | null;
    rhr: number | null;
    sleepMin: number | null;
    focusMin: number | null;
  };
  state: InsightReadiness;
}

export interface LagConfounderStrip {
  avgSleepMin: number | null;
  avgStrain: number | null;
  avgHydrationMl: number | null;
}

export interface LagDiscoveryRow {
  id: string;
  label: string;
  exposureDays: number;
  lag0Recovery: number | null;
  lag1Recovery: number | null;
  lag2Recovery: number | null;
  lag1DeltaVsNon: number | null;
  lag2DeltaVsNon: number | null;
  lag1FocusMin: number | null;
  lag1Samples: number;
  lag2Samples: number;
  confounders: LagConfounderStrip;
}

export interface LagDiscovery {
  state: InsightReadiness;
  rows: LagDiscoveryRow[];
  summary: string;
}

export interface ConsistencyExecutionCoupling {
  state: InsightReadiness;
  highConsistencyDays: number;
  lowConsistencyDays: number;
  highAvgFocusMin: number | null;
  lowAvgFocusMin: number | null;
  highMitRate: number | null;
  lowMitRate: number | null;
  summary: string;
}

export interface StrainExecutionCoupling {
  state: InsightReadiness;
  highStrainDays: number;
  baselineStrainDays: number;
  highStrainAvgFocusMin: number | null;
  baselineStrainAvgFocusMin: number | null;
  highStrainNextRecovery: number | null;
  baselineStrainNextRecovery: number | null;
  summary: string;
}

export interface Exercise1RMPoint {
  dayDate: string;
  est1rm: number;
  topWeightLb: number;
  topReps: number;
  workingSets: number;
}

export interface Exercise1RMTrajectory {
  exerciseSlug: string;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  points: Exercise1RMPoint[];
  latestEst1rm: number;
  bestEst1rm: number;
  deltaVsFirst: number | null;
}

export interface DeloadSignal {
  active: boolean;
  reason: string;
  decliningExercises: string[];
  strainRatio: number | null;
}

export interface StrengthStrainBridge {
  state: InsightReadiness;
  pairedSessions: number;
  avgSessionVolumeLb: number | null;
  avgWhoopStrain: number | null;
  highVolNextRecovery: number | null;
  lowVolNextRecovery: number | null;
  summary: string;
}

export interface SubjectMasteryRow {
  subject: string;
  minutes30d: number;
  minutes90d: number;
  sessions90d: number;
  avgFocus: number | null;
  lastDate: string;
  linkedGoalTitle: string | null;
}

export interface StrengthAnalytics {
  trajectories: Exercise1RMTrajectory[];
  deloadSignal: DeloadSignal | null;
  strainBridge: StrengthStrainBridge;
}

export interface HrvCvSummary {
  cv14d: number | null;
  cv30d: number | null;
  sampleDays14d: number;
  sampleDays30d: number;
  state: InsightReadiness;
}

export interface SleepTimingSummary {
  avgMidpointMin: number | null;
  weekdayMidpointMin: number | null;
  weekendMidpointMin: number | null;
  socialJetlagHours: number | null;
  driftMinPer30d: number | null;
  sampleNights: number;
  weekdayNights: number;
  weekendNights: number;
  state: InsightReadiness;
}

export interface IllnessSignalItem {
  metric: 'rhr' | 'hrv' | 'respiratory_rate' | 'skin_temp';
  label: string;
  deltaText: string;
  dates: string[];
}

export interface IllnessEarlyWarning {
  active: boolean;
  state: InsightReadiness;
  consecutiveNights: number;
  triggeredCount: number;
  signals: IllnessSignalItem[];
  baselineDays: number;
  summary: string | null;
}

export interface DeepWorkStats {
  deepWorkMin: number;
  totalFocusMin: number;
  ratioPct: number | null;
  longestBlockMin: number | null;
  sampleSessions: number;
}

export interface WearCoverageSummary {
  coveredDays: number;
  windowDays: number;
  pct: number;
  isLow: boolean;
}

export interface PersonalInsights {
  range: OSRange;
  syncedDaysInRange: number;
  calibration: CalibrationProgress;
  baselines: PersonalBaselines;
  strainLoad: StrainLoadSummary;
  sleep: SleepArchitectureSummary;
  workoutTiming: {
    state: InsightReadiness;
    minBucketSamples: number;
    qualifyingBuckets: number;
    buckets: WorkoutTimingBucket[];
    totalWorkouts: number;
    bestBucket: TimeOfDay | null;
    summary: string;
  };
  sleepToStudy: SleepStudyCorrelation;
  hydrationImpact: HydrationCorrelation;
  habitRecoveryImpact: HabitRecoveryImpact;
  recoveryZoneExecution: RecoveryZoneExecution;
  executionConsistency: ExecutionConsistency;
  circadianFocusWindow: CircadianFocusWindow;
  nextUnlocks: InsightUnlockHint[];
  lagDiscovery: LagDiscovery;
  consistencyExecution: ConsistencyExecutionCoupling;
  strainExecution: StrainExecutionCoupling;
  strengthAnalytics: StrengthAnalytics;
  subjectMastery: SubjectMasteryRow[];
  hrvPeak: number | null;
  rhrFloor: number | null;
  hrvCv?: HrvCvSummary;
  sleepTiming?: SleepTimingSummary;
  illnessSignal?: IllnessEarlyWarning;
  deepWorkStats?: DeepWorkStats;
  wearCoverage14d?: WearCoverageSummary;
}

export interface CurrentVitals {
  primary: WhoopDailyMetric | null;
  pendingCycle: WhoopDailyMetric | null;
  isHistorical: boolean;
  isOpenCycle: boolean;
}

export interface DaySummary {
  dayDate: string;
  whoop: WhoopDailyMetric | null;
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  hydrationMl: number;
  studySessions: StudySession[];
  studyMinutes: number;
  focusMinutes: number;
  tasksCompleted: Task[];
  tasksCompletedCount: number;
  mitCompletedCount: number;
  habitLogs: HabitLog[];
  habitCompletedCount: number;
  habitLoggedCount: number;
  habitCompletionRate: number | null;
  entry: DailyEntry | null;
}


export type DesktopActivityCategory =
  | 'deep_work'
  | 'shallow'
  | 'comms'
  | 'call'
  | 'distraction'
  | 'idle'
  | 'private';

export type DesktopEngagementMode =
  | 'active_creation'
  | 'active_reading'
  | 'passive_media'
  | 'active_call'
  | 'true_afk'
  | 'locked';

export type DesktopDevice = Tables<'desktop_devices'>;
export type DesktopActivityBlock = Tables<'desktop_activity_blocks'>;

export interface DesktopAppShare {
  appName: string;
  minutes: number;
}

export interface DesktopProjectShare {
  project: string;
  minutes: number;
}

export interface DesktopDayHourlyRaw {
  hour: number;
  deepSec: number;
  activeSec: number;
}

export interface DesktopDayRollup {
  dayDate: string;
  deepWorkMin: number;
  shallowMin: number;
  commsMin: number;
  callMin: number;
  distractionMin: number;
  idleMin: number;
  privateMin: number;
  activeMin: number;
  contextSwitches: number;
  contextSwitchesPerHour: number | null;
  lateNightScreenMin: number;
  topApps: DesktopAppShare[];
  blockCount: number;
  hourlyBuckets?: DesktopDayHourlyRaw[];
  microGlances?: number;
  avgFocusQuality?: number | null;
  creationMin?: number;
  readingMin?: number;
  passiveMediaMin?: number;
  topProjects?: DesktopProjectShare[];
}

export interface DesktopStatusSummary {
  connected: boolean;
  lastSeenAt: string | null;
  activeDeviceCount: number;
  trackingPaused: boolean;
  presence: 'active' | 'idle' | 'unpaired';
  today: DesktopDayRollup | null;
}

export interface DesktopActivityPayload {
  windowDays: 90;
  truncated: boolean;
  blocks: DesktopActivityBlock[];
  days: DesktopDayRollup[];
}

export interface DesktopZoneFocusRow {
  zone: 'green' | 'amber' | 'red';
  days: number;
  avgDeepWorkMin: number | null;
  avgContextSwitchesPerHour: number | null;
}

export interface DesktopRecoveryFocusCorrelation {
  state: InsightReadiness;
  zones: DesktopZoneFocusRow[];
  summary: string;
}

export interface DesktopLateNightSleepCorrelation {
  state: InsightReadiness;
  pairedDays: number;
  pearsonLateNightVsNextHrv: number | null;
  pearsonLateNightVsNextDeepMin: number | null;
  highLateNightDays: number;
  lowLateNightDays: number;
  highAvgNextHrv: number | null;
  lowAvgNextHrv: number | null;
  highAvgNextDeepMin: number | null;
  lowAvgNextDeepMin: number | null;
  deltaNextHrv: number | null;
  deltaNextDeepMin: number | null;
  summary: string;
}

export interface DesktopHourlyFocusBucket {
  hour: number; // 0..23
  deepWorkMin: number;
  activeMin: number;
  sharePct: number; // 0..100
}

export interface DesktopTrendSummary {
  deepWork7dAvgMin: number | null;
  deepWorkPrior7dAvgMin: number | null;
  deepWorkDeltaMin: number | null;
  lateNight7dAvgMin: number | null;
  lateNightPrior7dAvgMin: number | null;
  lateNightDeltaMin: number | null;
  distractionShare7dPct: number | null;
  peakHour: number | null; // 0..23 with highest deepWorkMin (>= 15 min)
}

export interface DesktopPhysiology {
  hasTelemetry: boolean;
  today: DesktopDayRollup | null;
  last7: DesktopDayRollup[];
  last14: DesktopDayRollup[];
  recoveryFocus: DesktopRecoveryFocusCorrelation;
  lateNightSleep: DesktopLateNightSleepCorrelation;
  hourlyDeepWork?: DesktopHourlyFocusBucket[];
  trends?: DesktopTrendSummary;
}

export interface DesktopStatusApiPayload {
  ok: true;
  serverTime: string;
  todayDate: string;
  timezone: string;
  displayName: string;
  desktop: {
    connected: boolean;
    deviceId: string | null;
    label: string | null;
    lastSeenAt: string | null;
    activeDeviceCount: number;
    trackingPaused: boolean;
    presence: 'active' | 'idle' | 'unpaired';
  };
  whoop: {
    connected: boolean;
    isStale: boolean;
    lastSyncedAt: string | null;
    lastSyncErrorCode: WhoopErrorCode | null;
  };
  vitals: {
    dayDate: string | null;
    recoveryScore: number | null;
    recoveryZone: 'green' | 'amber' | 'red' | 'unknown';
    hrvMs: number | null;
    rhrBpm: number | null;
    sleepMin: number | null;
    sleepNeedMin: number | null;
    sleepNeedNapMin: number | null;
    sleepDebtMin: number | null;
    deepMin: number | null;
    sleepStart: string | null;
    sleepEnd: string | null;
    strain: number | null;
    strainLive: number | null;
    strainTarget: number | null;
    strainRemaining: number | null;
    strainTargetState: InsightReadiness;
    strainTargetN: number;
    maxHrBpm: number | null;
    dayPeakHrPct: number | null;
    illnessActive: boolean;
    isHistorical: boolean;
  };
  hydration: {
    todayMl: number;
    goalMl: number;
    bottleSizeMl: number;
    todayBottles: number;
    goalBottles: number;
  };
  focus: {
    active: ActiveFocusSession | null;
    elapsedSec: number;
    remainingSec: number | null;
    displayClock: string | null;
    loggedMinToday: number;
  };
  tasks: {
    openMitCount: number;
    openMitTitles: string[];
    openMits: Array<{ id: string; title: string; slot: number | null }>;
    mitPlanned: number;
    mitCompleted: number;
    openTasks?: Array<{
      id: string;
      title: string;
      isPriority: boolean;
      slot: number | null;
      scheduledDate: string | null;
    }>;
    completedToday?: Array<{
      id: string;
      title: string;
      isPriority: boolean;
      slot: number | null;
    }>;
    openTaskCount?: number;
    completedTodayCount?: number;
  };
  habits: {
    remaining: number;
    items: Array<{ id: string; name: string; completed: boolean; timeOfDay: HabitTimeOfDay }>;
  };
  todayMac: DesktopDayRollup | null;
  circadian: {
    localHour: number;
    isLateNight: boolean;
    sleepNeedMin: number | null;
    suggestedWindDownAt: string | null;
    targetBedtimeAt: string | null;
    targetBedtimeState: InsightReadiness;
    sleepDebtPayoff: {
      debtMin: number;
      extraPerNight: number;
      nights: number;
      payoffBedtimeAt: string | null;
    } | null;
    lateNightScreenMin: number;
    guard: 'watch' | 'clear' | 'unknown';
  };
  wakeBriefing: {
    ready: boolean;
    firstMorningSyncNeeded: boolean;
  };
  recentRecoveries?: Array<{
    dayDate: string;
    score: number | null;
    zone: 'green' | 'amber' | 'red' | 'unknown';
  }>;
  rituals?: {
    morningDoneAt: string | null;
    eveningDoneAt: string | null;
    eveningWins: string | null;
    eveningOpenLoops: string | null;
    tomorrowMitDrafts: string[];
    dayRating: number | null;
    energyLevel: number | null;
    yesterdayTomorrowMitDrafts: string[];
  };
  yesterdayMac?: {
    dayDate: string;
    deepWorkMin: number;
    lateNightScreenMin: number;
    activeMin: number;
  } | null;
  recentNotes?: Array<{ id: string; text: string; createdAt: string }>;
  scratchpadPreview?: string | null;
  preferences?: {
    simpleMode: boolean;
  };
}

export interface OSPayload {
  user: {
    id: string;
    email: string;
  };
  todayDate: string;
  timezone: string;
  profile: Profile;
  whoop: {
    connected: boolean;
    lastSyncedAt: string | null;
    lastSyncAttemptAt: string | null;
    lastWebhookAt: string | null;
    whoopUserId: string | null;
    isStale: boolean;
    lastSyncError: string | null;
    lastSyncErrorCode: WhoopErrorCode | null;
    usingFallbackEncryptionKey?: boolean;
    unsyncedWebhookCount?: number;
  };
  currentVitals: CurrentVitals;
  allHistoryMetrics: WhoopDailyMetric[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  workoutTemplates: WorkoutTemplate[];
  customExercises: CustomExerciseRow[];
  personalRecords: PersonalRecord[];
  exerciseGhosts: Record<string, ExerciseGhost>;
  muscleRecency: Record<MuscleGroup, MuscleRecency>;
  hydration: {
    bottleSizeMl: number;
    goalBottles: number;
    goalMl: number;
    todayMl: number;
    logs: HydrationLog[];
    byDay: Record<string, number>;
  };
  dailyEntries: DailyEntry[];
  studySessions: StudySession[];
  tasks: Task[];
  habits: Habit[];
  habitLogs: HabitLog[];
  goals: Goal[];
  goalMilestones: GoalMilestone[];
  scratchpad: Scratchpad | null;
  vaultItems: VaultItem[];
  weeklyReviews: WeeklyReview[];
  experiments: Experiment[];
  experimentDays: ExperimentDay[];
  commitments: Commitment[];
  decisions: Decision[];
  bodyMetrics: BodyMetric[];
  benchmarks: Benchmark[];
  activeFocus: ActiveFocusSession | null;
  dayArchive: DaySummary[];
  stats: {
    workoutStreakDays: number;
    weeklyVolumeLb: number;
    totalSessions: number;
    totalPrs: number;
    weeklyStudyMinutes: number;
    weeklyFocusMinutes: number;
    weeklyTasksCompleted: number;
    habitAdherence7d: number | null;
  };
  desktopActivity?: DesktopActivityPayload;
  desktopStatus?: DesktopStatusSummary;
}

export interface DesktopSnapOcrBox {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DesktopSnapItem {
  id: string;
  dayDate: string;
  capturedAt: string;
  sourceApp: string;
  domain: string | null;
  note: string;
  ocrExcerpt: string | null;
  destination: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  imageUrl: string;
  ocrBoxes?: DesktopSnapOcrBox[] | null;
  dhash?: string | null;
  clusterId?: string | null;
}
