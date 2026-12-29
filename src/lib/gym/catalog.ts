import type {
  CustomExerciseRow,
  EquipmentType,
  ExerciseGhost,
  MuscleGroup,
  MuscleReadiness,
  RecoveryZone,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/os';

export interface ExerciseDefinition {
  slug: string;
  name: string;
  equipment: EquipmentType;
  equipmentLabel: string;
  primaryMuscle: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  defaultSets: number;
  defaultReps: string;
  weighted: boolean;
  cue: string;
  isCustom?: boolean;
}

export const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  chest: 'Chest',
  back: 'Back & Lats',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core & Abs',
  legs: 'Legs & Glutes',
};

export const EQUIPMENT_LABELS: Record<EquipmentType, string> = {
  'pullup-station': 'Pull-Up Bar',
  'dip-station': 'Dip Station',
  'weighted-squat': 'Squat Rack',
  dumbbells: 'Dumbbells',
  bodyweight: 'Bodyweight',
};

export const EXERCISE_CATALOG: ExerciseDefinition[] = [
  {
    slug: 'pull-ups',
    name: 'Strict Pull-Ups',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Bar',
    primaryMuscle: 'back',
    secondaryMuscles: ['arms', 'core'],
    defaultSets: 4,
    defaultReps: '8-15',
    weighted: true,
    cue: 'Full dead hang at bottom, drive elbows down toward ribs.',
  },
  {
    slug: 'chin-ups',
    name: 'Weighted Chin-Ups',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Bar',
    primaryMuscle: 'arms',
    secondaryMuscles: ['back'],
    defaultSets: 3,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Supinated grip, full lockout at bottom and crisp pause at top.',
  },
  {
    slug: 'hanging-leg-raises',
    name: 'Hanging Leg Raises',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Bar',
    primaryMuscle: 'core',
    secondaryMuscles: ['arms'],
    defaultSets: 4,
    defaultReps: '10-15',
    weighted: false,
    cue: 'Curl pelvis up at the top, control the descent with zero swing.',
  },
  {
    slug: 'hanging-knee-twists',
    name: 'Hanging Oblique Knee Raises',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Bar',
    primaryMuscle: 'core',
    secondaryMuscles: [],
    defaultSets: 3,
    defaultReps: '12-16',
    weighted: false,
    cue: 'Drive knees smoothly toward alternate elbows.',
  },
  {
    slug: 'chest-dips',
    name: 'Weighted Chest Dips',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Station',
    primaryMuscle: 'chest',
    secondaryMuscles: ['arms', 'shoulders'],
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Slight forward torso lean, lower cleanly below parallel.',
  },
  {
    slug: 'tricep-dips',
    name: 'Upright Tricep Dips',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Station',
    primaryMuscle: 'arms',
    secondaryMuscles: ['chest'],
    defaultSets: 3,
    defaultReps: '10-15',
    weighted: true,
    cue: 'Stay vertical and lock out triceps smoothly.',
  },
  {
    slug: 'dip-bar-l-sit',
    name: 'Dip Bar L-Sit Hold (sec)',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Station',
    primaryMuscle: 'core',
    secondaryMuscles: ['shoulders'],
    defaultSets: 3,
    defaultReps: '20-35',
    weighted: false,
    cue: 'Depress shoulders away from ears, legs locked straight.',
  },
  {
    slug: 'weighted-squats',
    name: 'Weighted Squats',
    equipment: 'weighted-squat',
    equipmentLabel: 'Squat Rack',
    primaryMuscle: 'legs',
    secondaryMuscles: ['core'],
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Brace core, reach full depth, drive evenly through mid-foot.',
  },
  {
    slug: 'bulgarian-split-squat',
    name: 'DB Bulgarian Split Squats',
    equipment: 'weighted-squat',
    equipmentLabel: 'Squat Rack',
    primaryMuscle: 'legs',
    secondaryMuscles: ['core'],
    defaultSets: 3,
    defaultReps: '10',
    weighted: true,
    cue: 'Control the eccentric and drive through front glute.',
  },
  {
    slug: 'db-floor-press',
    name: 'Dumbbell Press',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'chest',
    secondaryMuscles: ['arms', 'shoulders'],
    defaultSets: 4,
    defaultReps: '10-12',
    weighted: true,
    cue: '45-degree elbow path, steady eccentric control.',
  },
  {
    slug: 'db-overhead-press',
    name: 'Dumbbell Overhead Press',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'shoulders',
    secondaryMuscles: ['arms', 'core'],
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Ribs down, glutes braced, press straight overhead.',
  },
  {
    slug: 'db-lateral-raises',
    name: 'Dumbbell Lateral Raises',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'shoulders',
    secondaryMuscles: [],
    defaultSets: 3,
    defaultReps: '12-16',
    weighted: true,
    cue: 'Lead with elbows, soft bend, brief pause at shoulder height.',
  },
  {
    slug: 'db-single-arm-row',
    name: 'Single-Arm Dumbbell Row',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'back',
    secondaryMuscles: ['arms'],
    defaultSets: 4,
    defaultReps: '10-12',
    weighted: true,
    cue: 'Pull dumbbell toward hip pocket for full lat engagement.',
  },
  {
    slug: 'db-rdl',
    name: 'Dumbbell Romanian Deadlift',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'legs',
    secondaryMuscles: ['back', 'core'],
    defaultSets: 3,
    defaultReps: '10-12',
    weighted: true,
    cue: 'Hinge hips back with a neutral spine and hamstring tension.',
  },
  {
    slug: 'db-hammer-curls',
    name: 'Dumbbell Hammer Curls',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'arms',
    secondaryMuscles: [],
    defaultSets: 3,
    defaultReps: '10-14',
    weighted: true,
    cue: 'Elbows pinned to sides, zero torso momentum.',
  },
];

export const BUILTIN_TEMPLATES: WorkoutTemplate[] = [
  {
    id: 'builtin-upper-calisthenics',
    name: 'Pull-Ups · Dips · Hanging Abs',
    description: 'Compound upper-body calisthenics paired with hanging core work.',
    focus: 'Back · Chest · Core',
    isBuiltIn: true,
    exercises: [
      { slug: 'pull-ups', name: 'Strict Pull-Ups', equipment: 'pullup-station', muscle_group: 'back', target_sets: 4, target_reps: 12, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'chest-dips', name: 'Weighted Chest Dips', equipment: 'dip-station', muscle_group: 'chest', target_sets: 4, target_reps: 12, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'hanging-leg-raises', name: 'Hanging Leg Raises', equipment: 'pullup-station', muscle_group: 'core', target_sets: 4, target_reps: 12, target_weight_lb: 0, rest_seconds: 60 },
      { slug: 'db-hammer-curls', name: 'Dumbbell Hammer Curls', equipment: 'dumbbells', muscle_group: 'arms', target_sets: 3, target_reps: 12, target_weight_lb: 30, rest_seconds: 60 },
    ],
  },
  {
    id: 'builtin-lower-strength',
    name: 'Weighted Squats · Posterior · Core',
    description: 'Lower-body strength progression with posterior chain and hanging core.',
    focus: 'Legs · Glutes · Core',
    isBuiltIn: true,
    exercises: [
      { slug: 'weighted-squats', name: 'Weighted Squats', equipment: 'weighted-squat', muscle_group: 'legs', target_sets: 4, target_reps: 10, target_weight_lb: 95, rest_seconds: 120 },
      { slug: 'db-rdl', name: 'Dumbbell Romanian Deadlift', equipment: 'dumbbells', muscle_group: 'legs', target_sets: 3, target_reps: 12, target_weight_lb: 45, rest_seconds: 90 },
      { slug: 'bulgarian-split-squat', name: 'DB Bulgarian Split Squats', equipment: 'weighted-squat', muscle_group: 'legs', target_sets: 3, target_reps: 10, target_weight_lb: 30, rest_seconds: 90 },
      { slug: 'hanging-knee-twists', name: 'Hanging Oblique Knee Raises', equipment: 'pullup-station', muscle_group: 'core', target_sets: 3, target_reps: 14, target_weight_lb: 0, rest_seconds: 60 },
    ],
  },
  {
    id: 'builtin-upper-hypertrophy',
    name: 'Full Upper Body Split',
    description: 'Balanced pull-ups, overhead press, dips, rows, and lateral raises.',
    focus: 'Chest · Back · Shoulders · Arms',
    isBuiltIn: true,
    exercises: [
      { slug: 'pull-ups', name: 'Strict Pull-Ups', equipment: 'pullup-station', muscle_group: 'back', target_sets: 4, target_reps: 12, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'db-overhead-press', name: 'Dumbbell Overhead Press', equipment: 'dumbbells', muscle_group: 'shoulders', target_sets: 4, target_reps: 10, target_weight_lb: 35, rest_seconds: 90 },
      { slug: 'tricep-dips', name: 'Upright Tricep Dips', equipment: 'dip-station', muscle_group: 'arms', target_sets: 3, target_reps: 12, target_weight_lb: 0, rest_seconds: 75 },
      { slug: 'db-single-arm-row', name: 'Single-Arm Dumbbell Row', equipment: 'dumbbells', muscle_group: 'back', target_sets: 3, target_reps: 12, target_weight_lb: 50, rest_seconds: 75 },
      { slug: 'db-lateral-raises', name: 'Dumbbell Lateral Raises', equipment: 'dumbbells', muscle_group: 'shoulders', target_sets: 3, target_reps: 15, target_weight_lb: 15, rest_seconds: 45 },
    ],
  },
];

export function mergeExerciseCatalog(customRows: CustomExerciseRow[]): ExerciseDefinition[] {
  const customDefs: ExerciseDefinition[] = customRows.map((row) => {
    const eq = (['pullup-station', 'dip-station', 'dumbbells', 'weighted-squat', 'bodyweight'].includes(
      row.equipment,
    )
      ? row.equipment
      : 'dumbbells') as EquipmentType;
    const muscle = (['chest', 'back', 'shoulders', 'arms', 'core', 'legs'].includes(
      row.primary_muscle,
    )
      ? row.primary_muscle
      : 'core') as MuscleGroup;
    return {
      slug: row.slug,
      name: row.name,
      equipment: eq,
      equipmentLabel: EQUIPMENT_LABELS[eq],
      primaryMuscle: muscle,
      secondaryMuscles: [],
      defaultSets: row.default_sets,
      defaultReps: row.default_reps,
      weighted: row.weighted,
      cue: row.cue || 'Control tempo and full range of motion.',
      isCustom: true,
    };
  });
  return [...customDefs, ...EXERCISE_CATALOG];
}

export function estimate1RM(weightLb: number, reps: number): number {
  if (weightLb <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weightLb * 10) / 10;
  return Math.round(weightLb * (1 + reps / 30) * 10) / 10;
}

export function getRecoveryZone(score: number | null | undefined): RecoveryZone {
  if (score == null || !Number.isFinite(score)) return 'unknown';
  if (score >= 67) return 'green';
  if (score >= 34) return 'amber';
  return 'red';
}

export function computeMuscleReadiness(
  sessions: Array<WorkoutSession & { sets: WorkoutSet[] }>,
  nowMs = Date.now(),
): Record<MuscleGroup, MuscleReadiness> {
  const groups: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];
  const result = {} as Record<MuscleGroup, MuscleReadiness>;

  for (const group of groups) {
    let latestMs: number | null = null;
    let fatigue = 0;
    let recentSets = 0;

    for (const session of sessions) {
      const sessionMs = new Date(session.started_at).getTime();
      const hoursAgo = Math.max(0, (nowMs - sessionMs) / 3_600_000);
      if (hoursAgo > 72) continue;

      const decay = Math.max(0, 1 - hoursAgo / 72);
      const matchingSets = session.sets.filter((s) => s.muscle_group === group);
      const secondaryMatch = session.muscles_worked.includes(group) && matchingSets.length === 0;

      if (matchingSets.length > 0 || secondaryMatch) {
        if (latestMs === null || sessionMs > latestMs) {
          latestMs = sessionMs;
        }
        const setCount = matchingSets.length || 3;
        recentSets += setCount;
        fatigue += Math.min(75, setCount * 13) * decay;
      }
    }

    const readiness = Math.max(18, Math.min(100, Math.round(100 - fatigue)));
    const hoursSinceTrained =
      latestMs !== null ? Math.round(((nowMs - latestMs) / 3_600_000) * 10) / 10 : null;
    const status: MuscleReadiness['status'] =
      readiness >= 75 ? 'fresh' : readiness >= 48 ? 'recovering' : 'fatigued';

    result[group] = {
      group,
      label: MUSCLE_LABELS[group],
      readiness,
      hoursSinceTrained,
      status,
      recentSets,
    };
  }

  return result;
}

export function computeExerciseGhosts(
  sessions: Array<WorkoutSession & { sets: WorkoutSet[] }>,
): Record<string, ExerciseGhost> {
  const ghosts: Record<string, ExerciseGhost> = {};
  for (const session of sessions) {
    const bySlug = new Map<string, WorkoutSet[]>();
    for (const set of session.sets) {
      const arr = bySlug.get(set.exercise_slug) ?? [];
      arr.push(set);
      bySlug.set(set.exercise_slug, arr);
    }

    for (const [slug, sets] of bySlug.entries()) {
      if (ghosts[slug]) continue;
      const ordered = [...sets].sort((a, b) => a.set_number - b.set_number);
      const bestWeight = Math.max(...ordered.map((s) => Number(s.weight_lb || 0)));
      const bestReps = Math.max(...ordered.map((s) => s.reps));

      const summary =
        bestWeight > 0
          ? `${ordered.map((s) => s.reps).join(' · ')} @ ${bestWeight} lb`
          : `${ordered.map((s) => s.reps).join(' · ')} reps`;

      ghosts[slug] = {
        exerciseSlug: slug,
        lastDate: session.started_at,
        setsSummary: summary,
        bestReps,
        bestWeightLb: bestWeight,
      };
    }
  }
  return ghosts;
}

export function computeEffectiveWaterGoal(baseGoalMl: number, strain: number | null | undefined) {
  const safeStrain = typeof strain === 'number' && Number.isFinite(strain) ? strain : 0;
  const bonus = safeStrain > 8 ? Math.min(1500, Math.round(((safeStrain - 8) * 100) / 50) * 50) : 0;
  return {
    baseGoalMl,
    strainBonusMl: bonus,
    effectiveGoalMl: baseGoalMl + bonus,
  };
}
