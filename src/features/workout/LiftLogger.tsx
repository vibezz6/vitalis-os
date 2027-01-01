'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Search, X } from 'lucide-react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { PlateCalculatorPopover } from '@/components/workout/PlateCalculatorPopover';
import {
  RestTimerBar,
  clampRestTarget,
  shouldStartRestOnSet,
} from '@/components/workout/RestTimerBar';
import {
  formatDateInTimeZone,
  formatDateShort,
  formatMinutes,
  getLoadTypeUnitLabel,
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
  CustomExerciseRow,
  EquipmentType,
  Exercise1RMTrajectory,
  ExerciseGhost,
  MuscleGroup,
  OSPayload,
  PersonalRecord,
  TemplateExerciseItem,
  WhoopWorkout,
  WorkoutTemplate,
} from '@/types/os';
import {
  DEFAULT_REST_TARGET_SEC,
  EQUIPMENT_OPTIONS,
  FOCUS_CLASS,
  MAX_SETS_PER_EXERCISE,
  MUSCLE_OPTIONS,
  SESSION_RPE_VALUES,
  allLastSetsHitTarget,
  blankSet,
  buildExercise,
  clampInt,
  definitionToTemplateItem,
  deriveFocus,
  effectiveLoadType,
  errorMessage,
  findTrajectory,
  firstNumber,
  formatEst1rmCaption,
  hasProgress,
  hintsFor,
  inputClass,
  isImeSafeEnter,
  isModEnter,
  isValidFilledReps,
  isWarmupSet,
  keepSelectionOnClick,
  labelClass,
  lastGhostWeightLb,
  muscleLabel,
  overloadSuggestion,
  parseTargetReps,
  plural,
  prLabel,
  primaryButtonClass,
  quietButtonClass,
  recoveryStartZone,
  representativeWeightLb,
  requestJson,
  resolveSet,
  restTargetFrom,
  safeEquipment,
  safeMuscle,
  sanitizeReps,
  sanitizeWeight,
  selectOnFocus,
  sessionVolume,
  setInputClass,
  setVolume,
  showsWeight,
  templateExercises,
  textButtonClass,
  toNumber,
  warmupBadgeClass,
  writeDraft,
  type DraftExercise,
  type DraftSet,
  type NewPr,
  type PendingAction,
  type RecoveryStartMode,
  type SessionSummary,
  type SessionWithSets,
  type SetPayload,
  type UtilityPanel,
  type WorkoutDraft,
} from '@/features/workout/draftEngine';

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

export function TrainingLog({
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

