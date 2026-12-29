'use client';

import Link from 'next/link';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import {
  extractZoneMinutes,
  formatDateLong,
  formatDateRelative,
  formatLastSynced,
  formatMinutes,
  getRecoveryBgClass,
  getRecoveryColorClass,
} from '@/lib/format';
import {
  BUILTIN_TEMPLATES,
  EQUIPMENT_LABELS,
  MUSCLE_LABELS,
  mergeExerciseCatalog,
  type ExerciseDefinition,
} from '@/lib/gym/catalog';
import type {
  CustomExerciseRow,
  EquipmentType,
  ExerciseGhost,
  MuscleGroup,
  OSPayload,
  PersonalRecord,
  TemplateExerciseItem,
  TimeOfDay,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
  WorkoutTemplateRow,
} from '@/types/os';

type SessionWithSets = WorkoutSession & { sets: WorkoutSet[] };
type FeedFilter = 'all' | TimeOfDay;
type UtilityPanel = 'add' | 'custom' | 'template' | null;

interface ActiveSet {
  key: string;
  reps: string;
}

interface ActiveExercise {
  key: string;
  slug: string;
  name: string;
  equipment: EquipmentType;
  muscle: MuscleGroup;
  weighted: boolean;
  weight: string;
  restSeconds: number;
  sets: ActiveSet[];
}

interface NewPr {
  exerciseSlug: string;
  exerciseName: string;
  reason: string;
}

const STRAIN_CIRCUMFERENCE = 144.51;
const FEED_PAGE_SIZE = 12;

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

const EQUIPMENT_OPTIONS = Object.keys(EQUIPMENT_LABELS) as EquipmentType[];
const MUSCLE_OPTIONS = Object.keys(MUSCLE_LABELS) as MuscleGroup[];

const inputClass =
  'w-full rounded-lg border border-outline bg-surface-container-low px-3 py-2 font-body text-sm text-on-surface placeholder:text-on-surface-muted';
const labelClass = 'font-body text-xs text-on-surface-muted';
const quietButtonClass =
  'inline-flex items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50';
const primaryButtonClass =
  'rounded-full bg-primary text-on-primary px-5 py-2 text-sm font-medium transition-opacity duration-100 hover:opacity-90 disabled:opacity-50';
const setInputClass =
  'w-12 text-center rounded bg-surface-container-high border border-outline py-1.5 font-mono text-[13px] tabular-nums text-on-surface placeholder:text-on-surface-muted';
const stepButtonClass =
  'inline-flex h-7 w-7 items-center justify-center rounded-full border border-outline-subtle font-mono text-sm text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-40';

function toNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isTimeOfDay(value: string | null | undefined): value is TimeOfDay {
  return value === 'morning' || value === 'afternoon' || value === 'evening' || value === 'night';
}

function timeOfDayForHour(hour: number): TimeOfDay {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 20) return 'evening';
  return 'night';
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
function localParts(iso: string, offset?: string | null) {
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
  const dt = new Date(ms);
  return {
    dayDate: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
    hour: dt.getHours(),
    clock: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`,
  };
}

function workoutTimeOfDay(w: WhoopWorkout): TimeOfDay {
  if (isTimeOfDay(w.time_of_day)) return w.time_of_day;
  const parts = localParts(w.start_time, w.timezone_offset);
  return timeOfDayForHour(parts?.hour ?? 0);
}

function strainStrokeClass(strain: number | null): string {
  if (strain == null) return 'text-on-surface-muted';
  if (strain >= 18) return 'text-recovery-red';
  if (strain >= 14) return 'text-recovery-amber';
  if (strain >= 10) return 'text-recovery-green';
  return 'text-sleep-indigo';
}

function safeEquipment(value: string): EquipmentType {
  return (EQUIPMENT_OPTIONS as string[]).includes(value) ? (value as EquipmentType) : 'bodyweight';
}

function safeMuscle(value: string): MuscleGroup {
  return (MUSCLE_OPTIONS as string[]).includes(value) ? (value as MuscleGroup) : 'core';
}

function muscleLabel(value: string): string {
  return (MUSCLE_OPTIONS as string[]).includes(value) ? MUSCLE_LABELS[value as MuscleGroup] : value;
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

function lastSessionReps(sessions: SessionWithSets[], slug: string): number[] {
  for (const session of sessions) {
    const sets = session.sets.filter((s) => s.exercise_slug === slug);
    if (sets.length > 0) {
      return [...sets].sort((a, b) => a.set_number - b.set_number).map((s) => s.reps);
    }
  }
  return [];
}

function buildActiveExercise(
  key: string,
  item: TemplateExerciseItem,
  catalog: ExerciseDefinition[],
  data: OSPayload,
): ActiveExercise {
  const def = catalog.find((d) => d.slug === item.slug);
  const ghost = data.exerciseGhosts[item.slug];
  const previous = lastSessionReps(data.workoutSessions, item.slug);
  const targetSets = clampInt(Number(item.target_sets), 1, 20, def?.defaultSets ?? 3);
  const targetReps = clampInt(Number(item.target_reps), 1, 500, 10);
  const targetWeight = toNumber(item.target_weight_lb) ?? 0;
  const weighted = def ? def.weighted || targetWeight > 0 : targetWeight > 0;
  const weight = ghost && ghost.bestWeightLb > 0 ? ghost.bestWeightLb : targetWeight;

  return {
    key,
    slug: item.slug,
    name: item.name || def?.name || 'Exercise',
    equipment: safeEquipment(item.equipment ?? def?.equipment ?? 'bodyweight'),
    muscle: safeMuscle(item.muscle_group ?? def?.primaryMuscle ?? 'core'),
    weighted,
    weight: weighted ? formatWeight(weight) : '0',
    restSeconds: clampInt(Number(item.rest_seconds), 15, 600, 90),
    sets: Array.from({ length: targetSets }, (_, i) => ({
      key: `${key}-${i}`,
      reps: String(previous[i] ?? previous[previous.length - 1] ?? targetReps),
    })),
  };
}

function definitionToTemplateItem(def: ExerciseDefinition): TemplateExerciseItem {
  return {
    slug: def.slug,
    name: def.name,
    equipment: def.equipment,
    muscle_group: def.primaryMuscle,
    target_sets: def.defaultSets,
    target_reps: firstNumber(def.defaultReps, 10),
    target_weight_lb: 0,
    rest_seconds: 90,
  };
}

function prLabel(pr: PersonalRecord): string {
  const weight = toNumber(pr.max_weight_lb) ?? 0;
  return weight > 0 ? `PR ${formatWeight(weight)} lb` : `PR ${pr.max_reps} reps`;
}

function isImeSafeEnter(e: KeyboardEvent<HTMLInputElement>): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing;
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

export default function WorkoutPage() {
  const { data, loading, error, refresh } = useOS();

  return (
    <AppShell>
      {data ? (
        <WorkoutWorkspace data={data} />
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
  const { syncing } = useOS();
  const todayDate = data.todayDate;

  const todayMetrics =
    data.historyMetrics.find((m) => m.day_date === todayDate) ??
    (data.latestMetrics?.day_date === todayDate ? data.latestMetrics : null);
  const todayRecovery = toNumber(todayMetrics?.recovery_score);

  return (
    <>
      <header className="flex flex-wrap items-baseline justify-between gap-3 border-b border-outline-subtle pb-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Workout</h1>
          <span className="font-body text-sm text-on-surface-variant">
            {formatDateLong(todayDate)}
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums text-on-surface-variant">
          {data.whoop.connected ? (
            <>
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 rounded-full ${
                  syncing
                    ? 'animate-pulse bg-recovery-amber'
                    : todayRecovery != null
                      ? getRecoveryBgClass(todayRecovery)
                      : 'bg-on-surface-muted'
                }`}
              />
              <span>WHOOP synced {formatLastSynced(data.whoop.lastSyncedAt)}</span>
            </>
          ) : (
            <Link
              href="/settings#whoop-sync"
              className="inline-flex items-center gap-2 transition-colors duration-100 hover:text-on-surface"
            >
              <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-outline" />
              Connect WHOOP
            </Link>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start mt-6">
        <WhoopFeed data={data} todayRecovery={todayRecovery} />
        <div className="flex min-w-0 flex-col gap-6">
          <TrainingLog data={data} todayRecovery={todayRecovery} />
          <RecentSessions data={data} />
        </div>
      </div>
    </>
  );
}

function WhoopFeed({ data, todayRecovery }: { data: OSPayload; todayRecovery: number | null }) {
  const { syncWhoop, syncing, syncMode } = useOS();
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState('');

  const workouts = useMemo(
    () =>
      filter === 'all'
        ? data.whoopWorkouts
        : data.whoopWorkouts.filter((w) => workoutTimeOfDay(w) === filter),
    [data.whoopWorkouts, filter],
  );
  const visible = workouts.slice(0, visibleCount);

  async function runSync(mode: 'incremental' | 'backfill') {
    setSyncError(null);
    setSyncStatus('');
    const result = await syncWhoop(mode);
    if (!result.ok) {
      setSyncError(result.error ?? 'WHOOP sync failed');
      return;
    }
    const count = result.syncedWorkouts ?? 0;
    setSyncStatus(`Synced ${count} WHOOP workout${count === 1 ? '' : 's'}.`);
  }

  return (
    <section aria-labelledby="whoop-workouts-heading" className="flex min-w-0 flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2
          id="whoop-workouts-heading"
          className="font-headline text-[20px] leading-7 text-on-surface"
        >
          WHOOP Workouts
        </h2>
        <span
          className={`rounded-full border border-outline-subtle bg-surface px-3 py-1 font-mono text-[12px] tabular-nums ${getRecoveryColorClass(todayRecovery)}`}
        >
          {todayRecovery != null ? `${Math.round(todayRecovery)}% Recovery` : '—'}
        </span>
      </div>

      <div role="group" aria-label="Filter WHOOP workouts by time of day" className="flex flex-wrap gap-1.5">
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
              className={`rounded-full border px-3 py-1 font-body text-xs transition-colors duration-100 ${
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

      <p role="status" className={syncStatus ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
        {syncStatus}
      </p>
      {syncError ? (
        <p role="alert" className="font-body text-xs text-on-surface">
          {syncError}
        </p>
      ) : null}

      {visible.length > 0 ? (
        <>
          {visible.map((w) => (
            <WhoopWorkoutCard key={w.id} workout={w} todayDate={data.todayDate} />
          ))}
          {workouts.length > visible.length ? (
            <button
              type="button"
              className={`${quietButtonClass} self-center`}
              onClick={() => setVisibleCount((n) => n + FEED_PAGE_SIZE)}
            >
              Show more ({workouts.length - visible.length} remaining)
            </button>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col items-start gap-4 rounded-2xl border border-outline-subtle bg-surface p-6">
          <div className="flex flex-col gap-1">
            <p className="font-body text-sm text-on-surface">
              {data.whoopWorkouts.length === 0
                ? 'No WHOOP workouts synced yet.'
                : `No ${filter === 'all' ? '' : `${TIME_OF_DAY_LABELS[filter].toLowerCase()} `}WHOOP workouts in this feed.`}
            </p>
            <p className="font-body text-[13px] text-on-surface-muted">
              {data.whoop.connected
                ? 'Pull your latest sessions or bring in the last 90 days.'
                : 'Connect WHOOP in Settings to bring in your sessions.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButtonClass}
              disabled={syncing}
              onClick={() => void runSync('incremental')}
            >
              {syncing && syncMode === 'incremental' ? 'Syncing…' : 'Sync WHOOP'}
            </button>
            <button
              type="button"
              className={quietButtonClass}
              disabled={syncing}
              onClick={() => void runSync('backfill')}
            >
              {syncing && syncMode === 'backfill' ? 'Backfilling…' : 'Backfill 90 Days'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function WhoopWorkoutCard({ workout: w, todayDate }: { workout: WhoopWorkout; todayDate: string }) {
  const strain = toNumber(w.strain);
  const progress = strain == null ? 0 : Math.min(1, Math.max(0, strain / 21));
  const offset = STRAIN_CIRCUMFERENCE * (1 - progress);

  const start = localParts(w.start_time, w.timezone_offset);
  const end = w.end_time ? localParts(w.end_time, w.timezone_offset) : null;
  const durationMin =
    toNumber(w.duration_min) ??
    (w.end_time ? (Date.parse(w.end_time) - Date.parse(w.start_time)) / 60_000 : null);
  const kcal = w.kilojoule ? `${Math.round(Number(w.kilojoule) * 0.239006)} kcal` : '';

  const meta = [
    start ? formatDateRelative(start.dayDate, todayDate) : null,
    start ? (end ? `${start.clock} – ${end.clock}` : start.clock) : null,
    durationMin != null && Number.isFinite(durationMin) && durationMin > 0
      ? formatMinutes(durationMin)
      : null,
    kcal || null,
  ].filter((part): part is string => Boolean(part));

  const zones = extractZoneMinutes(w.zone_durations);
  const zoneSegments = [
    { label: 'Z1', minutes: zones.z1, bar: 'bg-on-surface-muted/35', text: 'text-on-surface-variant' },
    { label: 'Z2', minutes: zones.z2, bar: 'bg-water-cyan', text: 'text-water-cyan' },
    { label: 'Z3', minutes: zones.z3, bar: 'bg-recovery-green', text: 'text-recovery-green' },
    { label: 'Z4', minutes: zones.z4, bar: 'bg-recovery-amber', text: 'text-recovery-amber' },
    { label: 'Z5', minutes: zones.z5, bar: 'bg-recovery-red', text: 'text-recovery-red' },
  ];

  const avgHr = toNumber(w.avg_hr);
  const maxHr = toNumber(w.max_hr);

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface-container-low p-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <div
            className="relative flex h-14 w-14 shrink-0 items-center justify-center"
            role="img"
            aria-label={strain != null ? `Strain ${strain.toFixed(1)} of 21` : 'Strain unavailable'}
          >
            <svg className="h-14 w-14 -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
              <circle
                cx="28"
                cy="28"
                r="23"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                className="text-outline-subtle"
              />
              {progress > 0 ? (
                <circle
                  cx="28"
                  cy="28"
                  r="23"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.5"
                  strokeDasharray={STRAIN_CIRCUMFERENCE}
                  strokeDashoffset={offset}
                  strokeLinecap="round"
                  className={strainStrokeClass(strain)}
                />
              ) : null}
            </svg>
            <span className="absolute font-mono text-[12px] tabular-nums text-on-surface">
              {strain != null ? strain.toFixed(1) : '—'}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-headline text-[17px] leading-6 text-on-surface">
                {w.sport_name || 'Workout'}
              </h3>
              <span className="rounded-full border border-outline-subtle bg-surface-container px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                {TIME_OF_DAY_LABELS[workoutTimeOfDay(w)]}
              </span>
            </div>
            <span className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {meta.join(' · ')}
            </span>
          </div>
        </div>
        <dl className="flex items-center gap-6 text-right">
          <div className="flex flex-col">
            <dt className="font-body text-[11px] text-on-surface-muted">AVG HR</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">
              {avgHr != null ? Math.round(avgHr) : '—'}
            </dd>
          </div>
          <div className="flex flex-col">
            <dt className="font-body text-[11px] text-on-surface-muted">MAX HR</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">
              {maxHr != null ? Math.round(maxHr) : '—'}
            </dd>
          </div>
        </dl>
      </header>

      {zones.total > 0 ? (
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
          <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
            {zoneSegments.map((z, i) => (
              <span key={z.label}>
                {i > 0 ? ' · ' : null}
                <span className={z.minutes > 0 ? z.text : 'text-on-surface-muted'}>
                  {z.label} {z.minutes}m
                </span>
              </span>
            ))}
          </p>
        </div>
      ) : (
        <p className="font-mono text-[11px] text-on-surface-muted">No heart-rate zone data recorded.</p>
      )}
    </article>
  );
}

function TrainingLog({ data, todayRecovery }: { data: OSPayload; todayRecovery: number | null }) {
  const { refresh } = useOS();
  const uid = useId();
  const keyCounter = useRef(0);

  const catalog = useMemo(() => mergeExerciseCatalog(data.customExercises), [data.customExercises]);
  const prBySlug = useMemo(
    () => new Map(data.personalRecords.map((pr) => [pr.exercise_slug, pr])),
    [data.personalRecords],
  );

  const defaultTemplate = BUILTIN_TEMPLATES[0];
  const [title, setTitle] = useState('Upper Strength');
  const [templateId, setTemplateId] = useState<string | null>(defaultTemplate.id);
  const [templateFocus, setTemplateFocus] = useState<string | null>(defaultTemplate.focus);
  const [notes, setNotes] = useState('');
  const [exercises, setExercises] = useState<ActiveExercise[]>(() =>
    defaultTemplate.exercises.map((item, i) =>
      buildActiveExercise(`init-${i}`, item, catalog, data),
    ),
  );

  const [panel, setPanel] = useState<UtilityPanel>(null);
  const [busy, setBusy] = useState<'log' | 'custom' | 'template' | null>(null);
  const [status, setStatus] = useState('');
  const [newPrs, setNewPrs] = useState<NewPr[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [customName, setCustomName] = useState('');
  const [customEquipment, setCustomEquipment] = useState<EquipmentType>('dumbbells');
  const [customMuscle, setCustomMuscle] = useState<MuscleGroup>('chest');
  const [customWeighted, setCustomWeighted] = useState(true);
  const [templateName, setTemplateName] = useState('');

  function nextKey(prefix: string): string {
    keyCounter.current += 1;
    return `${prefix}-${keyCounter.current}`;
  }

  function announce(message: string, prs: NewPr[] = []) {
    setError(null);
    setStatus(message);
    setNewPrs(prs);
  }

  function fail(message: string) {
    setStatus('');
    setNewPrs([]);
    setError(message);
  }

  function updateExercise(key: string, update: (ex: ActiveExercise) => ActiveExercise) {
    setExercises((prev) => prev.map((ex) => (ex.key === key ? update(ex) : ex)));
  }

  function loadTemplate(template: WorkoutTemplate) {
    setTemplateId(template.id);
    setTemplateFocus(template.focus);
    setTitle(template.name);
    setExercises(
      (Array.isArray(template.exercises) ? template.exercises : [])
        .filter((item) => item && typeof item.slug === 'string' && item.slug.length > 0)
        .map((item) => buildActiveExercise(nextKey('ex'), item, catalog, data)),
    );
    announce(`Loaded ${template.name}.`);
  }

  function addExercise(def: ExerciseDefinition) {
    const next = buildActiveExercise(nextKey('ex'), definitionToTemplateItem(def), catalog, data);
    setExercises((prev) => [...prev, next]);
  }

  function deriveFocus(): string | null {
    if (templateFocus) return templateFocus.slice(0, 120);
    const muscles = Array.from(new Set(exercises.map((ex) => MUSCLE_LABELS[ex.muscle])));
    return muscles.length > 0 ? muscles.join(' · ').slice(0, 120) : null;
  }

  function togglePanel(next: Exclude<UtilityPanel, null>) {
    if (next === 'template' && panel !== 'template') setTemplateName(title);
    setPanel((current) => (current === next ? null : next));
  }

  async function logSession() {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      fail('Add a session title before logging.');
      return;
    }

    const sets: Array<{
      exercise_slug: string;
      exercise_name: string;
      equipment: EquipmentType;
      muscle_group: MuscleGroup;
      set_number: number;
      reps: number;
      weight_lb: number;
    }> = [];

    for (const ex of exercises) {
      const weight = ex.weighted ? (toNumber(ex.weight.trim()) ?? 0) : 0;
      if (weight < 0 || weight > 2000) {
        fail(`${ex.name}: weight must be between 0 and 2000 lb.`);
        return;
      }
      let setNumber = 0;
      for (const set of ex.sets) {
        const raw = set.reps.trim();
        if (!raw) continue;
        const reps = Number(raw);
        if (!Number.isInteger(reps) || reps < 1 || reps > 500) {
          fail(`${ex.name}: reps must be a whole number between 1 and 500.`);
          return;
        }
        setNumber += 1;
        sets.push({
          exercise_slug: ex.slug,
          exercise_name: ex.name.slice(0, 120),
          equipment: ex.equipment,
          muscle_group: ex.muscle,
          set_number: setNumber,
          reps,
          weight_lb: weight,
        });
      }
    }

    if (sets.length === 0) {
      fail('Log at least one set before saving.');
      return;
    }
    if (sets.length > 150) {
      fail('A session can include up to 150 sets.');
      return;
    }

    setBusy('log');
    setError(null);
    try {
      const result = await requestJson<{ newPrs?: NewPr[] }>('/api/workouts', {
        method: 'POST',
        body: JSON.stringify({
          title: cleanTitle,
          focus: deriveFocus(),
          recovery_at_start: todayRecovery,
          notes: notes.trim() || null,
          sets,
        }),
      });
      await refresh();
      setNotes('');
      announce(
        `Logged ${cleanTitle} with ${sets.length} set${sets.length === 1 ? '' : 's'}.`,
        result.newPrs ?? [],
      );
    } catch (err) {
      fail(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function createCustomExercise() {
    const name = customName.trim();
    if (name.length < 2) {
      fail('Exercise name needs at least 2 characters.');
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
      const next = buildActiveExercise(nextKey('ex'), definitionToTemplateItem(def), [def], data);
      setExercises((prev) => [...prev, next]);
      setCustomName('');
      setPanel(null);
      await refresh();
      announce(`Added ${name} to your exercises and this session.`);
    } catch (err) {
      fail(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function saveTemplate() {
    const name = templateName.trim();
    if (!name) {
      fail('Name this template before saving.');
      return;
    }
    if (exercises.length === 0) {
      fail('Add at least one exercise before saving a template.');
      return;
    }
    if (exercises.length > 30) {
      fail('A template can include up to 30 exercises.');
      return;
    }
    const templateExercises: TemplateExerciseItem[] = exercises.map((ex) => ({
      slug: ex.slug,
      name: ex.name.slice(0, 120),
      equipment: ex.equipment,
      muscle_group: ex.muscle,
      target_sets: clampInt(ex.sets.length, 1, 20, 3),
      target_reps: clampInt(toNumber(ex.sets[0]?.reps.trim()) ?? 10, 1, 500, 10),
      target_weight_lb: ex.weighted
        ? Math.min(2000, Math.max(0, toNumber(ex.weight.trim()) ?? 0))
        : 0,
      rest_seconds: ex.restSeconds,
    }));

    setBusy('template');
    setError(null);
    try {
      const { template } = await requestJson<{ template: WorkoutTemplateRow }>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({ name, focus: deriveFocus(), exercises: templateExercises }),
      });
      setTemplateId(template.id);
      setPanel(null);
      await refresh();
      announce(`Saved template ${name}.`);
    } catch (err) {
      fail(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function onCustomSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void createCustomExercise();
  }

  function onTemplateSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void saveTemplate();
  }

  const activeSlugs = new Set(exercises.map((ex) => ex.slug));

  return (
    <section
      aria-labelledby={`${uid}-heading`}
      className="rounded-2xl bg-surface border border-outline p-6 flex flex-col gap-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-subtle pb-4">
        <div className="flex flex-col gap-1">
          <h2 id={`${uid}-heading`} className="font-headline text-[20px] leading-7 text-on-surface">
            Training Log
          </h2>
          <p className="font-body text-[13px] text-on-surface-variant">
            Templates, sets &amp; personal records
          </p>
        </div>
        <button
          type="button"
          className={primaryButtonClass}
          disabled={busy !== null}
          onClick={() => void logSession()}
        >
          {busy === 'log' ? 'Logging…' : 'Log Session'}
        </button>
      </header>

      <div
        role="status"
        aria-live="polite"
        className={
          status
            ? 'flex flex-col gap-1.5 rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-3 font-body text-[13px] text-on-surface'
            : 'sr-only'
        }
      >
        {status ? <p>{status}</p> : null}
        {newPrs.length > 0 ? (
          <ul className="flex flex-col gap-0.5 font-mono text-[12px] tabular-nums text-on-surface-variant">
            {newPrs.map((pr) => (
              <li key={pr.exerciseSlug}>
                {pr.exerciseName}: {pr.reason}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-outline bg-surface-container px-4 py-3 font-body text-[13px] text-on-surface"
        >
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${uid}-title`} className={labelClass}>
            Session title
          </label>
          <input
            id={`${uid}-title`}
            type="text"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={inputClass}
          />
        </div>
        {data.workoutTemplates.length > 0 ? (
          <div role="group" aria-label="Workout templates" className="flex flex-wrap gap-1.5">
            {data.workoutTemplates.map((template) => {
              const active = template.id === templateId;
              return (
                <button
                  key={template.id}
                  type="button"
                  aria-pressed={active}
                  title={template.description ?? template.focus ?? undefined}
                  onClick={() => loadTemplate(template)}
                  className={`rounded-full border px-3 py-1 font-body text-xs transition-colors duration-100 ${
                    active
                      ? 'border-outline bg-surface-container-high text-on-surface'
                      : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {template.name}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        {exercises.length === 0 ? (
          <p className="rounded-xl border border-dashed border-outline-subtle p-4 font-body text-[13px] text-on-surface-muted">
            No exercises in this session. Pick a template or add an exercise below.
          </p>
        ) : (
          exercises.map((ex) => (
            <ExerciseCard
              key={ex.key}
              idPrefix={`${uid}-${ex.key}`}
              exercise={ex}
              pr={prBySlug.get(ex.slug)}
              ghost={data.exerciseGhosts[ex.slug]}
              onRemove={() => {
                setExercises((prev) => prev.filter((item) => item.key !== ex.key));
                setTemplateFocus(null);
              }}
              onWeight={(weight) => updateExercise(ex.key, (item) => ({ ...item, weight }))}
              onReps={(setKey, reps) =>
                updateExercise(ex.key, (item) => ({
                  ...item,
                  sets: item.sets.map((s) => (s.key === setKey ? { ...s, reps } : s)),
                }))
              }
              onAddSet={() => {
                const key = nextKey('set');
                updateExercise(ex.key, (item) => ({
                  ...item,
                  sets: [...item.sets, { key, reps: item.sets[item.sets.length - 1]?.reps ?? '' }],
                }));
              }}
              onRemoveSet={() =>
                updateExercise(ex.key, (item) =>
                  item.sets.length > 1 ? { ...item, sets: item.sets.slice(0, -1) } : item,
                )
              }
            />
          ))
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${uid}-notes`} className={labelClass}>
          Session notes
        </label>
        <input
          id={`${uid}-notes`}
          type="text"
          maxLength={2000}
          value={notes}
          placeholder="Optional"
          onChange={(e) => setNotes(e.target.value)}
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-3 border-t border-outline-subtle pt-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={quietButtonClass}
            aria-expanded={panel === 'add'}
            aria-controls={`${uid}-add`}
            onClick={() => togglePanel('add')}
          >
            + Add Exercise
          </button>
          <button
            type="button"
            className={quietButtonClass}
            aria-expanded={panel === 'custom'}
            aria-controls={`${uid}-custom`}
            onClick={() => togglePanel('custom')}
          >
            + Custom Exercise
          </button>
          <button
            type="button"
            className={quietButtonClass}
            aria-expanded={panel === 'template'}
            aria-controls={`${uid}-template`}
            onClick={() => togglePanel('template')}
          >
            Save Split as Template
          </button>
        </div>

        <div id={`${uid}-add`} hidden={panel !== 'add'}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-add-select`} className={labelClass}>
              Choose an exercise
            </label>
            <select
              id={`${uid}-add-select`}
              value=""
              className={inputClass}
              onChange={(e) => {
                const def = catalog.find((d) => d.slug === e.target.value);
                if (!def) return;
                addExercise(def);
                setTemplateFocus(null);
                setPanel(null);
                announce(`Added ${def.name}.`);
              }}
            >
              <option value="" disabled>
                Select an exercise…
              </option>
              {catalog.map((def) => (
                <option key={def.slug} value={def.slug} disabled={activeSlugs.has(def.slug)}>
                  {def.name} · {def.equipmentLabel}
                  {activeSlugs.has(def.slug) ? ' (added)' : ''}
                </option>
              ))}
            </select>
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
                onChange={(e) => setCustomEquipment(safeEquipment(e.target.value))}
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
            <div className="flex items-center gap-2">
              <input
                id={`${uid}-custom-weighted`}
                type="checkbox"
                checked={customWeighted}
                onChange={(e) => setCustomWeighted(e.target.checked)}
                className="h-4 w-4"
              />
              <label htmlFor={`${uid}-custom-weighted`} className="font-body text-[13px] text-on-surface-variant">
                Weighted
              </label>
            </div>
            <div className="flex justify-end">
              <button type="submit" className={quietButtonClass} disabled={busy !== null}>
                {busy === 'custom' ? 'Saving…' : 'Create exercise'}
              </button>
            </div>
          </div>
        </form>

        <form id={`${uid}-template`} hidden={panel !== 'template'} onSubmit={onTemplateSubmit}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-template-name`} className={labelClass}>
              Template name
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id={`${uid}-template-name`}
                type="text"
                maxLength={120}
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeSafeEnter(e)) {
                    e.preventDefault();
                    if (busy === null) void saveTemplate();
                  }
                }}
                className={`${inputClass} min-w-0 flex-1`}
              />
              <button type="submit" className={quietButtonClass} disabled={busy !== null}>
                {busy === 'template' ? 'Saving…' : 'Save template'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}

function ExerciseCard({
  idPrefix,
  exercise: ex,
  pr,
  ghost,
  onRemove,
  onWeight,
  onReps,
  onAddSet,
  onRemoveSet,
}: {
  idPrefix: string;
  exercise: ActiveExercise;
  pr: PersonalRecord | undefined;
  ghost: ExerciseGhost | undefined;
  onRemove: () => void;
  onWeight: (weight: string) => void;
  onReps: (setKey: string, reps: string) => void;
  onAddSet: () => void;
  onRemoveSet: () => void;
}) {
  return (
    <article className="rounded-xl bg-surface-container-low border border-outline-subtle p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="font-body text-sm font-medium text-on-surface">{ex.name}</h3>
          <span className="font-body text-xs text-on-surface-muted">
            {EQUIPMENT_LABELS[ex.equipment]}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {pr ? (
            <span className="inline-flex items-center rounded-full border border-outline bg-primary/10 px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface">
              {prLabel(pr)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${ex.name}`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-high hover:text-on-surface"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
          {ghost ? `Last session: ${ghost.setsSummary}` : 'First logged session'}
        </p>
        {ex.weighted ? (
          <div className="flex items-center gap-1.5">
            <label htmlFor={`${idPrefix}-weight`} className="font-body text-xs text-on-surface-muted">
              Weight
            </label>
            <input
              id={`${idPrefix}-weight`}
              type="text"
              inputMode="decimal"
              value={ex.weight}
              onChange={(e) => onWeight(e.target.value.replace(/[^\d.]/g, ''))}
              className="w-16 text-center rounded bg-surface-container-high border border-outline py-1.5 font-mono text-[13px] tabular-nums text-on-surface"
            />
            <span className="font-mono text-[12px] text-on-surface-muted">lb</span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`${ex.name} sets`}>
        <span className="mr-1 font-body text-xs text-on-surface-muted" aria-hidden="true">
          Reps
        </span>
        {ex.sets.map((set, i) => {
          const id = `${idPrefix}-${set.key}`;
          return (
            <div key={set.key}>
              <label htmlFor={id} className="sr-only">
                {ex.name} set {i + 1} reps
              </label>
              <input
                id={id}
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={set.reps}
                onChange={(e) => onReps(set.key, e.target.value.replace(/\D/g, ''))}
                className={setInputClass}
              />
            </div>
          );
        })}
        <div className="ml-1 flex items-center gap-1">
          <button
            type="button"
            className={stepButtonClass}
            onClick={onRemoveSet}
            disabled={ex.sets.length <= 1}
            aria-label={`Remove a set from ${ex.name}`}
          >
            -
          </button>
          <button
            type="button"
            className={stepButtonClass}
            onClick={onAddSet}
            disabled={ex.sets.length >= 20}
            aria-label={`Add a set to ${ex.name}`}
          >
            +
          </button>
        </div>
      </div>
    </article>
  );
}

function RecentSessions({ data }: { data: OSPayload }) {
  const { refresh } = useOS();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function deleteSession(session: SessionWithSets) {
    setDeletingId(session.id);
    setError(null);
    setStatus('');
    try {
      await requestJson(`/api/workouts?id=${encodeURIComponent(session.id)}`, { method: 'DELETE' });
      await refresh();
      setStatus(`Deleted ${session.title}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  }

  return (
    <section
      aria-labelledby="recent-sessions-heading"
      className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-6"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="recent-sessions-heading" className="font-headline text-[20px] leading-7 text-on-surface">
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
          Your Session Log is empty. Logged sessions will appear here.
        </p>
      ) : (
        <ul className="flex max-h-[560px] flex-col gap-2 overflow-y-auto">
          {data.workoutSessions.map((session) => {
            const parts = localParts(session.started_at);
            const hasPr = session.sets.some((s) => s.is_pr);
            const volume = Math.round(toNumber(session.total_volume_lb) ?? 0);
            const confirming = confirmId === session.id;
            return (
              <li
                key={session.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-body text-sm font-medium text-on-surface">{session.title}</h3>
                    {hasPr ? (
                      <span className="rounded-full border border-outline bg-primary/10 px-2 py-0.5 font-mono text-[11px] text-on-surface">
                        PR
                      </span>
                    ) : null}
                  </div>
                  <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
                    {[
                      parts ? formatDateRelative(parts.dayDate, data.todayDate) : null,
                      `${session.sets.length} set${session.sets.length === 1 ? '' : 's'}`,
                      `${volume.toLocaleString('en-US')} lb`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {session.muscles_worked.length > 0 ? (
                    <p className="font-body text-xs text-on-surface-muted">
                      {session.muscles_worked.map(muscleLabel).join(', ')}
                    </p>
                  ) : null}
                  {session.notes ? (
                    <p className="font-body text-xs text-on-surface-variant">{session.notes}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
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
                        className="px-2 py-1.5 font-body text-[13px] text-on-surface-muted hover:text-on-surface"
                        disabled={deletingId === session.id}
                        onClick={() => setConfirmId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Delete ${session.title}`}
                      className="rounded-full px-3 py-1.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-high hover:text-on-surface"
                      onClick={() => setConfirmId(session.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
