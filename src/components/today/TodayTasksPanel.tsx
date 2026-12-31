'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useOS } from '@/components/OSProvider';
import { formatDateShort } from '@/lib/format';
import type { Goal, Task } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const CHECK_CLASS = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-outline-subtle bg-surface-container-low text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`;

const SLOTS = [1, 2, 3] as const;
const INBOX_PREVIEW = 8;

type Slot = (typeof SLOTS)[number];

function sortInbox(a: Task, b: Task): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 items-center justify-center rounded-[4px] border ${
        checked ? 'border-on-surface bg-on-surface' : 'border-outline bg-transparent'
      }`}
    >
      {checked ? (
        <svg viewBox="0 0 12 12" className="h-3 w-3 text-surface" fill="none" aria-hidden="true">
          <path
            d="M2.5 6.2 4.8 8.5 9.5 3.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  );
}

export function TodayTasksPanel() {
  const {
    data,
    activeFocus,
    createTask,
    toggleTaskComplete,
    setTaskPriority,
    updateTask,
    deleteTask,
    rolloverOpenTasks,
    startFocus,
  } = useOS();

  const [slotDrafts, setSlotDrafts] = useState<Record<Slot, string>>({ 1: '', 2: '', 3: '' });
  const [inboxDraft, setInboxDraft] = useState('');
  const [showAllInbox, setShowAllInbox] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [undo, setUndo] = useState<{ id: string; title: string; done: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);

  const todayDate = data?.todayDate ?? '';

  const todayMits = useMemo(() => {
    if (!data) return [];
    return data.tasks
      .filter(
        (task) =>
          task.is_priority === true &&
          task.scheduled_date === todayDate &&
          task.status !== 'archived',
      )
      .sort((a, b) => (a.priority_slot ?? 9) - (b.priority_slot ?? 9));
  }, [data, todayDate]);

  const fromYesterday = useMemo(() => {
    if (!data) return [];
    return data.tasks.filter(
      (task) =>
        task.status === 'todo' && task.scheduled_date != null && task.scheduled_date < todayDate,
    );
  }, [data, todayDate]);

  const inboxTasks = useMemo(() => {
    if (!data) return [];
    return data.tasks
      .filter(
        (task) =>
          task.status === 'todo' &&
          !task.is_priority &&
          (task.scheduled_date == null || task.scheduled_date === todayDate),
      )
      .sort(sortInbox);
  }, [data, todayDate]);

  const doneToday = useMemo(() => {
    if (!data) return [];
    return data.tasks.filter(
      (task) =>
        task.status === 'done' &&
        task.completed_day_date === todayDate &&
        !(task.is_priority === true && task.scheduled_date === todayDate),
    );
  }, [data, todayDate]);

  const goalsById = useMemo(() => {
    const map = new Map<string, Goal>();
    for (const goal of data?.goals ?? []) map.set(goal.id, goal);
    return map;
  }, [data?.goals]);

  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(id);
  }, [undo]);

  if (!data) return null;

  function mitForSlot(slot: Slot): Task | null {
    const inSlot = todayMits.filter((task) => task.priority_slot === slot);
    const open = inSlot.find((task) => task.status === 'todo');
    if (open) return open;
    return (
      inSlot.find(
        (task) => task.status === 'done' && task.completed_day_date === todayDate,
      ) ?? null
    );
  }

  function freeSlot(): Slot | null {
    for (const slot of SLOTS) {
      const occupant = todayMits.find(
        (task) => task.priority_slot === slot && task.status === 'todo',
      );
      if (!occupant) return slot;
    }
    return null;
  }

  async function handleToggle(task: Task) {
    const nextDone = task.status !== 'done';
    setError(null);
    const result = await toggleTaskComplete(task.id, nextDone, todayDate);
    if (!result.ok) {
      setError(result.error || 'Could not update task.');
      return;
    }
    setUndo({ id: task.id, title: task.title, done: nextDone });
  }

  async function handleUndo() {
    if (!undo) return;
    const current = undo;
    setUndo(null);
    const result = await toggleTaskComplete(current.id, !current.done, todayDate);
    if (!result.ok) setError(result.error || 'Could not undo.');
  }

  async function createInSlot(slot: Slot) {
    const title = slotDrafts[slot].trim();
    if (!title) return;
    setError(null);
    const result = await createTask({
      title,
      scheduled_date: todayDate,
      is_priority: true,
      priority_slot: slot,
    });
    if (!result.ok) {
      setError(result.error || 'Could not add priority.');
      return;
    }
    setSlotDrafts((prev) => ({ ...prev, [slot]: '' }));
  }

  async function createInbox() {
    const title = inboxDraft.trim();
    if (!title) return;
    setError(null);
    const result = await createTask({
      title,
      scheduled_date: todayDate,
      is_priority: false,
    });
    if (!result.ok) {
      setError(result.error || 'Could not add task.');
      return;
    }
    setInboxDraft('');
  }

  function onSlotEnter(event: KeyboardEvent<HTMLInputElement>, slot: Slot) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void createInSlot(slot);
    }
  }

  function onInboxEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void createInbox();
    }
  }

  async function promote(task: Task) {
    const slot = freeSlot();
    if (!slot) return;
    setError(null);
    const result = await setTaskPriority(task.id, slot, todayDate);
    if (!result.ok) setError(result.error || 'Could not promote task.');
  }

  async function demote(task: Task) {
    setError(null);
    const result = await setTaskPriority(task.id, null, todayDate);
    if (!result.ok) setError(result.error || 'Could not move task to inbox.');
  }

  async function sendToInbox(task: Task) {
    setError(null);
    const result = await setTaskPriority(task.id, null, null);
    if (!result.ok) setError(result.error || 'Could not move task to inbox.');
  }

  async function dropTask(task: Task) {
    setError(null);
    const result = await updateTask(task.id, { status: 'archived' });
    if (!result.ok) setError(result.error || 'Could not drop task.');
  }

  async function handleDelete(task: Task) {
    setError(null);
    const result = await deleteTask(task.id);
    if (!result.ok) setError(result.error || 'Could not delete task.');
  }

  async function handleRollover() {
    setRolling(true);
    setError(null);
    const result = await rolloverOpenTasks(todayDate);
    setRolling(false);
    if (!result.ok) setError(result.error || 'Could not roll over tasks.');
  }

  function startMitFocus(task: Task) {
    if (task.status !== 'todo' || activeFocus) return;
    startFocus({
      subject: task.title,
      mode: 'countdown',
      plannedMin: 50,
      kind: 'deep_work',
      taskId: task.id,
    });
  }

  const visibleInbox = showAllInbox ? inboxTasks : inboxTasks.slice(0, INBOX_PREVIEW);
  const openSlot = freeSlot();

  return (
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-headline text-[20px] leading-6 text-on-surface">Today’s Three</h2>
        <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">
          {todayMits.filter((task) => task.status === 'done').length}/3
        </p>
      </div>

      {undo ? (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2"
        >
          <p className="min-w-0 truncate font-body text-[13px] text-on-surface-variant">
            {undo.done ? 'Completed' : 'Reopened'} · {undo.title}
          </p>
          <button type="button" className={QUIET_PILL_CLASS} onClick={() => void handleUndo()}>
            Undo
          </button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}

      <ol className="mt-4 flex flex-col gap-2">
        {SLOTS.map((slot) => {
          const task = mitForSlot(slot);
          const goal = task?.goal_id ? goalsById.get(task.goal_id) : undefined;
          const done = task?.status === 'done';
          return (
            <li
              key={slot}
              className="rounded-xl border border-outline-subtle bg-surface-container-low px-2 py-1.5"
            >
              {task ? (
                <div className="flex items-start gap-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    aria-label={done ? `Mark ${task.title} incomplete` : `Complete ${task.title}`}
                    className={CHECK_CLASS}
                    onClick={() => void handleToggle(task)}
                  >
                    <CheckMark checked={Boolean(done)} />
                  </button>
                  <div className="min-w-0 flex-1 py-2">
                    <p
                      className={`font-body text-[15px] ${
                        done ? 'text-on-surface-muted line-through' : 'text-on-surface'
                      }`}
                    >
                      <span className="mr-2 font-mono text-[12px] tabular-nums text-on-surface-muted">
                        {slot}
                      </span>
                      {task.title}
                    </p>
                    {goal ? (
                      <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">{goal.title}</p>
                    ) : null}
                  </div>
                  {!done ? (
                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        disabled={Boolean(activeFocus)}
                        onClick={() => startMitFocus(task)}
                      >
                        Focus
                      </button>
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void demote(task)}
                      >
                        Inbox
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="inline-flex min-h-11 min-w-11 items-center justify-center font-mono text-[13px] tabular-nums text-on-surface-muted">
                    {slot}
                  </span>
                  <input
                    value={slotDrafts[slot]}
                    onChange={(event) =>
                      setSlotDrafts((prev) => ({ ...prev, [slot]: event.target.value }))
                    }
                    onKeyDown={(event) => onSlotEnter(event, slot)}
                    placeholder={`Add priority ${slot}…`}
                    aria-label={`Add priority ${slot}`}
                    maxLength={200}
                    className={INPUT_CLASS}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {fromYesterday.length > 0 ? (
        <div className="mt-5 rounded-xl border border-outline-subtle bg-surface-container-low p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-body text-[14px] font-semibold text-on-surface">
              From earlier ({fromYesterday.length})
            </h3>
            <button
              type="button"
              className={QUIET_PILL_CLASS}
              disabled={rolling}
              onClick={() => void handleRollover()}
            >
              {rolling ? 'Rolling over…' : 'Roll over to today'}
            </button>
          </div>
          <ul className="mt-2 flex flex-col">
            {fromYesterday.map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-center gap-1 border-t border-outline-subtle py-1 first:border-t-0"
              >
                <div className="min-w-0 flex-1 py-2">
                  <p className="truncate font-body text-[14px] text-on-surface">{task.title}</p>
                  <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {task.scheduled_date ? formatDateShort(task.scheduled_date) : ''}
                  </p>
                </div>
                {openSlot ? (
                  <button
                    type="button"
                    className={QUIET_PILL_CLASS}
                    onClick={() => void promote(task)}
                  >
                    Top 3
                  </button>
                ) : null}
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void sendToInbox(task)}
                >
                  Inbox
                </button>
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void dropTask(task)}
                >
                  Drop
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-5">
        <h3 className="font-body text-[14px] font-semibold text-on-surface">Inbox</h3>
        <div className="mt-2 flex gap-2">
          <input
            value={inboxDraft}
            onChange={(event) => setInboxDraft(event.target.value)}
            onKeyDown={onInboxEnter}
            placeholder="Add a task to inbox…"
            aria-label="Add a task to inbox"
            maxLength={200}
            className={INPUT_CLASS}
          />
          <button
            type="button"
            className={PRIMARY_PILL_CLASS}
            disabled={!inboxDraft.trim()}
            onClick={() => void createInbox()}
          >
            Add
          </button>
        </div>

        {inboxTasks.length === 0 ? (
          <p className="mt-3 font-body text-[13px] text-on-surface-muted">Inbox is clear.</p>
        ) : (
          <ul className="mt-2 flex flex-col">
            {visibleInbox.map((task) => (
              <li key={task.id} className="flex items-center gap-1">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={false}
                  aria-label={`Complete ${task.title}`}
                  className={CHECK_CLASS}
                  onClick={() => void handleToggle(task)}
                >
                  <CheckMark checked={false} />
                </button>
                <p className="min-w-0 flex-1 truncate font-body text-[14px] text-on-surface">
                  {task.title}
                </p>
                {openSlot ? (
                  <button
                    type="button"
                    className={QUIET_PILL_CLASS}
                    onClick={() => void promote(task)}
                  >
                    Top 3
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={`Delete ${task.title}`}
                  className={QUIET_PILL_CLASS}
                  onClick={() => void handleDelete(task)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        {inboxTasks.length > INBOX_PREVIEW ? (
          <button
            type="button"
            className={`mt-1 inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            onClick={() => setShowAllInbox((open) => !open)}
          >
            {showAllInbox ? 'Show less' : `Show all (${inboxTasks.length})`}
          </button>
        ) : null}

        {doneToday.length > 0 ? (
          <div className="mt-4">
            <button
              type="button"
              className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
              aria-expanded={doneOpen}
              onClick={() => setDoneOpen((open) => !open)}
            >
              Completed today ({doneToday.length})
            </button>
            {doneOpen ? (
              <ul className="mt-1 flex flex-col">
                {doneToday.map((task) => (
                  <li key={task.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={true}
                      aria-label={`Mark ${task.title} incomplete`}
                      className={CHECK_CLASS}
                      onClick={() => void handleToggle(task)}
                    >
                      <CheckMark checked />
                    </button>
                    <p className="min-w-0 flex-1 truncate font-body text-[14px] text-on-surface-muted line-through">
                      {task.title}
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
