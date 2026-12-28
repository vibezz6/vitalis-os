'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { HudShell } from '@/components/HudShell';
import { useVitalis } from '@/components/VitalisProvider';
import {
  EQUIPMENT_LABELS,
  MUSCLE_LABELS,
  mergeExerciseCatalog,
  type ExerciseDefinition,
} from '@/lib/gym/catalog';
import { getHeartRateZone } from '@/lib/whoop/ble';
import { playCoachChime, speakCoachCue } from '@/lib/whoop/coach';
import type {
  EquipmentType,
  MuscleGroup,
  PersonalRecord,
  TemplateExerciseItem,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '@/types/vitalis';

type EquipmentFilter = 'all' | EquipmentType;
type CoachPhase = 'ready' | 'resting' | 'go';

interface SessionSetDraft {
  id: string;
  weightLb: string;
  reps: string;
  rpe: string;
  completed: boolean;
  peakHr: number | null;
  recoveryHr: number | null;
  restSeconds: number | null;
}

interface SessionExerciseDraft {
  slug: string;
  name: string;
  equipment: EquipmentType;
  muscleGroup: MuscleGroup;
  cue: string;
  restSeconds: number;
  sets: SessionSetDraft[];
}

interface NewPrCard {
  exerciseSlug: string;
  exerciseName: string;
  reason: string;
}

interface CustomExerciseForm {
  name: string;
  equipment: EquipmentType;
  primaryMuscle: MuscleGroup;
  defaultSets: string;
  defaultReps: string;
  weighted: boolean;
  cue: string;
}

const FILTERS: Array<{ id: EquipmentFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pullup-station', label: 'Pull-Up Machine' },
  { id: 'dip-station', label: 'Dip Machine' },
  { id: 'weighted-squat', label: 'Weighted Squat' },
  { id: 'dumbbells', label: 'Dumbbells' },
];

const ZONE_SEGMENTS: Array<{ zone: 1 | 2 | 3 | 4 | 5; label: string; color: string }> = [
  { zone: 1, label: 'Z1 Recovery', color: '#38bdf8' },
  { zone: 2, label: 'Z2 Aerobic', color: '#10b981' },
  { zone: 3, label: 'Z3 Tempo', color: '#f59e0b' },
  { zone: 4, label: 'Z4 Threshold', color: '#f97316' },
  { zone: 5, label: 'Z5 Peak', color: '#ef4444' },
];

const MUSCLE_OPTIONS: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];
const EQUIPMENT_OPTIONS: EquipmentType[] = [
  'pullup-station',
  'dip-station',
  'weighted-squat',
  'dumbbells',
  'bodyweight',
];

const EMPTY_CUSTOM_FORM: CustomExerciseForm = {
  name: '',
  equipment: 'dumbbells',
  primaryMuscle: 'arms',
  defaultSets: '3',
  defaultReps: '8-12',
  weighted: true,
  cue: '',
};

function parseDefaultReps(value: string): number {
  const match = value.match(/(\d+)/);
  if (!match) return 8;
  const first = Number(match[1]);
  const secondMatch = value.match(/-(\d+)/);
  if (secondMatch) {
    return Math.round((first + Number(secondMatch[1])) / 2);
  }
  return first;
}

function newSet(reps: number, weightLb = 0): SessionSetDraft {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    weightLb: String(weightLb),
    reps: String(reps),
    rpe: '',
    completed: false,
    peakHr: null,
    recoveryHr: null,
    restSeconds: null,
  };
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function clampHr(value: number | null | undefined, min: number, max: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function readinessTone(readiness: number): string {
  if (readiness >= 75) return 'text-emerald-300';
  if (readiness >= 48) return 'text-amber-200';
  return 'text-rose-300';
}

function formatPr(record: PersonalRecord | undefined): string {
  if (!record) return 'No PR yet';
  if (record.max_weight_lb > 0) {
    return `${record.max_weight_lb} lb × ${record.max_reps} · 1RM ${record.best_est_1rm}`;
  }
  return `${record.max_reps} reps`;
}

function buildDraftFromDefinition(
  definition: ExerciseDefinition,
  sets: number,
  reps: number,
  weightLb: number,
  restSeconds: number,
  cue?: string,
): SessionExerciseDraft {
  return {
    slug: definition.slug,
    name: definition.name,
    equipment: definition.equipment,
    muscleGroup: definition.primaryMuscle,
    cue: cue || definition.cue,
    restSeconds,
    sets: Array.from({ length: sets }, () => newSet(reps, weightLb)),
  };
}

function WorkoutsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only">Loading room-gym workout engine</p>
      <div className="h-56 animate-pulse rounded-3xl border border-white/5 bg-white/[0.04]" />
      <div className="h-24 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-[520px] animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
        <div className="h-[520px] animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      </div>
    </div>
  );
}

function HrWaveform({ values, color }: { values: number[]; color: string }) {
  const width = 420;
  const height = 72;
  const points = useMemo(() => {
    if (values.length === 0) return '';
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = Math.max(8, max - min);
    return values
      .map((bpm, index) => {
        const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
        const y = height - ((bpm - min) / span) * (height - 10) - 5;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [values]);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-16 w-full"
      role="img"
      aria-label="Live heart-rate waveform"
    >
      <defs>
        <linearGradient id="coach-ecg" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor={color} stopOpacity="0.15" />
          <stop offset="100%" stopColor={color} stopOpacity="0.95" />
        </linearGradient>
      </defs>
      <line x1="0" y1={height / 2} x2={width} y2={height / 2} stroke="#1e293b" strokeWidth="1" />
      {points ? (
        <polyline
          fill="none"
          stroke="url(#coach-ecg)"
          strokeWidth="2.6"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points}
        />
      ) : (
        <text x="8" y="40" fill="#64748b" fontSize="13">
          Awaiting live HR samples…
        </text>
      )}
    </svg>
  );
}

function WorkoutsEngine() {
  const searchParams = useSearchParams();
  const {
    data,
    loading,
    error,
    refresh,
    ble,
    connectBle,
    disconnectBle,
    startBleSimulation,
    triggerSimulatedSetSpike,
    saveTemplate,
    deleteTemplate,
    createCustomExercise,
  } = useVitalis();
  const missionRequested = searchParams.get('mission') === '1';

  const [filter, setFilter] = useState<EquipmentFilter>('all');
  const [title, setTitle] = useState('Room-Gym Session');
  const [exercises, setExercises] = useState<SessionExerciseDraft[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [newPrs, setNewPrs] = useState<NewPrCard[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [coachPhase, setCoachPhase] = useState<CoachPhase>('ready');
  const [restElapsed, setRestElapsed] = useState(0);
  const [peakSetBpm, setPeakSetBpm] = useState<number | null>(null);
  const [recoveredBpm, setRecoveredBpm] = useState<number | null>(null);
  const [focusSlug, setFocusSlug] = useState<string | null>(null);
  const [lastCompletedLabel, setLastCompletedLabel] = useState('Set 1');
  const [readySetNumber, setReadySetNumber] = useState(1);
  const [readyExerciseName, setReadyExerciseName] = useState('the bar');
  const [targetOverride, setTargetOverride] = useState<number | null>(null);
  const [audioOverride, setAudioOverride] = useState<boolean | null>(null);
  const [voiceOverride, setVoiceOverride] = useState<boolean | null>(null);
  const [templateFormOpen, setTemplateFormOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateFocus, setTemplateFocus] = useState('');
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);
  const [customFormOpen, setCustomFormOpen] = useState(false);
  const [customForm, setCustomForm] = useState<CustomExerciseForm>(EMPTY_CUSTOM_FORM);
  const [customSaving, setCustomSaving] = useState(false);
  const [customMessage, setCustomMessage] = useState<string | null>(null);

  const missionLoadedRef = useRef(false);
  const hrSamplesRef = useRef<number[]>([]);
  const bleUsedRef = useRef(false);
  const liveBpmRef = useRef<number | null>(null);
  const bleConnectedRef = useRef(false);
  const targetBpmRef = useRef(127);
  const audioEnabledRef = useRef(true);
  const voiceEnabledRef = useRef(true);
  const fallbackRestRef = useRef(90);
  const restStartedAtRef = useRef<number | null>(null);
  const restAnnouncedRef = useRef(false);
  const peakBpmRef = useRef<number | null>(null);
  const pendingSetRef = useRef<{ slug: string; setId: string } | null>(null);
  const lastRestOverlayRef = useRef<{
    slug: string;
    setId: string;
    peakHr: number | null;
    recoveryHr: number | null;
    restSeconds: number;
  } | null>(null);
  const readySetNumberRef = useRef(1);
  const readyExerciseNameRef = useRef('the bar');

  const catalog = useMemo(
    () => mergeExerciseCatalog(data?.customExercises ?? []),
    [data?.customExercises],
  );

  const derivedTargetBpm = data
    ? Math.round((data.profile.rest_target_pct * data.profile.max_hr) / 100)
    : 127;
  const targetRecoveryBpm = targetOverride ?? derivedTargetBpm;
  const audioEnabled = audioOverride ?? data?.profile.audio_chime_enabled ?? true;
  const voiceEnabled = voiceOverride ?? data?.profile.voice_coach_enabled ?? true;
  const maxHr = data?.profile.max_hr ?? 195;
  const liveZone = ble.liveBpm != null ? getHeartRateZone(ble.liveBpm, maxHr) : ble.zone;

  useEffect(() => {
    liveBpmRef.current = ble.liveBpm;
    bleConnectedRef.current = ble.connected;
  }, [ble.connected, ble.liveBpm]);

  useEffect(() => {
    targetBpmRef.current = targetRecoveryBpm;
  }, [targetRecoveryBpm]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  useEffect(() => {
    if (ble.connected && ble.liveBpm != null) {
      bleUsedRef.current = true;
      hrSamplesRef.current = [...hrSamplesRef.current.slice(-599), ble.liveBpm];
    }
  }, [ble.connected, ble.liveBpm]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setElapsedSec((value) => value + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const finalizeRest = useCallback((recoveryHr: number | null, restSeconds: number) => {
    const pending = pendingSetRef.current;
    if (pending) {
      const overlay = {
        slug: pending.slug,
        setId: pending.setId,
        peakHr: clampHr(peakBpmRef.current, 40, 240),
        recoveryHr: clampHr(recoveryHr, 40, 240),
        restSeconds: Math.max(0, Math.min(1800, restSeconds)),
      };
      lastRestOverlayRef.current = overlay;
      setExercises((current) =>
        current.map((exercise) =>
          exercise.slug === pending.slug
            ? {
                ...exercise,
                sets: exercise.sets.map((set) =>
                  set.id === pending.setId
                    ? {
                        ...set,
                        peakHr: overlay.peakHr ?? set.peakHr,
                        recoveryHr: overlay.recoveryHr,
                        restSeconds: overlay.restSeconds,
                      }
                    : set,
                ),
              }
            : exercise,
        ),
      );
    }
    pendingSetRef.current = null;
    restStartedAtRef.current = null;
  }, []);

  useEffect(() => {
    if (coachPhase !== 'resting') return;
    const id = window.setInterval(() => {
      const started = restStartedAtRef.current;
      if (started == null) return;
      const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
      setRestElapsed(elapsed);

      const live = liveBpmRef.current;
      if (live != null && (peakBpmRef.current == null || live > peakBpmRef.current)) {
        peakBpmRef.current = live;
        setPeakSetBpm(live);
        const pending = pendingSetRef.current;
        if (pending) {
          setExercises((current) =>
            current.map((exercise) =>
              exercise.slug === pending.slug
                ? {
                    ...exercise,
                    sets: exercise.sets.map((set) =>
                      set.id === pending.setId ? { ...set, peakHr: clampHr(live, 40, 240) } : set,
                    ),
                  }
                : exercise,
            ),
          );
        }
      }

      const connected = bleConnectedRef.current;
      const target = targetBpmRef.current;
      const fallback = fallbackRestRef.current;
      const hrReady = connected && live != null && elapsed >= 20 && live <= target;
      const fallbackReady = !connected && elapsed >= fallback;

      if ((hrReady || fallbackReady) && !restAnnouncedRef.current) {
        restAnnouncedRef.current = true;
        const recovered = live ?? target;
        finalizeRest(live, elapsed);
        setRecoveredBpm(recovered);
        setCoachPhase('go');
        if (audioEnabledRef.current) playCoachChime('ready');
        if (voiceEnabledRef.current) {
          speakCoachCue(
            `Heart rate recovered to ${recovered} BPM. Back on the bar. Set ${readySetNumberRef.current} of ${readyExerciseNameRef.current} is ready.`,
          );
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [coachPhase, finalizeRest]);

  const loadMission = useCallback(() => {
    if (!data) return;
    setTitle(data.adaptiveMission.headline);
    const nextExercises: SessionExerciseDraft[] = [];
    for (const missionExercise of data.adaptiveMission.exercises) {
      const definition = catalog.find((item) => item.slug === missionExercise.slug);
      if (!definition || nextExercises.some((item) => item.slug === definition.slug)) continue;
      nextExercises.push(
        buildDraftFromDefinition(
          definition,
          missionExercise.sets,
          parseDefaultReps(missionExercise.reps),
          definition.weighted ? 25 : 0,
          90,
          missionExercise.note || definition.cue,
        ),
      );
    }
    setExercises(nextExercises);
    setFocusSlug(nextExercises[0]?.slug ?? null);
    setCoachPhase('ready');
    setTimerRunning(true);
    setNewPrs([]);
  }, [catalog, data]);

  useEffect(() => {
    if (!missionRequested || !data) return;
    const id = window.setTimeout(() => {
      if (missionLoadedRef.current) return;
      missionLoadedRef.current = true;
      loadMission();
    }, 0);
    return () => window.clearTimeout(id);
  }, [data, loadMission, missionRequested]);

  const filteredExercises = useMemo(() => {
    if (filter === 'all') return catalog;
    return catalog.filter((exercise) => exercise.equipment === filter);
  }, [catalog, filter]);

  const sessionVolume = useMemo(() => {
    return Math.round(
      exercises.reduce((total, exercise) => {
        return (
          total +
          exercise.sets.reduce((setTotal, set) => {
            if (!set.completed) return setTotal;
            const reps = Number(set.reps);
            const weight = Number(set.weightLb);
            if (!Number.isFinite(reps) || reps < 1) return setTotal;
            const load = Number.isFinite(weight) && weight > 0 ? weight : 1;
            return setTotal + reps * load;
          }, 0)
        );
      }, 0),
    );
  }, [exercises]);

  const focusExercise = exercises.find((item) => item.slug === focusSlug) ?? exercises[0] ?? null;
  const nextOpenSetIndex = focusExercise
    ? focusExercise.sets.findIndex((set) => !set.completed)
    : -1;
  const currentSetNumber = nextOpenSetIndex >= 0 ? nextOpenSetIndex + 1 : focusExercise?.sets.length ?? 1;
  const liveDrop =
    peakSetBpm != null && ble.liveBpm != null ? Math.max(0, peakSetBpm - ble.liveBpm) : null;
  const recoveryProgress =
    peakSetBpm != null && ble.liveBpm != null && peakSetBpm > targetRecoveryBpm
      ? Math.max(
          0,
          Math.min(100, Math.round(((peakSetBpm - ble.liveBpm) / (peakSetBpm - targetRecoveryBpm)) * 100)),
        )
      : ble.liveBpm != null && ble.liveBpm <= targetRecoveryBpm
        ? 100
        : 0;
  const fallbackLeft = Math.max(0, (focusExercise?.restSeconds ?? 90) - restElapsed);

  function updateSet(slug: string, setId: string, patch: Partial<SessionSetDraft>) {
    setExercises((current) =>
      current.map((exercise) =>
        exercise.slug === slug
          ? {
              ...exercise,
              sets: exercise.sets.map((set) =>
                set.id === setId && !set.completed ? { ...set, ...patch } : set,
              ),
            }
          : exercise,
      ),
    );
  }

  function bumpSet(slug: string, setId: string, field: 'weightLb' | 'reps' | 'rpe', delta: number) {
    setExercises((current) =>
      current.map((exercise) => {
        if (exercise.slug !== slug) return exercise;
        return {
          ...exercise,
          sets: exercise.sets.map((set) => {
            if (set.id !== setId || set.completed) return set;
            const currentValue = Number(set[field]);
            const base = Number.isFinite(currentValue) ? currentValue : 0;
            const next = Math.max(0, Math.round((base + delta) * 10) / 10);
            if (field === 'rpe') {
              return { ...set, rpe: String(Math.min(10, Math.max(1, next || 1))) };
            }
            return { ...set, [field]: String(next) };
          }),
        };
      }),
    );
  }

  function addSet(slug: string) {
    setExercises((current) =>
      current.map((exercise) => {
        if (exercise.slug !== slug) return exercise;
        const last = exercise.sets[exercise.sets.length - 1];
        return {
          ...exercise,
          sets: [
            ...exercise.sets,
            newSet(Number(last?.reps) || 8, Number(last?.weightLb) || 0),
          ],
        };
      }),
    );
  }

  function removeSet(slug: string, setId: string) {
    setExercises((current) =>
      current
        .map((exercise) =>
          exercise.slug === slug
            ? { ...exercise, sets: exercise.sets.filter((set) => set.id !== setId) }
            : exercise,
        )
        .filter((exercise) => exercise.sets.length > 0),
    );
  }

  function addExercise(definition: ExerciseDefinition) {
    setExercises((current) => {
      if (current.some((item) => item.slug === definition.slug)) return current;
      return [
        ...current,
        buildDraftFromDefinition(
          definition,
          definition.defaultSets,
          parseDefaultReps(definition.defaultReps),
          definition.weighted ? 25 : 0,
          90,
        ),
      ];
    });
    setFocusSlug(definition.slug);
    setTimerRunning(true);
    setCoachPhase((phase) => (phase === 'resting' ? phase : 'ready'));
  }

  function loadTemplate(template: WorkoutTemplate) {
    const nextExercises: SessionExerciseDraft[] = [];
    for (const item of template.exercises) {
      const definition = catalog.find((entry) => entry.slug === item.slug);
      nextExercises.push({
        slug: item.slug,
        name: item.name,
        equipment: item.equipment,
        muscleGroup: item.muscle_group,
        cue: definition?.cue || 'Control every rep.',
        restSeconds: item.rest_seconds,
        sets: Array.from({ length: item.target_sets }, () =>
          newSet(item.target_reps, item.target_weight_lb),
        ),
      });
    }
    setTitle(template.name);
    setExercises(nextExercises);
    setFocusSlug(nextExercises[0]?.slug ?? null);
    setCoachPhase('ready');
    setRestElapsed(0);
    setPeakSetBpm(null);
    setRecoveredBpm(null);
    setTimerRunning(true);
    setElapsedSec(0);
    setNewPrs([]);
    pendingSetRef.current = null;
    restStartedAtRef.current = null;
    restAnnouncedRef.current = false;
  }

  function completeSet(slug: string, setId: string) {
    const exercise = exercises.find((item) => item.slug === slug);
    const set = exercise?.sets.find((item) => item.id === setId);
    if (!exercise || !set || set.completed) return;

    const reps = Number(set.reps);
    const weight = Number(set.weightLb);
    const rpe = set.rpe.trim() === '' ? null : Number(set.rpe);
    if (!Number.isInteger(reps) || reps < 1) {
      setSaveError('Enter a valid rep count before completing the set.');
      return;
    }
    if (!Number.isFinite(weight) || weight < 0) {
      setSaveError('Enter a valid weight before completing the set.');
      return;
    }
    if (rpe != null && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10)) {
      setSaveError('RPE must be between 1 and 10.');
      return;
    }

    if (coachPhase === 'resting') {
      const started = restStartedAtRef.current;
      const elapsed = started == null ? restElapsed : Math.max(0, Math.floor((Date.now() - started) / 1000));
      finalizeRest(ble.liveBpm, elapsed);
    }

    const peak = clampHr(ble.liveBpm, 40, 240);
    const setIndex = exercise.sets.findIndex((item) => item.id === setId);
    const nextIndex = exercise.sets.findIndex((item, index) => index > setIndex && !item.completed);
    const nextExercise = exercises.find(
      (item) => item.slug !== slug && item.sets.some((row) => !row.completed),
    );

    setExercises((current) =>
      current.map((item) =>
        item.slug === slug
          ? {
              ...item,
              sets: item.sets.map((row) =>
                row.id === setId
                  ? { ...row, completed: true, peakHr: peak, recoveryHr: null, restSeconds: null }
                  : row,
              ),
            }
          : item,
      ),
    );

    setSaveError(null);
    setFocusSlug(slug);
    setLastCompletedLabel(`${exercise.name} · Set ${setIndex + 1}`);
    setPeakSetBpm(peak);
    peakBpmRef.current = peak;
    setRecoveredBpm(null);
    setRestElapsed(0);
    setCoachPhase('resting');
    setTimerRunning(true);
    pendingSetRef.current = { slug, setId };
    restStartedAtRef.current = Date.now();
    restAnnouncedRef.current = false;
    fallbackRestRef.current = exercise.restSeconds;
    const nextSetNumber = nextIndex >= 0 ? nextIndex + 1 : 1;
    const nextExerciseName = nextIndex >= 0 ? exercise.name : nextExercise?.name ?? exercise.name;
    readySetNumberRef.current = nextSetNumber;
    readyExerciseNameRef.current = nextExerciseName;
    setReadySetNumber(nextSetNumber);
    setReadyExerciseName(nextExerciseName);

    if (audioEnabled) playCoachChime('set_logged');
    if (ble.simulating) triggerSimulatedSetSpike();
  }

  function skipRest() {
    if (coachPhase !== 'resting') return;
    const started = restStartedAtRef.current;
    const elapsed = started == null ? restElapsed : Math.max(0, Math.floor((Date.now() - started) / 1000));
    restAnnouncedRef.current = true;
    finalizeRest(ble.liveBpm, elapsed);
    setRecoveredBpm(ble.liveBpm);
    setCoachPhase('go');
    if (audioEnabled) playCoachChime('ready');
    if (voiceEnabled) {
      speakCoachCue(
        `Rest skipped. Back on the bar. Set ${readySetNumberRef.current} of ${readyExerciseNameRef.current} is ready.`,
      );
    }
  }

  async function persistCoachPrefs(patch: {
    audio_chime_enabled?: boolean;
    voice_coach_enabled?: boolean;
  }) {
    await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  }

  async function handleSaveTemplate() {
    if (exercises.length === 0) {
      setTemplateMessage('Add at least one exercise before saving a template.');
      return;
    }
    const name = templateName.trim();
    if (!name) {
      setTemplateMessage('Give the template a name.');
      return;
    }
    setTemplateSaving(true);
    setTemplateMessage(null);
    const payloadExercises: TemplateExerciseItem[] = exercises.map((exercise) => ({
      slug: exercise.slug,
      name: exercise.name,
      equipment: exercise.equipment,
      muscle_group: exercise.muscleGroup,
      target_sets: Math.max(1, exercise.sets.length),
      target_reps: Math.max(1, Number(exercise.sets[0]?.reps) || 8),
      target_weight_lb: Math.max(0, Number(exercise.sets[0]?.weightLb) || 0),
      rest_seconds: Math.max(15, Math.min(600, exercise.restSeconds)),
    }));
    const ok = await saveTemplate({
      name,
      description: 'Saved from the live room-gym cockpit.',
      focus: templateFocus.trim() || undefined,
      exercises: payloadExercises,
    });
    setTemplateSaving(false);
    if (ok) {
      setTemplateFormOpen(false);
      setTemplateName('');
      setTemplateFocus('');
      setTemplateMessage('Template saved to the launcher.');
    } else {
      setTemplateMessage('Unable to save template.');
    }
  }

  async function handleCreateCustomExercise() {
    const name = customForm.name.trim();
    if (name.length < 2) {
      setCustomMessage('Name must be at least 2 characters.');
      return;
    }
    setCustomSaving(true);
    setCustomMessage(null);
    const ok = await createCustomExercise({
      name,
      equipment: customForm.equipment,
      primary_muscle: customForm.primaryMuscle,
      default_sets: Math.max(1, Math.min(20, Number(customForm.defaultSets) || 3)),
      default_reps: customForm.defaultReps.trim() || '8-12',
      weighted: customForm.weighted,
      cue: customForm.cue.trim() || undefined,
    });
    setCustomSaving(false);
    if (ok) {
      setCustomForm(EMPTY_CUSTOM_FORM);
      setCustomFormOpen(false);
      setCustomMessage('Custom exercise added to the arsenal.');
    } else {
      setCustomMessage('Unable to create custom exercise.');
    }
  }

  async function finishSession() {
    if (!data) return;
    setSaving(true);
    setSaveError(null);
    setNewPrs([]);
    try {
      if (coachPhase === 'resting') {
        const started = restStartedAtRef.current;
        const elapsed =
          started == null ? restElapsed : Math.max(0, Math.floor((Date.now() - started) / 1000));
        finalizeRest(ble.liveBpm, elapsed);
      }

      const overlay = lastRestOverlayRef.current;
      const sets = exercises.flatMap((exercise) =>
        exercise.sets.flatMap((set, index) => {
          if (!set.completed) return [];
          const reps = Number(set.reps);
          const weight = Number(set.weightLb);
          const rpe = set.rpe.trim() === '' ? null : Number(set.rpe);
          if (!Number.isInteger(reps) || reps < 1) return [];
          if (!Number.isFinite(weight) || weight < 0) return [];
          if (rpe != null && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10)) return [];
          const matchedOverlay =
            overlay && overlay.slug === exercise.slug && overlay.setId === set.id ? overlay : null;
          return [
            {
              exercise_slug: exercise.slug,
              exercise_name: exercise.name,
              equipment: exercise.equipment,
              muscle_group: exercise.muscleGroup,
              set_number: index + 1,
              reps,
              weight_lb: weight,
              rpe,
              peak_hr: clampHr(matchedOverlay?.peakHr ?? set.peakHr, 40, 240),
              recovery_hr: clampHr(matchedOverlay?.recoveryHr ?? set.recoveryHr, 40, 240),
              rest_seconds: matchedOverlay
                ? matchedOverlay.restSeconds
                : set.restSeconds == null
                  ? null
                  : Math.max(0, Math.min(1800, set.restSeconds)),
            },
          ];
        }),
      );

      if (sets.length === 0) {
        throw new Error('Complete at least one set before saving.');
      }

      const samples = hrSamplesRef.current.filter((bpm) => bpm >= 40 && bpm <= 230);
      const avgLiveHr =
        bleUsedRef.current && samples.length > 0
          ? Math.round(samples.reduce((sum, bpm) => sum + bpm, 0) / samples.length)
          : null;
      const maxLiveHr = bleUsedRef.current && samples.length > 0 ? Math.max(...samples) : null;

      const res = await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || 'Room-Gym Session',
          focus: data.adaptiveMission.recommendedFocus,
          duration_min: Math.max(1, Math.min(360, Math.round(elapsedSec / 60) || 1)),
          recovery_at_start: data.todayMetrics?.recovery_score ?? null,
          avg_live_hr: clampHr(avgLiveHr, 40, 230),
          max_live_hr: clampHr(maxLiveHr, 40, 230),
          sets,
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { error?: string; newPrs?: NewPrCard[] }
        | null;
      if (!res.ok) {
        throw new Error(payload?.error || 'Unable to save session');
      }
      await refresh();
      const unlocked = payload?.newPrs ?? [];
      setExercises([]);
      setElapsedSec(0);
      setTimerRunning(false);
      setCoachPhase('ready');
      setRestElapsed(0);
      setPeakSetBpm(null);
      setRecoveredBpm(null);
      setFocusSlug(null);
      hrSamplesRef.current = [];
      bleUsedRef.current = false;
      pendingSetRef.current = null;
      restStartedAtRef.current = null;
      if (unlocked.length > 0) {
        if (audioEnabled) playCoachChime('pr');
        setNewPrs(unlocked);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save session');
    } finally {
      setSaving(false);
    }
  }

  async function deleteSession(id: string) {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/workouts?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        throw new Error('Unable to delete session');
      }
      await refresh();
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <HudShell>
      <div className="text-slate-100">
        {loading ? (
          <WorkoutsSkeleton />
        ) : error && !data ? (
          <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6" role="alert">
            <h1 className="text-lg font-semibold">Workout engine offline</h1>
            <p className="mt-2 text-sm text-rose-100/80">{error}</p>
          </div>
        ) : !data ? (
          <p className="text-sm text-slate-400">Sign in to open the room-gym engine.</p>
        ) : (
          <div className="space-y-5">
            <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-emerald-300/80">
                  MalexOS // Across-the-Room Coach
                </p>
                <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                  Live Bluetooth Workout Cockpit
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                  Park the laptop across the room. Watch the giant BPM, wait for heart-rate recovery,
                  then jump back on the bar the moment the coach flashes GO.
                </p>
              </div>
              <p className="font-mono text-sm text-slate-300">
                Session {formatClock(elapsedSec)} · Volume{' '}
                <span className="text-cyan-200">{sessionVolume.toLocaleString()} lb</span>
              </p>
            </header>

            <section
              className="overflow-hidden rounded-3xl border border-cyan-400/25 bg-[radial-gradient(circle_at_top,rgba(34,211,238,0.16),transparent_42%),linear-gradient(180deg,rgba(8,15,28,0.96),rgba(5,8,15,0.98))] p-4 shadow-[0_0_60px_rgba(34,211,238,0.12)] sm:p-6"
              aria-label="Live Bluetooth set and rest coach"
            >
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1 font-mono text-[11px] uppercase tracking-[0.2em] text-cyan-100">
                      Live HR Coach
                    </span>
                    {ble.simulating ? (
                      <span className="rounded-full bg-amber-300 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-950">
                        Simulated
                      </span>
                    ) : null}
                    {ble.connected ? (
                      <span className="text-xs text-slate-400">{ble.deviceName ?? 'WHOOP Strap'}</span>
                    ) : (
                      <span className="text-xs text-slate-500">Bluetooth idle</span>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-end gap-4">
                    <p
                      className="font-mono text-7xl font-semibold tabular-nums leading-none sm:text-8xl"
                      style={{ color: liveZone?.color ?? '#e2e8f0' }}
                      aria-live="polite"
                    >
                      {ble.liveBpm ?? '—'}
                    </p>
                    <div className="pb-2">
                      <p className="font-mono text-2xl text-slate-200">BPM</p>
                      <p className="mt-1 text-sm text-slate-400">
                        {liveZone ? `${liveZone.pctMax}% of max HR · ${liveZone.label}` : 'Connect or simulate to stream'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-5 gap-1.5" aria-label="Heart rate zones">
                    {ZONE_SEGMENTS.map((segment) => {
                      const active = liveZone?.zone === segment.zone;
                      return (
                        <div
                          key={segment.zone}
                          className={`rounded-xl px-2 py-2 text-center ${
                            active ? 'ring-2 ring-white/70' : 'opacity-55'
                          }`}
                          style={{ backgroundColor: `${segment.color}33`, color: segment.color }}
                        >
                          <p className="font-mono text-[10px] uppercase tracking-[0.12em]">{segment.label}</p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 rounded-2xl border border-white/10 bg-black/30 px-3 py-2">
                    <HrWaveform values={ble.bpmHistory} color={liveZone?.color ?? '#22d3ee'} />
                  </div>
                </div>

                <div className="space-y-3">
                  {ble.connected ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={disconnectBle}
                        className="h-12 flex-1 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-500/20"
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <button
                        type="button"
                        disabled={ble.connecting}
                        onClick={() => void connectBle()}
                        className="h-12 rounded-2xl bg-rose-400 px-4 text-sm font-semibold text-slate-950 shadow-[0_0_28px_rgba(251,113,133,0.45)] hover:bg-rose-300 disabled:opacity-50"
                      >
                        {ble.connecting ? 'Linking WHOOP…' : 'Connect WHOOP Bluetooth'}
                      </button>
                      <button
                        type="button"
                        onClick={startBleSimulation}
                        className="h-12 rounded-2xl border border-amber-300/40 bg-amber-300/10 px-4 text-sm font-semibold text-amber-100 hover:bg-amber-300/20"
                      >
                        Try Simulated Live HR
                      </button>
                    </div>
                  )}
                  {ble.error ? (
                    <p className="text-xs text-rose-300" role="alert">
                      {ble.error}
                    </p>
                  ) : null}

                  <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                    <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">
                      Target recovery BPM
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTargetOverride(Math.max(90, targetRecoveryBpm - 5))}
                        className="h-12 w-12 rounded-xl bg-white/10 text-lg hover:bg-white/15"
                        aria-label="Decrease target recovery BPM by 5"
                      >
                        −5
                      </button>
                      <p className="flex-1 text-center font-mono text-3xl tabular-nums text-emerald-300">
                        {targetRecoveryBpm}
                      </p>
                      <button
                        type="button"
                        onClick={() => setTargetOverride(Math.min(180, targetRecoveryBpm + 5))}
                        className="h-12 w-12 rounded-xl bg-white/10 text-lg hover:bg-white/15"
                        aria-label="Increase target recovery BPM by 5"
                      >
                        +5
                      </button>
                    </div>
                    <p className="mt-2 text-xs text-slate-500">
                      Profile default {derivedTargetBpm} BPM · {data.profile.rest_target_pct}% of {maxHr} max
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={audioEnabled}
                      onClick={() => {
                        const next = !audioEnabled;
                        setAudioOverride(next);
                        void persistCoachPrefs({ audio_chime_enabled: next });
                      }}
                      className={`h-12 rounded-2xl text-sm font-semibold ${
                        audioEnabled
                          ? 'bg-cyan-300 text-slate-950'
                          : 'border border-white/10 bg-white/5 text-slate-300'
                      }`}
                    >
                      Audio Chime {audioEnabled ? 'On' : 'Off'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={voiceEnabled}
                      onClick={() => {
                        const next = !voiceEnabled;
                        setVoiceOverride(next);
                        void persistCoachPrefs({ voice_coach_enabled: next });
                      }}
                      className={`h-12 rounded-2xl text-sm font-semibold ${
                        voiceEnabled
                          ? 'bg-emerald-300 text-slate-950'
                          : 'border border-white/10 bg-white/5 text-slate-300'
                      }`}
                    >
                      Voice Coach {voiceEnabled ? 'On' : 'Off'}
                    </button>
                  </div>
                </div>
              </div>

              <div
                className={`mt-5 rounded-3xl border p-5 sm:p-6 ${
                  coachPhase === 'go'
                    ? 'vitalis-pulse border-emerald-300 bg-emerald-400/20 shadow-[0_0_40px_rgba(52,211,153,0.35)]'
                    : coachPhase === 'resting'
                      ? 'border-amber-300/40 bg-amber-400/10'
                      : 'border-white/10 bg-white/[0.04]'
                }`}
                role="status"
                aria-live="assertive"
              >
                {coachPhase === 'go' ? (
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.28em] text-emerald-100">
                      Recovery locked
                    </p>
                    <h2 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
                      BACK ON THE BAR · SET {readySetNumber} READY!
                    </h2>
                    <p className="mt-3 text-lg text-emerald-50">
                      Recovered at {recoveredBpm ?? targetRecoveryBpm} BPM. {readyExerciseName} is
                      waiting.
                    </p>
                  </div>
                ) : coachPhase === 'resting' ? (
                  <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                    <div>
                      <p className="font-mono text-xs uppercase tracking-[0.28em] text-amber-100">
                        Resting · {lastCompletedLabel}
                      </p>
                      <p className="mt-2 font-mono text-6xl tabular-nums text-white sm:text-7xl">
                        {formatClock(restElapsed)}
                      </p>
                      <div className="mt-4 grid gap-2 sm:grid-cols-3">
                        <p className="rounded-2xl bg-black/25 px-3 py-2 text-sm text-slate-200">
                          Peak set BPM <span className="block font-mono text-2xl text-rose-200">{peakSetBpm ?? '—'}</span>
                        </p>
                        <p className="rounded-2xl bg-black/25 px-3 py-2 text-sm text-slate-200">
                          Live HR drop
                          <span className="block font-mono text-2xl text-cyan-200">
                            HRR: −{liveDrop ?? 0} BPM
                          </span>
                        </p>
                        <p className="rounded-2xl bg-black/25 px-3 py-2 text-sm text-slate-200">
                          Target
                          <span className="block font-mono text-2xl text-emerald-200">
                            {ble.liveBpm ?? '—'} → ≤ {targetRecoveryBpm}
                          </span>
                        </p>
                      </div>
                      <div className="mt-3 h-3 overflow-hidden rounded-full bg-black/40">
                        <div
                          className="h-full rounded-full bg-emerald-400 transition-[width]"
                          style={{ width: `${recoveryProgress}%` }}
                        />
                      </div>
                      <p className="mt-2 text-sm text-amber-50/90">
                        {ble.connected
                          ? `${ble.liveBpm ?? '—'} BPM → waiting for ≤ ${targetRecoveryBpm} BPM after 20s`
                          : `Bluetooth off · fallback rest ${formatClock(fallbackLeft)} remaining`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={skipRest}
                      className="h-14 rounded-2xl border border-white/20 bg-white/10 px-5 text-sm font-semibold text-white hover:bg-white/15"
                    >
                      Skip Rest / Back Now
                    </button>
                  </div>
                ) : (
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.28em] text-cyan-100">
                      Working / Ready
                    </p>
                    <h2 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                      {focusExercise
                        ? `${focusExercise.name} · Set ${currentSetNumber}`
                        : 'Load a template and start the first set'}
                    </h2>
                    <p className="mt-3 text-lg text-slate-200">
                      Crush your set, then tap Complete Set to start HR recovery.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="Workout templates">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-white">1-Tap Room-Gym Templates</h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Load a full session instantly, including your saved custom templates.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={loadMission}
                    className="h-11 rounded-full bg-emerald-400 px-4 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(52,211,153,0.3)] hover:bg-emerald-300"
                  >
                    WHOOP Recovery-Adaptive Mission
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplateFormOpen((open) => !open)}
                    className="h-11 rounded-full border border-cyan-400/30 px-4 text-sm text-cyan-100 hover:bg-cyan-400/10"
                  >
                    Save Current As Template
                  </button>
                </div>
              </div>

              <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
                {data.workoutTemplates.map((template) => (
                  <article
                    key={template.id}
                    className="min-w-[240px] rounded-2xl border border-white/10 bg-black/25 p-3"
                  >
                    <p className="font-medium text-white">{template.name}</p>
                    <p className="mt-1 text-xs text-slate-400">{template.focus ?? template.description}</p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => loadTemplate(template)}
                        className="h-10 flex-1 rounded-xl bg-cyan-300 text-sm font-semibold text-slate-950 hover:bg-cyan-200"
                      >
                        Load
                      </button>
                      {!template.isBuiltIn ? (
                        <button
                          type="button"
                          onClick={() => void deleteTemplate(template.id)}
                          className="h-10 rounded-xl border border-rose-400/20 px-3 text-xs text-rose-200 hover:bg-rose-500/10"
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>

              {templateFormOpen ? (
                <form
                  className="mt-4 grid gap-3 rounded-2xl border border-white/10 bg-black/20 p-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleSaveTemplate();
                  }}
                >
                  <div>
                    <label htmlFor="template-name" className="mb-1 block text-xs text-slate-400">
                      Template name
                    </label>
                    <input
                      id="template-name"
                      value={templateName}
                      maxLength={120}
                      onChange={(event) => setTemplateName(event.target.value)}
                      className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
                    />
                  </div>
                  <div>
                    <label htmlFor="template-focus" className="mb-1 block text-xs text-slate-400">
                      Focus
                    </label>
                    <input
                      id="template-focus"
                      value={templateFocus}
                      maxLength={120}
                      onChange={(event) => setTemplateFocus(event.target.value)}
                      className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={templateSaving}
                    className="h-11 rounded-xl bg-cyan-300 text-sm font-semibold text-slate-950 disabled:opacity-50 sm:col-span-2"
                  >
                    {templateSaving ? 'Saving template…' : 'Save template'}
                  </button>
                </form>
              ) : null}
              {templateMessage ? (
                <p className="mt-2 text-sm text-slate-400" role="status">
                  {templateMessage}
                </p>
              ) : null}
            </section>

            {newPrs.length > 0 ? (
              <section
                className="rounded-3xl border border-amber-300/40 bg-amber-300/10 p-5 shadow-[0_0_40px_rgba(251,191,36,0.2)]"
                role="status"
              >
                <p className="font-mono text-xs uppercase tracking-[0.24em] text-amber-100">
                  New Personal Records Unlocked
                </p>
                <ul className="mt-3 space-y-2">
                  {newPrs.map((pr) => (
                    <li key={pr.exerciseSlug} className="text-lg font-semibold text-white">
                      ★ {pr.exerciseName} · {pr.reason}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.15fr)]">
              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="Equipment arsenal">
                <h2 className="text-lg font-semibold text-white">Equipment Arsenal</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Weighted squats, pull-up machine with hanging abs, dip machine, and dumbbells.
                </p>
                <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter by equipment">
                  {FILTERS.map((item) => {
                    const active = filter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilter(item.id)}
                        className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                          active
                            ? 'bg-cyan-300 text-slate-950'
                            : 'border border-white/10 bg-black/20 text-slate-300 hover:border-cyan-400/40'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
                <ul className="mt-4 space-y-3">
                  {filteredExercises.map((exercise) => {
                    const readiness = data.muscleReadiness[exercise.primaryMuscle];
                    const alreadyAdded = exercises.some((item) => item.slug === exercise.slug);
                    const pr = data.personalRecords.find((record) => record.exercise_slug === exercise.slug);
                    const ghost = data.exerciseGhosts[exercise.slug];
                    return (
                      <li key={exercise.slug} className="rounded-xl border border-white/10 bg-black/20 p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-medium text-white">{exercise.name}</p>
                            <p className="mt-1 text-xs text-slate-400">
                              {exercise.equipmentLabel} · {MUSCLE_LABELS[exercise.primaryMuscle]}
                            </p>
                          </div>
                          <span className={`font-mono text-xs ${readinessTone(readiness.readiness)}`}>
                            {readiness.readiness}% {readiness.status}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {pr ? (
                            <span className="rounded-full bg-amber-300/15 px-2 py-0.5 text-[11px] text-amber-100">
                              PR {formatPr(pr)}
                            </span>
                          ) : null}
                          {ghost ? (
                            <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-100">
                              Last: {ghost.setsSummary}
                            </span>
                          ) : null}
                          {exercise.isCustom ? (
                            <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                              Custom
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-2 text-xs leading-5 text-slate-400">{exercise.cue}</p>
                        <button
                          type="button"
                          disabled={alreadyAdded}
                          onClick={() => addExercise(exercise)}
                          className="mt-3 h-10 w-full rounded-xl border border-cyan-400/25 bg-cyan-400/10 text-sm font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-40"
                        >
                          {alreadyAdded ? 'In session' : '+ Add to Session'}
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <button
                  type="button"
                  onClick={() => setCustomFormOpen((open) => !open)}
                  className="mt-4 h-11 w-full rounded-xl border border-white/10 text-sm text-slate-200 hover:bg-white/5"
                >
                  {customFormOpen ? 'Hide custom exercise form' : '+ New Custom Exercise'}
                </button>
                {customFormOpen ? (
                  <form
                    className="mt-3 space-y-3 rounded-xl border border-white/10 bg-black/20 p-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleCreateCustomExercise();
                    }}
                  >
                    <div>
                      <label htmlFor="custom-name" className="mb-1 block text-xs text-slate-400">
                        Name
                      </label>
                      <input
                        id="custom-name"
                        value={customForm.name}
                        maxLength={100}
                        onChange={(event) =>
                          setCustomForm((current) => ({ ...current, name: event.target.value }))
                        }
                        className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="custom-equipment" className="mb-1 block text-xs text-slate-400">
                          Equipment
                        </label>
                        <select
                          id="custom-equipment"
                          value={customForm.equipment}
                          onChange={(event) =>
                            setCustomForm((current) => ({
                              ...current,
                              equipment: event.target.value as EquipmentType,
                            }))
                          }
                          className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white"
                        >
                          {EQUIPMENT_OPTIONS.map((equipment) => (
                            <option key={equipment} value={equipment}>
                              {EQUIPMENT_LABELS[equipment]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="custom-muscle" className="mb-1 block text-xs text-slate-400">
                          Primary muscle
                        </label>
                        <select
                          id="custom-muscle"
                          value={customForm.primaryMuscle}
                          onChange={(event) =>
                            setCustomForm((current) => ({
                              ...current,
                              primaryMuscle: event.target.value as MuscleGroup,
                            }))
                          }
                          className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white"
                        >
                          {MUSCLE_OPTIONS.map((muscle) => (
                            <option key={muscle} value={muscle}>
                              {MUSCLE_LABELS[muscle]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="custom-sets" className="mb-1 block text-xs text-slate-400">
                          Default sets
                        </label>
                        <input
                          id="custom-sets"
                          inputMode="numeric"
                          value={customForm.defaultSets}
                          onChange={(event) =>
                            setCustomForm((current) => ({ ...current, defaultSets: event.target.value }))
                          }
                          className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="custom-reps" className="mb-1 block text-xs text-slate-400">
                          Default reps
                        </label>
                        <input
                          id="custom-reps"
                          value={customForm.defaultReps}
                          onChange={(event) =>
                            setCustomForm((current) => ({ ...current, defaultReps: event.target.value }))
                          }
                          className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="custom-cue" className="mb-1 block text-xs text-slate-400">
                        Coaching cue
                      </label>
                      <input
                        id="custom-cue"
                        value={customForm.cue}
                        maxLength={240}
                        onChange={(event) =>
                          setCustomForm((current) => ({ ...current, cue: event.target.value }))
                        }
                        className="h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 text-sm text-white"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-sm text-slate-300">
                      <input
                        type="checkbox"
                        checked={customForm.weighted}
                        onChange={(event) =>
                          setCustomForm((current) => ({ ...current, weighted: event.target.checked }))
                        }
                      />
                      Weighted movement
                    </label>
                    <button
                      type="submit"
                      disabled={customSaving}
                      className="h-11 w-full rounded-xl bg-cyan-300 text-sm font-semibold text-slate-950 disabled:opacity-50"
                    >
                      {customSaving ? 'Saving exercise…' : 'Create custom exercise'}
                    </button>
                  </form>
                ) : null}
                {customMessage ? (
                  <p className="mt-2 text-sm text-slate-400" role="status">
                    {customMessage}
                  </p>
                ) : null}
              </section>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="Active session logger">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex-1">
                    <label htmlFor="session-title" className="mb-1 block text-xs text-slate-400">
                      Session title
                    </label>
                    <input
                      id="session-title"
                      value={title}
                      maxLength={120}
                      onChange={(event) => setTitle(event.target.value)}
                      className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none ring-emerald-300/40 focus:ring-2"
                    />
                  </div>
                  <p className="font-mono text-sm text-slate-300">
                    WHOOP recovery {data.todayMetrics?.recovery_score ?? '—'}%
                  </p>
                </div>

                <div className="mt-4 space-y-4">
                  {exercises.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-slate-500">
                      Load a 1-tap template, the adaptive mission, or add exercises from the arsenal.
                    </p>
                  ) : (
                    exercises.map((exercise) => {
                      const pr = data.personalRecords.find((record) => record.exercise_slug === exercise.slug);
                      const ghost = data.exerciseGhosts[exercise.slug];
                      return (
                        <article
                          key={exercise.slug}
                          className={`rounded-xl border p-3 ${
                            focusSlug === exercise.slug
                              ? 'border-cyan-400/40 bg-cyan-400/5'
                              : 'border-white/10 bg-black/20'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => setFocusSlug(exercise.slug)}
                              className="text-left"
                            >
                              <h3 className="font-medium text-white">{exercise.name}</h3>
                              <p className="mt-1 text-xs text-slate-400">{exercise.cue}</p>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExercises((current) => current.filter((item) => item.slug !== exercise.slug))
                              }
                              className="text-xs text-slate-400 hover:text-rose-300"
                            >
                              Remove
                            </button>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                            <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-cyan-100">
                              Beat Last Time: {ghost?.setsSummary ?? 'No previous session'}
                            </span>
                            <span className="rounded-full bg-amber-300/15 px-2 py-0.5 text-amber-100">
                              All-Time PR: {formatPr(pr)}
                            </span>
                          </div>
                          <div className="mt-3 space-y-3">
                            {exercise.sets.map((set, index) => (
                              <div
                                key={set.id}
                                className={`rounded-xl border p-3 ${
                                  set.completed
                                    ? 'border-emerald-400/25 bg-emerald-400/10'
                                    : 'border-white/10 bg-slate-950/40'
                                }`}
                              >
                                <div className="mb-2 flex items-center justify-between">
                                  <p className="font-mono text-xs text-slate-400">Set {index + 1}</p>
                                  {set.completed ? (
                                    <p className="text-xs text-emerald-200">
                                      Locked
                                      {set.peakHr != null ? ` · Peak ${set.peakHr} BPM` : ''}
                                      {set.recoveryHr != null ? ` · Rec ${set.recoveryHr}` : ''}
                                      {set.restSeconds != null ? ` · Rest ${set.restSeconds}s` : ''}
                                    </p>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => removeSet(exercise.slug, set.id)}
                                      className="text-xs text-slate-500 hover:text-rose-300"
                                      aria-label={`Remove set ${index + 1} of ${exercise.name}`}
                                    >
                                      Remove set
                                    </button>
                                  )}
                                </div>
                                <div className="grid gap-2 sm:grid-cols-3">
                                  {(
                                    [
                                      ['weightLb', 'Weight (lb)', 5],
                                      ['reps', 'Reps', 1],
                                      ['rpe', 'RPE', 0.5],
                                    ] as const
                                  ).map(([field, label, step]) => (
                                    <div key={field}>
                                      <label
                                        htmlFor={`${set.id}-${field}`}
                                        className="mb-1 block text-[11px] text-slate-500"
                                      >
                                        {label}
                                      </label>
                                      <div className="flex gap-1">
                                        <button
                                          type="button"
                                          disabled={set.completed}
                                          onClick={() => bumpSet(exercise.slug, set.id, field, -step)}
                                          className="h-11 w-11 rounded-lg bg-white/10 text-lg disabled:opacity-40"
                                          aria-label={`Decrease ${label}`}
                                        >
                                          −
                                        </button>
                                        <input
                                          id={`${set.id}-${field}`}
                                          inputMode="decimal"
                                          disabled={set.completed}
                                          value={set[field]}
                                          onChange={(event) =>
                                            updateSet(exercise.slug, set.id, { [field]: event.target.value })
                                          }
                                          className="h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-2 text-center text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40 disabled:opacity-60"
                                        />
                                        <button
                                          type="button"
                                          disabled={set.completed}
                                          onClick={() => bumpSet(exercise.slug, set.id, field, step)}
                                          className="h-11 w-11 rounded-lg bg-white/10 text-lg disabled:opacity-40"
                                          aria-label={`Increase ${label}`}
                                        >
                                          +
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                                {!set.completed ? (
                                  <button
                                    type="button"
                                    onClick={() => completeSet(exercise.slug, set.id)}
                                    className="mt-3 h-12 w-full rounded-xl bg-emerald-400 text-sm font-semibold text-slate-950 hover:bg-emerald-300"
                                  >
                                    Complete Set
                                  </button>
                                ) : null}
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => addSet(exercise.slug)}
                            className="mt-3 h-10 w-full rounded-lg border border-white/10 text-sm text-slate-300 hover:bg-white/5"
                          >
                            Add set
                          </button>
                        </article>
                      );
                    })
                  )}
                </div>

                {saveError ? (
                  <p className="mt-3 text-sm text-rose-300" role="alert">
                    {saveError}
                  </p>
                ) : null}

                <button
                  type="button"
                  disabled={saving || exercises.length === 0}
                  onClick={() => void finishSession()}
                  className="mt-4 h-12 w-full rounded-full bg-emerald-400 text-sm font-semibold text-slate-950 shadow-[0_0_28px_rgba(52,211,153,0.28)] hover:bg-emerald-300 disabled:opacity-40"
                >
                  {saving ? 'Saving session…' : 'Finish & Save Session'}
                </button>
              </section>
            </div>

            <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="Recent room-gym sessions">
              <h2 className="text-lg font-semibold text-white">Recent Room-Gym Sessions</h2>
              <ul className="mt-4 space-y-3">
                {data.workoutSessions.length === 0 ? (
                  <li className="text-sm text-slate-500">No saved sessions yet. Finish a workout to heat the hologram.</li>
                ) : (
                  data.workoutSessions.map((session) => (
                    <SessionLogItem
                      key={session.id}
                      session={session}
                      expanded={expandedId === session.id}
                      deleting={deletingId === session.id}
                      onToggle={() => setExpandedId((current) => (current === session.id ? null : session.id))}
                      onDelete={() => void deleteSession(session.id)}
                    />
                  ))
                )}
              </ul>
            </section>
          </div>
        )}
      </div>
    </HudShell>
  );
}

function SessionLogItem({
  session,
  expanded,
  deleting,
  onToggle,
  onDelete,
}: {
  session: WorkoutSession & { sets: WorkoutSet[] };
  expanded: boolean;
  deleting: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="rounded-xl border border-white/10 bg-black/20 p-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <button type="button" onClick={onToggle} className="text-left" aria-expanded={expanded}>
          <p className="font-medium text-white">{session.title}</p>
          <p className="mt-1 text-xs text-slate-400">
            {new Date(session.started_at).toLocaleString()} · {session.total_volume_lb} lb
            {session.duration_min ? ` · ${session.duration_min} min` : ''}
            {session.avg_live_hr != null ? ` · Avg HR ${session.avg_live_hr}` : ''}
            {session.max_live_hr != null ? ` · Max HR ${session.max_live_hr}` : ''}
            {session.recovery_at_start != null ? ` · Recovery ${Math.round(session.recovery_at_start)}%` : ''}
          </p>
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={onDelete}
          className="h-10 rounded-lg border border-rose-400/20 px-3 text-sm text-rose-200 hover:bg-rose-500/10 disabled:opacity-40"
        >
          {deleting ? 'Deleting…' : 'Delete session'}
        </button>
      </div>
      {expanded ? (
        <ul className="mt-3 space-y-1.5 text-sm text-slate-300">
          {session.sets.map((set) => (
            <li key={set.id} className="flex justify-between rounded-lg bg-white/[0.03] px-3 py-2">
              <span>
                {set.is_pr ? '★ ' : ''}
                {set.exercise_name} · set {set.set_number}
              </span>
              <span className="font-mono text-xs text-slate-400">
                {set.weight_lb} lb × {set.reps}
                {set.rpe != null ? ` · RPE ${set.rpe}` : ''}
                {set.peak_hr != null ? ` · Peak ${set.peak_hr}` : ''}
                {set.recovery_hr != null ? ` · Rec ${set.recovery_hr}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function WorkoutsPage() {
  return (
    <Suspense
      fallback={
        <HudShell>
          <div className="text-slate-100">
            <WorkoutsSkeleton />
          </div>
        </HudShell>
      }
    >
      <WorkoutsEngine />
    </Suspense>
  );
}
