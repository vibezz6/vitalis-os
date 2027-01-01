import type {
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
} from 'react';
import {
  formatDateInTimeZone,
  formatTime24,
  getHourInTimeZone,
  getTimeOfDayFromHour,
} from '@/lib/format';
import {
  EQUIPMENT_LABELS,
  MUSCLE_LABELS,
  computeSetVolumeLb,
  type ExerciseDefinition,
} from '@/lib/gym/catalog';
import type {
  BenchmarkUnit,
  EquipmentType,
  Exercise1RMTrajectory,
  ExerciseGhost,
  ExerciseUnit,
  LoadType,
  MuscleGroup,
  PersonalInsights,
  PersonalRecord,
  TemplateExerciseItem,
  TimeOfDay,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/os';

export type SessionWithSets = WorkoutSession & { sets: WorkoutSet[] };
export type FeedFilter = 'all' | TimeOfDay;
export type UtilityPanel = 'add' | 'custom' | null;

export interface DraftSet {
  key: string;
  weight: string;
  reps: string;
  done: boolean;
  hintWeight: string;
  hintReps: string;
  isWarmup?: boolean;
}

export interface DraftExercise {
  key: string;
  slug: string;
  name: string;
  equipment: EquipmentType;
  muscle: MuscleGroup;
  loadType: LoadType;
  unit: ExerciseUnit;
  cue: string;
  repRange: string;
  restSeconds: number;
  addWeight: boolean;
  sets: DraftSet[];
}

export interface WorkoutDraft {
  sessionId: string;
  startedAt: string;
  title: string;
  focus: string | null;
  recoveryAtStart: number | null;
  edited: boolean;
  saveAsTemplate: boolean;
  templateName: string;
  lastSetDoneAt?: number | null;
  restTargetSec?: number;
  restPausedAt?: number | null;
  exercises: DraftExercise[];
}

export interface NewPr {
  exerciseSlug: string;
  exerciseName: string;
  reason: string;
}

export interface SessionSummary {
  dayDate: string;
  title: string;
  setsCompleted: number;
  totalReps: number;
  volumeLb: number;
  muscles: string[];
  newPrs: NewPr[];
  templateNote: string | null;
}

export interface SetPayload {
  exercise_slug: string;
  exercise_name: string;
  equipment: EquipmentType;
  muscle_group: MuscleGroup;
  load_type: LoadType;
  unit: ExerciseUnit;
  set_number: number;
  reps: number;
  weight_lb: number;
  rpe?: number | null;
  is_warmup?: boolean;
}

export interface EditSetDraft {
  key: string;
  exercise_slug: string;
  exercise_name: string;
  equipment: string;
  muscle_group: MuscleGroup;
  load_type: LoadType;
  unit: ExerciseUnit;
  set_number: number;
  reps: string;
  weight_lb: string;
  rpe: number | null;
  isWarmup: boolean;
}

export interface SetHints {
  weight: string;
  reps: string;
  repsValue: string;
}

export type PendingAction =
  | { kind: 'discard' }
  | { kind: 'switch' }
  | { kind: 'repeat'; session: SessionWithSets }
  | { kind: 'whoop'; workout: WhoopWorkout };

export type RecoveryStartMode = 'full' | 'amber' | 'red';

export const STRAIN_CIRCUMFERENCE = 2 * Math.PI * 26;
export const FEED_PAGE_SIZE = 6;
export const MAX_SETS_PER_EXERCISE = 20;
export const BENCHMARK_UNITS: BenchmarkUnit[] = ['reps', 'sec', 'min', 'lb', 'mi', 'km', 'm'];

export const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

export const FEED_FILTERS: Array<{ value: FeedFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'night', label: 'Night' },
];

export const RECENCY_GROUPS: Array<{ group: MuscleGroup; label: string }> = [
  { group: 'chest', label: 'Chest' },
  { group: 'back', label: 'Back' },
  { group: 'shoulders', label: 'Shoulders' },
  { group: 'arms', label: 'Arms' },
  { group: 'legs', label: 'Legs' },
  { group: 'core', label: 'Core' },
];

export const SESSION_RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const DEFAULT_REST_TARGET_SEC = 90;

export const EQUIPMENT_OPTIONS = Object.keys(EQUIPMENT_LABELS) as EquipmentType[];
export const MUSCLE_OPTIONS = Object.keys(MUSCLE_LABELS) as MuscleGroup[];

export const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
export const inputClass =
  `min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] sm:text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline ${FOCUS_CLASS}`;
export const labelClass = 'font-body text-xs text-on-surface-muted';
export const quietButtonClass =
  `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
export const textButtonClass =
  `inline-flex min-h-11 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
export const primaryButtonClass =
  `inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-5 py-2 font-body text-sm font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:opacity-50 ${FOCUS_CLASS}`;
export const setInputClass =
  `h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest px-2 text-center font-mono text-[16px] sm:text-[14px] tabular-nums text-on-surface placeholder:text-on-surface-muted/70 focus:border-outline ${FOCUS_CLASS}`;
export const STRENGTH_SPORT_RE = /weight|strength|functional|crossfit|powerlift|bodybuild|calisthenic/i;

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function toNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function isTimeOfDay(value: string | null | undefined): value is TimeOfDay {
  return value === 'morning' || value === 'afternoon' || value === 'evening' || value === 'night';
}

export function isLoadType(value: unknown): value is LoadType {
  return value === 'bodyweight' || value === 'added' || value === 'per_hand' || value === 'total';
}

export function safeUnit(value: unknown): ExerciseUnit {
  return value === 'sec' ? 'sec' : 'reps';
}

export function safeEquipment(value: string | null | undefined): EquipmentType {
  return value && (EQUIPMENT_OPTIONS as string[]).includes(value)
    ? (value as EquipmentType)
    : 'bodyweight';
}

export function safeMuscle(value: string | null | undefined): MuscleGroup {
  return value && (MUSCLE_OPTIONS as string[]).includes(value) ? (value as MuscleGroup) : 'core';
}

export function muscleLabel(value: string): string {
  return RECENCY_GROUPS.find((item) => item.group === value)?.label ?? value;
}

export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function firstNumber(text: string, fallback: number): number {
  const match = /\d+/.exec(text);
  return match ? Number(match[0]) : fallback;
}

export function formatWeight(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

export function sanitizeWeight(raw: string): string {
  const cleaned = raw.replace(',', '.').replace(/[^\d.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  return (rest.length > 0 ? `${whole}.${rest.join('').slice(0, 2)}` : whole).slice(0, 7);
}

export function sanitizeReps(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function recoveryTemplateCue(score: number): string {
  if (score >= 67) return 'Green recovery — ready for full template volume';
  if (score >= 34) return 'Amber recovery — start full or drop 1 set';
  return 'Red recovery — start full or drop 1 set at ~80% load';
}

export function recoveryStartZone(score: number | null): 'green' | 'amber' | 'red' | null {
  if (score == null || !Number.isFinite(score)) return null;
  if (score >= 67) return 'green';
  if (score >= 34) return 'amber';
  return 'red';
}

export function roundTo2_5(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.max(0, Math.round(value / 2.5) * 2.5);
}

export function parseTargetReps(repRange: string, fallback = 0): number {
  const matches = repRange.match(/\d+/g);
  if (!matches || matches.length === 0) return fallback;
  return Math.max(...matches.map((part) => Number(part)).filter((n) => Number.isFinite(n) && n > 0), fallback);
}

export function lastGhostWeightLb(ghost: ExerciseGhost | undefined): number {
  if (!ghost) return 0;
  for (let i = ghost.lastSets.length - 1; i >= 0; i -= 1) {
    if (ghost.lastSets[i].weightLb > 0) return ghost.lastSets[i].weightLb;
  }
  return ghost.bestWeightLb > 0 ? ghost.bestWeightLb : 0;
}

export function applyRecoveryPreview(
  exercise: DraftExercise,
  item: TemplateExerciseItem,
  ghost: ExerciseGhost | undefined,
  mode: RecoveryStartMode,
): DraftExercise {
  if (mode === 'full') return exercise;
  const reducedCount = Math.max(1, exercise.sets.length - 1);
  const next: DraftExercise = { ...exercise, sets: exercise.sets.slice(0, reducedCount) };
  if (mode !== 'red') return next;

  const loadType = effectiveLoadType(next);
  const targetReps = toNumber(item.target_reps) ?? parseTargetReps(next.repRange, 0);
  const reducedReps = targetReps > 0 ? Math.max(1, Math.round(targetReps * 0.8)) : 0;
  const sourceWeight =
    (toNumber(item.target_weight_lb) ?? 0) > 0 ? Number(item.target_weight_lb) : lastGhostWeightLb(ghost);
  const reducedWeight = loadType === 'bodyweight' ? 0 : roundTo2_5(sourceWeight * 0.8);

  return {
    ...next,
    repRange: loadType === 'bodyweight' && reducedReps > 0 ? String(reducedReps) : next.repRange,
    sets: next.sets.map((set) => ({
      ...set,
      hintWeight: reducedWeight > 0 ? formatWeight(reducedWeight) : set.hintWeight,
      hintReps:
        loadType === 'bodyweight' && reducedReps > 0
          ? String(reducedReps)
          : set.hintReps,
    })),
  };
}

export function allLastSetsHitTarget(ghost: ExerciseGhost | undefined, targetReps: number): boolean {
  if (!ghost || ghost.lastSets.length === 0 || targetReps <= 0) return false;
  return ghost.lastSets.every((set) => set.reps >= targetReps);
}

export function overloadSuggestion(loadType: LoadType): { label: string; weightDelta: number; repsDelta: number } {
  if (loadType === 'bodyweight') {
    return { label: 'All sets hit target last time · Try +1 rep', weightDelta: 0, repsDelta: 1 };
  }
  if (loadType === 'per_hand') {
    return { label: 'All sets hit target last time · Try +1.25 lb/hand', weightDelta: 1.25, repsDelta: 0 };
  }
  return { label: 'All sets hit target last time · Try +2.5 lb', weightDelta: 2.5, repsDelta: 0 };
}

export function representativeWeightLb(ex: DraftExercise, ghost: ExerciseGhost | undefined): number {
  for (let i = 0; i < ex.sets.length; i += 1) {
    const entered = toNumber(ex.sets[i].weight);
    if (entered != null && entered > 0) return entered;
  }
  for (let i = 0; i < ex.sets.length; i += 1) {
    const hinted = toNumber(hintsFor(ex, i, ghost).weight);
    if (hinted != null && hinted > 0) return hinted;
  }
  return lastGhostWeightLb(ghost);
}

export function restTargetFrom(value: unknown): number {
  return clampInt(Number(value), 15, 600, DEFAULT_REST_TARGET_SEC);
}

export function parseOffsetMinutes(offset: string | null | undefined): number | null {
  if (!offset) return null;
  const trimmed = offset.trim();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local calendar day and clock for a timestamp, honoring a recorded UTC offset when present. */
export function localParts(iso: string, offset: string | null | undefined, timeZone: string) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const offsetMin = parseOffsetMinutes(offset);
  if (offsetMin != null) {
    const shifted = new Date(ms + offsetMin * 60_000);
    return {
      dayDate: shifted.toISOString().slice(0, 10),
      hour: shifted.getUTCHours(),
      clock: `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`,
    };
  }
  return {
    dayDate: formatDateInTimeZone(iso, timeZone),
    hour: getHourInTimeZone(iso, timeZone),
    clock: formatTime24(iso, timeZone),
  };
}

export function workoutTimeOfDay(w: WhoopWorkout, timeZone: string): TimeOfDay {
  if (isTimeOfDay(w.time_of_day)) return w.time_of_day;
  const parts = localParts(w.start_time, w.timezone_offset, timeZone);
  return getTimeOfDayFromHour(parts?.hour ?? 12);
}

export const PAIR_WINDOW_MS = 5_400_000;

export function buildWorkoutPairings(
  whoopWorkouts: WhoopWorkout[],
  sessions: SessionWithSets[],
  timeZone: string,
): { sessionToWhoop: Map<string, WhoopWorkout>; whoopToSession: Map<string, SessionWithSets> } {
  const sessionToWhoop = new Map<string, WhoopWorkout>();
  const whoopToSession = new Map<string, SessionWithSets>();

  type Candidate = { session: SessionWithSets; workout: WhoopWorkout; delta: number };
  const candidates: Candidate[] = [];

  for (const session of sessions) {
    const sessionMs = Date.parse(session.started_at);
    if (!Number.isFinite(sessionMs)) continue;
    for (const workout of whoopWorkouts) {
      const whoopMs = Date.parse(workout.start_time);
      if (!Number.isFinite(whoopMs)) continue;
      const whoopDay = localParts(workout.start_time, workout.timezone_offset, timeZone)?.dayDate;
      if (!whoopDay || whoopDay !== session.day_date) continue;
      const delta = Math.abs(sessionMs - whoopMs);
      if (delta > PAIR_WINDOW_MS) continue;
      candidates.push({ session, workout, delta });
    }
  }

  candidates.sort(
    (a, b) =>
      a.delta - b.delta ||
      a.session.id.localeCompare(b.session.id) ||
      a.workout.id.localeCompare(b.workout.id),
  );

  for (const candidate of candidates) {
    if (sessionToWhoop.has(candidate.session.id) || whoopToSession.has(candidate.workout.id)) continue;
    sessionToWhoop.set(candidate.session.id, candidate.workout);
    whoopToSession.set(candidate.workout.id, candidate.session);
  }

  return { sessionToWhoop, whoopToSession };
}

export function strainStrokeClass(strain: number | null): string {
  if (strain == null) return 'text-on-surface-muted';
  return 'text-on-surface';
}

export function effectiveLoadType(ex: DraftExercise): LoadType {
  if (ex.loadType === 'bodyweight' && ex.addWeight) return 'added';
  return ex.loadType;
}

export function showsWeight(ex: DraftExercise): boolean {
  return effectiveLoadType(ex) !== 'bodyweight';
}

export function repRangeLabel(range: string, unit: ExerciseUnit): string {
  const clean = range.trim();
  if (!clean) return unit === 'sec' ? 'sec' : 'reps';
  if (unit === 'sec' && !/s$/i.test(clean)) return `${clean}s`;
  return clean;
}

export function blankSet(hintWeight = '', hintReps = '', isWarmup = false): DraftSet {
  return { key: createId(), weight: '', reps: '', done: false, hintWeight, hintReps, isWarmup };
}

export function isWarmupSet(set: { isWarmup?: boolean; is_warmup?: boolean }): boolean {
  return set.isWarmup === true || set.is_warmup === true;
}

export function isStrengthSport(sportName: string | null | undefined): boolean {
  return Boolean(sportName && STRENGTH_SPORT_RE.test(sportName));
}

export function findTrajectory(
  insights: PersonalInsights | null | undefined,
  slug: string,
): Exercise1RMTrajectory | undefined {
  const traj = insights?.strengthAnalytics.trajectories.find((item) => item.exerciseSlug === slug);
  return traj && traj.points.length >= 2 ? traj : undefined;
}

export function formatEst1rmCaption(traj: Exercise1RMTrajectory): string {
  const latest = formatWeight(traj.latestEst1rm);
  if (!traj.deltaVsFirst) return `Est 1RM ${latest} lb`;
  const sign = traj.deltaVsFirst > 0 ? '+' : '−';
  return `Est 1RM ${latest} lb (${sign}${formatWeight(Math.abs(traj.deltaVsFirst))} lb)`;
}

export function warmupBadgeClass(): string {
  return 'rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted';
}

export function buildExercise(
  item: TemplateExerciseItem,
  catalog: ExerciseDefinition[],
  useTemplateTargets: boolean,
): DraftExercise {
  const def = catalog.find((d) => d.slug === item.slug);
  const equipment = safeEquipment(item.equipment ?? def?.equipment);
  const loadType: LoadType = isLoadType(item.load_type)
    ? item.load_type
    : (def?.loadType ?? (equipment === 'bodyweight' ? 'bodyweight' : 'total'));
  const unit = safeUnit(item.unit ?? def?.unit);
  const targetSets = clampInt(Number(item.target_sets), 1, MAX_SETS_PER_EXERCISE, def?.defaultSets ?? 3);
  const targetReps = toNumber(item.target_reps);
  const repRange =
    useTemplateTargets && targetReps != null && targetReps > 0
      ? String(Math.round(targetReps))
      : (def?.defaultReps ?? (targetReps != null && targetReps > 0 ? String(Math.round(targetReps)) : ''));

  return {
    key: createId(),
    slug: item.slug,
    name: item.name || def?.name || 'Exercise',
    equipment,
    muscle: safeMuscle(item.muscle_group ?? def?.primaryMuscle),
    loadType,
    unit,
    cue: def?.cue ?? '',
    repRange,
    restSeconds: clampInt(Number(item.rest_seconds), 15, 600, 90),
    addWeight: false,
    sets: Array.from({ length: targetSets }, () => blankSet()),
  };
}

export function definitionToTemplateItem(def: ExerciseDefinition): TemplateExerciseItem {
  return {
    slug: def.slug,
    name: def.name,
    equipment: def.equipment,
    muscle_group: def.primaryMuscle,
    load_type: def.loadType,
    unit: def.unit,
    target_sets: def.defaultSets,
    target_reps: firstNumber(def.defaultReps, 10),
    target_weight_lb: 0,
    rest_seconds: 90,
  };
}

export function templateExercises(template: WorkoutTemplate): TemplateExerciseItem[] {
  return (Array.isArray(template.exercises) ? template.exercises : []).filter(
    (item) => item && typeof item.slug === 'string' && item.slug.length > 0,
  );
}

export function storedLoadType(set: WorkoutSet): LoadType {
  if (isLoadType(set.load_type)) return set.load_type;
  return (toNumber(set.weight_lb) ?? 0) > 0 ? 'total' : 'bodyweight';
}

export function groupSets(sets: WorkoutSet[]): Array<{ slug: string; name: string; sets: WorkoutSet[] }> {
  const groups = new Map<string, { slug: string; name: string; sets: WorkoutSet[] }>();
  for (const set of sets) {
    const existing = groups.get(set.exercise_slug);
    if (existing) existing.sets.push(set);
    else groups.set(set.exercise_slug, { slug: set.exercise_slug, name: set.exercise_name, sets: [set] });
  }
  return Array.from(groups.values()).map((group) => ({
    ...group,
    sets: [...group.sets].sort((a, b) => a.set_number - b.set_number),
  }));
}

export function sessionVolume(session: SessionWithSets): number {
  return Math.round(
    session.sets.reduce(
      (acc, set) =>
        set.is_warmup === true
          ? acc
          : acc +
            computeSetVolumeLb({
              reps: set.reps,
              weightLb: toNumber(set.weight_lb) ?? 0,
              loadType: storedLoadType(set),
              unit: safeUnit(set.unit),
            }),
      0,
    ),
  );
}

export function describeSet(set: WorkoutSet): string {
  const weight = toNumber(set.weight_lb) ?? 0;
  const amount = safeUnit(set.unit) === 'sec' ? `${set.reps}s` : `${set.reps} reps`;
  const loadType = storedLoadType(set);
  if (weight <= 0 || loadType === 'bodyweight') return amount;
  if (loadType === 'added') return `+${formatWeight(weight)} lb × ${amount}`;
  if (loadType === 'per_hand') return `${formatWeight(weight)} lb / hand × ${amount}`;
  return `${formatWeight(weight)} lb × ${amount}`;
}

export function prLabel(pr: PersonalRecord, unit: ExerciseUnit): string {
  const weight = toNumber(pr.max_weight_lb) ?? 0;
  if (weight > 0) return `PR ${formatWeight(weight)} lb`;
  return unit === 'sec' ? `PR ${pr.max_reps}s` : `PR ${pr.max_reps} reps`;
}

export function hintsFor(ex: DraftExercise, index: number, ghost: ExerciseGhost | undefined): SetHints {
  const set = ex.sets[index];
  let previousDone: DraftSet | null = null;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (ex.sets[i].done) {
      previousDone = ex.sets[i];
      break;
    }
  }

  const ghostSet = ghost?.lastSets[index] ?? ghost?.lastSets[ghost.lastSets.length - 1];
  const ghostWeight = ghostSet && ghostSet.weightLb > 0 ? formatWeight(ghostSet.weightLb) : '';

  let weight = set.hintWeight || ghostWeight;
  if (previousDone && previousDone.weight.trim() !== '') weight = previousDone.weight.trim();
  if (!showsWeight(ex)) weight = '';

  const carriedReps = previousDone?.reps.trim() || set.hintReps;
  return {
    weight,
    reps: carriedReps || repRangeLabel(ex.repRange, ex.unit),
    repsValue: carriedReps,
  };
}

export function resolveSet(
  ex: DraftExercise,
  index: number,
  ghost: ExerciseGhost | undefined,
): { weight: string; reps: string } | { error: string; field: 'weight' | 'reps' } {
  const set = ex.sets[index];
  const hints = hintsFor(ex, index, ghost);
  const reps = set.reps.trim() || hints.repsValue;
  const repsNum = Number(reps);
  if (!reps) {
    return {
      error: `Enter ${ex.unit === 'sec' ? 'seconds' : 'reps'} for ${ex.name} set ${index + 1}.`,
      field: 'reps',
    };
  }
  if (!Number.isInteger(repsNum) || repsNum < 1 || repsNum > 1800) {
    return { error: `${ex.name} set ${index + 1} needs a whole number from 1 to 1800.`, field: 'reps' };
  }
  if (!showsWeight(ex)) return { weight: '', reps: String(repsNum) };

  const rawWeight = set.weight.trim() || hints.weight;
  const weightNum = rawWeight ? Number(rawWeight) : 0;
  if (!Number.isFinite(weightNum) || weightNum < 0 || weightNum > 2000) {
    return { error: `${ex.name} set ${index + 1} weight must be between 0 and 2000 lb.`, field: 'weight' };
  }
  return { weight: rawWeight ? formatWeight(weightNum) : '', reps: String(repsNum) };
}

export function setVolume(ex: DraftExercise, set: DraftSet): number {
  return computeSetVolumeLb({
    reps: toNumber(set.reps) ?? 0,
    weightLb: showsWeight(ex) ? (toNumber(set.weight) ?? 0) : 0,
    loadType: effectiveLoadType(ex),
    unit: ex.unit,
  });
}

export function hasProgress(draft: WorkoutDraft): boolean {
  return (
    draft.edited ||
    draft.exercises.some((ex) =>
      ex.sets.some((set) => set.done || set.weight.trim() !== '' || set.reps.trim() !== ''),
    )
  );
}

export function draftKey(userId: string): string {
  return `malexos:workout-draft:v2:${userId}`;
}

export function readDraft(userId: string, sessions: SessionWithSets[]): WorkoutDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkoutDraft> | null;
    if (
      !parsed ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.startedAt !== 'string' ||
      !Number.isFinite(Date.parse(parsed.startedAt)) ||
      !Array.isArray(parsed.exercises)
    ) {
      window.localStorage.removeItem(draftKey(userId));
      return null;
    }
    if (sessions.some((session) => session.id === parsed.sessionId)) {
      window.localStorage.removeItem(draftKey(userId));
      return null;
    }
    const exercises: DraftExercise[] = parsed.exercises
      .filter((ex) => ex && typeof ex.slug === 'string' && Array.isArray(ex.sets))
      .map((ex) => ({
        key: typeof ex.key === 'string' ? ex.key : createId(),
        slug: ex.slug,
        name: typeof ex.name === 'string' ? ex.name : 'Exercise',
        equipment: safeEquipment(ex.equipment),
        muscle: safeMuscle(ex.muscle),
        loadType: isLoadType(ex.loadType) ? ex.loadType : 'total',
        unit: safeUnit(ex.unit),
        cue: typeof ex.cue === 'string' ? ex.cue : '',
        repRange: typeof ex.repRange === 'string' ? ex.repRange : '',
        restSeconds: clampInt(Number(ex.restSeconds), 15, 600, 90),
        addWeight: ex.addWeight === true,
        sets: ex.sets
          .filter((set) => set && typeof set === 'object')
          .slice(0, MAX_SETS_PER_EXERCISE)
          .map((set) => ({
            key: typeof set.key === 'string' ? set.key : createId(),
            weight: typeof set.weight === 'string' ? set.weight : '',
            reps: typeof set.reps === 'string' ? set.reps : '',
            done: set.done === true,
            hintWeight: typeof set.hintWeight === 'string' ? set.hintWeight : '',
            hintReps: typeof set.hintReps === 'string' ? set.hintReps : '',
            isWarmup: set.isWarmup === true,
          })),
      }));
    return {
      sessionId: parsed.sessionId,
      startedAt: parsed.startedAt,
      title: typeof parsed.title === 'string' ? parsed.title : 'Training session',
      focus: typeof parsed.focus === 'string' ? parsed.focus : null,
      recoveryAtStart: toNumber(parsed.recoveryAtStart),
      edited: parsed.edited === true,
      saveAsTemplate: parsed.saveAsTemplate === true,
      templateName: typeof parsed.templateName === 'string' ? parsed.templateName : '',
      lastSetDoneAt:
        typeof parsed.lastSetDoneAt === 'number' && Number.isFinite(parsed.lastSetDoneAt)
          ? parsed.lastSetDoneAt
          : null,
      restTargetSec: restTargetFrom(parsed.restTargetSec),
      restPausedAt:
        typeof parsed.lastSetDoneAt === 'number' &&
        Number.isFinite(parsed.lastSetDoneAt) &&
        typeof parsed.restPausedAt === 'number' &&
        Number.isFinite(parsed.restPausedAt)
          ? parsed.restPausedAt
          : null,
      exercises,
    };
  } catch {
    return null;
  }
}

export function writeDraft(userId: string, draft: WorkoutDraft | null) {
  try {
    if (draft) window.localStorage.setItem(draftKey(userId), JSON.stringify(draft));
    else window.localStorage.removeItem(draftKey(userId));
  } catch {
    // Storage can be unavailable in private browsing; the in-memory session still works.
  }
}

export function isImeSafeEnter(e: KeyboardEvent<HTMLInputElement>): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

export function isValidFilledReps(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const repsNum = Number(trimmed);
  return Number.isInteger(repsNum) && repsNum >= 1 && repsNum <= 1800;
}

export function isModEnter(e: KeyboardEvent<HTMLElement>): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

export function selectOnFocus(e: FocusEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  el.select();
  el.dataset.justFocused = '1';
}

export function keepSelectionOnClick(e: MouseEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  if (el.dataset.justFocused) {
    e.preventDefault();
    delete el.dataset.justFocused;
  }
}

export async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'Something went wrong. Please try again.');
  return json;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.';
}

export function deriveFocus(draft: WorkoutDraft): string | null {
  if (draft.focus) return draft.focus.slice(0, 120);
  const muscles = Array.from(new Set(draft.exercises.map((ex) => muscleLabel(ex.muscle))));
  return muscles.length > 0 ? muscles.join(' · ').slice(0, 120) : null;
}

