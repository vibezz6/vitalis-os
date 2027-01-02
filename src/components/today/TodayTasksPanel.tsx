'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { GripVertical } from 'lucide-react';
import { useOSActions, useOSData, useOSFocus } from '@/components/OSProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  HEADLINE_MD_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  PRIMARY_PILL_CLASS,
  QUIET_PILL_CLASS,
} from '@/components/ui/tokens';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateShort } from '@/lib/format';
import { parseTaskNlpSync, preloadTaskDateParser } from '@/lib/tasks/nlp-parser';
import {
  bindPragmaticTaskRow,
  monitorPragmaticTaskDrops,
  reorderTasksByEdge,
  reorderTasksByKeyboard,
} from '@/lib/tasks/pragmatic-reorder';
import { filterLowBatteryTasks } from '@/lib/v3/whoop-pacing';
import type { Goal, Task } from '@/types/os';

const CHECK_CLASS = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-on-surface transition-colors duration-100 ${FOCUS_CLASS}`;
const META_CHIP_CLASS =
  'inline-flex max-w-full truncate rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted';

const SLOTS = [1, 2, 3] as const;
const INBOX_PREVIEW = 8;
const ESTIMATE_OPTIONS = [15, 30, 45, 60, 90] as const;

type Slot = (typeof SLOTS)[number];

type UndoState =
  | { kind: 'complete'; id: string; title: string; done: boolean }
  | { kind: 'archive'; id: string; title: string };

function isImeComposing(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function sortInbox(a: Task, b: Task): number {
  const aDated = a.due_date != null;
  const bDated = b.due_date != null;
  if (aDated !== bDated) return aDated ? -1 : 1;
  if (a.due_date && b.due_date && a.due_date !== b.due_date) {
    return a.due_date < b.due_date ? -1 : 1;
  }
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
}

function dueChipLabel(dueDate: string, todayDate: string): string {
  if (dueDate === todayDate) return 'Due today';
  if (dueDate < todayDate) return `Overdue · ${formatDateShort(dueDate)}`;
  return `Due ${formatDateShort(dueDate)}`;
}

function weekdayFromDayDate(dayDate: string): number {
  return new Date(`${dayDate}T12:00:00Z`).getUTCDay();
}

function nextMondayDayDate(todayDate: string): string {
  const wd = weekdayFromDayDate(todayDate); // 0=Sun..6=Sat
  const delta = wd === 0 ? 1 : 8 - wd;
  return shiftDayDate(todayDate, delta);
}

function parseEstimate(value: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return ESTIMATE_OPTIONS.includes(parsed as (typeof ESTIMATE_OPTIONS)[number]) ? parsed : null;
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

function HorizonChip({ title }: { title: string }) {
  return <span className={META_CHIP_CLASS}>{title}</span>;
}

function TaskMetaChips({
  task,
  todayDate,
  goalTitle,
  scheduledLabel,
}: {
  task: Task;
  todayDate: string;
  goalTitle?: string;
  scheduledLabel?: string;
}) {
  const weekly = task.recur_rule === 'weekly';
  if (!task.due_date && task.estimate_min == null && !goalTitle && !scheduledLabel && !weekly) {
    return null;
  }
  return (
    <div className="mt-0.5 flex flex-wrap gap-1">
      {scheduledLabel ? <span className={META_CHIP_CLASS}>{scheduledLabel}</span> : null}
      {task.due_date ? <span className={META_CHIP_CLASS}>{dueChipLabel(task.due_date, todayDate)}</span> : null}
      {task.estimate_min != null ? <span className={META_CHIP_CLASS}>{task.estimate_min}m</span> : null}
      {weekly ? <span className={META_CHIP_CLASS}>Weekly</span> : null}
      {goalTitle ? <HorizonChip title={goalTitle} /> : null}
    </div>
  );
}

function DraggableInboxRow({
  taskId,
  onKeyboardMove,
  children,
}: {
  taskId: string;
  onKeyboardMove: (id: string, dir: 'up' | 'down') => void;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [closestEdge, setClosestEdge] = useState<Edge | null>(null);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    return bindPragmaticTaskRow({
      element: el,
      taskId,
      onEdgeChange: setClosestEdge,
    });
  }, [taskId]);

  return (
    <li
      ref={rowRef}
      onKeyDown={(event) => {
        if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          onKeyboardMove(taskId, 'up');
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          onKeyboardMove(taskId, 'down');
        }
      }}
      className={`relative transition-colors hover:bg-surface-container-low ${
        closestEdge === 'top'
          ? 'border-t-2 border-t-on-surface'
          : closestEdge === 'bottom'
            ? 'border-b-2 border-b-on-surface'
            : ''
      }`}
    >
      {children}
    </li>
  );
}

export function TodayTasksPanel({ lowBatteryOnly = false }: { lowBatteryOnly?: boolean } = {}) {
  const { data } = useOSData();
  const { activeFocus, startFocus } = useOSFocus();
  const {
    appendQuickBullet,
    createTask,
    toggleTaskComplete,
    setTaskPriority,
    updateTask,
    reorderTasks,
    rolloverOpenTasks,
    refresh,
  } = useOSActions();

  const [slotDrafts, setSlotDrafts] = useState<Record<Slot, string>>({ 1: '', 2: '', 3: '' });
  const [inboxDraft, setInboxDraft] = useState('');
  const [inboxDismissedNlp, setInboxDismissedNlp] = useState<Set<string>>(() => new Set());
  const [chronoReady, setChronoReady] = useState(false);
  const [triageOpen, setTriageOpen] = useState(false);
  const [inboxGoalId, setInboxGoalId] = useState('');
  const [inboxDueDate, setInboxDueDate] = useState('');
  const [inboxEstimate, setInboxEstimate] = useState('');
  const [inboxDetailsOpen, setInboxDetailsOpen] = useState(false);
  const [showAllInbox, setShowAllInbox] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [loggedMitIds, setLoggedMitIds] = useState<Set<string>>(() => new Set());
  const [bootDoneMitIds, setBootDoneMitIds] = useState<Set<string> | null>(null);

  const todayDate = data?.todayDate ?? '';
  const parsedInbox = useMemo(() => {
    void chronoReady;
    if (!inboxDraft.trim()) return null;
    return parseTaskNlpSync(inboxDraft, {
      dismissedIds: inboxDismissedNlp,
      timeZone: data?.timezone,
    });
  }, [chronoReady, data?.timezone, inboxDismissedNlp, inboxDraft]);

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
    const base = data.tasks
      .filter(
        (task) =>
          task.status === 'todo' &&
          !task.is_priority &&
          (task.scheduled_date == null || task.scheduled_date === todayDate),
      )
      .sort(sortInbox);
    return lowBatteryOnly ? filterLowBatteryTasks(base) : base;
  }, [data, lowBatteryOnly, todayDate]);

  const commitInboxOrder = useCallback(
    (nextList: Task[]) => {
      const ids = nextList.map((item) => item.id);
      if (ids.length > 0) {
        void reorderTasks(ids);
      }
    },
    [reorderTasks],
  );

  useEffect(() => {
    if (inboxTasks.length < 2) return;
    return monitorPragmaticTaskDrops((sourceId, targetId, edge) => {
      const next = reorderTasksByEdge(inboxTasks, sourceId, targetId, edge);
      if (next.some((item, idx) => item.id !== inboxTasks[idx]?.id)) {
        commitInboxOrder(next);
      }
    });
  }, [commitInboxOrder, inboxTasks]);

  const handleInboxKeyboardMove = useCallback(
    (taskId: string, dir: 'up' | 'down') => {
      const next = reorderTasksByKeyboard(inboxTasks, taskId, dir);
      if (next) commitInboxOrder(next);
    },
    [commitInboxOrder, inboxTasks],
  );

  const doneToday = useMemo(() => {
    if (!data) return [];
    return data.tasks.filter(
      (task) =>
        task.status === 'done' &&
        task.completed_day_date === todayDate &&
        !(task.is_priority === true && task.scheduled_date === todayDate),
    );
  }, [data, todayDate]);

  const activeGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status === 'active'),
    [data?.goals],
  );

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

  const triageTask = triageOpen ? (fromYesterday[0] ?? null) : null;

  useEffect(() => {
    if (!triageTask || !todayDate) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const k = event.key.toLowerCase();
      if (k === "t") {
        event.preventDefault();
        void updateTask(triageTask.id, { scheduled_date: todayDate });
      } else if (k === "d") {
        event.preventDefault();
        void updateTask(triageTask.id, { scheduled_date: shiftDayDate(todayDate, 1) });
      } else if (k === "m") {
        event.preventDefault();
        void updateTask(triageTask.id, { scheduled_date: nextMondayDayDate(todayDate) });
      } else if (k === "s") {
        event.preventDefault();
        void setTaskPriority(triageTask.id, null, null);
      } else if (k === "x") {
        event.preventDefault();
        void updateTask(triageTask.id, { status: "archived" });
      } else if (event.key === "Escape") {
        event.preventDefault();
        setTriageOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setTaskPriority, todayDate, triageTask, updateTask]);

  if (data && bootDoneMitIds == null) {
    setBootDoneMitIds(
      new Set(todayMits.filter((task) => task.status === 'done').map((task) => task.id)),
    );
  }

  if (!data) return null;

  function slotOccupant(slot: Slot): Task | null {
    const inSlot = todayMits.filter(
      (task) =>
        task.priority_slot === slot && (task.status === 'todo' || task.status === 'done'),
    );
    const open = inSlot.find((task) => task.status === 'todo');
    if (open) return open;
    return inSlot.find((task) => task.status === 'done') ?? null;
  }

  function freeSlot(): Slot | null {
    for (const slot of SLOTS) {
      if (!slotOccupant(slot)) return slot;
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
    if (nextDone && task.recur_rule === 'weekly') {
      await refresh();
    }
    if (!nextDone) {
      setLoggedMitIds((prev) => {
        if (!prev.has(task.id)) return prev;
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }
    setUndo({ kind: 'complete', id: task.id, title: task.title, done: nextDone });
  }

  async function handleUndo() {
    if (!undo) return;
    const current = undo;
    setUndo(null);
    if (current.kind === 'archive') {
      const result = await updateTask(current.id, { status: 'todo' });
      if (!result.ok) setError(result.error || 'Could not undo.');
      return;
    }
    const result = await toggleTaskComplete(current.id, !current.done, todayDate);
    if (!result.ok) setError(result.error || 'Could not undo.');
  }

  async function createInSlot(slot: Slot) {
    if (slotOccupant(slot)) return;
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
    const raw = inboxDraft.trim();
    if (!raw) return;
    setError(null);
    const parsed = parseTaskNlpSync(raw, {
      dismissedIds: inboxDismissedNlp,
      timeZone: data?.timezone,
    });
    const mitSlot = parsed.prioritySlot && !slotOccupant(parsed.prioritySlot) ? parsed.prioritySlot : null;
    const result = await createTask({
      title: parsed.cleanTitle,
      scheduled_date: mitSlot ? todayDate : (parsed.scheduledDate ?? todayDate),
      is_priority: Boolean(mitSlot),
      priority_slot: mitSlot,
      goal_id: inboxGoalId || null,
      due_date: inboxDueDate || parsed.dueDate || null,
      estimate_min: parseEstimate(inboxEstimate) ?? parsed.estimateMin,
      category: parsed.project,
      tags: parsed.tags.length > 0 ? parsed.tags : undefined,
      recur_rule: parsed.recurRule,
      recur_weekday: parsed.recurWeekday,
    });
    if (!result.ok) {
      setError(result.error || 'Could not add task.');
      return;
    }
    setInboxDraft('');
    setInboxDismissedNlp(new Set());
    setInboxGoalId('');
    setInboxDueDate('');
    setInboxEstimate('');
  }

  function onSlotEnter(event: KeyboardEvent<HTMLInputElement>, slot: Slot) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void createInSlot(slot);
    }
  }

  function onInboxEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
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
    else setMenuId(null);
  }

  async function demote(task: Task) {
    setError(null);
    const result = await setTaskPriority(task.id, null, todayDate);
    if (!result.ok) setError(result.error || 'Could not move task to inbox.');
    else setMenuId(null);
  }

  async function sendToInbox(task: Task) {
    setError(null);
    const result = await setTaskPriority(task.id, null, null);
    if (!result.ok) setError(result.error || 'Could not move task to inbox.');
    else setMenuId(null);
  }

  async function dropTask(task: Task) {
    setError(null);
    const result = await updateTask(task.id, { status: 'archived' });
    if (!result.ok) setError(result.error || 'Could not drop task.');
    else setMenuId(null);
  }

  async function archiveTask(task: Task) {
    setError(null);
    const result = await updateTask(task.id, { status: 'archived' });
    if (!result.ok) {
      setError(result.error || 'Could not remove task.');
      return;
    }
    setMenuId(null);
    setUndo({ kind: 'archive', id: task.id, title: task.title });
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
      plannedMin: task.estimate_min ?? 50,
      kind: 'deep_work',
      taskId: task.id,
      goalId: task.goal_id ?? null,
      isLockIn: true,
    });
    setMenuId(null);
    document.getElementById('today-focus-bar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function saveTitle(task: Task) {
    const next = editTitle.trim();
    if (!next || next === task.title) {
      setEditingId(null);
      return;
    }
    setError(null);
    const result = await updateTask(task.id, { title: next });
    if (!result.ok) {
      setError(result.error || 'Could not rename task.');
      return;
    }
    setEditingId(null);
  }

  async function saveDueDate(task: Task, nextValue: string) {
    const due_date = nextValue || null;
    if ((task.due_date ?? null) === due_date) return;
    setError(null);
    const result = await updateTask(task.id, { due_date });
    if (!result.ok) setError(result.error || 'Could not update due date.');
  }

  function onEditKey(event: KeyboardEvent<HTMLInputElement>, task: Task) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void saveTitle(task);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditingId(null);
    }
  }

  async function linkGoal(task: Task, nextGoalId: string) {
    setError(null);
    const result = await updateTask(task.id, { goal_id: nextGoalId || null });
    if (!result.ok) setError(result.error || 'Could not link horizon.');
  }

  async function toggleWeekly(task: Task) {
    setError(null);
    const enable = task.recur_rule !== 'weekly';
    const scheduled = task.scheduled_date ?? todayDate;
    try {
      const res = await fetch('/api/tasks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update',
          id: task.id,
          recur_rule: enable ? 'weekly' : null,
          recur_weekday: enable ? weekdayFromDayDate(scheduled) : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not update weekly repeat.');
        return;
      }
      setMenuId(null);
      await refresh();
    } catch {
      setError('Could not update weekly repeat.');
    }
  }

  function beginEdit(task: Task) {
    if (task.status !== 'todo') return;
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditDueDate(task.due_date ?? '');
    setMenuId(null);
  }

  async function logMitToJournal(task: Task) {
    if (loggedMitIds.has(task.id)) return;
    setError(null);
    const result = await appendQuickBullet(todayDate, `Completed MIT: ${task.title}`);
    if (!result.ok) {
      setError(result.error || 'Could not log to journal.');
      return;
    }
    setLoggedMitIds((prev) => new Set(prev).add(task.id));
  }

  function HorizonSelect({ task }: { task: Task }) {
    if (activeGoals.length === 0 && !task.goal_id) return null;
    return (
      <select
        value={task.goal_id ?? ''}
        onChange={(event) => void linkGoal(task, event.target.value)}
        aria-label={`Horizon for ${task.title}`}
        className={`${INPUT_CLASS} max-w-[180px]`}
      >
        <option value="">No horizon</option>
        {activeGoals.map((goal) => (
          <option key={goal.id} value={goal.id}>
            {goal.title}
          </option>
        ))}
        {task.goal_id && !activeGoals.some((goal) => goal.id === task.goal_id) ? (
          <option value={task.goal_id}>{goalsById.get(task.goal_id)?.title ?? 'Linked horizon'}</option>
        ) : null}
      </select>
    );
  }

  function DueDateEditor({ task }: { task: Task }) {
    if (editingId !== task.id) return null;
    return (
      <input
        type="date"
        value={editDueDate}
        onChange={(event) => {
          const next = event.target.value;
          setEditDueDate(next);
          void saveDueDate(task, next);
        }}
        aria-label={`Due date for ${task.title}`}
        className={`${INPUT_CLASS} mt-1.5 max-w-[180px]`}
      />
    );
  }

  function RowMenuButton({ task }: { task: Task }) {
    const open = menuId === task.id;
    return (
      <button
        type="button"
        aria-expanded={open}
        aria-label={`More actions for ${task.title}`}
        className={`${QUIET_PILL_CLASS} min-w-11`}
        onClick={() => setMenuId(open ? null : task.id)}
      >
        ⋯
      </button>
    );
  }

  function RepeatWeeklyButton({ task }: { task: Task }) {
    const weekly = task.recur_rule === 'weekly';
    return (
      <button
        type="button"
        aria-pressed={weekly}
        className={QUIET_PILL_CLASS}
        onClick={() => void toggleWeekly(task)}
      >
        Repeat weekly
      </button>
    );
  }

  const visibleInbox = showAllInbox ? inboxTasks : inboxTasks.slice(0, INBOX_PREVIEW);
  const openSlot = freeSlot();

  return (
    <section className={CARD_CLASS}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className={`${HEADLINE_MD_CLASS} text-balance`}>Today’s Top 3</h2>
        <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">
          {todayMits.filter((task) => task.status === 'done').length}/3
        </p>
      </div>

      {undo ? (
        <div
          role="status"
          className={`${INSET_CLASS} mt-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2`}
        >
          <p className="min-w-0 truncate font-body text-[13px] text-on-surface-variant">
            {undo.kind === 'archive'
              ? `Removed · ${undo.title}`
              : `${undo.done ? 'Completed' : 'Reopened'} · ${undo.title}`}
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
          const task = slotOccupant(slot);
          const goal = task?.goal_id ? goalsById.get(task.goal_id) : undefined;
          const done = task?.status === 'done';
          const showJournalLog = Boolean(
            task && done && bootDoneMitIds != null && !bootDoneMitIds.has(task.id),
          );
          const journalLogged = Boolean(task && loggedMitIds.has(task.id));
          const menuOpen = Boolean(task && menuId === task.id);
          const isFocusedMit = Boolean(task && activeFocus?.taskId === task.id);
          return (
            <li
              key={slot}
              className={`grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-1 rounded-xl border px-2 py-1.5 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] ${
                isFocusedMit
                  ? 'border-recovery-green/45 bg-surface-container'
                  : slot === 1
                    ? 'border-outline bg-surface-container'
                    : 'border-outline-subtle bg-surface-container-low'
              }`}
            >
              {task ? (
                <>
                  <span className="inline-flex min-h-11 items-center justify-center font-mono text-[13px] tabular-nums text-on-surface-muted">
                    {String(slot).padStart(2, '0')}
                  </span>
                  <div className="flex min-w-0 items-start gap-1">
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
                      {editingId === task.id ? (
                        <input
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          onKeyDown={(event) => onEditKey(event, task)}
                          aria-label={`Rename ${task.title}`}
                          maxLength={200}
                          autoFocus
                          className={INPUT_CLASS}
                        />
                      ) : (
                        <p
                          className={`font-body text-[15px] leading-5 text-pretty ${
                            done ? 'text-on-surface-muted line-through' : 'text-on-surface'
                          }`}
                        >
                          {done ? (
                            task.title
                          ) : (
                            <button
                              type="button"
                              className={`inline-flex min-h-11 max-w-full items-center text-left ${FOCUS_CLASS}`}
                              onClick={() => beginEdit(task)}
                            >
                              {task.title}
                            </button>
                          )}
                        </p>
                      )}
                      <DueDateEditor task={task} />
                      <TaskMetaChips task={task} todayDate={todayDate} goalTitle={goal?.title} />
                    </div>
                  </div>
                  <div className="col-span-full flex flex-wrap items-center justify-end gap-1 sm:col-span-1">
                    {isFocusedMit ? (
                      <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-recovery-green/40 bg-recovery-green/10 px-2.5 font-mono text-[11px] text-recovery-green">
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-recovery-green" />
                        Locked in
                      </span>
                    ) : !done && !activeFocus ? (
                      <button
                        type="button"
                        aria-label={`Lock in on ${task.title}`}
                        onClick={() => startMitFocus(task)}
                        className={`inline-flex min-h-8 items-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[12px] font-medium text-on-surface-variant transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                      >
                        Lock in
                      </button>
                    ) : null}
                    {showJournalLog ? (
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        disabled={journalLogged}
                        onClick={() => void logMitToJournal(task)}
                      >
                        {journalLogged ? 'Logged ✓' : 'Log to journal'}
                      </button>
                    ) : null}
                    <RowMenuButton task={task} />
                  </div>
                  {menuOpen ? (
                    <div className={`${INSET_CLASS} col-span-full mt-1 flex flex-col gap-0.5 p-1`}>
                      {!done ? (
                        <>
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
                            onClick={() => beginEdit(task)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void demote(task)}
                          >
                            Move to inbox
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            disabled={journalLogged}
                            onClick={() => void logMitToJournal(task)}
                          >
                            {journalLogged ? 'Logged ✓' : 'Log to journal'}
                          </button>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void demote(task)}
                          >
                            Move to inbox
                          </button>
                        </>
                      )}
                      <RepeatWeeklyButton task={task} />
                      <HorizonSelect task={task} />
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void archiveTask(task)}
                      >
                        Archive
                      </button>
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="col-span-full flex items-center gap-2">
                  <span className="inline-flex min-h-11 w-10 items-center justify-center font-mono text-[13px] tabular-nums text-on-surface-muted">
                    {String(slot).padStart(2, '0')}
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
                    className={`${INPUT_CLASS} border-transparent bg-transparent`}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {fromYesterday.length > 0 ? (
        <div className={`${INSET_CLASS} mt-5 p-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-body text-[14px] font-semibold text-on-surface">
              From earlier ({fromYesterday.length})
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={triageOpen}
                className={QUIET_PILL_CLASS}
                onClick={() => setTriageOpen((open) => !open)}
              >
                {triageOpen ? 'Close triage' : 'Fast triage (T/D/S)'}
              </button>
              <button
                type="button"
                className={QUIET_PILL_CLASS}
                disabled={rolling}
                onClick={() => void handleRollover()}
              >
                {rolling ? 'Rolling over…' : 'Roll over all'}
              </button>
            </div>
          </div>
          {triageTask ? (
            <div className="mt-2.5 rounded-xl border border-outline bg-surface p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-on-surface-muted">
                  Triage 1 of {fromYesterday.length} · keys T / D / M / S / X
                </span>
                {triageTask.due_date ? (
                  <span className={META_CHIP_CLASS}>{dueChipLabel(triageTask.due_date, todayDate)}</span>
                ) : null}
              </div>
              <p className="mt-1.5 font-body text-[15px] text-on-surface">{triageTask.title}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className={PRIMARY_PILL_CLASS}
                  onClick={() => void updateTask(triageTask.id, { scheduled_date: todayDate })}
                >
                  [T] Today
                </button>
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void updateTask(triageTask.id, { scheduled_date: shiftDayDate(todayDate, 1) })}
                >
                  [D] Tomorrow
                </button>
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void updateTask(triageTask.id, { scheduled_date: nextMondayDayDate(todayDate) })}
                >
                  [M] Next Mon
                </button>
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void setTaskPriority(triageTask.id, null, null)}
                >
                  [S] Someday
                </button>
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void dropTask(triageTask)}
                >
                  [X] Drop
                </button>
              </div>
            </div>
          ) : null}
          <ul className="mt-2 flex flex-col divide-y divide-outline-subtle">
            {fromYesterday.map((task) => {
              const goal = task.goal_id ? goalsById.get(task.goal_id) : undefined;
              const menuOpen = menuId === task.id;
              return (
                <li key={task.id} className="py-1 hover:bg-surface-container-low">
                  <div className="flex items-start gap-1">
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
                    <div className="min-w-0 flex-1 py-2">
                      {editingId === task.id ? (
                        <input
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          onKeyDown={(event) => onEditKey(event, task)}
                          aria-label={`Rename ${task.title}`}
                          maxLength={200}
                          autoFocus
                          className={INPUT_CLASS}
                        />
                      ) : (
                        <button
                          type="button"
                          className={`inline-flex min-h-11 max-w-full items-center truncate text-left font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
                          onClick={() => beginEdit(task)}
                        >
                          {task.title}
                        </button>
                      )}
                      <DueDateEditor task={task} />
                      <TaskMetaChips
                        task={task}
                        todayDate={todayDate}
                        goalTitle={goal?.title}
                        scheduledLabel={task.scheduled_date ? formatDateShort(task.scheduled_date) : undefined}
                      />
                    </div>
                    <RowMenuButton task={task} />
                  </div>
                  {menuOpen ? (
                    <div className={`${INSET_CLASS} mt-1 flex flex-col gap-0.5 p-1`}>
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
                        onClick={() => beginEdit(task)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void sendToInbox(task)}
                      >
                        Move to inbox
                      </button>
                      <RepeatWeeklyButton task={task} />
                      <HorizonSelect task={task} />
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void dropTask(task)}
                      >
                        Drop
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-body text-[14px] font-semibold text-on-surface">Inbox</h3>
          <span className="font-mono text-[10px] text-on-surface-muted">
            {lowBatteryOnly ? 'Low-Battery · ≤20m / ^shallow' : 'Drag or ⌥↑/⌥↓ to reorder'}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            id="today-inbox-input"
            value={inboxDraft}
            onFocus={() => {
              if (!chronoReady) {
                void preloadTaskDateParser().then(() => setChronoReady(true));
              }
            }}
            onChange={(event) => setInboxDraft(event.target.value)}
            onKeyDown={onInboxEnter}
            placeholder="Add a task… #project ~30m ^deep tomorrow"
            aria-label="Add a task to inbox"
            maxLength={200}
            className={`${INPUT_CLASS} min-w-[180px] flex-1`}
          />
          <button
            type="button"
            className={PRIMARY_PILL_CLASS}
            disabled={!inboxDraft.trim()}
            onClick={() => void createInbox()}
          >
            Add
          </button>
          <button
            type="button"
            className={QUIET_PILL_CLASS}
            aria-expanded={inboxDetailsOpen}
            onClick={() => setInboxDetailsOpen((open) => !open)}
          >
            Details
          </button>
        </div>
        {parsedInbox && parsedInbox.tokens.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Parsed task tokens">
            {parsedInbox.tokens.map((tok) => (
              <button
                key={tok.id}
                type="button"
                title="Click to keep as literal text"
                onClick={() =>
                  setInboxDismissedNlp((prev) => {
                    const next = new Set(prev);
                    next.add(tok.id);
                    return next;
                  })
                }
                className={`inline-flex min-h-7 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <span>{tok.label}</span>
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        ) : null}
        {inboxDetailsOpen ? (
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {activeGoals.length > 0 ? (
              <select
                value={inboxGoalId}
                onChange={(event) => setInboxGoalId(event.target.value)}
                aria-label="Inbox horizon"
                className={`${INPUT_CLASS} sm:max-w-[180px]`}
              >
                <option value="">No horizon</option>
                {activeGoals.map((goal) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.title}
                  </option>
                ))}
              </select>
            ) : null}
            <input
              type="date"
              value={inboxDueDate}
              onChange={(event) => setInboxDueDate(event.target.value)}
              aria-label="Due date"
              className={`${INPUT_CLASS} sm:max-w-[160px]`}
            />
            <select
              value={inboxEstimate}
              onChange={(event) => setInboxEstimate(event.target.value)}
              aria-label="Estimate minutes"
              className={`${INPUT_CLASS} sm:max-w-[110px]`}
            >
              <option value="">Estimate</option>
              {ESTIMATE_OPTIONS.map((minutes) => (
                <option key={minutes} value={String(minutes)}>
                  {minutes}m
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {inboxTasks.length === 0 ? (
          <p className="mt-3 font-body text-[13px] text-on-surface-muted">Inbox is clear.</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-outline-subtle">
            {visibleInbox.map((task) => {
              const goal = task.goal_id ? goalsById.get(task.goal_id) : undefined;
              const menuOpen = menuId === task.id;
              return (
                <DraggableInboxRow
                  key={task.id}
                  taskId={task.id}
                  onKeyboardMove={handleInboxKeyboardMove}
                >
                  <div className="flex items-start gap-1">
                    <span
                      aria-hidden="true"
                      title="Drag to reorder (or press ⌥↑ / ⌥↓)"
                      className="inline-flex min-h-11 w-5 shrink-0 cursor-grab items-center justify-center text-on-surface-muted/60 hover:text-on-surface active:cursor-grabbing"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>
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
                    <div className="min-w-0 flex-1 py-2">
                      {editingId === task.id ? (
                        <input
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          onKeyDown={(event) => onEditKey(event, task)}
                          aria-label={`Rename ${task.title}`}
                          maxLength={200}
                          autoFocus
                          className={INPUT_CLASS}
                        />
                      ) : (
                        <button
                          type="button"
                          className={`inline-flex min-h-11 max-w-full items-center truncate text-left font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
                          onClick={() => beginEdit(task)}
                        >
                          {task.title}
                        </button>
                      )}
                      <DueDateEditor task={task} />
                      <TaskMetaChips task={task} todayDate={todayDate} goalTitle={goal?.title} />
                    </div>
                    <RowMenuButton task={task} />
                  </div>
                  {menuOpen ? (
                    <div className={`${INSET_CLASS} mt-1 flex flex-col gap-0.5 p-1`}>
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        disabled={Boolean(activeFocus)}
                        onClick={() => startMitFocus(task)}
                      >
                        Focus
                      </button>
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
                        onClick={() => beginEdit(task)}
                      >
                        Edit
                      </button>
                      <RepeatWeeklyButton task={task} />
                      <HorizonSelect task={task} />
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void archiveTask(task)}
                      >
                        Archive
                      </button>
                    </div>
                  ) : null}
                </DraggableInboxRow>
              );
            })}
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
                    <div className="min-w-0 flex-1 py-2">
                      <p className="truncate font-body text-[14px] text-on-surface-muted line-through">
                        {task.title}
                      </p>
                      <TaskMetaChips task={task} todayDate={todayDate} />
                    </div>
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
