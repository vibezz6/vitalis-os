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

export type OSRange = 14 | 30 | 90;

export type InsightReadiness = 'locked' | 'provisional' | 'ready';

export type WhoopErrorCode =
  | 'reconnect_required'
  | 'rate_limited'
  | 'upstream_unavailable'
  | 'save_failed'
  | 'sync_in_progress'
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
  baselineTargetDays: number; // 14 prior days
  provisionalTargetDays: number; // 7 prior days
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
  hrvPeak: number | null;
  rhrFloor: number | null;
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
  entry: DailyEntry | null;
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
    whoopUserId: string | null;
    isStale: boolean;
    lastSyncError: string | null;
    lastSyncErrorCode: WhoopErrorCode | null;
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
  dayArchive: DaySummary[];
  stats: {
    workoutStreakDays: number;
    weeklyVolumeLb: number;
    totalSessions: number;
    totalPrs: number;
    weeklyStudyMinutes: number;
  };
}
