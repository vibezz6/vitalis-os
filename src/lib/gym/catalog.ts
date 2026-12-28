import type {
  AdaptiveMission,
  EquipmentType,
  MuscleGroup,
  MuscleReadiness,
  RecoveryZone,
  WorkoutSession,
  WorkoutSet,
} from '@/types/vitalis';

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
}

export const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  chest: 'Chest',
  back: 'Back & Lats',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core & Abs',
  legs: 'Quads & Glutes',
};

export const ROOM_GYM_EXERCISES: ExerciseDefinition[] = [
  // Pull-Up Machine (Back, Biceps & Hanging Abs!)
  {
    slug: 'pull-ups',
    name: 'Strict Pull-Ups',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Machine',
    primaryMuscle: 'back',
    secondaryMuscles: ['arms', 'core'],
    defaultSets: 4,
    defaultReps: '6-10',
    weighted: true,
    cue: 'Full dead hang at bottom, drive elbows down to ribs.',
  },
  {
    slug: 'chin-ups',
    name: 'Weighted Chin-Ups',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Machine',
    primaryMuscle: 'arms',
    secondaryMuscles: ['back'],
    defaultSets: 3,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Supinated grip, squeeze biceps hard at the top.',
  },
  {
    slug: 'hanging-leg-raises',
    name: 'Hanging Leg Raises',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Machine',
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
    equipmentLabel: 'Pull-Up Machine',
    primaryMuscle: 'core',
    secondaryMuscles: [],
    defaultSets: 3,
    defaultReps: '12-16',
    weighted: false,
    cue: 'Drive knees toward alternate elbows for deep oblique burn.',
  },

  // Dip Machine (Chest, Triceps, Shoulders, L-Sits)
  {
    slug: 'chest-dips',
    name: 'Weighted Chest Dips',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Machine',
    primaryMuscle: 'chest',
    secondaryMuscles: ['arms', 'shoulders'],
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Slight forward torso lean, lower until shoulders dip below elbows.',
  },
  {
    slug: 'tricep-dips',
    name: 'Upright Tricep Dips',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Machine',
    primaryMuscle: 'arms',
    secondaryMuscles: ['chest'],
    defaultSets: 3,
    defaultReps: '10-15',
    weighted: true,
    cue: 'Stay tall and vertical, lock out triceps cleanly.',
  },
  {
    slug: 'dip-bar-l-sit',
    name: 'Dip Bar L-Sit Hold (sec)',
    equipment: 'dip-station',
    equipmentLabel: 'Dip Machine',
    primaryMuscle: 'core',
    secondaryMuscles: ['shoulders'],
    defaultSets: 3,
    defaultReps: '20-35',
    weighted: false,
    cue: 'Depress shoulders away from ears, legs locked straight out.',
  },

  // Weighted Squats (Legs & Glutes)
  {
    slug: 'weighted-squats',
    name: 'Weighted Squats',
    equipment: 'weighted-squat',
    equipmentLabel: 'Weighted Squat',
    primaryMuscle: 'legs',
    secondaryMuscles: ['core'],
    defaultSets: 4,
    defaultReps: '8-12',
    weighted: true,
    cue: 'Brace core, hit parallel depth, drive powerfully through mid-foot.',
  },
  {
    slug: 'bulgarian-split-squat',
    name: 'DB Bulgarian Split Squats',
    equipment: 'weighted-squat',
    equipmentLabel: 'Weighted Squat + DB',
    primaryMuscle: 'legs',
    secondaryMuscles: ['core'],
    defaultSets: 3,
    defaultReps: '10/leg',
    weighted: true,
    cue: 'Control the drop, drive front glute smoothly to lockout.',
  },

  // Dumbbells (Full-Body Arsenal)
  {
    slug: 'db-floor-press',
    name: 'Dumbbell Floor / Chest Press',
    equipment: 'dumbbells',
    equipmentLabel: 'Dumbbells',
    primaryMuscle: 'chest',
    secondaryMuscles: ['arms', 'shoulders'],
    defaultSets: 4,
    defaultReps: '10-12',
    weighted: true,
    cue: '45-degree elbow path, explosive press, slow eccentric.',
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
    cue: 'Ribs down, glutes tight, press straight over mid-skull.',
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
    cue: 'Lead with elbows, soft bend, pause briefly at shoulder height.',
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
    cue: 'Pull dumbbell toward your hip pocket, feel full lat stretch.',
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
    cue: 'Push hips back, flat spine, feel deep hamstring tension.',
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
    cue: 'Elbows pinned to sides, zero momentum, squeeze brachialis.',
  },
];

export function getRecoveryZone(score: number | null | undefined): RecoveryZone {
  if (score == null) return 'green';
  if (score >= 67) return 'green';
  if (score >= 34) return 'yellow';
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
        // 4 sets within the last few hours creates ~52% fatigue, recovering cleanly over 48-72h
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

export function buildAdaptiveMission(
  recoveryScore: number | null | undefined,
  readiness: Record<MuscleGroup, MuscleReadiness>,
): AdaptiveMission {
  const zone = getRecoveryZone(recoveryScore);
  const sortedFresh = (Object.values(readiness) as MuscleReadiness[]).sort(
    (a, b) => b.readiness - a.readiness,
  );
  const topFresh = sortedFresh.slice(0, 3).map((m) => m.group);

  if (zone === 'red') {
    return {
      tier: 'active-recovery',
      headline: 'ACTIVE RECOVERY PROTOCOL',
      subtitle:
        'WHOOP recovery is in the Red zone. Flush blood flow, protect your CNS, and build core stability without grinding heavy reps.',
      recommendedFocus: 'Core Control & Light Mobility Pump',
      targetMuscles: ['core', 'shoulders'],
      exercises: [
        {
          slug: 'hanging-leg-raises',
          name: 'Hanging Leg Raises',
          equipment: 'pullup-station',
          sets: 3,
          reps: '8-10',
          note: 'Slow tempo, breathe through every rep.',
        },
        {
          slug: 'dip-bar-l-sit',
          name: 'Dip Bar L-Sit Hold (sec)',
          equipment: 'dip-station',
          sets: 3,
          reps: '15-20s',
          note: 'Isometric core + shoulder depression.',
        },
        {
          slug: 'db-lateral-raises',
          name: 'Dumbbell Lateral Raises',
          equipment: 'dumbbells',
          sets: 2,
          reps: '15',
          note: 'Light weight, crisp blood-flow pump.',
        },
      ],
    };
  }

  const legsFresh = readiness.legs.readiness >= 75;
  const upperPushFresh = (readiness.chest.readiness + readiness.shoulders.readiness) / 2 >= 72;

  if (zone === 'green') {
    if (legsFresh && !upperPushFresh) {
      return {
        tier: 'push-pr',
        headline: 'SYSTEM PRIMED · LOWER POWER + CORE',
        subtitle:
          'Green WHOOP recovery + fresh legs. Load up weighted squats and finish on the pull-up bar for hanging abs.',
        recommendedFocus: 'Weighted Squats + Pull-Up Station Core',
        targetMuscles: ['legs', 'core'],
        exercises: [
          {
            slug: 'weighted-squats',
            name: 'Weighted Squats',
            equipment: 'weighted-squat',
            sets: 4,
            reps: '8-10',
            note: 'Go for progressive overload today.',
          },
          {
            slug: 'db-rdl',
            name: 'Dumbbell Romanian Deadlift',
            equipment: 'dumbbells',
            sets: 3,
            reps: '10-12',
            note: 'Controlled hinge, lock posterior chain.',
          },
          {
            slug: 'hanging-leg-raises',
            name: 'Hanging Leg Raises',
            equipment: 'pullup-station',
            sets: 4,
            reps: '12-15',
            note: 'Strict reps, zero swing.',
          },
        ],
      };
    }

    return {
      tier: 'push-pr',
      headline: 'SYSTEM PRIMED · ROOM-GYM PR SESSION',
      subtitle:
        'Green WHOOP recovery detected. Your nervous system is ready to chase progressive overload across pull-ups, dips, and squats.',
      recommendedFocus: 'Compound Upper + Hanging Core',
      targetMuscles: topFresh,
      exercises: [
        {
          slug: 'pull-ups',
          name: 'Strict Pull-Ups',
          equipment: 'pullup-station',
          sets: 4,
          reps: '8-10',
          note: 'Rest until live HR drops below Zone 2.',
        },
        {
          slug: 'chest-dips',
          name: 'Weighted Chest Dips',
          equipment: 'dip-station',
          sets: 4,
          reps: '8-12',
          note: 'Full depth, controlled eccentric.',
        },
        {
          slug: 'weighted-squats',
          name: 'Weighted Squats',
          equipment: 'weighted-squat',
          sets: 4,
          reps: '10',
          note: 'Heavy crisp sets.',
        },
        {
          slug: 'hanging-leg-raises',
          name: 'Hanging Leg Raises',
          equipment: 'pullup-station',
          sets: 3,
          reps: '12-15',
          note: 'Core finisher on the pull-up station.',
        },
      ],
    };
  }

  return {
    tier: 'steady-build',
    headline: 'CALIBRATED HYPERTROPHY · STEADY BUILD',
    subtitle:
      'Yellow WHOOP recovery. Keep 1–2 reps in reserve, nail clean form on your freshest muscle groups, and hydrate aggressively.',
    recommendedFocus: 'Controlled Dumbbell + Calisthenics Volume',
    targetMuscles: topFresh,
    exercises: [
      {
        slug: 'db-single-arm-row',
        name: 'Single-Arm Dumbbell Row',
        equipment: 'dumbbells',
        sets: 3,
        reps: '10-12',
        note: 'Clean stretch and squeeze, RPE 7.5.',
      },
      {
        slug: 'db-overhead-press',
        name: 'Dumbbell Overhead Press',
        equipment: 'dumbbells',
        sets: 3,
        reps: '10',
        note: 'Controlled tempo, zero lower-back arch.',
      },
      {
        slug: 'tricep-dips',
        name: 'Upright Tricep Dips',
        equipment: 'dip-station',
        sets: 3,
        reps: '10-12',
        note: 'Smooth lockout.',
      },
      {
        slug: 'hanging-knee-twists',
        name: 'Hanging Oblique Knee Raises',
        equipment: 'pullup-station',
        sets: 3,
        reps: '14',
        note: 'Dialed-in core engagement.',
      },
    ],
  };
}

export function computeEffectiveWaterGoal(baseGoalMl: number, strain: number | null | undefined) {
  const safeStrain = typeof strain === 'number' && Number.isFinite(strain) ? strain : 0;
  // Add +100ml per strain point above 8, capped at +1500ml
  const bonus = safeStrain > 8 ? Math.min(1500, Math.round(((safeStrain - 8) * 100) / 50) * 50) : 0;
  return {
    baseGoalMl,
    strainBonusMl: bonus,
    effectiveGoalMl: baseGoalMl + bonus,
  };
}
