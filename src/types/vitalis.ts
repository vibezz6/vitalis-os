import type { Tables } from './database';

export type MuscleGroup = 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'legs';

export type EquipmentType =
  | 'pullup-station'
  | 'dip-station'
  | 'dumbbells'
  | 'weighted-squat'
  | 'bodyweight';

export type RecoveryZone = 'green' | 'yellow' | 'red';

export type Profile = Tables<'profiles'>;
export type WhoopDailyMetric = Tables<'whoop_daily_metrics'>;
export type WhoopWorkout = Tables<'whoop_workouts'>;
export type WorkoutSession = Tables<'workout_sessions'>;
export type WorkoutSet = Tables<'workout_sets'>;
export type HydrationLog = Tables<'hydration_logs'>;
export type PersonalNote = Tables<'personal_notes'>;
export type WorkoutTemplateRow = Tables<'workout_templates'>;
export type CustomExerciseRow = Tables<'custom_exercises'>;
export type HabitLog = Tables<'habit_logs'>;
export type PersonalRecord = Tables<'personal_records'>;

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
  readiness: number; // 0-100
  hoursSinceTrained: number | null;
  status: 'fresh' | 'recovering' | 'fatigued';
  recentSets: number;
}

export interface AdaptiveMission {
  tier: 'push-pr' | 'steady-build' | 'active-recovery';
  headline: string;
  subtitle: string;
  recommendedFocus: string;
  targetMuscles: MuscleGroup[];
  exercises: Array<{
    slug: string;
    name: string;
    equipment: EquipmentType;
    sets: number;
    reps: string;
    note: string;
  }>;
}

export interface ExerciseGhost {
  exerciseSlug: string;
  lastDate: string;
  setsSummary: string; // e.g. "15, 13, 11 reps" or "45lb × 10, 10, 9"
  bestReps: number;
  bestWeightLb: number;
  avgPeakHr: number | null;
}

export interface MoodCorrelation {
  mood: string;
  noteCount: number;
  avgRecovery: number | null;
  avgSleep: number | null;
  avgHydrationMl: number | null;
  avgEnergy: number | null;
}

export interface MalexLevelInfo {
  level: number;
  rankTitle: string;
  totalXp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progressPct: number;
}

export interface ActivityDayCell {
  date: string;
  workouts: number;
  notes: number;
  habitsDone: number;
  hydrationHit: boolean;
  score: number; // 0..4 intensity
}

export interface DashboardPayload {
  user: {
    id: string;
    email: string;
  };
  profile: Profile;
  whoopConnected: boolean;
  whoopLastSyncedAt: string | null;
  usingDemoTelemetry: boolean;
  todayMetrics: WhoopDailyMetric;
  historyMetrics: WhoopDailyMetric[];
  whoopWorkouts: WhoopWorkout[];
  workoutSessions: Array<WorkoutSession & { sets: WorkoutSet[] }>;
  workoutTemplates: WorkoutTemplate[];
  customExercises: CustomExerciseRow[];
  personalRecords: PersonalRecord[];
  exerciseGhosts: Record<string, ExerciseGhost>;
  muscleReadiness: Record<MuscleGroup, MuscleReadiness>;
  adaptiveMission: AdaptiveMission;
  hydration: {
    todayMl: number;
    baseGoalMl: number;
    strainBonusMl: number;
    effectiveGoalMl: number;
    logs: HydrationLog[];
  };
  habits: {
    todayKeys: string[];
    recentLogs: HabitLog[];
    streaks: Record<string, number>;
  };
  notes: PersonalNote[];
  moodCorrelations: MoodCorrelation[];
  levelInfo: MalexLevelInfo;
  activityHeatmap: ActivityDayCell[];
  stats: {
    workoutStreakDays: number;
    weeklyVolumeLb: number;
    totalSessions: number;
    totalPrs: number;
  };
}
