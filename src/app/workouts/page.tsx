'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { HudShell } from '@/components/HudShell';
import { useVitalis } from '@/components/VitalisProvider';
import { MUSCLE_LABELS, ROOM_GYM_EXERCISES, type ExerciseDefinition } from '@/lib/gym/catalog';
import type { EquipmentType, MuscleGroup, WorkoutSession, WorkoutSet } from '@/types/vitalis';

type EquipmentFilter = 'all' | EquipmentType;

interface SessionSetDraft {
  id: string;
  weightLb: string;
  reps: string;
  rpe: string;
}

interface SessionExerciseDraft {
  slug: string;
  name: string;
  equipment: EquipmentType;
  muscleGroup: MuscleGroup;
  cue: string;
  sets: SessionSetDraft[];
}

const FILTERS: Array<{ id: EquipmentFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pullup-station', label: 'Pull-Up Machine' },
  { id: 'dip-station', label: 'Dip Machine' },
  { id: 'weighted-squat', label: 'Weighted Squat' },
  { id: 'dumbbells', label: 'Dumbbells' },
];

const REST_PRESETS = [30, 60, 90, 120] as const;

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
  };
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function readinessTone(readiness: number): string {
  if (readiness >= 75) return 'text-emerald-300';
  if (readiness >= 48) return 'text-amber-200';
  return 'text-rose-300';
}

function WorkoutsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only">Loading room-gym workout engine</p>
      <div className="h-24 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-[520px] animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
        <div className="h-[520px] animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      </div>
    </div>
  );
}

function WorkoutsEngine() {
  const searchParams = useSearchParams();
  const { data, loading, error, refresh, ble } = useVitalis();
  const missionRequested = searchParams.get('mission') === '1';

  const [filter, setFilter] = useState<EquipmentFilter>('all');
  const [title, setTitle] = useState('Room-Gym Session');
  const [exercises, setExercises] = useState<SessionExerciseDraft[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [restPreset, setRestPreset] = useState<(typeof REST_PRESETS)[number]>(90);
  const [restLeft, setRestLeft] = useState(0);
  const [restRunning, setRestRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [celebration, setCelebration] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const missionLoadedRef = useRef(false);
  const hrSamplesRef = useRef<number[]>([]);
  const bleUsedRef = useRef(false);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setElapsedSec((value) => value + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  useEffect(() => {
    if (!restRunning) return;
    const id = window.setInterval(() => {
      setRestLeft((value) => {
        if (value <= 1) {
          setRestRunning(false);
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [restRunning]);

  useEffect(() => {
    if (ble.connected && ble.liveBpm != null) {
      bleUsedRef.current = true;
      hrSamplesRef.current = [...hrSamplesRef.current.slice(-599), ble.liveBpm];
    }
  }, [ble.connected, ble.liveBpm]);

  const addExercise = useCallback((definition: ExerciseDefinition, sets = definition.defaultSets, reps?: number) => {
    setExercises((current) => {
      if (current.some((item) => item.slug === definition.slug)) return current;
      const parsedReps = reps ?? parseDefaultReps(definition.defaultReps);
      return [
        ...current,
        {
          slug: definition.slug,
          name: definition.name,
          equipment: definition.equipment,
          muscleGroup: definition.primaryMuscle,
          cue: definition.cue,
          sets: Array.from({ length: sets }, () => newSet(parsedReps, definition.weighted ? 25 : 0)),
        },
      ];
    });
    setTimerRunning(true);
  }, []);

  const loadMission = useCallback(() => {
    if (!data) return;
    setTitle(data.adaptiveMission.headline);
    const nextExercises: SessionExerciseDraft[] = [];
    for (const missionExercise of data.adaptiveMission.exercises) {
      const definition = ROOM_GYM_EXERCISES.find((item) => item.slug === missionExercise.slug);
      if (!definition || nextExercises.some((item) => item.slug === definition.slug)) continue;
      const parsedReps = parseDefaultReps(missionExercise.reps);
      nextExercises.push({
        slug: definition.slug,
        name: definition.name,
        equipment: definition.equipment,
        muscleGroup: definition.primaryMuscle,
        cue: missionExercise.note || definition.cue,
        sets: Array.from({ length: missionExercise.sets }, () =>
          newSet(parsedReps, definition.weighted ? 25 : 0),
        ),
      });
    }
    setExercises(nextExercises);
    setTimerRunning(true);
  }, [data]);

  useEffect(() => {
    if (!missionRequested || !data || missionLoadedRef.current) return;
    missionLoadedRef.current = true;
    loadMission();
  }, [data, loadMission, missionRequested]);

  const filteredExercises = useMemo(() => {
    if (filter === 'all') return ROOM_GYM_EXERCISES;
    return ROOM_GYM_EXERCISES.filter((exercise) => exercise.equipment === filter);
  }, [filter]);

  const sessionVolume = useMemo(() => {
    return Math.round(
      exercises.reduce((total, exercise) => {
        return (
          total +
          exercise.sets.reduce((setTotal, set) => {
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

  const hrReady = ble.connected && ble.zone != null && (ble.zone.zone === 1 || ble.zone.zone === 2);

  function updateSet(slug: string, setId: string, patch: Partial<SessionSetDraft>) {
    setExercises((current) =>
      current.map((exercise) =>
        exercise.slug === slug
          ? {
              ...exercise,
              sets: exercise.sets.map((set) => (set.id === setId ? { ...set, ...patch } : set)),
            }
          : exercise,
      ),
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

  function startRest(seconds: (typeof REST_PRESETS)[number]) {
    setRestPreset(seconds);
    setRestLeft(seconds);
    setRestRunning(true);
  }

  async function finishSession() {
    if (!data) return;
    setSaving(true);
    setSaveError(null);
    setCelebration(false);
    try {
      const sets = exercises.flatMap((exercise) =>
        exercise.sets.flatMap((set, index) => {
          const reps = Number(set.reps);
          const weight = Number(set.weightLb);
          const rpe = set.rpe.trim() === '' ? null : Number(set.rpe);
          if (!Number.isInteger(reps) || reps < 1) return [];
          if (!Number.isFinite(weight) || weight < 0) return [];
          if (rpe != null && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10)) return [];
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
            },
          ];
        }),
      );

      if (sets.length === 0) {
        throw new Error('Log at least one valid set before saving.');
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
          duration_min: Math.max(1, Math.round(elapsedSec / 60) || 1),
          recovery_at_start: data.todayMetrics?.recovery_score ?? null,
          avg_live_hr: avgLiveHr,
          max_live_hr: maxLiveHr,
          sets,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || 'Unable to save session');
      }
      await refresh();
      setExercises([]);
      setElapsedSec(0);
      setTimerRunning(false);
      setRestLeft(0);
      setRestRunning(false);
      hrSamplesRef.current = [];
      bleUsedRef.current = false;
      setCelebration(true);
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
              <header>
                <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-emerald-300/80">
                  Vitalis // Room Gym
                </p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  Workout Engine
                </h1>
              </header>

              <section className="grid gap-3 sm:grid-cols-3" aria-label="Training stats">
                <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Active Streak</p>
                  <p className="mt-2 font-mono text-3xl text-emerald-300">{data.stats.workoutStreakDays}d</p>
                </article>
                <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">7-Day Volume</p>
                  <p className="mt-2 font-mono text-3xl text-cyan-200">
                    {data.stats.weeklyVolumeLb.toLocaleString()} lb
                  </p>
                </article>
                <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Total Sessions</p>
                  <p className="mt-2 font-mono text-3xl text-white">{data.stats.totalSessions}</p>
                </article>
              </section>

              <aside className="rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-emerald-200/80">
                      WHOOP-Adaptive Mission
                    </p>
                    <h2 className="mt-1 text-lg font-semibold text-white">{data.adaptiveMission.headline}</h2>
                    <p className="mt-1 text-sm text-slate-300">{data.adaptiveMission.subtitle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={loadMission}
                    className="h-11 shrink-0 rounded-full bg-emerald-400 px-5 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(52,211,153,0.3)] hover:bg-emerald-300"
                  >
                    Load Mission Into Session
                  </button>
                </div>
              </aside>

              {celebration ? (
                <p
                  className="rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm font-medium text-emerald-100"
                  role="status"
                >
                  Hologram Muscle Heatmap Updated!
                </p>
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
                      return (
                        <li
                          key={exercise.slug}
                          className="rounded-xl border border-white/10 bg-black/20 p-3"
                        >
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
                </section>

                <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="Active session builder">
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
                      Volume <span className="text-cyan-200">{sessionVolume.toLocaleString()} lb</span>
                    </p>
                  </div>

                  <div className="mt-4 grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                      <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Session timer</p>
                      <p className="mt-1 font-mono text-3xl tabular-nums text-white" aria-live="polite">
                        {formatClock(elapsedSec)}
                      </p>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => setTimerRunning(true)}
                          className="h-10 flex-1 rounded-lg bg-white/10 text-sm hover:bg-white/15"
                        >
                          Start
                        </button>
                        <button
                          type="button"
                          onClick={() => setTimerRunning(false)}
                          className="h-10 flex-1 rounded-lg bg-white/10 text-sm hover:bg-white/15"
                        >
                          Pause
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTimerRunning(false);
                            setElapsedSec(0);
                          }}
                          className="h-10 flex-1 rounded-lg bg-white/10 text-sm hover:bg-white/15"
                        >
                          Reset
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                      <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Live rest timer</p>
                      <p className="mt-1 font-mono text-3xl tabular-nums text-white" aria-live="polite">
                        {formatClock(restLeft)}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {REST_PRESETS.map((seconds) => (
                          <button
                            key={seconds}
                            type="button"
                            onClick={() => startRest(seconds)}
                            className={`h-10 rounded-lg px-3 text-sm ${
                              restPreset === seconds && restRunning
                                ? 'bg-cyan-300 text-slate-950'
                                : 'bg-white/10 hover:bg-white/15'
                            }`}
                          >
                            {seconds}s
                          </button>
                        ))}
                      </div>
                      {ble.connected ? (
                        <p className="mt-2 text-xs text-slate-400">
                          Live HR {ble.liveBpm ?? '—'} bpm
                          {ble.zone ? ` · ${ble.zone.label}` : ''}
                        </p>
                      ) : (
                        <p className="mt-2 text-xs text-slate-500">
                          Connect BLE heart rate to unlock recovery-ready rest cues.
                        </p>
                      )}
                      {hrReady ? (
                        <p className="mt-2 text-sm font-semibold tracking-wide text-emerald-300" role="status">
                          READY FOR NEXT SET
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    {exercises.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-slate-500">
                        Add exercises from the arsenal or load today’s adaptive mission.
                      </p>
                    ) : (
                      exercises.map((exercise) => (
                        <article key={exercise.slug} className="rounded-xl border border-white/10 bg-black/20 p-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="font-medium text-white">{exercise.name}</h3>
                              <p className="mt-1 text-xs text-slate-400">{exercise.cue}</p>
                            </div>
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
                          <div className="mt-3 space-y-2">
                            {exercise.sets.map((set, index) => (
                              <div key={set.id} className="grid grid-cols-[auto_1fr_1fr_1fr_auto] items-end gap-2">
                                <p className="pb-2 font-mono text-xs text-slate-500">S{index + 1}</p>
                                <div>
                                  <label htmlFor={`${set.id}-weight`} className="mb-1 block text-[11px] text-slate-500">
                                    Weight (lb)
                                  </label>
                                  <input
                                    id={`${set.id}-weight`}
                                    inputMode="decimal"
                                    value={set.weightLb}
                                    onChange={(event) =>
                                      updateSet(exercise.slug, set.id, { weightLb: event.target.value })
                                    }
                                    className="h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-2 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
                                  />
                                </div>
                                <div>
                                  <label htmlFor={`${set.id}-reps`} className="mb-1 block text-[11px] text-slate-500">
                                    Reps
                                  </label>
                                  <input
                                    id={`${set.id}-reps`}
                                    inputMode="numeric"
                                    value={set.reps}
                                    onChange={(event) =>
                                      updateSet(exercise.slug, set.id, { reps: event.target.value })
                                    }
                                    className="h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-2 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
                                  />
                                </div>
                                <div>
                                  <label htmlFor={`${set.id}-rpe`} className="mb-1 block text-[11px] text-slate-500">
                                    RPE
                                  </label>
                                  <input
                                    id={`${set.id}-rpe`}
                                    inputMode="decimal"
                                    value={set.rpe}
                                    onChange={(event) =>
                                      updateSet(exercise.slug, set.id, { rpe: event.target.value })
                                    }
                                    className="h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-2 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeSet(exercise.slug, set.id)}
                                  className="mb-0.5 h-11 rounded-lg px-2 text-xs text-slate-400 hover:text-rose-300"
                                  aria-label={`Remove set ${index + 1} of ${exercise.name}`}
                                >
                                  ✕
                                </button>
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
                      ))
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
                {set.exercise_name} · set {set.set_number}
              </span>
              <span className="font-mono text-xs text-slate-400">
                {set.weight_lb} lb × {set.reps}
                {set.rpe != null ? ` · RPE ${set.rpe}` : ''}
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
