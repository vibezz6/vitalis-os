import type {
  ActivityDayCell,
  AdaptiveMission,
  CustomExerciseRow,
  EquipmentType,
  ExerciseGhost,
  HabitLog,
  HydrationLog,
  MalexLevelInfo,
  MoodCorrelation,
  MuscleGroup,
  MuscleReadiness,
  PersonalNote,
  RecoveryZone,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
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
  isCustom?: boolean;
}

export interface HabitDefinition {
  key: string;
  label: string;
  shortLabel: string;
  category: 'fuel' | 'recovery' | 'mind';
  xp: number;
}

export const HABIT_DEFINITIONS: HabitDefinition[] = [
  { key: 'creatine', label: 'Creatine 5g', shortLabel: 'Creatine', category: 'fuel', xp: 15 },
  { key: 'protein_goal', label: 'Hit Protein Target', shortLabel: 'Protein', category: 'fuel', xp: 25 },
  { key: 'morning_sunlight', label: 'Morning Sunlight', shortLabel: 'Sunlight', category: 'recovery', xp: 15 },
  { key: 'mobility', label: '10m Mobility / Stretch', shortLabel: 'Mobility', category: 'recovery', xp: 20 },
  { key: 'no_late_caffeine', label: 'No Caffeine After 2PM', shortLabel: 'No Late Caff', category: 'recovery', xp: 20 },
  { key: 'deep_focus', label: '60m Deep Focus Block', shortLabel: 'Deep Focus', category: 'mind', xp: 25 },
];

export const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  chest: 'Chest',
  back: 'Back & Lats',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core & Abs',
  legs: 'Quads & Glutes',
};

export const EQUIPMENT_LABELS: Record<EquipmentType, string> = {
  'pullup-station': 'Pull-Up Machine',
  'dip-station': 'Dip Machine',
  'weighted-squat': 'Weighted Squat',
  dumbbells: 'Dumbbells',
  bodyweight: 'Bodyweight',
};

export const ROOM_GYM_EXERCISES: ExerciseDefinition[] = [
  {
    slug: 'pull-ups',
    name: 'Strict Pull-Ups',
    equipment: 'pullup-station',
    equipmentLabel: 'Pull-Up Machine',
    primaryMuscle: 'back',
    secondaryMuscles: ['arms', 'core'],
    defaultSets: 4,
    defaultReps: '8-15',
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
    cue: 'Curl pelvis up at the top, control descent with zero swing.',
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
    equipmentLabel: 'Weighted Squat',
    primaryMuscle: 'legs',
    secondaryMuscles: ['core'],
    defaultSets: 3,
    defaultReps: '10',
    weighted: true,
    cue: 'Control the drop, drive front glute smoothly to lockout.',
  },
  {
    slug: 'db-floor-press',
    name: 'Dumbbell Chest Press',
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

export const BUILTIN_ROOM_TEMPLATES: WorkoutTemplate[] = [
  {
    id: 'builtin-calisthenics-superset',
    name: 'Pull-Up + Dip + Hanging Abs Engine',
    description: 'Signature room-gym upper body & core gauntlet — chase reps and recover by live HR.',
    focus: 'Back · Chest · Core',
    isBuiltIn: true,
    exercises: [
      { slug: 'pull-ups', name: 'Strict Pull-Ups', equipment: 'pullup-station', muscle_group: 'back', target_sets: 4, target_reps: 15, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'chest-dips', name: 'Weighted Chest Dips', equipment: 'dip-station', muscle_group: 'chest', target_sets: 4, target_reps: 12, target_weight_lb: 0, rest_seconds: 90 },
      { slug: 'hanging-leg-raises', name: 'Hanging Leg Raises', equipment: 'pullup-station', muscle_group: 'core', target_sets: 4, target_reps: 12, target_weight_lb: 0, rest_seconds: 60 },
      { slug: 'db-hammer-curls', name: 'Dumbbell Hammer Curls', equipment: 'dumbbells', muscle_group: 'arms', target_sets: 3, target_reps: 12, target_weight_lb: 30, rest_seconds: 60 },
    ],
  },
  {
    id: 'builtin-heavy-legs-core',
    name: 'Weighted Squat + Posterior + Core',
    description: 'Heavy room lower-body power session paired with hanging core finishers.',
    focus: 'Legs · Glutes · Abs',
    isBuiltIn: true,
    exercises: [
      { slug: 'weighted-squats', name: 'Weighted Squats', equipment: 'weighted-squat', muscle_group: 'legs', target_sets: 4, target_reps: 10, target_weight_lb: 95, rest_seconds: 120 },
      { slug: 'db-rdl', name: 'Dumbbell Romanian Deadlift', equipment: 'dumbbells', muscle_group: 'legs', target_sets: 3, target_reps: 12, target_weight_lb: 45, rest_seconds: 90 },
      { slug: 'bulgarian-split-squat', name: 'DB Bulgarian Split Squats', equipment: 'weighted-squat', muscle_group: 'legs', target_sets: 3, target_reps: 10, target_weight_lb: 30, rest_seconds: 90 },
      { slug: 'hanging-knee-twists', name: 'Hanging Oblique Knee Raises', equipment: 'pullup-station', muscle_group: 'core', target_sets: 3, target_reps: 14, target_weight_lb: 0, rest_seconds: 60 },
    ],
  },
  {
    id: 'builtin-full-room-upper',
    name: 'Full Room Upper Destroyer',
    description: 'Pull-ups, dips, overhead presses, single-arm rows, and lateral raises.',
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
      cue: row.cue || 'Custom room-gym movement — control every rep.',
      isCustom: true,
    };
  });
  return [...customDefs, ...ROOM_GYM_EXERCISES];
}

export function estimate1RM(weightLb: number, reps: number): number {
  if (weightLb <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weightLb * 10) / 10;
  // Epley formula
  return Math.round(weightLb * (1 + reps / 30) * 10) / 10;
}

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
  // Sessions are sorted newest first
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
      const peakHrs = ordered.map((s) => s.peak_hr).filter((v): v is number => v != null);
      const avgPeakHr =
        peakHrs.length > 0
          ? Math.round(peakHrs.reduce((a, b) => a + b, 0) / peakHrs.length)
          : null;

      const summary =
        bestWeight > 0
          ? `${bestWeight} lb × ${ordered.map((s) => s.reps).join(', ')}`
          : `${ordered.map((s) => s.reps).join(', ')} reps`;

      ghosts[slug] = {
        exerciseSlug: slug,
        lastDate: session.started_at,
        setsSummary: summary,
        bestReps,
        bestWeightLb: bestWeight,
        avgPeakHr,
      };
    }
  }
  return ghosts;
}

export function computeMoodCorrelations(notes: PersonalNote[]): MoodCorrelation[] {
  const map = new Map<
    string,
    { count: number; rec: number[]; sleep: number[]; water: number[]; energy: number[] }
  >();

  for (const n of notes) {
    const mood = n.mood?.trim();
    if (!mood) continue;
    const entry = map.get(mood) ?? { count: 0, rec: [], sleep: [], water: [], energy: [] };
    entry.count += 1;
    if (n.recovery_snapshot != null) entry.rec.push(Number(n.recovery_snapshot));
    if (n.sleep_snapshot != null) entry.sleep.push(Number(n.sleep_snapshot));
    if (n.hydration_snapshot_ml != null) entry.water.push(n.hydration_snapshot_ml);
    if (n.energy_level != null) entry.energy.push(n.energy_level);
    map.set(mood, entry);
  }

  const avg = (arr: number[]) =>
    arr.length > 0 ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null;

  return Array.from(map.entries())
    .map(([mood, e]) => ({
      mood,
      noteCount: e.count,
      avgRecovery: avg(e.rec),
      avgSleep: avg(e.sleep),
      avgHydrationMl: e.water.length > 0 ? Math.round(e.water.reduce((a, b) => a + b, 0) / e.water.length) : null,
      avgEnergy: avg(e.energy),
    }))
    .sort((a, b) => (b.avgRecovery ?? 0) - (a.avgRecovery ?? 0));
}

const RANK_TITLES = [
  'Initiate',
  'Operator',
  'Vanguard',
  'Apex',
  'Titan',
  'Cyber-Athlete',
  'Overlord',
  'Malex Prime',
];

export function computeXpAndLevel(params: {
  totalSessions: number;
  totalSets: number;
  totalPrs: number;
  totalNotes: number;
  totalHabits: number;
}): MalexLevelInfo {
  const totalXp =
    params.totalSessions * 120 +
    params.totalSets * 15 +
    params.totalPrs * 100 +
    params.totalNotes * 25 +
    params.totalHabits * 20;

  const xpPerLevel = 400;
  const level = Math.floor(totalXp / xpPerLevel) + 1;
  const xpIntoLevel = totalXp % xpPerLevel;
  const rankTitle = RANK_TITLES[Math.min(RANK_TITLES.length - 1, Math.floor((level - 1) / 2))];

  return {
    level,
    rankTitle,
    totalXp,
    xpIntoLevel,
    xpForNextLevel: xpPerLevel,
    progressPct: Math.round((xpIntoLevel / xpPerLevel) * 100),
  };
}

export function computeActivityHeatmap(params: {
  sessions: WorkoutSession[];
  notes: PersonalNote[];
  habits: HabitLog[];
  hydrationLogs: HydrationLog[];
  baseWaterGoalMl: number;
}): ActivityDayCell[] {
  const days: ActivityDayCell[] = [];
  const today = new Date();
  const waterByDay = new Map<string, number>();
  for (const h of params.hydrationLogs) {
    waterByDay.set(h.day_date, (waterByDay.get(h.day_date) ?? 0) + h.amount_ml);
  }

  for (let i = 27; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const iso = d.toISOString().slice(0, 10);

    const workouts = params.sessions.filter((s) => s.started_at.slice(0, 10) === iso).length;
    const notes = params.notes.filter((n) => n.created_at.slice(0, 10) === iso).length;
    const habitsDone = params.habits.filter((h) => h.day_date === iso && h.completed).length;
    const hydrationHit = (waterByDay.get(iso) ?? 0) >= params.baseWaterGoalMl * 0.85;

    let score = 0;
    if (workouts > 0) score += 2;
    if (notes > 0) score += 1;
    if (habitsDone >= 3 || hydrationHit) score += 1;

    days.push({
      date: iso,
      workouts,
      notes,
      habitsDone,
      hydrationHit,
      score: Math.min(4, score),
    });
  }
  return days;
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
        'WHOOP recovery is Red. Flush blood flow, protect your CNS, and build core stability without grinding heavy reps.',
      recommendedFocus: 'Core Control & Light Mobility Pump',
      targetMuscles: ['core', 'shoulders'],
      exercises: [
        { slug: 'hanging-leg-raises', name: 'Hanging Leg Raises', equipment: 'pullup-station', sets: 3, reps: '8-10', note: 'Slow tempo, breathe through every rep.' },
        { slug: 'dip-bar-l-sit', name: 'Dip Bar L-Sit Hold (sec)', equipment: 'dip-station', sets: 3, reps: '15-20s', note: 'Isometric core + shoulder depression.' },
        { slug: 'db-lateral-raises', name: 'Dumbbell Lateral Raises', equipment: 'dumbbells', sets: 2, reps: '15', note: 'Light weight, crisp blood-flow pump.' },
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
          'Green WHOOP recovery + fresh legs. Load up weighted squats and finish on the pull-up station for hanging abs.',
        recommendedFocus: 'Weighted Squats + Pull-Up Station Core',
        targetMuscles: ['legs', 'core'],
        exercises: [
          { slug: 'weighted-squats', name: 'Weighted Squats', equipment: 'weighted-squat', sets: 4, reps: '8-10', note: 'Chase progressive overload today.' },
          { slug: 'db-rdl', name: 'Dumbbell Romanian Deadlift', equipment: 'dumbbells', sets: 3, reps: '10-12', note: 'Controlled hinge, lock posterior chain.' },
          { slug: 'hanging-leg-raises', name: 'Hanging Leg Raises', equipment: 'pullup-station', sets: 4, reps: '12-15', note: 'Strict reps, zero swing.' },
        ],
      };
    }

    return {
      tier: 'push-pr',
      headline: 'SYSTEM PRIMED · ROOM-GYM PR SESSION',
      subtitle:
        'Green WHOOP recovery detected. Pair live Bluetooth HR and chase PRs across pull-ups, dips, and weighted squats.',
      recommendedFocus: 'Compound Upper + Hanging Core',
      targetMuscles: topFresh,
      exercises: [
        { slug: 'pull-ups', name: 'Strict Pull-Ups', equipment: 'pullup-station', sets: 4, reps: '12-15', note: 'Rest until live HR drops back into Zone 2.' },
        { slug: 'chest-dips', name: 'Weighted Chest Dips', equipment: 'dip-station', sets: 4, reps: '10-12', note: 'Full depth, controlled eccentric.' },
        { slug: 'weighted-squats', name: 'Weighted Squats', equipment: 'weighted-squat', sets: 4, reps: '10', note: 'Heavy crisp sets.' },
        { slug: 'hanging-leg-raises', name: 'Hanging Leg Raises', equipment: 'pullup-station', sets: 3, reps: '12-15', note: 'Core finisher on the pull-up station.' },
      ],
    };
  }

  return {
    tier: 'steady-build',
    headline: 'CALIBRATED HYPERTROPHY · STEADY BUILD',
    subtitle:
      'Yellow WHOOP recovery. Leave 1–2 reps in reserve, nail crisp form on your freshest muscle groups, and hydrate aggressively.',
    recommendedFocus: 'Controlled Dumbbell + Calisthenics Volume',
    targetMuscles: topFresh,
    exercises: [
      { slug: 'db-single-arm-row', name: 'Single-Arm Dumbbell Row', equipment: 'dumbbells', sets: 3, reps: '10-12', note: 'Clean stretch and squeeze, RPE 7.5.' },
      { slug: 'db-overhead-press', name: 'Dumbbell Overhead Press', equipment: 'dumbbells', sets: 3, reps: '10', note: 'Controlled tempo, zero lower-back arch.' },
      { slug: 'tricep-dips', name: 'Upright Tricep Dips', equipment: 'dip-station', sets: 3, reps: '10-12', note: 'Smooth lockout.' },
      { slug: 'hanging-knee-twists', name: 'Hanging Oblique Knee Raises', equipment: 'pullup-station', sets: 3, reps: '14', note: 'Dialed-in core engagement.' },
    ],
  };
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
