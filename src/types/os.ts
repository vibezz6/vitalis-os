import type { Tables } from './database';

export type MuscleGroup = 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'legs';

export type EquipmentType =
  | 'pullup-station'
  | 'dip-station'
  | 'dumbbells'
  | 'weighted-squat'
  | 'bodyweight';

export type RecoveryZone = 'green' | 'amber' | 'red' | 'unknown';

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

export type OSRange = 14 | 30 | 90;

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
}

export interface DailyEntry extends Omit<DailyEntryRow, 'quick_notes'> {
  quick_notes: QuickNoteItem[];
}

export interface TemplateExerciseItem {
  slug: string;
  name: string;
  equipment: EquipmentType;
  muscle_group: MuscleGroup;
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

export interface MuscleReadiness {
  group: MuscleGroup;
  label: string;
  readiness: number;
  hoursSinceTrained: number | null;
  status: 'fresh' | 'recovering' | 'fatigued';
  recentSets: number;
}

export interface ExerciseGhost {
  exerciseSlug: string;
  lastDate: string;
  setsSummary: string;
  bestReps: number;
  bestWeightLb: number;
}

export interface BaselineMetric {
  latest: number | null;
  baseline30d: number | null;
  delta: number | null;
  sampleDays: number;
}

export interface PersonalBaselines {
  hrv: BaselineMetric;
  rhr: BaselineMetric;
  sleepMin: BaselineMetric;
  respiratoryRate: BaselineMetric;
  recovery: BaselineMetric;
  strain: BaselineMetric;
}

export interface ACWRMetrics {
  acute7d: number | null;
  chronic28d: number | null;
  ratio: number | null;
  acuteDays: number;
  chronicDays: number;
  status: 'undertraining' | 'optimal' | 'caution' | 'overreaching' | 'insufficient';
  label: string;
}

export interface SleepArchitectureSummary {
  avgDurationMin: number | null;
  avgDeepMin: number | null;
  avgRemMin: number | null;
  avgLightMin: number | null;
  avgAwakeMin: number | null;
  avgEfficiency: number | null;
  avgConsistency: number | null;
  avgDebtMin: number | null;
  latestDebtMin: number | null;
  cumulativeDebt7dMin: number | null;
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
  highSleepDays: number;
  lowSleepDays: number;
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
  baselines: PersonalBaselines;
  acwr: ACWRMetrics;
  sleep: SleepArchitectureSummary;
  workoutTiming: {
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
  range: OSRange;
  profile: Profile;
  whoop: {
    connected: boolean;
    lastSyncedAt: string | null;
    whoopUserId: string | null;
    autoSynced: boolean;
    syncError: string | null;
  };
  latestMetrics: WhoopDailyMetric | null;
  historyMetrics: WhoopDailyMetric[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  workoutTemplates: WorkoutTemplate[];
  customExercises: CustomExerciseRow[];
  personalRecords: PersonalRecord[];
  exerciseGhosts: Record<string, ExerciseGhost>;
  muscleReadiness: Record<MuscleGroup, MuscleReadiness>;
  hydration: {
    todayMl: number;
    baseGoalMl: number;
    strainBonusMl: number;
    effectiveGoalMl: number;
    todayLogs: HydrationLog[];
    byDay: Record<string, number>;
  };
  dailyEntries: DailyEntry[];
  studySessions: StudySession[];
  dayArchive: DaySummary[];
  insights: PersonalInsights;
  stats: {
    workoutStreakDays: number;
    weeklyVolumeLb: number;
    totalSessions: number;
    totalPrs: number;
    weeklyStudyMinutes: number;
  };
}
