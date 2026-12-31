'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { computeElapsedMs, formatFocusClock, useLiveNowMs } from '@/components/AmbientTabController';
import { useOS } from '@/components/OSProvider';
import { formatDateShort, formatMinutes, getTimeOfDayNow } from '@/lib/format';
import type { Task, TimeOfDay } from '@/types/os';

const CARD_CLASS = 'rounded-2xl bg-surface/85 border border-outline-subtle p-5 sm:p-6 flex flex-col gap-3.5';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const MONO_CLASS = 'font-mono text-[12px] text-on-surface-muted tabular-nums';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const OPEN_LINK_CLASS = `-my-2 inline-flex min-h-11 items-center rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`;
const PILL_CLASS = `inline-flex min-h-11 max-w-full items-center truncate rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-body text-[12px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const CHIP_CLASS =
  'inline-flex items-center rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums';
const QUIET_ACTION_CLASS = `inline-flex min-h-11 items-center rounded-full px-2 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`;
const RATING_BTN_CLASS = `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS}`;
const SAVE_BTN_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline bg-surface-container-low px-3 font-body text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`;

const TIME_OF_DAY_LABEL: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const PRIORITY_SLOTS = [1, 2, 3] as const;
const FOCUS_RATINGS = [1, 2, 3, 4, 5] as const;

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return;
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  e.currentTarget.form?.requestSubmit();
}

function isTodayMit(task: Task, todayDate: string): boolean {
  return (
    task.is_priority === true &&
    task.scheduled_date === todayDate &&
    task.status !== 'archived'
  );
}

function occupiesMitSlot(task: Task): boolean {
  return task.status === 'todo' || task.status === 'done';
}

export function TodayGlanceCard() {
  const {
    data,
    activeFocus,
    createTask,
    toggleTaskComplete,
    toggleHabit,
    startFocus,
    completeFocus,
    discardFocus,
  } = useOS();
  const mitInputId = useId();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [undo, setUndo] = useState<{ taskId: string; title: string } | null>(null);
  const [focusShort, setFocusShort] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [focusRating, setFocusRating] = useState<number | null>(null);
  const [protocolOpen, setProtocolOpen] = useState(false);
  const activeFocusId = activeFocus?.id ?? null;
  const [trackedFocusId, setTrackedFocusId] = useState(activeFocusId);
  if (activeFocusId !== trackedFocusId) {
    setTrackedFocusId(activeFocusId);
    setFinishOpen(false);
    setFocusRating(null);
    setFocusShort(false);
  }
  const liveFocus = Boolean(activeFocus && !activeFocus.pausedAt);
  const nowMs = useLiveNowMs(liveFocus && activeFocus != null);

  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(id);
  }, [undo]);

  const todayDate = data?.todayDate ?? '';
  const timezone = data?.timezone;

  const mits = useMemo(() => {
    if (!data) return [];
    return data.tasks
      .filter((task) => isTodayMit(task, data.todayDate))
      .sort((a, b) => (a.priority_slot ?? 99) - (b.priority_slot ?? 99));
  }, [data]);

  const openMits = useMemo(() => mits.filter((task) => task.status === 'todo'), [mits]);

  const nextFreeSlot = useMemo(() => {
    const used = new Set(
      mits
        .filter(occupiesMitSlot)
        .map((task) => task.priority_slot)
        .filter((slot): slot is 1 | 2 | 3 => slot === 1 || slot === 2 || slot === 3),
    );
    return PRIORITY_SLOTS.find((slot) => !used.has(slot)) ?? null;
  }, [mits]);

  const fromYesterdayCount = useMemo(() => {
    if (!data) return 0;
    return data.tasks.filter(
      (task) =>
        task.status === 'todo' &&
        task.scheduled_date != null &&
        task.scheduled_date < data.todayDate,
    ).length;
  }, [data]);

  const activeHabits = useMemo(
    () => (data?.habits ?? []).filter((habit) => !habit.archived),
    [data?.habits],
  );

  const dailyHabits = useMemo(
    () => activeHabits.filter((habit) => habit.cadence === 'daily'),
    [activeHabits],
  );

  const completedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    if (!data) return ids;
    for (const log of data.habitLogs) {
      if (log.day_date === data.todayDate && log.completed) ids.add(log.habit_id);
    }
    return ids;
  }, [data]);

  const restHabitIds = useMemo(() => {
    const ids = new Set<string>();
    if (!data) return ids;
    for (const log of data.habitLogs) {
      if (log.day_date === data.todayDate && Boolean(log.exempt_reason)) ids.add(log.habit_id);
    }
    return ids;
  }, [data]);

  const skippedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    if (!data) return ids;
    for (const log of data.habitLogs) {
      if (
        log.day_date === data.todayDate &&
        log.completed === false &&
        !Boolean(log.exempt_reason)
      ) {
        ids.add(log.habit_id);
      }
    }
    return ids;
  }, [data]);

  const todayFocusMin = useMemo(() => {
    if (!data) return 0;
    return data.studySessions
      .filter((session) => session.day_date === data.todayDate)
      .reduce((acc, session) => acc + session.duration_min, 0);
  }, [data]);

  if (!data) return null;

  const firstOpenMit = openMits[0] ?? null;
  const weeklyOnly = dailyHabits.length === 0 && activeHabits.length > 0;
  const protocolHabits = weeklyOnly ? activeHabits : dailyHabits;
  const protocolDoneCount = protocolHabits.filter(
    (habit) => completedHabitIds.has(habit.id) || restHabitIds.has(habit.id),
  ).length;
  const protocolDone = protocolHabits.length > 0 && protocolDoneCount === protocolHabits.length;
  const protocolLabel = protocolDone
    ? 'Protocol complete'
    : `Protocol · ${protocolDoneCount}/${protocolHabits.length}`;
  const showMitInput = mits.length < 3 && nextFreeSlot != null;
  const timeOfDayLabel = TIME_OF_DAY_LABEL[getTimeOfDayNow(timezone)];
  const travelUntil = data.profile.travel_until;
  const travelActive = Boolean(travelUntil && travelUntil >= data.todayDate);

  function handleToggleMit(task: Task) {
    const nextDone = task.status !== 'done';
    setError(null);
    setFocusShort(false);
    if (nextDone) {
      setUndo({ taskId: task.id, title: task.title });
      setStatus(`Completed ${task.title}.`);
    } else {
      setUndo((current) => (current?.taskId === task.id ? null : current));
      setStatus(`Reopened ${task.title}.`);
    }
    void toggleTaskComplete(task.id, nextDone, todayDate).then((result) => {
      if (result.ok) return;
      setUndo((current) => (current?.taskId === task.id ? null : current));
      setStatus('');
      setError(result.error || 'Could not update this priority.');
    });
  }

  function handleUndo() {
    if (!undo) return;
    const { taskId, title } = undo;
    setUndo(null);
    setError(null);
    setFocusShort(false);
    setStatus(`Restored ${title}.`);
    void toggleTaskComplete(taskId, false, todayDate).then((result) => {
      if (result.ok) return;
      setStatus('');
      setError(result.error || 'Could not undo this priority.');
    });
  }

  function handleAddMit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || nextFreeSlot == null) return;

    setDraft('');
    setError(null);
    setFocusShort(false);
    setStatus(`Added ${title}.`);

    void createTask({
      title,
      scheduled_date: todayDate,
      is_priority: true,
      priority_slot: nextFreeSlot,
    }).then((result) => {
      if (result.ok) return;
      setDraft((current) => (current === '' ? title : current));
      setStatus('');
      setError(result.error || 'Could not add this priority.');
    });
  }

  function handleToggleHabit(habitId: string, name: string, nextCompleted: boolean) {
    setError(null);
    setFocusShort(false);
    setStatus(nextCompleted ? `Completed ${name}.` : `Reopened ${name}.`);
    void toggleHabit(habitId, todayDate, nextCompleted).then((result) => {
      if (result.ok) return;
      setStatus('');
      setError(result.error || 'Could not update this habit.');
    });
  }

  function handleSkipHabit(habitId: string, name: string) {
    setError(null);
    setFocusShort(false);
    setStatus(`Skipped ${name}.`);
    void toggleHabit(habitId, todayDate, false).then((result) => {
      if (result.ok) return;
      setStatus('');
      setError(result.error || 'Could not skip this habit.');
    });
  }

  function handleCompleteFocus(options?: { minDurationOverride?: number; focusRating?: number | null }) {
    setError(null);
    setFocusShort(false);
    void completeFocus({
      focusRating: options?.focusRating ?? focusRating,
      minDurationOverride: options?.minDurationOverride,
    }).then((result) => {
      if (result.ok) {
        setFinishOpen(false);
        setFocusRating(null);
        setStatus(options?.minDurationOverride === 1 ? 'Logged 1m.' : 'Focus logged.');
        return;
      }
      const elapsed = activeFocus ? computeElapsedMs(activeFocus, Date.now()) : 0;
      setFocusShort(elapsed < 30_000);
      setError(result.error || 'Could not log this focus session.');
    });
  }

  function handleDiscardFocus() {
    discardFocus();
    setFinishOpen(false);
    setFocusRating(null);
    setFocusShort(false);
    setError(null);
    setStatus('Focus discarded.');
  }

  function handleCancelFinish() {
    setFinishOpen(false);
    setFocusRating(null);
    setFocusShort(false);
    setError(null);
  }

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className={TITLE_CLASS}>Today&apos;s Top 3</h2>
          <span className={MONO_CLASS}>{timeOfDayLabel}</span>
        </div>
        <Link href="/today" className={OPEN_LINK_CLASS}>
          Open →
        </Link>
      </header>

      {travelActive && travelUntil ? (
        <p className={`${CHIP_CLASS} self-start`}>Travel mode until {formatDateShort(travelUntil)}</p>
      ) : null}

      <div className="flex flex-col gap-1">
        {mits.length > 0 ? (
          <ul className="flex flex-col">
            {mits.map((task) => {
              const done = task.status === 'done';
              return (
                <li key={task.id} className="flex min-h-11 items-center gap-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    aria-label={done ? `Mark ${task.title} incomplete` : `Complete ${task.title}`}
                    onClick={() => handleToggleMit(task)}
                    className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg ${FOCUS_CLASS}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                        done
                          ? 'border-on-surface bg-on-surface'
                          : 'border-outline-subtle bg-transparent'
                      }`}
                    >
                      {done ? (
                        <span className="block h-1.5 w-2.5 -translate-y-px rotate-[-45deg] border-b border-l border-surface" />
                      ) : null}
                    </span>
                  </button>
                  <span
                    className={`min-w-0 flex-1 truncate font-body text-[14px] ${
                      done ? 'text-on-surface-muted line-through' : 'text-on-surface'
                    }`}
                  >
                    {task.title}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {showMitInput ? (
          <form onSubmit={handleAddMit} className="pt-0.5">
            <label className="sr-only" htmlFor={mitInputId}>
              Add a priority for today
            </label>
            <input
              id={mitInputId}
              name="today-priority"
              type="text"
              autoComplete="off"
              maxLength={200}
              placeholder={openMits.length === 0 ? "Set today's #1 priority…" : 'Add priority…'}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                if (error) setError(null);
              }}
              onKeyDown={handleImeSafeEnter}
              className={INPUT_CLASS}
            />
          </form>
        ) : null}

        {fromYesterdayCount > 0 ? (
          <Link
            href="/today"
            className={`self-start font-mono text-[11px] text-on-surface-muted tabular-nums transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            {fromYesterdayCount} from earlier →
          </Link>
        ) : null}

        {undo ? (
          <div
            role="status"
            className="mt-1 flex items-center justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-1.5 font-body text-[13px] text-on-surface-variant"
          >
            <span className="min-w-0 truncate">
              Completed ·{' '}
              <button
                type="button"
                onClick={handleUndo}
                className={`min-h-8 font-medium text-on-surface underline underline-offset-2 ${FOCUS_CLASS}`}
              >
                Undo
              </button>
            </span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setUndo(null)}
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ) : null}
      </div>

      {protocolHabits.length > 0 ? (
        <div className="flex flex-col gap-1 border-t border-outline-subtle pt-2">
          <div className="flex min-h-11 items-center gap-1">
            <button
              type="button"
              aria-expanded={protocolOpen}
              onClick={() => setProtocolOpen((open) => !open)}
              className={`inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left ${FOCUS_CLASS}`}
            >
              <span className={`${MONO_CLASS} truncate`}>{protocolLabel}</span>
              <span
                aria-hidden="true"
                className={`shrink-0 font-body text-[12px] text-on-surface-muted transition-transform duration-100 ${
                  protocolOpen ? 'rotate-180' : ''
                }`}
              >
                ▾
              </span>
            </button>
            <Link href="/today" className={OPEN_LINK_CLASS}>
              Today
            </Link>
          </div>
          {protocolOpen ? (
            <ul className="flex flex-col">
              {protocolHabits.map((habit) => {
                const done = completedHabitIds.has(habit.id);
                const rest = restHabitIds.has(habit.id);
                const skipped = skippedHabitIds.has(habit.id);
                const canSkip = habit.cadence === 'daily' && !done && !skipped && !rest;
                return (
                  <li key={habit.id} className="flex min-h-11 items-center gap-1">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      aria-label={
                        done
                          ? `Mark ${habit.name} incomplete`
                          : rest
                            ? `Complete resting habit ${habit.name}`
                            : skipped
                              ? `Complete skipped habit ${habit.name}`
                              : `Complete ${habit.name}`
                      }
                      onClick={() => handleToggleHabit(habit.id, habit.name, !done)}
                      className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg ${FOCUS_CLASS}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                          done
                            ? 'border-on-surface bg-on-surface'
                            : 'border-outline-subtle bg-transparent'
                        }`}
                      >
                        {done ? (
                          <span className="block h-1.5 w-2.5 -translate-y-px rotate-[-45deg] border-b border-l border-surface" />
                        ) : null}
                      </span>
                    </button>
                    <span
                      className={`min-w-0 flex-1 truncate font-body text-[14px] ${
                        done || skipped || rest ? 'text-on-surface-muted' : 'text-on-surface'
                      } ${done ? 'line-through' : ''}`}
                    >
                      {habit.name}
                    </span>
                    {rest ? (
                      <span className="px-1 font-body text-[11px] text-on-surface-muted">Rest</span>
                    ) : skipped ? (
                      <span className="px-1 font-body text-[11px] text-on-surface-muted">Skipped</span>
                    ) : null}
                    {canSkip ? (
                      <button
                        type="button"
                        onClick={() => handleSkipHabit(habit.id, habit.name)}
                        className={QUIET_ACTION_CLASS}
                        aria-label={`Skip ${habit.name}`}
                      >
                        Skip
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-10 flex-col gap-2 border-t border-outline-subtle pt-3">
        {activeFocus != null ? (
          finishOpen ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-outline-subtle bg-surface-container-low px-2 py-1.5">
              <span className="px-1 font-body text-[12px] text-on-surface-variant">Focus</span>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Focus rating">
                {FOCUS_RATINGS.map((value) => {
                  const selected = focusRating === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`Rate focus ${value}`}
                      onClick={() => setFocusRating((current) => (current === value ? null : value))}
                      className={`${RATING_BTN_CLASS} ${
                        selected
                          ? 'border-outline bg-surface text-on-surface'
                          : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
                      }`}
                    >
                      {value}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => handleCompleteFocus({ focusRating })}
                className={SAVE_BTN_CLASS}
              >
                Save
              </button>
              <button type="button" onClick={handleCancelFinish} className={QUIET_ACTION_CLASS}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex min-h-10 items-center justify-between gap-3">
              <p className="flex min-w-0 items-baseline gap-2">
                <span className="font-mono text-[13px] text-on-surface tabular-nums">
                  {formatFocusClock(activeFocus, nowMs)}
                </span>
                <span className="min-w-0 truncate font-body text-[13px] text-on-surface-variant">
                  {activeFocus.subject}
                </span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setFinishOpen(true);
                  setError(null);
                  setFocusShort(false);
                }}
                className={QUIET_ACTION_CLASS}
              >
                End & log
              </button>
            </div>
          )
        ) : (
          <div className="flex min-h-10 items-center justify-between gap-3">
            <p className={MONO_CLASS}>
              {todayFocusMin > 0 ? `${formatMinutes(todayFocusMin)} focus today` : 'Focus idle'}
            </p>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setFocusShort(false);
                startFocus({
                  subject: firstOpenMit?.title || 'Deep work',
                  mode: 'countdown',
                  plannedMin: 25,
                  kind: 'deep_work',
                  taskId: firstOpenMit?.id ?? null,
                });
                setStatus('Focus started.');
              }}
              className={PILL_CLASS}
            >
              Start 25m
            </button>
          </div>
        )}
      </div>

      {error ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p role="alert" className="font-body text-[12px] text-on-surface-variant">
            {error}
          </p>
          {focusShort && activeFocus ? (
            <>
              <button type="button" onClick={handleDiscardFocus} className={QUIET_ACTION_CLASS}>
                Discard
              </button>
              <button
                type="button"
                onClick={() => handleCompleteFocus({ minDurationOverride: 1, focusRating })}
                className={QUIET_ACTION_CLASS}
              >
                Log 1m
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {status}
      </p>
    </article>
  );
}
