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
import { useOS } from '@/components/OSProvider';
import { formatMinutes, getTimeOfDayNow } from '@/lib/format';
import type { ActiveFocusSession, Task, TimeOfDay } from '@/types/os';

const CARD_CLASS = 'rounded-2xl bg-surface/85 border border-outline-subtle p-6 flex flex-col gap-3.5';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const MONO_CLASS = 'font-mono text-[12px] text-on-surface-muted tabular-nums';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-10 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline ${FOCUS_CLASS}`;
const OPEN_LINK_CLASS = `-my-2 inline-flex min-h-10 items-center rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`;
const PILL_CLASS = `inline-flex min-h-8 max-w-full items-center truncate rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-body text-[12px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;

const TIME_OF_DAY_LABEL: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const PRIORITY_SLOTS = [1, 2, 3] as const;

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

function elapsedFocusMs(session: ActiveFocusSession, now = Date.now()): number {
  if (session.pausedAt) return Math.max(0, session.accumulatedMs);
  const started = Date.parse(session.startedAt);
  const extra = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  return Math.max(0, session.accumulatedMs + extra);
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function focusClockMs(session: ActiveFocusSession, now: number): number {
  const elapsed = elapsedFocusMs(session, now);
  if (
    (session.mode === 'countdown' || session.mode === 'pomodoro') &&
    session.plannedMin != null &&
    session.plannedMin > 0
  ) {
    return Math.max(0, session.plannedMin * 60_000 - elapsed);
  }
  return elapsed;
}

function isTodayMit(task: Task, todayDate: string): boolean {
  return (
    task.is_priority === true &&
    task.scheduled_date === todayDate &&
    task.status !== 'archived'
  );
}

export function TodayGlanceCard() {
  const { data, activeFocus, createTask, toggleTaskComplete, toggleHabit, startFocus, completeFocus } =
    useOS();
  const mitInputId = useId();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [undo, setUndo] = useState<{ taskId: string; title: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(id);
  }, [undo]);

  useEffect(() => {
    if (!activeFocus || activeFocus.pausedAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeFocus]);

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
      openMits
        .map((task) => task.priority_slot)
        .filter((slot): slot is 1 | 2 | 3 => slot === 1 || slot === 2 || slot === 3),
    );
    return PRIORITY_SLOTS.find((slot) => !used.has(slot)) ?? null;
  }, [openMits]);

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

  const completedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    if (!data) return ids;
    for (const log of data.habitLogs) {
      if (log.day_date === data.todayDate && log.completed) ids.add(log.habit_id);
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
  const doneHabitCount = activeHabits.filter((habit) => completedHabitIds.has(habit.id)).length;
  const uncheckedHabits = activeHabits
    .filter((habit) => !completedHabitIds.has(habit.id))
    .slice(0, 5);
  const protocolDone = activeHabits.length > 0 && doneHabitCount === activeHabits.length;
  const showMitInput = openMits.length < 3 && nextFreeSlot != null;
  const timeOfDayLabel = TIME_OF_DAY_LABEL[getTimeOfDayNow(timezone)];

  function handleToggleMit(task: Task) {
    const nextDone = task.status !== 'done';
    setError(null);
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

  function handleToggleHabit(habitId: string, name: string) {
    setError(null);
    setStatus(`Completed ${name}.`);
    void toggleHabit(habitId, todayDate, true).then((result) => {
      if (result.ok) return;
      setStatus('');
      setError(result.error || 'Could not update this habit.');
    });
  }

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className={TITLE_CLASS}>Today</h2>
          <span className={MONO_CLASS}>{timeOfDayLabel}</span>
        </div>
        <Link href="/today" className={OPEN_LINK_CLASS}>
          Open →
        </Link>
      </header>

      <div className="flex flex-col gap-1">
        {mits.length > 0 ? (
          <ul className="flex flex-col">
            {mits.map((task) => {
              const done = task.status === 'done';
              return (
                <li key={task.id} className="flex min-h-10 items-center gap-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    aria-label={done ? `Mark ${task.title} incomplete` : `Complete ${task.title}`}
                    onClick={() => handleToggleMit(task)}
                    className={`inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg ${FOCUS_CLASS}`}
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

      {activeHabits.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-outline-subtle pt-3">
          {protocolDone ? (
            <p className={MONO_CLASS}>
              Protocol {doneHabitCount}/{activeHabits.length} · Done
            </p>
          ) : (
            <>
              <p className={MONO_CLASS}>
                Protocol {doneHabitCount}/{activeHabits.length}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {uncheckedHabits.map((habit) => (
                  <button
                    key={habit.id}
                    type="button"
                    onClick={() => handleToggleHabit(habit.id, habit.name)}
                    className={PILL_CLASS}
                  >
                    + {habit.name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}

      <div className="flex min-h-10 items-center justify-between gap-3 border-t border-outline-subtle pt-3">
        {activeFocus != null ? (
          <>
            <p className="flex min-w-0 items-baseline gap-2">
              <span className="font-mono text-[13px] text-on-surface tabular-nums">
                {formatClock(focusClockMs(activeFocus, now))}
              </span>
              <span className="min-w-0 truncate font-body text-[13px] text-on-surface-variant">
                {activeFocus.subject}
              </span>
            </p>
            <button
              type="button"
              onClick={() => {
                setError(null);
                void completeFocus().then((result) => {
                  if (result.ok) {
                    setStatus('Focus logged.');
                    return;
                  }
                  setError(result.error || 'Could not log this focus session.');
                });
              }}
              className={`inline-flex min-h-8 shrink-0 items-center rounded-full px-2 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
            >
              End & log
            </button>
          </>
        ) : (
          <>
            <p className={MONO_CLASS}>
              {todayFocusMin > 0 ? `${formatMinutes(todayFocusMin)} focus today` : 'Focus idle'}
            </p>
            <button
              type="button"
              onClick={() => {
                setError(null);
                startFocus({
                  subject: firstOpenMit?.title || 'Deep work',
                  mode: 'countdown',
                  plannedMin: 25,
                  kind: 'deep_work',
                  taskId: firstOpenMit?.id ?? null,
                });
                setNow(Date.now());
                setStatus('Focus started.');
              }}
              className={PILL_CLASS}
            >
              Start 25m
            </button>
          </>
        )}
      </div>

      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {status}
      </p>
    </article>
  );
}
