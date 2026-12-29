import type {
  CustomExerciseRow,
  EquipmentType,
  ExerciseGhost,
  ExerciseUnit,
  LoadType,
  MuscleGroup,
  MuscleRecency,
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
  loadType: LoadType;
  unit: ExerciseUnit;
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
    loadType: 'added',
    unit: 'reps',
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Full dead hang at bottom, drive elbows down toward ribs.',
  },
  {
    slug: 'chin-ups',
    name: 'Chin-Ups',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Bar',
    primaryMuscle: 'arms',
    secondaryMuscles: ['back'],
    loadType: 'added',
    unit: 'reps',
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
    loadType: 'added',
    unit: 'reps',
    defaultSets: 3,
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
    loadType: 'bodyweight',
    unit: 'reps',
    defaultSets: 3,
    defaultReps: '12-16',
    weighted: false,
    cue: 'Drive knees smoothly toward alternate elbows.',
  },
  {
    slug: 'chest-dips',
    name: 'Chest Dips',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Station',
    primaryMuscle: 'chest',
    secondaryMuscles: ['arms', 'shoulders'],
    loadType: 'added',
    unit: 'reps',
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
    loadType: 'added',
    unit: 'reps',
    defaultSets: 3,
    defaultReps: '10-15',
    weighted: true,
    cue: 'Stay vertical and lock out triceps smoothly.',
  },
  {
    slug: 'dip-bar-l-sit',
    name: 'Dip Bar L-Sit Hold',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Station',
    primaryMuscle: 'core',
    secondaryMuscles: ['shoulders'],
    loadType: 'bodyweight',
    unit: 'sec',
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
    loadType: 'total',
    unit: 'reps',
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Brace core, reach full depth, drive evenly through mid-foot.',
  },
  {
    slug: 'bulgarian-split-squat',
    name: 'DB Bulgarian Split Squats (per leg)',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'legs',
    secondaryMuscles: ['core'],
    loadType: 'per_hand',
    unit: 'reps',
    defaultSets: 3,
    defaultReps: '8-10',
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
    loadType: 'per_hand',
    unit: 'reps',
    defaultSets: 4,
    defaultReps: '8-12',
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
    loadType: 'per_hand',
    unit: 'reps',
    defaultSets: 3,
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
    loadType: 'per_hand',
    unit: 'reps',
    defaultSets: 3,
    defaultReps: '12-16',
    weighted: true,
    cue: 'Lead with elbows, soft bend, brief pause at shoulder height.',
  },
  {
    slug: 'db-single-arm-row',
    name: 'Single-Arm Dumbbell Row (per side)',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'back',
    secondaryMuscles: ['arms'],
    loadType: 'total',
    unit: 'reps',
    defaultSets: 3,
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
    loadType: 'per_hand',
    unit: 'reps',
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
    loadType: 'per_hand',
    unit: 'reps',
    defaultSets: 3,
    defaultReps: '10-14',
    weighted: true,
    cue: 'Elbows pinned to sides, zero torso momentum.',
  },
  {
    slug: 'push-ups',
    name: 'Push-Ups',
    equipment: 'bodyweight',
    equipmentLabel: 'Bodyweight',
    primaryMuscle: 'chest',
    secondaryMuscles: ['arms', 'shoulders', 'core'],
    loadType: 'added',
    unit: 'reps',
    defaultSets: 3,
    defaultReps: '12-20',
    weighted: false,
    cue: 'Straight torso line, chest touches near floor, full lockout.',
  },
  {
    slug: 'plank-hold',
    name: 'Forearm Plank',
    equipment: 'bodyweight',
    equipmentLabel: 'Bodyweight',
    primaryMuscle: 'core',
    secondaryMuscles: ['shoulders'],
    loadType: 'bodyweight',
    unit: 'sec',
    defaultSets: 3,
    defaultReps: '45-60',
    weighted: false,
    cue: 'Ribs tucked, glutes squeezed, steady nasal breathing.',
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
      { slug: 'pull-ups', name: 'Strict Pull-Ups', equipment: 'pullup-station', muscle_group: 'back', load_type: 'added', unit: 'reps', target_sets: 3, target_reps: 10, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'chest-dips', name: 'Chest Dips', equipment: 'dip-station', muscle_group: 'chest', load_type: 'added', unit: 'reps', target_sets: 3, target_reps: 10, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'hanging-leg-raises', name: 'Hanging Leg Raises', equipment: 'pullup-station', muscle_group: 'core', load_type: 'added', unit: 'reps', target_sets: 3, target_reps: 12, target_weight_lb: 0, rest_seconds: 60 },
      { slug: 'db-hammer-curls', name: 'Dumbbell Hammer Curls', equipment: 'dumbbells', muscle_group: 'arms', load_type: 'per_hand', unit: 'reps', target_sets: 3, target_reps: 12, target_weight_lb: 0, rest_seconds: 60 },
    ],
  },
  {
    id: 'builtin-lower-strength',
    name: 'Weighted Squats · Posterior · Core',
    description: 'Lower-body strength progression with posterior chain and hanging core.',
    focus: 'Legs · Glutes · Core',
    isBuiltIn: true,
    exercises: [
      { slug: 'weighted-squats', name: 'Weighted Squats', equipment: 'weighted-squat', muscle_group: 'legs', load_type: 'total', unit: 'reps', target_sets: 4, target_reps: 8, target_weight_lb: 0, rest_seconds: 120 },
      { slug: 'db-rdl', name: 'Dumbbell Romanian Deadlift', equipment: 'dumbbells', muscle_group: 'legs', load_type: 'per_hand', unit: 'reps', target_sets: 3, target_reps: 10, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'bulgarian-split-squat', name: 'DB Bulgarian Split Squats (per leg)', equipment: 'dumbbells', muscle_group: 'legs', load_type: 'per_hand', unit: 'reps', target_sets: 3, target_reps: 10, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'hanging-knee-twists', name: 'Hanging Oblique Knee Raises', equipment: 'pullup-station', muscle_group: 'core', load_type: 'bodyweight', unit: 'reps', target_sets: 3, target_reps: 12, target_weight_lb: 0, rest_seconds: 60 },
    ],
  },
  {
    id: 'builtin-upper-hypertrophy',
    name: 'Full Upper Body Split',
    description: 'Balanced pull-ups, overhead press, dips, rows, and lateral raises.',
    focus: 'Chest · Back · Shoulders · Arms',
    isBuiltIn: true,
    exercises: [
      { slug: 'pull-ups', name: 'Strict Pull-Ups', equipment: 'pullup-station', muscle_group: 'back', load_type: 'added', unit: 'reps', target_sets: 3, target_reps: 10, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'db-overhead-press', name: 'Dumbbell Overhead Press', equipment: 'dumbbells', muscle_group: 'shoulders', load_type: 'per_hand', unit: 'reps', target_sets: 3, target_reps: 10, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'tricep-dips', name: 'Upright Tricep Dips', equipment: 'dip-station', muscle_group: 'arms', load_type: 'added', unit: 'reps', target_sets: 3, target_reps: 12, target_weight_lb: 0, rest_seconds: 75 },
      { slug: 'db-single-arm-row', name: 'Single-Arm Dumbbell Row (per side)', equipment: 'dumbbells', muscle_group: 'back', load_type: 'total', unit: 'reps', target_sets: 3, target_reps: 12, target_weight_lb: 0, rest_seconds: 75 },
      { slug: 'db-lateral-raises', name: 'Dumbbell Lateral Raises', equipment: 'dumbbells', muscle_group: 'shoulders', load_type: 'per_hand', unit: 'reps', target_sets: 3, target_reps: 15, target_weight_lb: 0, rest_seconds: 45 },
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
    const loadType: LoadType = !row.weighted
      ? 'bodyweight'
      : eq === 'dumbbells'
        ? 'per_hand'
        : eq === 'pullup-station' || eq === 'dip-station'
          ? 'added'
          : 'total';
    const unit: ExerciseUnit = /\(sec\)|\bhold\b|\bplank\b/i.test(row.name) ? 'sec' : 'reps';
    return {
      slug: row.slug,
      name: row.name,
      equipment: eq,
      equipmentLabel: EQUIPMENT_LABELS[eq],
      primaryMuscle: muscle,
      secondaryMuscles: [],
      loadType,
      unit,
      defaultSets: row.default_sets,
      defaultReps: row.default_reps,
      weighted: row.weighted,
      cue: row.cue || 'Control tempo and full range of motion.',
      isCustom: true,
    };
  });
  return [...customDefs, ...EXERCISE_CATALOG];
}

export function computeSetVolumeLb(params: {
  reps: number;
  weightLb: number;
  loadType: LoadType;
  unit: ExerciseUnit;
}): number {
  if (params.unit === 'sec' || params.loadType === 'bodyweight' || params.weightLb <= 0) {
    return 0;
  }
  const effectiveWeight = params.loadType === 'per_hand' ? params.weightLb * 2 : params.weightLb;
  return Math.round(params.reps * effectiveWeight * 10) / 10;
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

export function computeMuscleRecency(
  sessions: Array<WorkoutSession & { sets: WorkoutSet[] }>,
  todayDate: string,
  nowMs = Date.now(),
): Record<MuscleGroup, MuscleRecency> {
  const groups: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];
  const result = {} as Record<MuscleGroup, MuscleRecency>;
  const todayMs = Date.parse(`${todayDate}T12:00:00Z`);

  for (const group of groups) {
    let latestMs: number | null = null;
    let latestDate: string | null = null;
    let recentSets7d = 0;

    for (const session of sessions) {
      const sessionMs = Date.parse(session.started_at);
      const matchingSets = session.sets.filter((s) => s.muscle_group === group);
      const secondaryMatch = session.muscles_worked.includes(group) && matchingSets.length === 0;

      if (matchingSets.length > 0 || secondaryMatch) {
        if (latestMs === null || sessionMs > latestMs) {
          latestMs = sessionMs;
          latestDate = session.day_date;
        }
        const hoursAgo = Math.max(0, (nowMs - sessionMs) / 3_600_000);
        if (hoursAgo <= 168) {
          recentSets7d += matchingSets.length || 2;
        }
      }
    }

    const hoursSinceTrained =
      latestMs !== null ? Math.round(((nowMs - latestMs) / 3_600_000) * 10) / 10 : null;
    const daysSinceTrained =
      latestDate !== null
        ? Math.max(0, Math.round((todayMs - Date.parse(`${latestDate}T12:00:00Z`)) / 86_400_000))
        : null;

    result[group] = {
      group,
      label: MUSCLE_LABELS[group],
      daysSinceTrained,
      hoursSinceTrained,
      lastTrainedDate: latestDate,
      recentSets7d,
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
      const unit: ExerciseUnit = ordered[0]?.unit === 'sec' ? 'sec' : 'reps';
      const loadType: LoadType =
        ordered[0]?.load_type === 'bodyweight' ||
        ordered[0]?.load_type === 'added' ||
        ordered[0]?.load_type === 'per_hand' ||
        ordered[0]?.load_type === 'total'
          ? ordered[0].load_type
          : bestWeight > 0
            ? 'total'
            : 'bodyweight';

      const allSameWeight = ordered.every(
        (s) => Number(s.weight_lb || 0) === Number(ordered[0].weight_lb || 0),
      );
      const unitSuffix = unit === 'sec' ? 's' : ' reps';
      const summary =
        bestWeight > 0 && allSameWeight
          ? `${ordered.map((s) => s.reps).join(' · ')} @ ${bestWeight} lb`
          : bestWeight > 0
            ? ordered
                .map((s) => `${Number(s.weight_lb || 0)}×${s.reps}`)
                .join(' · ') + ' lb'
            : `${ordered.map((s) => s.reps).join(' · ')}${unitSuffix}`;

      ghosts[slug] = {
        exerciseSlug: slug,
        lastDate: session.day_date,
        setsSummary: summary,
        bestReps,
        bestWeightLb: bestWeight,
        unit,
        loadType,
        lastSets: ordered.map((s) => ({
          reps: s.reps,
          weightLb: Number(s.weight_lb || 0),
        })),
      };
    }
  }
  return ghosts;
}
