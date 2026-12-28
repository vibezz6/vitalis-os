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

export interface MuscleReadiness {
  group: MuscleGroup;
  label: string;
  readiness: number; // 0-100 (100 = completely fresh)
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
  muscleReadiness: Record<MuscleGroup, MuscleReadiness>;
  adaptiveMission: AdaptiveMission;
  hydration: {
    todayMl: number;
    baseGoalMl: number;
    strainBonusMl: number;
    effectiveGoalMl: number;
    logs: HydrationLog[];
  };
  notes: PersonalNote[];
  stats: {
    workoutStreakDays: number;
    weeklyVolumeLb: number;
    totalSessions: number;
  };
}
