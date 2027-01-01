'use client';

import dynamic from 'next/dynamic';
import { useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { computeStrainBudget } from '@/lib/analytics/physiology';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import {
  formatDateLong,
  getRecoveryBgClass,
  getRecoveryColorClass,
} from '@/lib/format';
import { mergeExerciseCatalog } from '@/lib/gym/catalog';
import type { OSPayload, WhoopWorkout, WorkoutTemplate } from '@/types/os';
import {
  DEFAULT_REST_TARGET_SEC,
  MAX_SETS_PER_EXERCISE,
  applyRecoveryPreview,
  blankSet,
  buildExercise,
  buildWorkoutPairings,
  createId,
  formatWeight,
  groupSets,
  hasProgress,
  quietButtonClass,
  readDraft,
  recoveryTemplateCue,
  safeEquipment,
  safeMuscle,
  safeUnit,
  storedLoadType,
  templateExercises,
  toNumber,
  writeDraft,
  type DraftExercise,
  type PendingAction,
  type RecoveryStartMode,
  type SessionSummary,
  type SessionWithSets,
  type WorkoutDraft,
} from '@/features/workout/draftEngine';
import { TrainingLog } from '@/features/workout/LiftLogger';
import { RecentSessions } from '@/features/workout/RecentSessions';
import { WhoopFeed } from '@/features/workout/WhoopFeed';

const MuscleBalanceStrip = dynamic(
  () => import('@/components/workout/MuscleBalanceStrip').then((mod) => mod.MuscleBalanceStrip),
  { ssr: false },
);

const WeeklyHrZonesPanel = dynamic(
  () => import('@/features/workout/WhoopFeed').then((mod) => mod.WeeklyHrZonesPanel),
  { ssr: false },
);

const BenchmarksPanel = dynamic(
  () => import('@/features/workout/BenchmarksPanel').then((mod) => mod.BenchmarksPanel),
  { ssr: false },
);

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
