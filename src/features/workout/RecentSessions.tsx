'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';
import { VolumeSparkline } from '@/components/workout/VolumeSparkline';
import { formatDateRelative } from '@/lib/format';
import type {
  ExerciseUnit,
  LoadType,
  MuscleGroup,
  OSPayload,
  PersonalInsights,
  WhoopWorkout,
} from '@/types/os';
import {
  FOCUS_CLASS,
  createId,
  describeSet,
  errorMessage,
  findTrajectory,
  formatEst1rmCaption,
  formatWeight,
  groupSets,
  inputClass,
  isImeSafeEnter,
  labelClass,
  muscleLabel,
  plural,
  quietButtonClass,
  requestJson,
  safeMuscle,
  safeUnit,
  sanitizeReps,
  sanitizeWeight,
  sessionVolume,
  setInputClass,
  storedLoadType,
  textButtonClass,
  toNumber,
  warmupBadgeClass,
  type EditSetDraft,
  type SessionWithSets,
} from '@/features/workout/draftEngine';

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

export function RecentSessions({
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
                                <span className="inline-flex items-center gap-2 font-mono text-[12px] font-normal tabular-nums text-on-surface-muted">
                                  <span>{formatEst1rmCaption(trajectory)}</span>
                                  <VolumeSparkline
                                    values={trajectory.points.map((pt) => pt.est1rm)}
                                    width={68}
                                    height={18}
                                  />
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

