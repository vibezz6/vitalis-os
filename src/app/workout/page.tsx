'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { MuscleBalanceStrip } from '@/components/workout/MuscleBalanceStrip';
import { PlateCalculatorPopover } from '@/components/workout/PlateCalculatorPopover';
import {
  RestTimerBar,
  clampRestTarget,
  shouldStartRestOnSet,
} from '@/components/workout/RestTimerBar';
import {
  computeHrPctOfMax,
  computeStrainBudget,
  computeWeeklyHrZones,
  extractRawZoneMinutes,
  type RawHrZoneMinutes,
} from '@/lib/analytics/physiology';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import {
  formatDateInTimeZone,
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatMinutes,
  formatTime24,
  getHourInTimeZone,
  getLoadTypeUnitLabel,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getTimeOfDayFromHour,
} from '@/lib/format';
import {
  BUILTIN_TEMPLATES,
  EQUIPMENT_LABELS,
  MUSCLE_LABELS,
  computeSetVolumeLb,
  mergeExerciseCatalog,
  type ExerciseDefinition,
} from '@/lib/gym/catalog';
import type {
  Benchmark,
  BenchmarkUnit,
  CustomExerciseRow,
  EquipmentType,
  Exercise1RMTrajectory,
  ExerciseGhost,
  ExerciseUnit,
  LoadType,
  MuscleGroup,
  OSPayload,
  PersonalInsights,
  PersonalRecord,
  TemplateExerciseItem,
  TimeOfDay,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/os';

type SessionWithSets = WorkoutSession & { sets: WorkoutSet[] };
type FeedFilter = 'all' | TimeOfDay;
type UtilityPanel = 'add' | 'custom' | null;

interface DraftSet {
  key: string;
  weight: string;
  reps: string;
  done: boolean;
  hintWeight: string;
  hintReps: string;
  isWarmup?: boolean;
}

interface DraftExercise {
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

interface WorkoutDraft {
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

interface NewPr {
  exerciseSlug: string;
  exerciseName: string;
  reason: string;
}

interface SessionSummary {
  dayDate: string;
  title: string;
  setsCompleted: number;
  totalReps: number;
  volumeLb: number;
  muscles: string[];
  newPrs: NewPr[];
  templateNote: string | null;
}

interface SetPayload {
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

interface EditSetDraft {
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

interface SetHints {
  weight: string;
  reps: string;
  repsValue: string;
}

type PendingAction =
  | { kind: 'discard' }
  | { kind: 'switch' }
  | { kind: 'repeat'; session: SessionWithSets }
  | { kind: 'whoop'; workout: WhoopWorkout };

type RecoveryStartMode = 'full' | 'amber' | 'red';

const STRAIN_CIRCUMFERENCE = 2 * Math.PI * 26;
const FEED_PAGE_SIZE = 6;
const MAX_SETS_PER_EXERCISE = 20;
const BENCHMARK_UNITS: BenchmarkUnit[] = ['reps', 'sec', 'min', 'lb', 'mi', 'km', 'm'];

const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const FEED_FILTERS: Array<{ value: FeedFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'night', label: 'Night' },
];

const RECENCY_GROUPS: Array<{ group: MuscleGroup; label: string }> = [
  { group: 'chest', label: 'Chest' },
  { group: 'back', label: 'Back' },
  { group: 'shoulders', label: 'Shoulders' },
  { group: 'arms', label: 'Arms' },
  { group: 'legs', label: 'Legs' },
  { group: 'core', label: 'Core' },
];

const SESSION_RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const DEFAULT_REST_TARGET_SEC = 90;

const EQUIPMENT_OPTIONS = Object.keys(EQUIPMENT_LABELS) as EquipmentType[];
const MUSCLE_OPTIONS = Object.keys(MUSCLE_LABELS) as MuscleGroup[];

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const inputClass =
  `min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] sm:text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline ${FOCUS_CLASS}`;
const labelClass = 'font-body text-xs text-on-surface-muted';
const quietButtonClass =
  `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const textButtonClass =
  `inline-flex min-h-11 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const primaryButtonClass =
  `inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-5 py-2 font-body text-sm font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:opacity-50 ${FOCUS_CLASS}`;
const setInputClass =
  `h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest px-2 text-center font-mono text-[16px] sm:text-[14px] tabular-nums text-on-surface placeholder:text-on-surface-muted/70 focus:border-outline ${FOCUS_CLASS}`;
const STRENGTH_SPORT_RE = /weight|strength|functional|crossfit|powerlift|bodybuild|calisthenic/i;

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isTimeOfDay(value: string | null | undefined): value is TimeOfDay {
  return value === 'morning' || value === 'afternoon' || value === 'evening' || value === 'night';
}

function isLoadType(value: unknown): value is LoadType {
  return value === 'bodyweight' || value === 'added' || value === 'per_hand' || value === 'total';
}

function safeUnit(value: unknown): ExerciseUnit {
  return value === 'sec' ? 'sec' : 'reps';
}

function safeEquipment(value: string | null | undefined): EquipmentType {
  return value && (EQUIPMENT_OPTIONS as string[]).includes(value)
    ? (value as EquipmentType)
    : 'bodyweight';
}

function safeMuscle(value: string | null | undefined): MuscleGroup {
  return value && (MUSCLE_OPTIONS as string[]).includes(value) ? (value as MuscleGroup) : 'core';
}

function muscleLabel(value: string): string {
  return RECENCY_GROUPS.find((item) => item.group === value)?.label ?? value;
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function firstNumber(text: string, fallback: number): number {
  const match = /\d+/.exec(text);
  return match ? Number(match[0]) : fallback;
}

function formatWeight(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

function sanitizeWeight(raw: string): string {
  const cleaned = raw.replace(',', '.').replace(/[^\d.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  return (rest.length > 0 ? `${whole}.${rest.join('').slice(0, 2)}` : whole).slice(0, 7);
}

function sanitizeReps(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function recoveryTemplateCue(score: number): string {
  if (score >= 67) return 'Green recovery — ready for full template volume';
  if (score >= 34) return 'Amber recovery — start full or drop 1 set';
  return 'Red recovery — start full or drop 1 set at ~80% load';
}

function recoveryStartZone(score: number | null): 'green' | 'amber' | 'red' | null {
  if (score == null || !Number.isFinite(score)) return null;
  if (score >= 67) return 'green';
  if (score >= 34) return 'amber';
  return 'red';
}

function roundTo2_5(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.max(0, Math.round(value / 2.5) * 2.5);
}

function parseTargetReps(repRange: string, fallback = 0): number {
  const matches = repRange.match(/\d+/g);
  if (!matches || matches.length === 0) return fallback;
  return Math.max(...matches.map((part) => Number(part)).filter((n) => Number.isFinite(n) && n > 0), fallback);
}

function lastGhostWeightLb(ghost: ExerciseGhost | undefined): number {
  if (!ghost) return 0;
  for (let i = ghost.lastSets.length - 1; i >= 0; i -= 1) {
    if (ghost.lastSets[i].weightLb > 0) return ghost.lastSets[i].weightLb;
  }
  return ghost.bestWeightLb > 0 ? ghost.bestWeightLb : 0;
}

function applyRecoveryPreview(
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

function allLastSetsHitTarget(ghost: ExerciseGhost | undefined, targetReps: number): boolean {
  if (!ghost || ghost.lastSets.length === 0 || targetReps <= 0) return false;
  return ghost.lastSets.every((set) => set.reps >= targetReps);
}

function overloadSuggestion(loadType: LoadType): { label: string; weightDelta: number; repsDelta: number } {
  if (loadType === 'bodyweight') {
    return { label: 'All sets hit target last time · Try +1 rep', weightDelta: 0, repsDelta: 1 };
  }
  if (loadType === 'per_hand') {
    return { label: 'All sets hit target last time · Try +1.25 lb/hand', weightDelta: 1.25, repsDelta: 0 };
  }
  return { label: 'All sets hit target last time · Try +2.5 lb', weightDelta: 2.5, repsDelta: 0 };
}

function representativeWeightLb(ex: DraftExercise, ghost: ExerciseGhost | undefined): number {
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

function restTargetFrom(value: unknown): number {
  return clampInt(Number(value), 15, 600, DEFAULT_REST_TARGET_SEC);
}

function parseOffsetMinutes(offset: string | null | undefined): number | null {
  if (!offset) return null;
  const trimmed = offset.trim();
  if (trimmed === 'Z' || trimmed === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local calendar day and clock for a timestamp, honoring a recorded UTC offset when present. */
function localParts(iso: string, offset: string | null | undefined, timeZone: string) {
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

function workoutTimeOfDay(w: WhoopWorkout, timeZone: string): TimeOfDay {
  if (isTimeOfDay(w.time_of_day)) return w.time_of_day;
  const parts = localParts(w.start_time, w.timezone_offset, timeZone);
  return getTimeOfDayFromHour(parts?.hour ?? 12);
}

const PAIR_WINDOW_MS = 5_400_000;

function buildWorkoutPairings(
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

function strainStrokeClass(strain: number | null): string {
  if (strain == null) return 'text-on-surface-muted';
  return 'text-on-surface';
}

function effectiveLoadType(ex: DraftExercise): LoadType {
  if (ex.loadType === 'bodyweight' && ex.addWeight) return 'added';
  return ex.loadType;
}

function showsWeight(ex: DraftExercise): boolean {
  return effectiveLoadType(ex) !== 'bodyweight';
}

function repRangeLabel(range: string, unit: ExerciseUnit): string {
  const clean = range.trim();
  if (!clean) return unit === 'sec' ? 'sec' : 'reps';
  if (unit === 'sec' && !/s$/i.test(clean)) return `${clean}s`;
  return clean;
}

function blankSet(hintWeight = '', hintReps = '', isWarmup = false): DraftSet {
  return { key: createId(), weight: '', reps: '', done: false, hintWeight, hintReps, isWarmup };
}

function isWarmupSet(set: { isWarmup?: boolean; is_warmup?: boolean }): boolean {
  return set.isWarmup === true || set.is_warmup === true;
}

function isStrengthSport(sportName: string | null | undefined): boolean {
  return Boolean(sportName && STRENGTH_SPORT_RE.test(sportName));
}

function findTrajectory(
  insights: PersonalInsights | null | undefined,
  slug: string,
): Exercise1RMTrajectory | undefined {
  const traj = insights?.strengthAnalytics.trajectories.find((item) => item.exerciseSlug === slug);
  return traj && traj.points.length >= 2 ? traj : undefined;
}

function formatEst1rmCaption(traj: Exercise1RMTrajectory): string {
  const latest = formatWeight(traj.latestEst1rm);
  if (!traj.deltaVsFirst) return `Est 1RM ${latest} lb`;
  const sign = traj.deltaVsFirst > 0 ? '+' : '−';
  return `Est 1RM ${latest} lb (${sign}${formatWeight(Math.abs(traj.deltaVsFirst))} lb)`;
}

function warmupBadgeClass(): string {
  return 'rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted';
}

function buildExercise(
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

function definitionToTemplateItem(def: ExerciseDefinition): TemplateExerciseItem {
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

function templateExercises(template: WorkoutTemplate): TemplateExerciseItem[] {
  return (Array.isArray(template.exercises) ? template.exercises : []).filter(
    (item) => item && typeof item.slug === 'string' && item.slug.length > 0,
  );
}

function storedLoadType(set: WorkoutSet): LoadType {
  if (isLoadType(set.load_type)) return set.load_type;
  return (toNumber(set.weight_lb) ?? 0) > 0 ? 'total' : 'bodyweight';
}

function groupSets(sets: WorkoutSet[]): Array<{ slug: string; name: string; sets: WorkoutSet[] }> {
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

function sessionVolume(session: SessionWithSets): number {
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

function describeSet(set: WorkoutSet): string {
  const weight = toNumber(set.weight_lb) ?? 0;
  const amount = safeUnit(set.unit) === 'sec' ? `${set.reps}s` : `${set.reps} reps`;
  const loadType = storedLoadType(set);
  if (weight <= 0 || loadType === 'bodyweight') return amount;
  if (loadType === 'added') return `+${formatWeight(weight)} lb × ${amount}`;
  if (loadType === 'per_hand') return `${formatWeight(weight)} lb / hand × ${amount}`;
  return `${formatWeight(weight)} lb × ${amount}`;
}

function prLabel(pr: PersonalRecord, unit: ExerciseUnit): string {
  const weight = toNumber(pr.max_weight_lb) ?? 0;
  if (weight > 0) return `PR ${formatWeight(weight)} lb`;
  return unit === 'sec' ? `PR ${pr.max_reps}s` : `PR ${pr.max_reps} reps`;
}

function hintsFor(ex: DraftExercise, index: number, ghost: ExerciseGhost | undefined): SetHints {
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

function resolveSet(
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

function setVolume(ex: DraftExercise, set: DraftSet): number {
  return computeSetVolumeLb({
    reps: toNumber(set.reps) ?? 0,
    weightLb: showsWeight(ex) ? (toNumber(set.weight) ?? 0) : 0,
    loadType: effectiveLoadType(ex),
    unit: ex.unit,
  });
}

function hasProgress(draft: WorkoutDraft): boolean {
  return (
    draft.edited ||
    draft.exercises.some((ex) =>
      ex.sets.some((set) => set.done || set.weight.trim() !== '' || set.reps.trim() !== ''),
    )
  );
}

function draftKey(userId: string): string {
  return `malexos:workout-draft:v2:${userId}`;
}

function readDraft(userId: string, sessions: SessionWithSets[]): WorkoutDraft | null {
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

function writeDraft(userId: string, draft: WorkoutDraft | null) {
  try {
    if (draft) window.localStorage.setItem(draftKey(userId), JSON.stringify(draft));
    else window.localStorage.removeItem(draftKey(userId));
  } catch {
    // Storage can be unavailable in private browsing; the in-memory session still works.
  }
}

function isImeSafeEnter(e: KeyboardEvent<HTMLInputElement>): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

function isValidFilledReps(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const repsNum = Number(trimmed);
  return Number.isInteger(repsNum) && repsNum >= 1 && repsNum <= 1800;
}

function isModEnter(e: KeyboardEvent<HTMLElement>): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

function selectOnFocus(e: FocusEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  el.select();
  el.dataset.justFocused = '1';
}

function keepSelectionOnClick(e: MouseEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  if (el.dataset.justFocused) {
    e.preventDefault();
    delete el.dataset.justFocused;
  }
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'Something went wrong. Please try again.');
  return json;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.';
}

function deriveFocus(draft: WorkoutDraft): string | null {
  if (draft.focus) return draft.focus.slice(0, 120);
  const muscles = Array.from(new Set(draft.exercises.map((ex) => muscleLabel(ex.muscle))));
  return muscles.length > 0 ? muscles.join(' · ').slice(0, 120) : null;
}

export default function WorkoutPage() {
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();

  return (
    <AppShell>
      {data ? (
        <WorkoutWorkspace key={data.user.id} data={data} />
      ) : loading ? (
        <p role="status" className="py-16 text-center font-body text-sm text-on-surface-muted">
          Loading workouts…
        </p>
      ) : (
        <div className="flex flex-col items-center gap-4 py-16">
          <p role="alert" className="font-body text-sm text-on-surface-variant">
            {error ?? 'Workout data is unavailable.'}
          </p>
          <button type="button" className={quietButtonClass} onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      )}
    </AppShell>
  );
}

function WorkoutWorkspace({ data }: { data: OSPayload }) {
  const { insights } = useOSData();
  const { simpleMode } = useSimpleMode();
  const userId = data.user.id;
  const recovery = toNumber(data.currentVitals.primary?.recovery_score);
  const logRef = useRef<HTMLDivElement>(null);
  const deloadSignal = insights?.strengthAnalytics.deloadSignal;
  const strainBudget = useMemo(
    () => computeStrainBudget(data.allHistoryMetrics, data.currentVitals, data.todayDate),
    [data.allHistoryMetrics, data.currentVitals, data.todayDate],
  );
  const showStrainBudget =
    strainBudget.state !== 'locked' &&
    strainBudget.target != null &&
    strainBudget.remaining != null;
  const nearPersonalMedian =
    showStrainBudget &&
    strainBudget.remaining != null &&
    strainBudget.remaining <= 2 &&
    (strainBudget.zone === 'amber' || strainBudget.zone === 'red');

  const catalog = useMemo(() => mergeExerciseCatalog(data.customExercises), [data.customExercises]);
  const pairings = useMemo(
    () => buildWorkoutPairings(data.whoopWorkouts, data.workoutSessions, data.timezone),
    [data.whoopWorkouts, data.workoutSessions, data.timezone],
  );
  const [draft, setDraftState] = useState<WorkoutDraft | null>(() =>
    readDraft(userId, data.workoutSessions),
  );
  const draftRef = useRef<WorkoutDraft | null>(draft);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  useWakeLock(Boolean(draft && (draft.exercises.length > 0 || draft.lastSetDoneAt != null)));

  function updateDraft(next: WorkoutDraft | null | ((prev: WorkoutDraft | null) => WorkoutDraft | null)) {
    const resolved = typeof next === 'function' ? next(draftRef.current) : next;
    draftRef.current = resolved;
    writeDraft(userId, resolved);
    setDraftState(resolved);
  }

  function startSession(
    title: string,
    focus: string | null,
    exercises: DraftExercise[],
    startedAt?: string,
  ) {
    setSummary(null);
    setPending(null);
    const started =
      startedAt && Number.isFinite(Date.parse(startedAt)) ? startedAt : new Date().toISOString();
    updateDraft({
      sessionId: createId(),
      startedAt: started,
      title,
      focus,
      recoveryAtStart: recovery,
      edited: false,
      saveAsTemplate: false,
      templateName: '',
      lastSetDoneAt: null,
      restTargetSec: DEFAULT_REST_TARGET_SEC,
      restPausedAt: null,
      exercises,
    });
  }

  function startFromTemplate(template: WorkoutTemplate, mode: RecoveryStartMode = 'full') {
    startSession(
      template.name,
      template.focus,
      templateExercises(template).map((item) =>
        applyRecoveryPreview(
          buildExercise(item, catalog, !template.isBuiltIn),
          item,
          data.exerciseGhosts[item.slug],
          mode,
        ),
      ),
    );
  }

  function startBlank() {
    startSession('Training session', null, []);
  }

  function repeatSession(session: SessionWithSets) {
    const exercises = groupSets(session.sets).map((group) => {
      const first = group.sets[0];
      const def = catalog.find((d) => d.slug === group.slug);
      const stored = storedLoadType(first);
      const baseLoad = def?.loadType === 'bodyweight' ? 'bodyweight' : stored;
      const usedWeight = group.sets.some((set) => (toNumber(set.weight_lb) ?? 0) > 0);
      const ex = buildExercise(
        {
          slug: group.slug,
          name: group.name,
          equipment: safeEquipment(first.equipment),
          muscle_group: safeMuscle(first.muscle_group),
          load_type: baseLoad,
          unit: safeUnit(first.unit),
          target_sets: group.sets.length,
          target_reps: first.reps,
          target_weight_lb: 0,
          rest_seconds: 90,
        },
        catalog,
        false,
      );
      return {
        ...ex,
        addWeight: baseLoad === 'bodyweight' && usedWeight,
        sets: group.sets.slice(0, MAX_SETS_PER_EXERCISE).map((set) => {
          const weight = toNumber(set.weight_lb) ?? 0;
          return blankSet(
            weight > 0 ? formatWeight(weight) : '',
            String(set.reps),
            set.is_warmup === true,
          );
        }),
      };
    });
    startSession(session.title, session.focus ?? null, exercises);
    logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function requestRepeat(session: SessionWithSets) {
    if (draft && hasProgress(draft)) {
      setPending({ kind: 'repeat', session });
      logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    repeatSession(session);
  }

  function startFromWhoop(workout: WhoopWorkout) {
    startSession(workout.sport_name || 'Strength Session', null, [], workout.start_time);
    logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function requestLogWhoop(workout: WhoopWorkout) {
    if (draft && hasProgress(draft)) {
      setPending({ kind: 'whoop', workout });
      logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    startFromWhoop(workout);
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-outline-subtle pb-5">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Workout</h1>
          <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            {formatDateLong(data.todayDate)}
          </p>
        </div>
        {recovery != null ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="inline-flex min-h-11 items-center gap-3 rounded-full border border-outline-subtle bg-surface px-4">
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${getRecoveryBgClass(recovery)}`} />
              <span className={`font-mono text-[20px] leading-6 tabular-nums ${getRecoveryColorClass(recovery)}`}>
                {Math.round(recovery)}%
              </span>
              <span className="font-body text-[12px] text-on-surface-muted">recovery</span>
            </div>
            {!draft && data.currentVitals.primary?.recovery_score != null ? (
              <p className="font-body text-[13px] text-on-surface-variant">
                {recoveryTemplateCue(recovery)}
              </p>
            ) : null}
          </div>
        ) : null}
      </header>

      {!simpleMode && !draft && deloadSignal?.active ? (
        <p className="mt-3 font-body text-[13px] text-on-surface-variant">
          Deload signal · {deloadSignal.reason}
        </p>
      ) : null}

      {!simpleMode && showStrainBudget && strainBudget.target != null && strainBudget.remaining != null ? (
        <div className="mt-4 flex flex-col gap-1.5" title={strainBudget.copy ?? undefined}>
          <p className="font-mono text-[13px] tabular-nums text-on-surface">
            Strain {(strainBudget.liveStrain ?? 0).toFixed(1)} / {strainBudget.target.toFixed(1)} ·{' '}
            {strainBudget.remaining.toFixed(1)} left
            {strainBudget.state === 'provisional' ? ' · early' : ''}
            {nearPersonalMedian ? ` · Near personal ${strainBudget.zone}-day median` : ''}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-container-high">
            <div
              className="h-full bg-on-surface"
              style={{
                width: `${Math.min(100, ((strainBudget.liveStrain ?? 0) / strainBudget.target) * 100)}%`,
              }}
            />
          </div>
        </div>
      ) : null}

      {!simpleMode ? <MuscleBalanceStrip data={data} /> : null}

      <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="order-2 flex min-w-0 flex-col gap-4 lg:order-2">
          <WhoopFeed
            data={data}
            whoopToSession={pairings.whoopToSession}
            onLogStrength={requestLogWhoop}
          />
          {!simpleMode ? <WeeklyHrZonesPanel data={data} /> : null}
        </div>
        <div
          ref={logRef}
          className={`order-1 flex min-w-0 scroll-mt-24 flex-col gap-6 lg:order-1 ${
            draft ? 'lg:sticky lg:top-[calc(var(--app-chrome-h,87px)+0.75rem)]' : ''
          }`}
        >
          <TrainingLog
            key={draft?.sessionId ?? 'idle'}
            data={data}
            catalog={catalog}
            draft={draft}
            updateDraft={updateDraft}
            summary={summary}
            pending={pending}
            setPending={setPending}
            onStartTemplate={startFromTemplate}
            onStartBlank={startBlank}
            onRepeat={repeatSession}
            onStartWhoop={startFromWhoop}
            onFinished={(next) => {
              updateDraft(null);
              setPending(null);
              setSummary(next);
            }}
            onDismissSummary={() => setSummary(null)}
          />
          <RecentSessions
            data={data}
            insights={insights}
            sessionToWhoop={pairings.sessionToWhoop}
            onRepeat={requestRepeat}
          />
          {!simpleMode ? <BenchmarksPanel data={data} /> : null}
        </div>
      </div>
    </>
  );
}

function WhoopFeed({
  data,
  whoopToSession,
  onLogStrength,
}: {
  data: OSPayload;
  whoopToSession: Map<string, SessionWithSets>;
  onLogStrength: (workout: WhoopWorkout) => void;
}) {
  const { syncing } = useOSMeta();
  const { syncWhoop } = useOSActions();
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState('');
  const hasWorkouts = data.whoopWorkouts.length > 0;

  const workouts = useMemo(
    () =>
      filter === 'all'
        ? data.whoopWorkouts
        : data.whoopWorkouts.filter((w) => workoutTimeOfDay(w, data.timezone) === filter),
    [data.whoopWorkouts, data.timezone, filter],
  );
  const visible = workouts.slice(0, visibleCount);

  async function runSync() {
    setSyncError(null);
    setSyncStatus('');
    const result = await syncWhoop('incremental');
    if (!result.ok) {
      setSyncError(result.error ?? 'WHOOP sync failed');
      return;
    }
    const count = result.syncedWorkouts ?? 0;
    setSyncStatus(`Synced ${count} WHOOP workout${count === 1 ? '' : 's'}.`);
  }

  return (
    <section aria-labelledby="whoop-workouts-heading" className="flex min-w-0 flex-col gap-4">
      <h2 id="whoop-workouts-heading" className="font-headline text-[20px] leading-7 text-on-surface">
        WHOOP Workouts
      </h2>

      {hasWorkouts ? (
        <div
          role="group"
          aria-label="Filter WHOOP workouts by time of day"
          className="flex flex-wrap gap-1.5"
        >
          {FEED_FILTERS.map((option) => {
            const active = filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilter(option.value);
                  setVisibleCount(FEED_PAGE_SIZE);
                }}
                className={`min-h-11 rounded-full border px-3 py-1 font-body text-xs transition-colors duration-100 ${FOCUS_CLASS} ${
                  active
                    ? 'border-outline bg-surface-container-high text-on-surface'
                    : 'border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <p role="status" className={syncStatus ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
        {syncStatus}
      </p>
      {syncError ? (
        <p role="alert" className="font-body text-xs text-on-surface">
          {syncError}
        </p>
      ) : null}

      {!hasWorkouts ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-3.5">
          <p className="font-body text-sm text-on-surface-variant">No WHOOP workouts synced yet</p>
          {data.whoop.connected ? (
            <button
              type="button"
              className={quietButtonClass}
              disabled={syncing}
              onClick={() => void runSync()}
            >
              {syncing ? 'Syncing…' : 'Sync WHOOP'}
            </button>
          ) : (
            <Link href="/settings#whoop-sync" className={quietButtonClass}>
              Connect WHOOP
            </Link>
          )}
        </div>
      ) : visible.length > 0 ? (
        <>
          {visible.map((w) => (
            <WhoopWorkoutCard
              key={w.id}
              workout={w}
              todayDate={data.todayDate}
              timeZone={data.timezone}
              profileMaxHr={data.profile.max_hr}
              pairedSession={whoopToSession.get(w.id)}
              onLogStrength={onLogStrength}
            />
          ))}
          {workouts.length > visible.length ? (
            <button
              type="button"
              className={`${quietButtonClass} min-h-11 self-center`}
              onClick={() => setVisibleCount(workouts.length)}
            >
              Show all ({workouts.length})
            </button>
          ) : null}
        </>
      ) : (
        <p className="rounded-2xl border border-outline-subtle bg-surface px-4 py-3.5 font-body text-sm text-on-surface-muted">
          No {filter === 'all' ? '' : `${TIME_OF_DAY_LABELS[filter].toLowerCase()} `}WHOOP workouts
          in this feed.
        </p>
      )}
    </section>
  );
}

const WEEKLY_ZONE_SEGMENTS: Array<{
  key: keyof Pick<RawHrZoneMinutes, 'z0' | 'z1' | 'z2' | 'z3' | 'z4' | 'z5'>;
  label: string;
  bar: string;
  text: string;
}> = [
  { key: 'z0', label: 'Z0', bar: 'bg-surface-container-highest', text: 'text-on-surface-variant' },
  { key: 'z1', label: 'Z1', bar: 'bg-outline', text: 'text-on-surface-variant' },
  { key: 'z2', label: 'Z2', bar: 'bg-water-cyan', text: 'text-water-cyan' },
  { key: 'z3', label: 'Z3', bar: 'bg-recovery-green', text: 'text-recovery-green' },
  { key: 'z4', label: 'Z4', bar: 'bg-recovery-amber', text: 'text-recovery-amber' },
  { key: 'z5', label: 'Z5', bar: 'bg-recovery-red', text: 'text-recovery-red' },
];

function WhoopWorkoutCard({
  workout: w,
  todayDate,
  timeZone,
  profileMaxHr,
  pairedSession,
  onLogStrength,
}: {
  workout: WhoopWorkout;
  todayDate: string;
  timeZone: string;
  profileMaxHr: number | null | undefined;
  pairedSession?: SessionWithSets;
  onLogStrength: (workout: WhoopWorkout) => void;
}) {
  const strain = toNumber(w.strain);
  const progress = strain == null ? 0 : Math.min(1, Math.max(0, strain / 21));
  const offset = STRAIN_CIRCUMFERENCE * (1 - progress);

  const start = localParts(w.start_time, w.timezone_offset, timeZone);
  const end = w.end_time ? localParts(w.end_time, w.timezone_offset, timeZone) : null;
  const durationMin =
    toNumber(w.duration_min) ??
    (w.end_time ? (Date.parse(w.end_time) - Date.parse(w.start_time)) / 60_000 : null);
  const kcal = w.kilojoule ? `${Math.round(Number(w.kilojoule) * 0.239006)} kcal` : '';
  const distanceMeter = toNumber(w.distance_meter);
  const distance =
    distanceMeter != null && distanceMeter > 0
      ? `${(distanceMeter / 1609.344).toFixed(2)} mi`
      : null;
  const percentRecorded = toNumber(w.percent_recorded);

  const meta = [
    start ? formatDateRelative(start.dayDate, todayDate) : null,
    start ? (end ? `${start.clock} – ${end.clock}` : start.clock) : null,
    durationMin != null && Number.isFinite(durationMin) && durationMin > 0
      ? formatMinutes(durationMin)
      : null,
    kcal || null,
    distance,
  ].filter((part): part is string => Boolean(part));

  const zones = extractRawZoneMinutes(w.zone_durations);
  const zoneSegments = WEEKLY_ZONE_SEGMENTS.map((zone) => ({
    label: zone.label,
    minutes: zones?.[zone.key] ?? 0,
    bar: zone.bar,
    text: zone.text,
  }));
  const zoneTotal = zones?.total ?? 0;

  const avgHr = toNumber(w.avg_hr);
  const maxHr = toNumber(w.max_hr);
  const pctMax = profileMaxHr != null ? computeHrPctOfMax(maxHr, profileMaxHr) : null;

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface-container-low p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <div
            className="relative flex h-16 w-16 shrink-0 items-center justify-center"
            role="img"
            aria-label={strain != null ? `Strain ${strain.toFixed(1)} of 21` : 'Strain unavailable'}
          >
            <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
              <circle
                cx="32"
                cy="32"
                r="26"
                fill="none"
                stroke="currentColor"
                strokeWidth="4"
                className="text-outline-subtle"
              />
              {progress > 0 ? (
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeDasharray={STRAIN_CIRCUMFERENCE}
                  strokeDashoffset={offset}
                  strokeLinecap="round"
                  className={strainStrokeClass(strain)}
                />
              ) : null}
            </svg>
            <span className="absolute font-mono text-[14px] tabular-nums text-on-surface">
              {strain != null ? strain.toFixed(1) : '—'}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-headline text-[17px] leading-6 text-on-surface">
                {w.sport_name || 'Workout'}
              </h3>
              <span className="rounded-full border border-outline-subtle bg-surface-container px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                {TIME_OF_DAY_LABELS[workoutTimeOfDay(w, timeZone)]}
              </span>
              {pairedSession ? (
                <span className="rounded-full border border-outline-subtle bg-surface px-2 py-0.5 font-body text-[11px] text-on-surface-variant">
                  Paired · {pairedSession.title} · {pairedSession.sets.length} sets
                </span>
              ) : null}
              {percentRecorded != null && percentRecorded < 90 ? (
                <span className="rounded-full border border-outline-subtle bg-surface px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-muted">
                  {Math.round(percentRecorded)}% HR recorded
                </span>
              ) : null}
            </div>
            <span className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {meta.join(' · ')}
            </span>
            {pctMax != null ? (
              <span className="inline-flex min-h-6 items-center rounded-full border border-outline-subtle bg-surface px-2 font-mono text-[11px] tabular-nums text-on-surface">
                {pctMax}% max
              </span>
            ) : null}
          </div>
        </div>
        <dl className="flex items-center gap-6 text-right">
          <div className="flex flex-col">
            <dt className="font-body text-[11px] text-on-surface-muted">Avg HR</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">
              {avgHr != null ? Math.round(avgHr) : '—'}
            </dd>
          </div>
          <div className="flex flex-col">
            <dt className="font-body text-[11px] text-on-surface-muted">Max HR</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">
              {maxHr != null ? Math.round(maxHr) : '—'}
            </dd>
          </div>
        </dl>
      </header>

      {zoneTotal > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div
            aria-hidden="true"
            className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-container"
          >
            {zoneSegments
              .filter((z) => z.minutes > 0)
              .map((z) => (
                <div
                  key={z.label}
                  className={`h-full ${z.bar}`}
                  style={{ flexGrow: z.minutes, flexBasis: 0 }}
                  title={`${z.label}: ${z.minutes}m`}
                />
              ))}
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {zoneSegments.map((z) => (
              <li key={z.label}>
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums ${
                    z.minutes > 0 ? z.text : 'text-on-surface-muted'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-[2px] ${z.bar}`} aria-hidden="true" />
                  {z.label} {z.minutes}m
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="font-mono text-[11px] text-on-surface-muted">No heart-rate zone data recorded.</p>
      )}

      {!pairedSession && isStrengthSport(w.sport_name) ? (
        <button
          type="button"
          className={`${quietButtonClass} self-start`}
          onClick={() => onLogStrength(w)}
        >
          Log this session
        </button>
      ) : null}
    </article>
  );
}

function WeeklyHrZonesPanel({ data }: { data: OSPayload }) {
  const weeklyZones = useMemo(
    () => computeWeeklyHrZones(data.whoopWorkouts, data.todayDate),
    [data.whoopWorkouts, data.todayDate],
  );
  const showRolling = weeklyZones.rolling4wState !== 'locked';

  return (
    <section
      aria-labelledby="weekly-hr-zones-heading"
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-3.5"
    >
      <h2 id="weekly-hr-zones-heading" className="font-headline text-[20px] leading-7 text-on-surface">
        Weekly HR zones
      </h2>
      {weeklyZones.locked ? (
        <p className="font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums">
          This week: {weeklyZones.weekZones.total}m recorded · needs 30m for aerobic/anaerobic split
        </p>
      ) : (
        <>
          <div
            role="img"
            aria-label={`Weekly HR zones: ${WEEKLY_ZONE_SEGMENTS.map(
              (zone) => `${zone.label} ${weeklyZones.weekZones[zone.key]}m`,
            ).join(', ')}`}
            className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-surface-container"
          >
            {WEEKLY_ZONE_SEGMENTS.filter((zone) => weeklyZones.weekZones[zone.key] > 0).map((zone) => (
              <div
                key={zone.key}
                className={`h-full ${zone.bar}`}
                style={{ flexGrow: weeklyZones.weekZones[zone.key], flexBasis: 0 }}
                title={`${zone.label}: ${weeklyZones.weekZones[zone.key]}m`}
              />
            ))}
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {WEEKLY_ZONE_SEGMENTS.map((zone) => (
              <li key={zone.key}>
                <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums ${zone.text}`}>
                  <span className={`h-1.5 w-1.5 rounded-[2px] ${zone.bar}`} aria-hidden="true" />
                  {zone.label} {weeklyZones.weekZones[zone.key]}m
                </span>
              </li>
            ))}
          </ul>
          <p className="font-mono text-[13px] leading-4 text-on-surface-variant tabular-nums">
            Aerobic {weeklyZones.aerobicSharePct != null ? `${weeklyZones.aerobicSharePct}%` : '—'} (
            {formatMinutes(weeklyZones.aerobicMin)}) · Anaerobic {formatMinutes(weeklyZones.anaerobicMin)}
          </p>
          {showRolling ? (
            <p className="font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums">
              4-week Z2 {formatMinutes(weeklyZones.rolling4wZones.z2)}
              {weeklyZones.rolling4wState === 'provisional' ? ' · early' : ''}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function TemplateGrid({
  data,
  recovery,
  onPick,
}: {
  data: OSPayload;
  recovery: number | null;
  onPick: (template: WorkoutTemplate, mode?: RecoveryStartMode) => void;
}) {
  const saved = data.workoutTemplates.filter((t) => !t.isBuiltIn);
  const groups = [
    { label: 'Your templates', items: saved },
    { label: 'Built-in templates', items: BUILTIN_TEMPLATES },
  ].filter((group) => group.items.length > 0);
  const zone = recoveryStartZone(recovery);

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col gap-2">
          <h3 className={labelClass}>{group.label}</h3>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {group.items.map((template) => {
              const count = templateExercises(template).length;
              const meta = (
                <>
                  <span className="font-body text-sm font-medium text-on-surface">{template.name}</span>
                  <span className="font-body text-xs text-on-surface-variant">
                    {template.focus || template.description || 'Custom split'}
                  </span>
                  <span className="mt-auto pt-1 font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {plural(count, 'exercise')}
                  </span>
                </>
              );
              if (zone === 'amber' || zone === 'red') {
                return (
                  <li key={template.id}>
                    <div className="flex h-full min-h-11 w-full flex-col gap-1 rounded-xl border border-outline-subtle bg-surface-container-low p-4 text-left">
                      {meta}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPick(template, 'full')}
                          className={`${primaryButtonClass} min-h-11 px-3.5 text-[13px]`}
                        >
                          Start full
                        </button>
                        <button
                          type="button"
                          onClick={() => onPick(template, zone)}
                          className={quietButtonClass}
                        >
                          {zone === 'amber' ? 'Start Amber (-1 set)' : 'Start Red (-1 set, ~80% load)'}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              }
              return (
                <li key={template.id}>
                  <button
                    type="button"
                    onClick={() => onPick(template, 'full')}
                    className={`flex h-full min-h-11 w-full flex-col gap-1 rounded-xl border border-outline-subtle bg-surface-container-low p-4 text-left transition-colors duration-100 hover:border-outline hover:bg-surface-container ${FOCUS_CLASS}`}
                  >
                    {meta}
                    <span className="sr-only">Start</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ElapsedTime({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const isHidden = () =>
      document.visibilityState === 'hidden' || document.documentElement.dataset.malexBg === '1';
    let id: number | null = null;
    const stop = () => {
      if (id != null) {
        window.clearInterval(id);
        id = null;
      }
    };
    const start = () => {
      if (id != null || isHidden()) return;
      id = window.setInterval(() => {
        if (isHidden()) {
          stop();
          return;
        }
        setNow(Date.now());
      }, 15_000);
    };
    const onVisibility = () => {
      if (isHidden()) {
        stop();
      } else {
        setNow(Date.now());
        start();
      }
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('malex-desktop', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('malex-desktop', onVisibility);
    };
  }, []);

  const minutes = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 60_000));
  return (
    <span
      aria-label={`Elapsed ${formatMinutes(minutes)}`}
      className="shrink-0 font-mono text-[16px] tabular-nums text-on-surface"
    >
      {formatMinutes(minutes)}
    </span>
  );
}

function TrainingLog({
  data,
  catalog,
  draft,
  updateDraft,
  summary,
  pending,
  setPending,
  onStartTemplate,
  onStartBlank,
  onRepeat,
  onStartWhoop,
  onFinished,
  onDismissSummary,
}: {
  data: OSPayload;
  catalog: ExerciseDefinition[];
  draft: WorkoutDraft | null;
  updateDraft: (
    next: WorkoutDraft | null | ((prev: WorkoutDraft | null) => WorkoutDraft | null),
  ) => void;
  summary: SessionSummary | null;
  pending: PendingAction | null;
  setPending: (next: PendingAction | null) => void;
  onStartTemplate: (template: WorkoutTemplate, mode?: RecoveryStartMode) => void;
  onStartBlank: () => void;
  onRepeat: (session: SessionWithSets) => void;
  onStartWhoop: (workout: WhoopWorkout) => void;
  onFinished: (summary: SessionSummary) => void;
  onDismissSummary: () => void;
}) {
  const { insights } = useOSData();
  const { refresh } = useOSActions();
  const uid = useId();

  const prBySlug = useMemo(
    () => new Map(data.personalRecords.map((pr) => [pr.exercise_slug, pr])),
    [data.personalRecords],
  );

  const [panel, setPanel] = useState<UtilityPanel>(() =>
    draft && draft.exercises.length === 0 ? 'add' : null,
  );
  const [switching, setSwitching] = useState(false);
  const [finishPrompt, setFinishPrompt] = useState(false);
  const [sessionRpe, setSessionRpe] = useState<number | null>(null);
  const [busy, setBusy] = useState<'finish' | 'custom' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const [customName, setCustomName] = useState('');
  const [customEquipment, setCustomEquipment] = useState<EquipmentType>('dumbbells');
  const [customMuscle, setCustomMuscle] = useState<MuscleGroup>('chest');
  const [customWeighted, setCustomWeighted] = useState(true);
  const [dismissedOverload, setDismissedOverload] = useState<Record<string, boolean>>({});
  const weightInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const repsInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const addSetButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<{ setKey: string; preferWeight: boolean } | null>(null);
  const recovery = toNumber(data.currentVitals.primary?.recovery_score);

  useEffect(() => {
    const pendingFocus = pendingFocusRef.current;
    if (!pendingFocus) return;
    pendingFocusRef.current = null;
    const input = pendingFocus.preferWeight
      ? weightInputRefs.current.get(pendingFocus.setKey) ?? repsInputRefs.current.get(pendingFocus.setKey)
      : repsInputRefs.current.get(pendingFocus.setKey);
    input?.focus();
  }, [draft]);

  function resetTransient() {
    setPanel(null);
    setSwitching(false);
    setFinishPrompt(false);
    setSessionRpe(null);
    setStatus('');
    setError(null);
    setQuery('');
  }

  function pickTemplate(template: WorkoutTemplate, mode: RecoveryStartMode = 'full') {
    resetTransient();
    onStartTemplate(template, mode);
  }

  function focusSetField(exercise: DraftExercise, set: DraftSet | undefined): boolean {
    if (!set) return false;
    if (showsWeight(exercise)) {
      const weightEl = weightInputRefs.current.get(set.key);
      if (weightEl) {
        weightEl.focus();
        return true;
      }
    }
    const repsEl = repsInputRefs.current.get(set.key);
    if (repsEl) {
      repsEl.focus();
      return true;
    }
    return false;
  }

  function focusAfterLoggedSet(exKey: string, index: number) {
    if (!draft) return;
    const exIndex = draft.exercises.findIndex((item) => item.key === exKey);
    if (exIndex < 0) return;
    const exercise = draft.exercises[exIndex];
    if (focusSetField(exercise, exercise.sets[index + 1])) return;
    for (let i = exIndex + 1; i < draft.exercises.length; i += 1) {
      const next = draft.exercises[i];
      if (focusSetField(next, next.sets[0])) return;
      const addBtn = addSetButtonRefs.current.get(next.key);
      if (addBtn) {
        addBtn.focus();
        return;
      }
    }
    addSetButtonRefs.current.get(exercise.key)?.focus();
  }

  function addSetToExercise(ex: DraftExercise, focusNew: boolean) {
    if (ex.sets.length >= MAX_SETS_PER_EXERCISE) return;
    const last = ex.sets[ex.sets.length - 1];
    const next = blankSet(last?.hintWeight ?? '', last?.hintReps ?? '');
    updateExercise(ex.key, (item) => ({ ...item, sets: [...item.sets, next] }));
    if (focusNew) {
      pendingFocusRef.current = { setKey: next.key, preferWeight: showsWeight(ex) };
    }
  }

  function applyOverload(ex: DraftExercise) {
    const suggestion = overloadSuggestion(effectiveLoadType(ex));
    const ghost = data.exerciseGhosts[ex.slug];
    updateExercise(ex.key, (item) => ({
      ...item,
      sets: item.sets.map((set, index) => {
        if (set.done) return set;
        if (suggestion.repsDelta > 0) {
          const hints = hintsFor(item, index, ghost);
          const base = toNumber(set.reps) ?? toNumber(hints.repsValue) ?? parseTargetReps(item.repRange, 0);
          return { ...set, reps: String(Math.max(1, Math.round(base) + suggestion.repsDelta)) };
        }
        const hints = hintsFor(item, index, ghost);
        const base = toNumber(set.weight) ?? toNumber(hints.weight) ?? lastGhostWeightLb(ghost);
        const nextWeight = Math.round(Math.max(0, base + suggestion.weightDelta) * 100) / 100;
        return {
          ...set,
          weight: Number.isInteger(nextWeight) ? String(nextWeight) : String(nextWeight),
        };
      }),
    }));
    setDismissedOverload((prev) => ({ ...prev, [ex.key]: true }));
  }

  function beginBlank() {
    resetTransient();
    onStartBlank();
    setPanel('add');
  }

  function discard() {
    resetTransient();
    setPending(null);
    updateDraft(null);
  }

  function patchDraft(update: (prev: WorkoutDraft) => WorkoutDraft) {
    updateDraft((prev) => (prev ? update(prev) : prev));
  }

  function updateExercise(key: string, update: (ex: DraftExercise) => DraftExercise, edited = true) {
    patchDraft((prev) => ({
      ...prev,
      edited: prev.edited || edited,
      exercises: prev.exercises.map((ex) => (ex.key === key ? update(ex) : ex)),
    }));
  }

  function updateSet(exKey: string, setKey: string, patch: Partial<DraftSet>) {
    setError(null);
    updateExercise(exKey, (ex) => ({
      ...ex,
      sets: ex.sets.map((set) => (set.key === setKey ? { ...set, ...patch } : set)),
    }));
  }

  function toggleSet(ex: DraftExercise, index: number): boolean {
    const set = ex.sets[index];
    if (set.done) {
      updateSet(ex.key, set.key, { done: false });
      return false;
    }
    const resolved = resolveSet(ex, index, data.exerciseGhosts[ex.slug]);
    if ('error' in resolved) {
      setError(resolved.error);
      document.getElementById(`${uid}-${set.key}-${resolved.field}`)?.focus();
      return false;
    }
    setError(null);
    const startRest = shouldStartRestOnSet(set.done, true, Boolean(set.isWarmup));
    patchDraft((prev) => ({
      ...prev,
      edited: true,
      ...(startRest
        ? {
            lastSetDoneAt: Date.now(),
            restTargetSec: restTargetFrom(ex.restSeconds),
            restPausedAt: null,
          }
        : {}),
      exercises: prev.exercises.map((item) =>
        item.key === ex.key
          ? {
              ...item,
              sets: item.sets.map((row) =>
                row.key === set.key
                  ? { ...row, weight: resolved.weight, reps: resolved.reps, done: true }
                  : row,
              ),
            }
          : item,
      ),
    }));
    return true;
  }

  function addExercise(def: ExerciseDefinition) {
    const next = buildExercise(definitionToTemplateItem(def), [def], false);
    patchDraft((prev) => ({
      ...prev,
      focus: null,
      edited: true,
      exercises: [...prev.exercises, next],
    }));
    setPanel(null);
    setQuery('');
    setError(null);
    setStatus(`Added ${def.name}.`);
  }

  function requestDiscard() {
    if (draft && hasProgress(draft)) setPending({ kind: 'discard' });
    else discard();
  }

  function requestSwitch() {
    if (switching) {
      setSwitching(false);
      return;
    }
    if (draft && hasProgress(draft)) setPending({ kind: 'switch' });
    else setSwitching(true);
  }

  function confirmPending() {
    if (!pending) return;
    if (pending.kind === 'discard') {
      discard();
    } else if (pending.kind === 'switch') {
      setPending(null);
      setSwitching(true);
    } else if (pending.kind === 'whoop') {
      resetTransient();
      onStartWhoop(pending.workout);
    } else {
      resetTransient();
      onRepeat(pending.session);
    }
  }

  async function saveTemplate(session: WorkoutDraft, title: string): Promise<string> {
    const name = (session.templateName.trim() || title).slice(0, 120);
    const exercises: TemplateExerciseItem[] = session.exercises
      .filter((ex) => ex.sets.length > 0)
      .slice(0, 30)
      .map((ex) => {
        const reference = ex.sets.find((set) => set.done) ?? ex.sets[0];
        const loadType = effectiveLoadType(ex);
        return {
          slug: ex.slug,
          name: ex.name.slice(0, 120),
          equipment: ex.equipment,
          muscle_group: ex.muscle,
          load_type: loadType,
          unit: ex.unit,
          target_sets: clampInt(ex.sets.length, 1, MAX_SETS_PER_EXERCISE, 3),
          target_reps: clampInt(toNumber(reference.reps) ?? firstNumber(ex.repRange, 10), 1, 500, 10),
          target_weight_lb:
            loadType === 'bodyweight' ? 0 : Math.min(2000, Math.max(0, toNumber(reference.weight) ?? 0)),
          rest_seconds: ex.restSeconds,
        };
      });
    try {
      await requestJson('/api/templates', {
        method: 'POST',
        body: JSON.stringify({ name, focus: deriveFocus(session), exercises }),
      });
      return `Saved template ${name}.`;
    } catch (err) {
      return `Template was not saved: ${errorMessage(err)}`;
    }
  }

  async function finish(session: WorkoutDraft) {
    if (busy) return;
    const title = session.title.trim() || 'Training session';
    const sets: SetPayload[] = [];

    for (const ex of session.exercises) {
      const loadType = effectiveLoadType(ex);
      let setNumber = 0;
      for (let i = 0; i < ex.sets.length; i += 1) {
        if (!ex.sets[i].done) continue;
        const resolved = resolveSet(ex, i, data.exerciseGhosts[ex.slug]);
        if ('error' in resolved) {
          setError(resolved.error);
          document.getElementById(`${uid}-${ex.sets[i].key}-${resolved.field}`)?.focus();
          return;
        }
        setNumber += 1;
        sets.push({
          exercise_slug: ex.slug.slice(0, 64),
          exercise_name: ex.name.slice(0, 120),
          equipment: ex.equipment,
          muscle_group: ex.muscle,
          load_type: loadType,
          unit: ex.unit,
          set_number: setNumber,
          reps: Number(resolved.reps),
          weight_lb: loadType === 'bodyweight' ? 0 : (toNumber(resolved.weight) ?? 0),
          is_warmup: Boolean(ex.sets[i].isWarmup),
          ...(sessionRpe != null ? { rpe: sessionRpe } : {}),
        });
      }
    }

    if (sets.length === 0) {
      setError('Check off at least one set before finishing.');
      return;
    }
    if (sets.length > 150) {
      setError('A session can include up to 150 sets.');
      return;
    }

    const elapsedMin = (Date.now() - Date.parse(session.startedAt)) / 60_000;
    const startedMs = Date.parse(session.startedAt);
    const sessionDayDate = Number.isFinite(startedMs)
      ? formatDateInTimeZone(new Date(session.startedAt), data.timezone)
      : data.todayDate;
    setBusy('finish');
    setError(null);
    try {
      const result = await requestJson<{ session?: SessionWithSets; newPrs?: NewPr[] }>(
        '/api/workouts',
        {
          method: 'POST',
          body: JSON.stringify({
            id: session.sessionId,
            title: title.slice(0, 120),
            focus: deriveFocus(session),
            day_date: sessionDayDate,
            started_at: session.startedAt,
            duration_min: clampInt(elapsedMin, 1, 360, 1),
            recovery_at_start: session.recoveryAtStart,
            sets,
          }),
        },
      );

      writeDraft(data.user.id, null);
      const templateNote = session.saveAsTemplate ? await saveTemplate(session, title) : null;
      const saved = result.session;
      const savedSets = saved?.sets ?? [];
      const volume = saved
        ? Math.round(toNumber(saved.total_volume_lb) ?? sessionVolume(saved))
        : Math.round(
            sets.reduce(
              (acc, s) =>
                s.is_warmup
                  ? acc
                  : acc +
                    computeSetVolumeLb({
                      reps: s.reps,
                      weightLb: s.weight_lb,
                      loadType: s.load_type,
                      unit: s.unit,
                    }),
              0,
            ),
          );

      const next: SessionSummary = {
        dayDate: saved?.day_date ?? sessionDayDate,
        title: saved?.title ?? title,
        setsCompleted: savedSets.length || sets.length,
        totalReps: sets.reduce((acc, s) => acc + (s.unit === 'sec' ? 0 : s.reps), 0),
        volumeLb: volume,
        muscles: saved?.muscles_worked ?? Array.from(new Set(sets.map((s) => s.muscle_group))),
        newPrs: result.newPrs ?? [],
        templateNote,
      };
      resetTransient();
      onFinished(next);
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function handleFinishClick() {
    if (!draft) return;
    const total = draft.exercises.reduce((acc, ex) => acc + ex.sets.length, 0);
    if (total === 0) {
      setError('Add an exercise and check off a set before finishing.');
      return;
    }
    setError(null);
    setFinishPrompt(true);
  }

  function checkAllAndFinish() {
    if (!draft) return;
    const exercises: DraftExercise[] = [];
    for (const original of draft.exercises) {
      const ex: DraftExercise = { ...original, sets: [...original.sets] };
      for (let i = 0; i < ex.sets.length; i += 1) {
        if (ex.sets[i].done) continue;
        const resolved = resolveSet(ex, i, data.exerciseGhosts[ex.slug]);
        if ('error' in resolved) {
          setFinishPrompt(false);
          setError(resolved.error);
          document.getElementById(`${uid}-${ex.sets[i].key}-${resolved.field}`)?.focus();
          return;
        }
        ex.sets[i] = { ...ex.sets[i], weight: resolved.weight, reps: resolved.reps, done: true };
      }
      exercises.push(ex);
    }
    const next = { ...draft, exercises, edited: true };
    updateDraft(next);
    setFinishPrompt(false);
    void finish(next);
  }

  async function createCustomExercise() {
    const name = customName.trim();
    if (name.length < 2) {
      setError('Exercise name needs at least 2 characters.');
      return;
    }
    setBusy('custom');
    setError(null);
    try {
      const { exercise } = await requestJson<{ exercise: CustomExerciseRow }>('/api/exercises', {
        method: 'POST',
        body: JSON.stringify({
          name,
          equipment: customEquipment,
          primary_muscle: customMuscle,
          weighted: customWeighted,
        }),
      });
      const [def] = mergeExerciseCatalog([exercise]);
      addExercise(def);
      setCustomName('');
      setStatus(`Added ${name} to your exercises and this session.`);
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function onCustomSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy === null) void createCustomExercise();
  }

  const shellClass = 'flex flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface p-4 sm:p-6';

  if (!draft) {
    if (summary) {
      return (
        <section aria-labelledby={`${uid}-heading`} className={shellClass}>
          <h2 id={`${uid}-heading`} className="font-headline text-[20px] leading-7 text-on-surface">
            Training Log
          </h2>
          <SummaryCard summary={summary} onStartAnother={onDismissSummary} />
        </section>
      );
    }
    return (
      <section aria-labelledby={`${uid}-heading`} className={shellClass}>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id={`${uid}-heading`} className="font-headline text-[20px] leading-7 text-on-surface">
              Training Log
            </h2>
            <p className="font-body text-[13px] text-on-surface-variant">
              Choose a template or build a session as you go.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data.workoutSessions.length > 0 && data.workoutSessions[0].sets.length > 0 ? (
              <button
                type="button"
                className={quietButtonClass}
                title={`Repeat ${data.workoutSessions[0].title}`}
                onClick={() => onRepeat(data.workoutSessions[0])}
              >
                Repeat last
              </button>
            ) : null}
            <button type="button" className={primaryButtonClass} onClick={beginBlank}>
              Start empty session
            </button>
          </div>
        </header>
        <TemplateGrid data={data} recovery={recovery} onPick={pickTemplate} />
      </section>
    );
  }

  const allSets = draft.exercises.flatMap((ex) => ex.sets);
  const doneSets = allSets.filter((set) => set.done).length;
  const uncheckedSets = allSets.length - doneSets;
  const weightedVolumeLb = Math.round(
    draft.exercises.reduce(
      (acc, ex) =>
        acc +
        ex.sets.reduce(
          (sum, set) => sum + (set.done && !isWarmupSet(set) ? setVolume(ex, set) : 0),
          0,
        ),
      0,
    ),
  );
  const activeSlugs = new Set(draft.exercises.map((ex) => ex.slug));
  const q = query.trim().toLowerCase();
  const matches = q
    ? catalog.filter((def) =>
        [def.name, def.equipmentLabel, MUSCLE_LABELS[def.primaryMuscle], def.primaryMuscle].some(
          (value) => value.toLowerCase().includes(q),
        ),
      )
    : catalog;

  return (
    <section aria-labelledby={`${uid}-heading`} className={shellClass}>
      <header className="flex flex-col gap-3 border-b border-outline-subtle pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={`${uid}-heading`} className="font-headline text-[20px] leading-7 text-on-surface">
            Training Log
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={textButtonClass}
              aria-expanded={switching}
              disabled={busy !== null}
              onClick={requestSwitch}
            >
              Switch template
            </button>
            <button
              type="button"
              className={textButtonClass}
              disabled={busy !== null}
              onClick={requestDiscard}
            >
              Discard
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label htmlFor={`${uid}-title`} className="sr-only">
            Session title
          </label>
          <input
            id={`${uid}-title`}
            type="text"
            maxLength={120}
            value={draft.title}
            placeholder="Session title"
            onChange={(e) => {
              const title = e.target.value;
              patchDraft((prev) => ({ ...prev, title }));
            }}
            className={`${inputClass} min-w-0 flex-1 font-medium`}
          />
          <ElapsedTime key={draft.sessionId} startedAt={draft.startedAt} />
        </div>
      </header>

      {pending ? (
        <div
          role="alertdialog"
          aria-label="Confirm session change"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline bg-surface-container px-4 py-3"
        >
          <p className="font-body text-[13px] text-on-surface">
            {pending.kind === 'discard'
              ? 'Discard this session and its logged sets?'
              : pending.kind === 'switch'
                ? 'Switching templates will replace this session and its logged sets.'
                : pending.kind === 'whoop'
                  ? `Replace this session with ${pending.workout.sport_name || 'Strength Session'}?`
                  : `Replace this session with ${pending.session.title}?`}
          </p>
          <div className="flex items-center gap-1.5">
            <button type="button" className={quietButtonClass} onClick={confirmPending}>
              {pending.kind === 'discard' ? 'Discard session' : 'Continue'}
            </button>
            <button type="button" className={textButtonClass} onClick={() => setPending(null)}>
              Keep training
            </button>
          </div>
        </div>
      ) : null}

      {switching ? (
        <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-lowest p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="font-body text-[13px] text-on-surface-variant">Choose a new template</p>
            <button type="button" className={textButtonClass} onClick={() => setSwitching(false)}>
              Cancel
            </button>
          </div>
          <TemplateGrid data={data} recovery={recovery} onPick={pickTemplate} />
        </div>
      ) : null}

      <p role="status" className={status ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
        {status}
      </p>

      <div className="flex flex-col gap-3">
        {draft.exercises.length === 0 ? (
          <p className="rounded-xl border border-dashed border-outline-subtle p-4 font-body text-[13px] text-on-surface-muted">
            No exercises yet. Add one below to start logging sets.
          </p>
        ) : (
          draft.exercises.map((ex) => (
            <ExerciseCard
              key={ex.key}
              idPrefix={uid}
              exercise={ex}
              pr={prBySlug.get(ex.slug)}
              ghost={data.exerciseGhosts[ex.slug]}
              trajectory={findTrajectory(insights, ex.slug)}
              onToggleWarmup={(setKey) =>
                updateSet(ex.key, setKey, {
                  isWarmup: !ex.sets.find((set) => set.key === setKey)?.isWarmup,
                })
              }
              onRemove={() =>
                patchDraft((prev) => ({
                  ...prev,
                  focus: null,
                  edited: true,
                  exercises: prev.exercises.filter((item) => item.key !== ex.key),
                }))
              }
              onToggleWeight={() =>
                updateExercise(ex.key, (item) => ({ ...item, addWeight: !item.addWeight }))
              }
              onWeight={(setKey, weight) => updateSet(ex.key, setKey, { weight })}
              onReps={(setKey, reps) => updateSet(ex.key, setKey, { reps })}
              onToggleSet={(index) => {
                const completed = toggleSet(ex, index);
                if (completed) focusAfterLoggedSet(ex.key, index);
              }}
              onAddSet={() => addSetToExercise(ex, false)}
              onAddSetAndFocus={() => addSetToExercise(ex, true)}
              overloadDismissed={dismissedOverload[ex.key] === true}
              onApplyOverload={() => applyOverload(ex)}
              onDismissOverload={() => setDismissedOverload((prev) => ({ ...prev, [ex.key]: true }))}
              registerWeightInput={(setKey, el) => {
                if (el) weightInputRefs.current.set(setKey, el);
                else weightInputRefs.current.delete(setKey);
              }}
              registerRepsInput={(setKey, el) => {
                if (el) repsInputRefs.current.set(setKey, el);
                else repsInputRefs.current.delete(setKey);
              }}
              registerAddSetButton={(el) => {
                if (el) addSetButtonRefs.current.set(ex.key, el);
                else addSetButtonRefs.current.delete(ex.key);
              }}
              onRemoveSet={(setKey) =>
                updateExercise(ex.key, (item) => ({
                  ...item,
                  sets: item.sets.filter((set) => set.key !== setKey),
                }))
              }
            />
          ))
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-outline-subtle pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`${quietButtonClass} min-h-11`}
            aria-expanded={panel === 'add'}
            aria-controls={`${uid}-add`}
            onClick={() => setPanel((current) => (current === 'add' ? null : 'add'))}
          >
            + Add exercise
          </button>
          <button
            type="button"
            className={`${quietButtonClass} min-h-11`}
            aria-expanded={panel === 'custom'}
            aria-controls={`${uid}-custom`}
            onClick={() => setPanel((current) => (current === 'custom' ? null : 'custom'))}
          >
            + New custom exercise
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={draft.saveAsTemplate}
            onClick={() =>
              patchDraft((prev) => ({
                ...prev,
                saveAsTemplate: !prev.saveAsTemplate,
                templateName: prev.templateName || prev.title,
              }))
            }
            className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS} ${
              draft.saveAsTemplate
                ? 'border-outline bg-surface-container-high text-on-surface'
                : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:text-on-surface'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 ${
                draft.saveAsTemplate ? 'justify-end bg-primary' : 'justify-start bg-surface-container-highest'
              }`}
            >
              <span
                className={`h-3 w-3 rounded-full ${draft.saveAsTemplate ? 'bg-on-primary' : 'bg-on-surface-muted'}`}
              />
            </span>
            Save as template
          </button>
        </div>

        {draft.saveAsTemplate ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-template-name`} className={labelClass}>
              Template name, saved when you finish
            </label>
            <input
              id={`${uid}-template-name`}
              type="text"
              maxLength={120}
              value={draft.templateName}
              placeholder={draft.title || 'Template name'}
              onChange={(e) => {
                const templateName = e.target.value;
                patchDraft((prev) => ({ ...prev, templateName }));
              }}
              className={inputClass}
            />
          </div>
        ) : null}

        <div id={`${uid}-add`} hidden={panel !== 'add'}>
          <div className="flex flex-col gap-2 rounded-xl border border-outline-subtle bg-surface-container-low p-3">
            <div className="relative flex items-center">
              <label htmlFor={`${uid}-search`} className="sr-only">
                Search exercises
              </label>
              <Search
                className="pointer-events-none absolute left-3 h-4 w-4 text-on-surface-muted"
                aria-hidden="true"
              />
              <input
                id={`${uid}-search`}
                type="search"
                autoComplete="off"
                value={query}
                placeholder="Search exercises, muscles, or equipment"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setPanel(null);
                  if (isImeSafeEnter(e)) {
                    e.preventDefault();
                    const first = matches.find((def) => !activeSlugs.has(def.slug));
                    if (first && q) addExercise(first);
                  }
                }}
                className={`${inputClass} pl-9`}
              />
            </div>
            {matches.length === 0 ? (
              <p className="px-2 py-3 font-body text-[13px] text-on-surface-muted">
                No matching exercises.
              </p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
                {matches.map((def) => {
                  const added = activeSlugs.has(def.slug);
                  return (
                    <li key={def.slug}>
                      <button
                        type="button"
                        disabled={added}
                        onClick={() => addExercise(def)}
                        className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-100 hover:bg-surface-container-high disabled:opacity-40 disabled:hover:bg-transparent ${FOCUS_CLASS}`}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="font-body text-sm text-on-surface">{def.name}</span>
                          <span className="font-body text-xs text-on-surface-muted">
                            {muscleLabel(def.primaryMuscle)} · {def.equipmentLabel}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-on-surface-muted">
                          {added ? 'Added' : getLoadTypeUnitLabel(def.loadType)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <form id={`${uid}-custom`} hidden={panel !== 'custom'} onSubmit={onCustomSubmit}>
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor={`${uid}-custom-name`} className={labelClass}>
                Exercise name
              </label>
              <input
                id={`${uid}-custom-name`}
                type="text"
                maxLength={100}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeSafeEnter(e)) {
                    e.preventDefault();
                    if (busy === null) void createCustomExercise();
                  }
                }}
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${uid}-custom-equipment`} className={labelClass}>
                Equipment
              </label>
              <select
                id={`${uid}-custom-equipment`}
                value={customEquipment}
                onChange={(e) => {
                  const equipment = safeEquipment(e.target.value);
                  setCustomEquipment(equipment);
                  setCustomWeighted(equipment !== 'bodyweight');
                }}
                className={inputClass}
              >
                {EQUIPMENT_OPTIONS.map((eq) => (
                  <option key={eq} value={eq}>
                    {EQUIPMENT_LABELS[eq]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${uid}-custom-muscle`} className={labelClass}>
                Primary muscle
              </label>
              <select
                id={`${uid}-custom-muscle`}
                value={customMuscle}
                onChange={(e) => setCustomMuscle(safeMuscle(e.target.value))}
                className={inputClass}
              >
                {MUSCLE_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {MUSCLE_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-h-11 items-center gap-2">
              <input
                id={`${uid}-custom-weighted`}
                type="checkbox"
                checked={customWeighted}
                onChange={(e) => setCustomWeighted(e.target.checked)}
                className="h-4 w-4 text-[16px] sm:text-[14px]"
              />
              <label
                htmlFor={`${uid}-custom-weighted`}
                className="font-body text-[13px] text-on-surface-variant"
              >
                Weighted
              </label>
            </div>
            <div className="flex justify-end">
              <button type="submit" className={`${quietButtonClass} min-h-11`} disabled={busy !== null}>
                {busy === 'custom' ? 'Saving…' : 'Create exercise'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <div className="sticky bottom-[74px] z-20 flex flex-col gap-2.5 rounded-2xl border border-outline bg-surface-container p-3 sm:bottom-4 sm:p-4">
        {error ? (
          <p role="alert" className="font-body text-[13px] text-on-surface">
            {error}
          </p>
        ) : null}
        {draft.lastSetDoneAt != null ? (
          <RestTimerBar
            lastSetDoneAt={draft.lastSetDoneAt}
            restTargetSec={clampRestTarget(draft.restTargetSec ?? DEFAULT_REST_TARGET_SEC)}
            restPausedAt={draft.restPausedAt ?? null}
            audioChimeEnabled={data.profile.audio_chime_enabled === true}
            onAdjust={(delta) =>
              patchDraft((prev) => ({
                ...prev,
                restTargetSec: clampRestTarget((prev.restTargetSec ?? DEFAULT_REST_TARGET_SEC) + delta),
              }))
            }
            onSetTarget={(sec) =>
              patchDraft((prev) => ({
                ...prev,
                restTargetSec: clampRestTarget(sec),
              }))
            }
            onPauseToggle={() =>
              patchDraft((prev) => {
                if (prev.lastSetDoneAt == null) return prev;
                if (prev.restPausedAt != null && Number.isFinite(prev.restPausedAt)) {
                  const pausedFor = Math.max(0, Date.now() - prev.restPausedAt);
                  return {
                    ...prev,
                    lastSetDoneAt: prev.lastSetDoneAt + pausedFor,
                    restPausedAt: null,
                  };
                }
                return { ...prev, restPausedAt: Date.now() };
              })
            }
            onReset={() =>
              patchDraft((prev) => ({
                ...prev,
                lastSetDoneAt: Date.now(),
                restPausedAt: null,
              }))
            }
            onSkip={() =>
              patchDraft((prev) => ({
                ...prev,
                lastSetDoneAt: null,
                restPausedAt: null,
              }))
            }
          />
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p aria-live="polite" className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {doneSets}/{allSets.length} sets · {weightedVolumeLb.toLocaleString()} lb
            </p>
          </div>
          <button
            type="button"
            className={`${primaryButtonClass} ml-auto`}
            disabled={busy !== null}
            onClick={handleFinishClick}
          >
            {busy === 'finish' ? 'Saving…' : 'Finish session'}
          </button>
        </div>
        {finishPrompt ? (
          <div
            role="dialog"
            aria-label="Finish confirmation"
            className="flex flex-col gap-3 border-t border-outline-subtle pt-2.5"
          >
            <div
              role="group"
              aria-label="Session RPE (optional)"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="font-body text-xs text-on-surface-muted">Session RPE (optional)</span>
              {SESSION_RPE_VALUES.map((n) => {
                const active = sessionRpe === n;
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={active}
                    aria-label={`Session RPE ${n}`}
                    disabled={busy !== null}
                    onClick={() => setSessionRpe((current) => (current === n ? null : n))}
                    className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-2 font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS} ${
                      active
                        ? 'border-outline bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            {uncheckedSets > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="w-full font-body text-xs text-on-surface-muted">
                  {plural(uncheckedSets, 'set')} still unchecked.
                </p>
                {doneSets > 0 ? (
                  <button
                    type="button"
                    className={`${quietButtonClass} min-h-11`}
                    disabled={busy !== null}
                    onClick={() => {
                      setFinishPrompt(false);
                      void finish(draft);
                    }}
                  >
                    Log {doneSets} checked sets
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`${quietButtonClass} min-h-11`}
                  disabled={busy !== null}
                  onClick={checkAllAndFinish}
                >
                  Check all &amp; finish
                </button>
                <button type="button" className={textButtonClass} onClick={() => setFinishPrompt(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`${primaryButtonClass} min-h-11`}
                  disabled={busy !== null}
                  onClick={() => {
                    setFinishPrompt(false);
                    void finish(draft);
                  }}
                >
                  {busy === 'finish' ? 'Saving…' : 'Finish session'}
                </button>
                <button type="button" className={textButtonClass} onClick={() => setFinishPrompt(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ExerciseCard({
  idPrefix,
  exercise: ex,
  pr,
  ghost,
  trajectory,
  overloadDismissed,
  onRemove,
  onToggleWeight,
  onWeight,
  onReps,
  onToggleSet,
  onToggleWarmup,
  onAddSet,
  onAddSetAndFocus,
  onApplyOverload,
  onDismissOverload,
  registerWeightInput,
  registerRepsInput,
  registerAddSetButton,
  onRemoveSet,
}: {
  idPrefix: string;
  exercise: DraftExercise;
  pr: PersonalRecord | undefined;
  ghost: ExerciseGhost | undefined;
  trajectory: Exercise1RMTrajectory | undefined;
  overloadDismissed: boolean;
  onRemove: () => void;
  onToggleWeight: () => void;
  onWeight: (setKey: string, weight: string) => void;
  onReps: (setKey: string, reps: string) => void;
  onToggleSet: (index: number) => void;
  onToggleWarmup: (setKey: string) => void;
  onAddSet: () => void;
  onAddSetAndFocus: () => void;
  onApplyOverload: () => void;
  onDismissOverload: () => void;
  registerWeightInput: (setKey: string, el: HTMLInputElement | null) => void;
  registerRepsInput: (setKey: string, el: HTMLInputElement | null) => void;
  registerAddSetButton: (el: HTMLButtonElement | null) => void;
  onRemoveSet: (setKey: string) => void;
}) {
  const loadType = effectiveLoadType(ex);
  const withWeight = showsWeight(ex);
  const rowGrid = withWeight
    ? 'flex flex-col gap-2 sm:grid sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem_2.75rem_2.75rem] sm:items-center sm:gap-2'
    : 'flex flex-col gap-2 sm:grid sm:grid-cols-[2rem_minmax(0,1fr)_2.75rem_2.75rem_2.75rem] sm:items-center sm:gap-2';
  const inputRow = withWeight
    ? 'grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 sm:contents'
    : 'grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-2 sm:contents';
  const amountLabel = ex.unit === 'sec' ? 'Sec' : 'Reps';
  const workingPr = pr;
  const targetReps = parseTargetReps(ex.repRange, 0);
  const showOverload =
    !overloadDismissed &&
    ex.sets.some((set) => !set.done) &&
    allLastSetsHitTarget(ghost, targetReps);
  const overload = showOverload ? overloadSuggestion(loadType) : null;
  const plateWeight = representativeWeightLb(ex, ghost);
  const showPlates = loadType !== 'bodyweight' && plateWeight > 0;

  function handleSetRowKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!isModEnter(e)) return;
    e.preventDefault();
    onAddSetAndFocus();
  }

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface-container-low p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-headline text-[20px] leading-7 text-balance text-on-surface">{ex.name}</h3>
            {workingPr && ex.sets.some((set) => !isWarmupSet(set)) ? (
              <span className="inline-flex items-center rounded-full border border-outline bg-surface-container-high px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface">
                {prLabel(workingPr, ex.unit)}
              </span>
            ) : null}
          </div>
          <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            {EQUIPMENT_LABELS[ex.equipment]} · {getLoadTypeUnitLabel(loadType)}
            {ex.repRange ? ` · ${ex.repRange}` : ''}
          </p>
          {ex.cue ? <p className="font-body text-xs leading-5 text-pretty text-on-surface-muted">{ex.cue}</p> : null}
          {ghost ? (
            <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">Last · {ghost.setsSummary}</p>
          ) : null}
          {trajectory ? (
            <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">{formatEst1rmCaption(trajectory)}</p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${ex.name}`}
          className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {overload ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-outline bg-surface px-3 py-2.5">
          <p className="min-w-0 flex-1 font-body text-[13px] text-pretty text-on-surface-variant">{overload.label}</p>
          <button type="button" className={primaryButtonClass} onClick={onApplyOverload}>
            Apply
          </button>
          <button type="button" className={textButtonClass} onClick={onDismissOverload}>
            Dismiss
          </button>
        </div>
      ) : null}

      {ex.loadType === 'bodyweight' || showPlates ? (
        <div className="flex flex-wrap items-center gap-2">
          {ex.loadType === 'bodyweight' ? (
            <button
              type="button"
              aria-pressed={ex.addWeight}
              onClick={onToggleWeight}
              className={`${quietButtonClass} self-start`}
            >
              {ex.addWeight ? 'Remove weight' : '+ Add weight'}
            </button>
          ) : null}
          {showPlates ? (
            <PlateCalculatorPopover weightLb={plateWeight} loadType={loadType} exerciseName={ex.name} />
          ) : null}
        </div>
      ) : null}

      {ex.sets.length > 0 ? (
        <div className="flex flex-col gap-1.5" role="group" aria-label={`${ex.name} sets`}>
          <div
            className={`${rowGrid} hidden px-1.5 font-body text-[11px] text-on-surface-muted sm:grid`}
            aria-hidden="true"
          >
            <span className="text-center">Set</span>
            {withWeight ? <span className="text-center">{getLoadTypeUnitLabel(loadType)}</span> : null}
            <span className="text-center">{amountLabel}</span>
            <span className="text-center">W</span>
            <span className="text-center">Done</span>
            <span />
          </div>
          {ex.sets.map((set, i) => {
            const hints = hintsFor(ex, i, ghost);
            const weightId = `${idPrefix}-${set.key}-weight`;
            const repsId = `${idPrefix}-${set.key}-reps`;
            const warmup = isWarmupSet(set);
            const ghostSet = ghost?.lastSets[i];
            const currentWeight = Number(set.weight);
            const currentReps = Number(set.reps);
            const currentVolume =
              (Number.isFinite(currentWeight) ? currentWeight : 0) *
              (Number.isFinite(currentReps) ? currentReps : 0);
            const ghostVolume = ghostSet ? ghostSet.weightLb * ghostSet.reps : 0;
            const beatsGhost = ghostSet != null && currentVolume > ghostVolume && currentVolume > 0;
            return (
              <div
                key={set.key}
                onKeyDown={handleSetRowKeyDown}
                className={`${rowGrid} rounded-xl border px-2 py-1.5 transition-colors duration-100 ${
                  set.done
                    ? 'border-on-surface bg-surface-container-high'
                    : 'border-outline-subtle bg-surface'
                } ${warmup ? 'bg-surface-container-lowest' : ''}`}
              >
                <div className={inputRow}>
                  <span className="text-center font-mono text-[12px] tabular-nums text-on-surface-variant">
                    {i + 1}
                  </span>
                  {withWeight ? (
                    <div className="flex min-w-0 flex-col">
                      <input
                        id={weightId}
                        ref={(el) => registerWeightInput(set.key, el)}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={`${ex.name} set ${i + 1} weight (${getLoadTypeUnitLabel(loadType)})`}
                        value={set.weight}
                        placeholder={hints.weight}
                        onFocus={selectOnFocus}
                        onMouseUp={keepSelectionOnClick}
                        onBlur={(e) => {
                          delete e.currentTarget.dataset.justFocused;
                        }}
                        onChange={(e) => onWeight(set.key, sanitizeWeight(e.target.value))}
                        onKeyDown={(e) => {
                          if (isModEnter(e)) {
                            e.preventDefault();
                            e.stopPropagation();
                            onAddSetAndFocus();
                            return;
                          }
                          if (!isImeSafeEnter(e)) return;
                          e.preventDefault();
                          if (isValidFilledReps(set.reps) && !set.done) {
                            onToggleSet(i);
                            return;
                          }
                          const repsEl = document.getElementById(repsId);
                          if (repsEl instanceof HTMLInputElement) {
                            repsEl.focus();
                            repsEl.select();
                          }
                        }}
                        className={setInputClass}
                      />
                      {!set.weight && hints.weight ? (
                        <span className="mt-1 text-center font-mono text-[10px] leading-3 tabular-nums text-on-surface-muted">
                          {hints.weight}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex min-w-0 flex-col">
                    <input
                      id={repsId}
                      ref={(el) => registerRepsInput(set.key, el)}
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={`${ex.name} set ${i + 1} ${amountLabel.toLowerCase()}`}
                      value={set.reps}
                      placeholder={hints.reps}
                      onFocus={selectOnFocus}
                      onMouseUp={keepSelectionOnClick}
                      onBlur={(e) => {
                        delete e.currentTarget.dataset.justFocused;
                      }}
                      onChange={(e) => onReps(set.key, sanitizeReps(e.target.value))}
                      onKeyDown={(e) => {
                        if (isModEnter(e)) {
                          e.preventDefault();
                          e.stopPropagation();
                          onAddSetAndFocus();
                          return;
                        }
                        if (isImeSafeEnter(e) && !set.done) {
                          e.preventDefault();
                          onToggleSet(i);
                        }
                      }}
                      className={setInputClass}
                    />
                    {!set.reps && hints.reps ? (
                      <span className="mt-1 text-center font-mono text-[10px] leading-3 tabular-nums text-on-surface-muted">
                        {hints.reps}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5 sm:contents">
                  <button
                    type="button"
                    aria-pressed={Boolean(set.isWarmup)}
                    title="Mark as warm-up set"
                    aria-label={`${ex.name} set ${i + 1} warm-up`}
                    onClick={() => onToggleWarmup(set.key)}
                    className={`inline-flex h-11 min-h-11 w-11 items-center justify-center rounded-lg border font-mono text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
                      warmup
                        ? 'border-outline bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    W
                  </button>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={set.done}
                    aria-label={`${ex.name} set ${i + 1} done`}
                    onClick={() => onToggleSet(i)}
                    className={`inline-flex h-11 min-h-11 w-11 items-center justify-center rounded-lg border font-body text-[16px] transition-colors duration-100 ${FOCUS_CLASS} ${
                      set.done
                        ? 'border-on-surface bg-on-surface text-background'
                        : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    <span aria-hidden="true">✓</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveSet(set.key)}
                    aria-label={`Remove ${ex.name} set ${i + 1}`}
                    className={`inline-flex h-11 min-h-11 min-w-11 items-center justify-center rounded-lg font-body text-[16px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>
                {set.done ? (
                  <p className="justify-self-end text-right font-mono text-[12px] tabular-nums text-on-surface-variant sm:col-span-full">
                    {withWeight && set.weight ? `${set.weight} × ${set.reps || '—'}` : set.reps || '—'}
                    {beatsGhost ? <span className="text-on-surface"> ↑</span> : null}
                  </p>
                ) : null}
                {warmup ? (
                  <span className={`${warmupBadgeClass()} justify-self-start sm:col-span-full`}>
                    Warm-up
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <button
        type="button"
        ref={registerAddSetButton}
        onClick={onAddSet}
        disabled={ex.sets.length >= MAX_SETS_PER_EXERCISE}
        aria-label={`Add a set to ${ex.name}`}
        className={`inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-dashed border-outline-subtle font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-40 ${FOCUS_CLASS}`}
      >
        + Add set
      </button>
    </article>
  );
}

function SummaryCard({
  summary,
  onStartAnother,
}: {
  summary: SessionSummary;
  onStartAnother: () => void;
}) {
  const dayDate = summary.dayDate;
  const stats = [
    { label: 'Sets completed', value: String(summary.setsCompleted) },
    { label: 'Total reps', value: summary.totalReps.toLocaleString('en-US') },
    { label: 'Weighted volume', value: `${summary.volumeLb.toLocaleString('en-US')} lb` },
  ];

  return (
    <div
      role="status"
      className="flex flex-col gap-4 rounded-xl border border-outline-subtle bg-surface-container-low p-4 sm:p-5"
    >
      <div className="flex flex-col gap-0.5">
        <p className="font-mono text-[11px] text-on-surface-muted">
          Session saved · {formatDateShort(dayDate)}
        </p>
        <h3 className="font-headline text-[20px] leading-7 text-on-surface">{summary.title}</h3>
      </div>
      <dl className="grid grid-cols-3 gap-3">
        {stats.map((stat) => (
          <div key={stat.label} className="flex min-w-0 flex-col gap-1">
            <dt className="font-body text-[11px] text-on-surface-muted">{stat.label}</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">{stat.value}</dd>
          </div>
        ))}
      </dl>
      {summary.muscles.length > 0 ? (
        <ul aria-label="Muscles worked" className="flex flex-wrap gap-1.5">
          {summary.muscles.map((muscle) => (
            <li
              key={muscle}
              className="rounded-full border border-outline-subtle bg-surface px-2.5 py-0.5 font-body text-xs text-on-surface-variant"
            >
              {muscleLabel(muscle)}
            </li>
          ))}
        </ul>
      ) : null}
      {summary.newPrs.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className={labelClass}>New personal records</p>
          <ul className="flex flex-col gap-1 font-mono text-[12px] tabular-nums text-on-surface">
            {summary.newPrs.map((pr) => (
              <li key={pr.exerciseSlug}>
                {pr.exerciseName}: {pr.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {summary.templateNote ? (
        <p className="font-body text-xs text-on-surface-muted">{summary.templateNote}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-outline-subtle pt-4">
        <Link href={`/journal?date=${dayDate}`} className={primaryButtonClass}>
          Reflect in today&apos;s Journal →
        </Link>
        <button type="button" className={`${quietButtonClass} min-h-11`} onClick={onStartAnother}>
          Start another session
        </button>
      </div>
    </div>
  );
}

function groupEditSets(sets: EditSetDraft[]): Array<{ slug: string; name: string; sets: EditSetDraft[] }> {
  const groups = new Map<string, { slug: string; name: string; sets: EditSetDraft[] }>();
  for (const set of sets) {
    const existing = groups.get(set.exercise_slug);
    if (existing) existing.sets.push(set);
    else groups.set(set.exercise_slug, { slug: set.exercise_slug, name: set.exercise_name, sets: [set] });
  }
  return Array.from(groups.values());
}

function toEditSets(session: SessionWithSets): EditSetDraft[] {
  return [...session.sets]
    .sort((a, b) => a.set_number - b.set_number || a.exercise_slug.localeCompare(b.exercise_slug))
    .map((set) => ({
      key: set.id || createId(),
      exercise_slug: set.exercise_slug,
      exercise_name: set.exercise_name,
      equipment: set.equipment,
      muscle_group: safeMuscle(set.muscle_group),
      load_type: storedLoadType(set),
      unit: safeUnit(set.unit),
      set_number: set.set_number,
      reps: String(set.reps),
      weight_lb: formatWeight(toNumber(set.weight_lb) ?? 0),
      rpe: set.rpe,
      isWarmup: set.is_warmup === true,
    }));
}

function RecentSessions({
  data,
  insights,
  sessionToWhoop,
  onRepeat,
}: {
  data: OSPayload;
  insights: PersonalInsights | null;
  sessionToWhoop: Map<string, WhoopWorkout>;
  onRepeat: (session: SessionWithSets) => void;
}) {
  const { refresh, updateWorkoutSession } = useOSActions();
  const uid = useId();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(8);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editSets, setEditSets] = useState<EditSetDraft[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);

  async function deleteSession(session: SessionWithSets) {
    setDeletingId(session.id);
    setError(null);
    setStatus('');
    try {
      await requestJson(`/api/workouts?id=${encodeURIComponent(session.id)}`, { method: 'DELETE' });
      await refresh();
      setStatus(`Deleted ${session.title}.`);
      if (editingId === session.id) setEditingId(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  }

  function beginEdit(session: SessionWithSets) {
    setEditingId(session.id);
    setEditTitle(session.title);
    setEditNotes(session.notes ?? '');
    setEditSets(toEditSets(session));
    setExpandedId(session.id);
    setConfirmId(null);
    setError(null);
    setStatus('');
  }

  function updateEditSet(key: string, patch: Partial<EditSetDraft>) {
    setEditSets((prev) => prev.map((set) => (set.key === key ? { ...set, ...patch } : set)));
  }

  function removeEditSet(key: string) {
    setEditSets((prev) => (prev.length <= 1 ? prev : prev.filter((set) => set.key !== key)));
  }

  async function saveEdit(session: SessionWithSets) {
    const title = editTitle.trim();
    if (!title) {
      setError('Enter a session title.');
      return;
    }
    if (editSets.length === 0) {
      setError('Keep at least one set.');
      return;
    }

    const counters = new Map<string, number>();
    const sets: Array<{
      exercise_slug: string;
      exercise_name: string;
      equipment: string;
      muscle_group: MuscleGroup;
      load_type: LoadType;
      unit: ExerciseUnit;
      set_number: number;
      reps: number;
      weight_lb: number;
      rpe?: number | null;
      is_warmup?: boolean;
    }> = [];

    for (const set of editSets) {
      const reps = Number(set.reps);
      if (!Number.isInteger(reps) || reps < 1 || reps > 1800) {
        setError(`${set.exercise_name} needs a whole number of reps from 1 to 1800.`);
        return;
      }
      const weight = set.weight_lb.trim() === '' ? 0 : Number(set.weight_lb);
      if (!Number.isFinite(weight) || weight < 0 || weight > 2000) {
        setError(`${set.exercise_name} weight must be between 0 and 2000 lb.`);
        return;
      }
      const nextNumber = (counters.get(set.exercise_slug) ?? 0) + 1;
      counters.set(set.exercise_slug, nextNumber);
      sets.push({
        exercise_slug: set.exercise_slug,
        exercise_name: set.exercise_name,
        equipment: set.equipment,
        muscle_group: set.muscle_group,
        load_type: set.load_type,
        unit: set.unit,
        set_number: nextNumber,
        reps,
        weight_lb: set.load_type === 'bodyweight' ? 0 : weight,
        rpe: set.rpe,
        is_warmup: set.isWarmup,
      });
    }

    setSavingId(session.id);
    setError(null);
    setStatus('');
    const result = await updateWorkoutSession({
      id: session.id,
      title,
      notes: editNotes.trim() || null,
      sets,
    });
    setSavingId(null);
    if (!result.ok) {
      setError(result.error || 'Could not save session changes.');
      return;
    }
    setEditingId(null);
    setStatus('Saved · PRs refreshed');
  }

  const sessions = data.workoutSessions.slice(0, visibleCount);

  return (
    <section
      aria-labelledby={`${uid}-heading`}
      className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-4 sm:p-6"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`${uid}-heading`} className="font-headline text-[20px] leading-7 text-on-surface">
          Recent Logged Sessions
        </h2>
        <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">
          {data.workoutSessions.length}
        </span>
      </div>

      <p role="status" className={status ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
        {status}
      </p>
      {error ? (
        <p role="alert" className="font-body text-xs text-on-surface">
          {error}
        </p>
      ) : null}

      {data.workoutSessions.length === 0 ? (
        <p className="font-body text-[13px] text-on-surface-muted">
          Finished sessions will appear here.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sessions.map((session) => {
            const hasPr = session.sets.some((s) => s.is_pr && s.is_warmup !== true);
            const volume = sessionVolume(session);
            const confirming = confirmId === session.id;
            const expanded = expandedId === session.id;
            const editing = editingId === session.id;
            const breakdownId = `${uid}-${session.id}`;
            const pairedWhoop = sessionToWhoop.get(session.id);
            const pairedStrain = pairedWhoop ? toNumber(pairedWhoop.strain) : null;
            const pairedAvgHr = pairedWhoop ? toNumber(pairedWhoop.avg_hr) : null;
            return (
              <li
                key={session.id}
                className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-body text-[15px] font-medium text-on-surface">{session.title}</h3>
                    {hasPr ? (
                      <span className="rounded-full border border-outline bg-surface-container-high px-2 py-0.5 font-mono text-[11px] text-on-surface">
                        PR
                      </span>
                    ) : null}
                    {pairedWhoop ? (
                      <span className="rounded-full border border-outline-subtle bg-surface px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-variant">
                        WHOOP ·{' '}
                        {pairedStrain != null
                          ? `${pairedStrain.toFixed(1)} Strain`
                          : pairedWhoop.sport_name || 'Workout'}
                        {pairedAvgHr != null ? ` · Avg ${Math.round(pairedAvgHr)} bpm` : ''}
                      </span>
                    ) : null}
                  </div>
                  <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
                    <time dateTime={session.day_date}>
                      {formatDateRelative(session.day_date, data.todayDate)}
                    </time>
                    {` · ${plural(session.sets.length, 'set')} · ${volume.toLocaleString('en-US')} lb weighted vol`}
                  </p>
                  {session.muscles_worked.length > 0 ? (
                    <p className="font-body text-xs text-on-surface-muted">
                      {session.muscles_worked.map(muscleLabel).join(' · ')}
                    </p>
                  ) : null}
                  {session.notes ? (
                    <p className="font-body text-xs text-on-surface-muted">{session.notes}</p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={breakdownId}
                    onClick={() => setExpandedId(expanded ? null : session.id)}
                    className={`${textButtonClass} -ml-2.5 gap-1`}
                  >
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                    {expanded ? 'Hide sets' : 'Show sets'}
                  </button>
                  <div className="ml-auto flex items-center gap-1.5">
                    {confirming ? (
                      <>
                        <button
                          type="button"
                          className={quietButtonClass}
                          disabled={deletingId === session.id}
                          onClick={() => void deleteSession(session)}
                        >
                          {deletingId === session.id ? 'Deleting…' : 'Confirm delete'}
                        </button>
                        <button
                          type="button"
                          className={textButtonClass}
                          disabled={deletingId === session.id}
                          onClick={() => setConfirmId(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          aria-label={`Repeat ${session.title}`}
                          className={quietButtonClass}
                          disabled={session.sets.length === 0}
                          onClick={() => onRepeat(session)}
                        >
                          Repeat
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit ${session.title}`}
                          className={textButtonClass}
                          onClick={() => (editing ? setEditingId(null) : beginEdit(session))}
                        >
                          {editing ? 'Cancel' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${session.title}`}
                          className={textButtonClass}
                          onClick={() => setConfirmId(session.id)}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {editing ? (
                  <div className="flex flex-col gap-3 border-t border-outline-subtle pt-3">
                    <label className="flex flex-col gap-1.5">
                      <span className={labelClass}>Title</span>
                      <input
                        value={editTitle}
                        maxLength={120}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (isImeSafeEnter(e)) {
                            e.preventDefault();
                            void saveEdit(session);
                          }
                        }}
                        className={inputClass}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className={labelClass}>Notes</span>
                      <textarea
                        value={editNotes}
                        maxLength={2000}
                        rows={3}
                        onChange={(e) => setEditNotes(e.target.value)}
                        className={`${inputClass} min-h-[5.5rem] resize-y`}
                      />
                    </label>
                    <ul className="flex flex-col gap-3">
                      {groupEditSets(editSets).map((group) => (
                        <li key={group.slug} className="flex flex-col gap-2">
                          <p className="font-body text-[13px] font-medium text-on-surface">
                            {group.name}
                          </p>
                          {group.sets.map((set, i) => {
                            const rowGrid =
                              'flex flex-col gap-2 sm:grid sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem_auto] sm:items-center sm:gap-2';
                            return (
                              <div
                                key={set.key}
                                className={`${rowGrid} ${set.isWarmup ? 'opacity-70' : ''}`}
                              >
                                <div className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 sm:contents">
                                  <span className="text-center font-mono text-[12px] tabular-nums text-on-surface-muted">
                                    {i + 1}
                                  </span>
                                  <input
                                    value={set.weight_lb}
                                    inputMode="decimal"
                                    aria-label={`${set.exercise_name} set ${i + 1} weight`}
                                    onChange={(e) =>
                                      updateEditSet(set.key, { weight_lb: sanitizeWeight(e.target.value) })
                                    }
                                    className={setInputClass}
                                  />
                                  <input
                                    value={set.reps}
                                    inputMode="numeric"
                                    aria-label={`${set.exercise_name} set ${i + 1} reps`}
                                    onChange={(e) =>
                                      updateEditSet(set.key, { reps: sanitizeReps(e.target.value) })
                                    }
                                    onKeyDown={(e) => {
                                      if (isImeSafeEnter(e)) {
                                        e.preventDefault();
                                        void saveEdit(session);
                                      }
                                    }}
                                    className={setInputClass}
                                  />
                                </div>
                                <div className="flex items-center justify-end gap-1.5 sm:contents">
                                  <button
                                    type="button"
                                    aria-pressed={set.isWarmup}
                                    title="Mark as warm-up set"
                                    aria-label={`${set.exercise_name} set ${i + 1} warm-up`}
                                    onClick={() => updateEditSet(set.key, { isWarmup: !set.isWarmup })}
                                    className={`inline-flex h-11 min-h-11 w-11 items-center justify-center rounded-lg border font-mono text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
                                      set.isWarmup
                                        ? 'border-outline bg-surface-container-high text-on-surface'
                                        : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                                    }`}
                                  >
                                    W
                                  </button>
                                  {set.isWarmup ? (
                                    <span className={warmupBadgeClass()}>Warm-up</span>
                                  ) : (
                                    <span className="hidden sm:inline" />
                                  )}
                                  <button
                                    type="button"
                                    aria-label={`Remove ${set.exercise_name} set ${i + 1}`}
                                    disabled={editSets.length <= 1}
                                    onClick={() => removeEditSet(set.key)}
                                    className={`${textButtonClass} min-h-11 disabled:opacity-40`}
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={quietButtonClass}
                        disabled={savingId === session.id}
                        onClick={() => void saveEdit(session)}
                      >
                        {savingId === session.id ? 'Saving…' : 'Save changes'}
                      </button>
                      <button
                        type="button"
                        className={textButtonClass}
                        disabled={savingId === session.id}
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div id={breakdownId} hidden={!expanded}>
                    <ul className="flex flex-col gap-3 border-t border-outline-subtle pt-3">
                      {groupSets(session.sets).map((group) => {
                        const trajectory = findTrajectory(insights, group.slug);
                        return (
                          <li key={group.slug} className="flex flex-col gap-1">
                            <p className="flex flex-wrap items-baseline gap-x-2 font-body text-[13px] font-medium text-on-surface">
                              <span>{group.name}</span>
                              {trajectory ? (
                                <span className="font-mono text-[12px] font-normal tabular-nums text-on-surface-muted">
                                  {formatEst1rmCaption(trajectory)}
                                </span>
                              ) : null}
                            </p>
                            <ol className="flex flex-col gap-0.5">
                              {group.sets.map((set, i) => {
                                const warmup = set.is_warmup === true;
                                return (
                                  <li
                                    key={`${group.slug}-${set.set_number}-${i}`}
                                    className={`flex items-baseline gap-2 font-mono text-[12px] tabular-nums ${
                                      warmup
                                        ? 'text-on-surface-muted'
                                        : 'text-on-surface-variant'
                                    }`}
                                  >
                                    <span className="w-5 text-on-surface-muted">{i + 1}</span>
                                    <span>{describeSet(set)}</span>
                                    {warmup ? (
                                      <span className={warmupBadgeClass()}>Warm-up</span>
                                    ) : null}
                                    {set.is_pr && !warmup ? (
                                      <span className="text-on-surface">PR</span>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ol>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {data.workoutSessions.length > sessions.length ? (
        <button
          type="button"
          className={`${quietButtonClass} self-center`}
          onClick={() => setVisibleCount((n) => n + 8)}
        >
          Show more
        </button>
      ) : null}
    </section>
  );
}

function normalizeBenchmarkName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatBenchmarkMetric(value: number, unit: string): string {
  const n = Number(value);
  const shown = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return `${shown} ${unit}`;
}

function isBetterBenchmark(candidate: number, current: number, higherIsBetter: boolean): boolean {
  return higherIsBetter ? candidate > current : candidate < current;
}

interface BenchmarkGroup {
  key: string;
  name: string;
  unit: string;
  higherIsBetter: boolean;
  latest: Benchmark;
  best: Benchmark;
  entries: Benchmark[];
}

function groupBenchmarks(rows: Benchmark[]): BenchmarkGroup[] {
  const groups = new Map<string, Benchmark[]>();
  for (const row of rows) {
    const key = normalizeBenchmarkName(row.name);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  return Array.from(groups.entries())
    .map(([key, entries]) => {
      const sorted = [...entries].sort((a, b) => {
        if (a.day_date !== b.day_date) return a.day_date < b.day_date ? 1 : -1;
        return a.created_at < b.created_at ? 1 : -1;
      });
      const latest = sorted[0];
      const higherIsBetter = latest.higher_is_better !== false;
      let best = latest;
      for (const entry of sorted) {
        const value = Number(entry.metric_value);
        const bestValue = Number(best.metric_value);
        if (!Number.isFinite(value)) continue;
        if (!Number.isFinite(bestValue) || isBetterBenchmark(value, bestValue, higherIsBetter)) {
          best = entry;
        }
      }
      return {
        key,
        name: latest.name,
        unit: latest.unit,
        higherIsBetter,
        latest,
        best,
        entries: sorted,
      };
    })
    .sort((a, b) => (a.latest.day_date < b.latest.day_date ? 1 : -1));
}

function BenchmarksPanel({ data }: { data: OSPayload }) {
  const { createBenchmark, deleteBenchmark } = useOSActions();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState<BenchmarkUnit>('reps');
  const [higherIsBetter, setHigherIsBetter] = useState(true);
  const [dayDate, setDayDate] = useState(data.todayDate);
  const [notes, setNotes] = useState('');

  const groups = useMemo(() => groupBenchmarks(data.benchmarks ?? []), [data.benchmarks]);

  function resetForm() {
    setName('');
    setValue('');
    setUnit('reps');
    setHigherIsBetter(true);
    setDayDate(data.todayDate);
    setNotes('');
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    const metric = Number(value);
    if (trimmed.length < 1 || trimmed.length > 80) {
      setError('Benchmark name must be between 1 and 80 characters.');
      return;
    }
    if (!Number.isFinite(metric) || metric <= 0 || metric > 100000) {
      setError('Enter a value greater than 0.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
      setError('Choose a valid date.');
      return;
    }
    const cleanNotes = notes.trim();
    if (cleanNotes.length > 400) {
      setError('Notes must be 400 characters or fewer.');
      return;
    }

    setBusy('save');
    setError(null);
    setStatus('');
    const result = await createBenchmark({
      name: trimmed,
      metric_value: metric,
      unit,
      higher_is_better: higherIsBetter,
      day_date: dayDate,
      notes: cleanNotes || null,
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error || 'Could not log this benchmark.');
      return;
    }
    resetForm();
    setFormOpen(false);
    setOpen(true);
    setStatus(`Logged ${trimmed}.`);
  }

  async function handleDelete(id: string, label: string) {
    if (busy) return;
    setBusy('delete');
    setError(null);
    setStatus('');
    const result = await deleteBenchmark(id);
    setBusy(null);
    setConfirmId(null);
    if (!result.ok) {
      setError(result.error || 'Could not delete this benchmark.');
      return;
    }
    setStatus(`Deleted ${label}.`);
  }

  return (
    <section
      aria-labelledby={`${uid}-heading`}
      className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${uid}-panel`}
          onClick={() => setOpen((current) => !current)}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full px-1 font-headline text-[20px] leading-7 text-on-surface ${FOCUS_CLASS}`}
        >
          <ChevronDown
            className={`h-4 w-4 text-on-surface-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
          <span id={`${uid}-heading`}>Benchmarks</span>
        </button>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">{groups.length}</span>
          <button
            type="button"
            className={quietButtonClass}
            onClick={() => {
              setOpen(true);
              setFormOpen(true);
              setDayDate(data.todayDate);
              setError(null);
            }}
          >
            + Log benchmark
          </button>
        </div>
      </div>

      <div id={`${uid}-panel`} hidden={!open} className="flex flex-col gap-4">
        <p role="status" className={status ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
          {status}
        </p>
        {error ? (
          <p role="alert" className="font-body text-xs text-on-surface">
            {error}
          </p>
        ) : null}

        {groups.length === 0 ? (
          <p className="font-body text-[13px] text-on-surface-muted">
            Log a first athletic benchmark to track latest vs best.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((group) => {
              const expanded = expandedKey === group.key;
              return (
                <li
                  key={group.key}
                  className="flex flex-col gap-2 rounded-xl border border-outline-subtle bg-surface-container-low p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h3 className="font-body text-sm font-medium text-on-surface">{group.name}</h3>
                      <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
                        Latest {formatBenchmarkMetric(Number(group.latest.metric_value), group.unit)} ·{' '}
                        {formatDateShort(group.latest.day_date)}
                      </p>
                      <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">
                        Best {formatBenchmarkMetric(Number(group.best.metric_value), group.unit)} ·{' '}
                        {formatDateShort(group.best.day_date)}
                        {group.higherIsBetter ? '' : ' · lower is better'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={textButtonClass}
                      aria-expanded={expanded}
                      onClick={() => setExpandedKey(expanded ? null : group.key)}
                    >
                      {expanded ? 'Hide logs' : 'Show logs'}
                    </button>
                  </div>
                  {expanded ? (
                    <ul className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle pt-2">
                      {group.entries.map((entry) => {
                        const confirming = confirmId === entry.id;
                        return (
                          <li
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                          >
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="font-mono text-[12px] tabular-nums text-on-surface">
                                {formatBenchmarkMetric(Number(entry.metric_value), entry.unit)} ·{' '}
                                {formatDateShort(entry.day_date)}
                              </span>
                              {entry.notes ? (
                                <span className="font-body text-xs text-on-surface-muted">{entry.notes}</span>
                              ) : null}
                            </div>
                            {confirming ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  className={quietButtonClass}
                                  disabled={busy !== null}
                                  onClick={() => void handleDelete(entry.id, group.name)}
                                >
                                  {busy === 'delete' ? 'Deleting…' : 'Confirm delete'}
                                </button>
                                <button
                                  type="button"
                                  className={textButtonClass}
                                  disabled={busy !== null}
                                  onClick={() => setConfirmId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className={textButtonClass}
                                disabled={busy !== null}
                                onClick={() => setConfirmId(entry.id)}
                              >
                                Delete
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {formOpen ? (
          <form
            onSubmit={(event) => void handleCreate(event)}
            className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className={labelClass}>Name</span>
                <input
                  type="text"
                  maxLength={80}
                  value={name}
                  placeholder="Max pull-ups, 1-mile run, Plank"
                  onChange={(e) => setName(e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Value</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, '').slice(0, 8))}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Unit</span>
                <select
                  value={unit}
                  onChange={(e) => {
                    const next = e.target.value as BenchmarkUnit;
                    setUnit(next);
                    if (next === 'sec' || next === 'min') setHigherIsBetter(false);
                    else setHigherIsBetter(true);
                  }}
                  className={inputClass}
                >
                  {BENCHMARK_UNITS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Date</span>
                <input
                  type="date"
                  value={dayDate}
                  onChange={(e) => setDayDate(e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex min-h-11 items-center gap-2 self-end">
                <input
                  type="checkbox"
                  checked={higherIsBetter}
                  onChange={(e) => setHigherIsBetter(e.target.checked)}
                  className="h-4 w-4"
                />
                <span className="font-body text-[13px] text-on-surface-variant">Higher is better</span>
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className={labelClass}>Notes (optional)</span>
                <input
                  type="text"
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className={inputClass}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className={primaryButtonClass} disabled={busy !== null}>
                {busy === 'save' ? 'Saving…' : 'Log benchmark'}
              </button>
              <button
                type="button"
                className={textButtonClass}
                disabled={busy !== null}
                onClick={() => {
                  setFormOpen(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}
