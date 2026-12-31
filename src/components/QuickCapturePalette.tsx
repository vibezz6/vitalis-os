'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Plus, Undo2, X } from 'lucide-react';
import { computeElapsedMs, formatFocusClock, useLiveNowMs } from '@/components/AmbientTabController';
import { useOS } from '@/components/OSProvider';
import { formatBottlesLabel, formatDateShort, getClientTodayDate } from '@/lib/format';
import { searchOS, type OSSearchResult } from '@/lib/os/search';
import type { Goal, Task, VaultKind } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const PILL_CLASS = `inline-flex min-h-8 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[12px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const QUIET_ACTION_CLASS = `inline-flex min-h-11 items-center rounded-full px-2 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`;
const RATING_BTN_CLASS = `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS}`;
const SAVE_BTN_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline bg-surface-container-low px-3 font-body text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`;
const FOCUS_RATINGS = [1, 2, 3, 4, 5] as const;
const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/today', label: 'Today' },
  { href: '/workout', label: 'Workout' },
  { href: '/journal', label: 'Journal' },
  { href: '/charts', label: 'Charts' },
  { href: '/settings', label: 'Settings' },
  { href: '/today?view=vault', label: 'Vault' },
  { href: '/journal?view=review', label: 'Review' },
] as const;

const VAULT_KINDS: Array<{ id: VaultKind; label: string }> = [
  { id: 'article', label: 'Article' },
  { id: 'video', label: 'Video' },
  { id: 'book', label: 'Book' },
  { id: 'tool', label: 'Tool' },
  { id: 'reference', label: 'Reference' },
];

export type CaptureTab = 'search' | 'note' | 'task' | 'link';

type CaptureMode = CaptureTab;

type PaletteCommand = {
  id: string;
  label: string;
  run: () => void;
};

type PaletteRow =
  | { id: string; type: 'command'; command: PaletteCommand }
  | { id: string; type: 'result'; result: OSSearchResult };

function nextFreeMitSlot(tasks: Task[], todayDate: string): 1 | 2 | 3 | null {
  const used = new Set(
    tasks
      .filter(
        (task) =>
          task.status !== 'archived' && task.is_priority && task.scheduled_date === todayDate,
      )
      .map((task) => task.priority_slot),
  );
  for (const slot of [1, 2, 3] as const) {
    if (!used.has(slot)) return slot;
  }
  return null;
}

function parsePureHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed) || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return trimmed;
  } catch {
    return null;
  }
}

function hostnameTitle(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isImeComposing(event: KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function taskCaptureTitle(text: string): string | null {
  const lower = text.toLowerCase();
  if (lower.startsWith('[] ')) return text.slice(3);
  if (lower.startsWith('todo ')) return text.slice(5);
  return null;
}

function commandMatches(label: string, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = label.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function HorizonSelect({
  goals,
  value,
  onChange,
}: {
  goals: Goal[];
  value: string;
  onChange: (next: string) => void;
}) {
  if (goals.length === 0) return null;
  return (
    <label className="inline-flex min-h-8 items-center">
      <span className="sr-only">Horizon</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${PILL_CLASS} max-w-[12rem] appearance-none bg-surface pr-3`}
      >
        <option value="">Horizon</option>
        {goals.map((goal) => (
          <option key={goal.id} value={goal.id}>
            {goal.title}
          </option>
        ))}
      </select>
    </label>
  );
}

export function QuickCapturePalette({
  open,
  onOpenChange,
  initialTab = 'note',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: CaptureTab;
}) {
  const router = useRouter();
  const {
    data,
    activeFocus,
    appendQuickBullet,
    createTask,
    createVaultItem,
    logWater,
    undoWater,
    startFocus,
    pauseFocus,
    resumeFocus,
    completeFocus,
    discardFocus,
    syncWhoop,
  } = useOS();
  const titleId = useId();
  const noteInputId = useId();
  const searchInputId = useId();
  const linkTitleId = useId();
  const linkUrlId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const linkTitleRef = useRef<HTMLInputElement>(null);
  const selectedRowRef = useRef<HTMLButtonElement>(null);

  const [mode, setMode] = useState<CaptureMode>(initialTab);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [addAsTop3, setAddAsTop3] = useState(true);
  const [taskGoalId, setTaskGoalId] = useState('');
  const [taskSavedAs, setTaskSavedAs] = useState<'top3' | 'inbox' | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkTitleEdited, setLinkTitleEdited] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkKind, setLinkKind] = useState<VaultKind>('article');
  const [linkGoalId, setLinkGoalId] = useState('');
  const [linkSaved, setLinkSaved] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [waterError, setWaterError] = useState<string | null>(null);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [focusShort, setFocusShort] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [focusRating, setFocusRating] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const [commandError, setCommandError] = useState<string | null>(null);
  const pickerKey = open ? (activeFocus?.id ?? '') : '';
  const [trackedPickerKey, setTrackedPickerKey] = useState(pickerKey);
  if (pickerKey !== trackedPickerKey) {
    setTrackedPickerKey(pickerKey);
    setFinishOpen(false);
    setFocusRating(null);
    setFocusShort(false);
    if (!activeFocus) setFocusError(null);
  }

  const openKey = open ? `open:${initialTab}` : 'closed';
  const [trackedOpenKey, setTrackedOpenKey] = useState(openKey);
  if (openKey !== trackedOpenKey) {
    setTrackedOpenKey(openKey);
    if (open) {
      setMode(initialTab);
      setSearchQuery('');
      setSearchIndex(0);
      setCommandError(null);
    }
  }

  const todayDate = data ? getClientTodayDate(data.timezone) : null;
  const bottleSizeMl = data?.hydration.bottleSizeMl || 500;
  const halfBottleMl = Math.max(50, Math.round(bottleSizeMl / 2));
  const goalBottles = data?.hydration.goalBottles || 7;
  const todayMl = todayDate && data ? (data.hydration.byDay[todayDate] ?? 0) : 0;
  const todayLogs =
    todayDate && data ? data.hydration.logs.filter((log) => log.day_date === todayDate) : [];
  const freeMitSlot = todayDate && data ? nextFreeMitSlot(data.tasks, todayDate) : null;
  const showTop3Chip = mode === 'task' && freeMitSlot != null;
  const activeGoals = data?.goals.filter((goal) => goal.status === 'active') ?? [];
  const liveFocusClock = Boolean(open && activeFocus && !activeFocus.pausedAt);
  const nowMs = useLiveNowMs(liveFocusClock);
  const pendingTaskTitle = mode === 'note' ? taskCaptureTitle(note) : null;

  function closePalette() {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
      return;
    }
    resetCaptureUi();
    onOpenChange(false);
  }

  const commands = useMemo<PaletteCommand[]>(() => {
    const list: PaletteCommand[] = [];
    if (data && todayDate) {
      list.push({
        id: 'cmd-water',
        label: 'Log +1 water bottle',
        run: () => {
          setCommandError(null);
          void logWater(bottleSizeMl, todayDate).then((result) => {
            if (!result.ok) setCommandError(result.error || 'Could not log water.');
          });
        },
      });
    }
    if (!activeFocus) {
      list.push({
        id: 'cmd-focus',
        label: 'Start 25m focus block',
        run: () => {
          setCommandError(null);
          startFocus({ subject: 'Deep work', mode: 'pomodoro', plannedMin: 25, kind: 'deep_work' });
        },
      });
    }
    if (data?.whoop.connected) {
      list.push({
        id: 'cmd-whoop',
        label: 'Sync WHOOP now',
        run: () => {
          setCommandError(null);
          void syncWhoop('incremental').then((result) => {
            if (!result.ok && result.code !== 'sync_in_progress') {
              setCommandError(result.error || 'WHOOP sync could not complete.');
            }
          });
        },
      });
    }
    list.push(
      {
        id: 'cmd-vault',
        label: 'Open Vault',
        run: () => {
          router.push('/today?view=vault');
          closePalette();
        },
      },
      {
        id: 'cmd-review',
        label: 'Open Weekly Review',
        run: () => {
          router.push('/journal?view=review');
          closePalette();
        },
      },
      {
        id: 'cmd-settings',
        label: 'Open Settings',
        run: () => {
          router.push('/settings');
          closePalette();
        },
      },
    );
    return list;
    // closePalette is recreated each render; command actions only need current router/dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeFocus,
    bottleSizeMl,
    data,
    logWater,
    router,
    startFocus,
    syncWhoop,
    todayDate,
  ]);

  const searchRows = useMemo<PaletteRow[]>(() => {
    const query = searchQuery.trim();
    const visibleCommands = query
      ? commands.filter((command) => commandMatches(command.label, query))
      : commands.slice(0, 4);
    const rows: PaletteRow[] = visibleCommands.map((command) => ({
      id: command.id,
      type: 'command',
      command,
    }));
    if (data && query) {
      for (const result of searchOS(data, query)) {
        rows.push({ id: result.id, type: 'result', result });
      }
    }
    return rows;
  }, [commands, data, searchQuery]);

  const searchQueryKey = `${searchQuery}::${searchRows.length}`;
  const [trackedSearchKey, setTrackedSearchKey] = useState(searchQueryKey);
  if (searchQueryKey !== trackedSearchKey) {
    setTrackedSearchKey(searchQueryKey);
    setSearchIndex(0);
  }

  function resetCaptureUi() {
    setMode(initialTab);
    setAddAsTop3(true);
    setTaskGoalId('');
    setTaskSavedAs(null);
    setTaskError(null);
    setLinkTitle('');
    setLinkTitleEdited(false);
    setLinkUrl('');
    setLinkKind('article');
    setLinkGoalId('');
    setLinkSaved(false);
    setLinkError(null);
    setFocusError(null);
    setFocusShort(false);
    setFinishOpen(false);
    setFocusRating(null);
    setSearchQuery('');
    setSearchIndex(0);
    setCommandError(null);
  }

  function close() {
    closePalette();
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      const frame = window.requestAnimationFrame(() => {
        if (mode === 'link') linkTitleRef.current?.focus();
        else if (mode === 'search') searchInputRef.current?.focus();
        else noteInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (dialog.open) dialog.close();
  }, [open, mode]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let downX = 0;
      let downY = 0;
      let pressed = false;

      const isOutside = (x: number, y: number) => {
        const rect = dialog.getBoundingClientRect();
        return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
      };

      const onPointerDown = (event: PointerEvent) => {
        pressed = true;
        downX = event.clientX;
        downY = event.clientY;
      };

      const onPointerUp = (event: PointerEvent) => {
        if (!pressed) return;
        pressed = false;
        if (!dialog.open) return;
        if (isOutside(downX, downY) && isOutside(event.clientX, event.clientY)) {
          dialog.close();
        }
      };

      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      return () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }
  }, []);

  useEffect(() => {
    selectedRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [searchIndex, mode]);

  function captureUrl(url: string) {
    setMode('link');
    setLinkUrl(url);
    setLinkTitle((current) => (linkTitleEdited && current.trim() ? current : hostnameTitle(url)));
    setNote('');
    setNoteError(null);
    setNoteSaved(false);
    setTaskError(null);
    setTaskSavedAs(null);
    setLinkError(null);
    setLinkSaved(false);
    window.requestAnimationFrame(() => linkTitleRef.current?.focus());
  }

  function handleCapturePaste(event: ClipboardEvent<HTMLInputElement>) {
    if (mode === 'link') return;
    const pasted = event.clipboardData.getData('text');
    const url = parsePureHttpUrl(pasted);
    if (!url) return;
    event.preventDefault();
    captureUrl(url);
  }

  function saveNote() {
    if (!data || !todayDate) return;
    const text = note.trim();
    if (!text) return;

    setNote('');
    setNoteError(null);
    setNoteSaved(true);

    void appendQuickBullet(todayDate, text).then((result) => {
      if (result.ok) return;
      setNote((current) => (current === '' ? text : current));
      setNoteSaved(false);
      setNoteError(result.error || 'Could not save this note. Try again.');
    });
  }

  function saveTask() {
    if (!data || !todayDate) return;
    const text = note.trim();
    if (!text) return;

    const slot = showTop3Chip && addAsTop3 ? freeMitSlot : null;
    const asTop3 = Boolean(slot);
    const goalId = taskGoalId || null;

    setNote('');
    setTaskError(null);
    setTaskSavedAs(asTop3 ? 'top3' : 'inbox');

    void createTask({
      title: text,
      scheduled_date: asTop3 ? todayDate : null,
      is_priority: asTop3,
      priority_slot: asTop3 ? slot : null,
      goal_id: goalId,
    }).then((result) => {
      if (result.ok) return;
      setNote((current) => (current === '' ? text : current));
      setTaskSavedAs(null);
      setTaskError(result.error || 'Could not save this task. Try again.');
    });
  }

  function saveLink() {
    if (!data) return;
    const title = linkTitle.trim();
    if (!title) return;
    const url = linkUrl.trim();
    if (url && !parsePureHttpUrl(url)) {
      setLinkError('URL must start with http:// or https://');
      return;
    }

    const kind = linkKind;
    const goalId = linkGoalId || null;

    setLinkTitle('');
    setLinkTitleEdited(false);
    setLinkUrl('');
    setLinkError(null);
    setLinkSaved(true);

    void createVaultItem({
      title,
      url: url || null,
      kind,
      goal_id: goalId,
    }).then((result) => {
      if (result.ok) return;
      setLinkTitle((current) => (current === '' ? title : current));
      setLinkUrl((current) => (current === '' ? url : current));
      setLinkSaved(false);
      setLinkError(result.error || 'Could not save this link. Try again.');
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'search') {
      runSelectedSearchRow();
      return;
    }
    if (mode === 'task') saveTask();
    else if (mode === 'link') saveLink();
    else saveNote();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    if (isImeComposing(event)) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (mode === 'task') saveTask();
    else if (mode === 'link') saveLink();
    else saveNote();
  }

  function runSelectedSearchRow() {
    const row = searchRows[searchIndex] ?? searchRows[0];
    if (!row) return;
    if (row.type === 'command') {
      row.command.run();
      return;
    }
    router.push(row.result.href);
    close();
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (searchRows.length === 0) return;
      setSearchIndex((current) => {
        if (event.key === 'ArrowDown') return (current + 1) % searchRows.length;
        return (current - 1 + searchRows.length) % searchRows.length;
      });
      return;
    }
    if (event.key !== 'Enter') return;
    if (isImeComposing(event)) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    runSelectedSearchRow();
  }

  function handleLogWater(amountMl: number) {
    if (!todayDate) return;
    setWaterError(null);
    void logWater(amountMl).then((result) => {
      if (!result.ok) {
        setWaterError(result.error || 'Could not log water.');
      }
    });
  }

  function handleUndoWater() {
    if (!todayDate || todayLogs.length === 0) return;
    setWaterError(null);
    void undoWater().then((result) => {
      if (!result.ok) {
        setWaterError(result.error || 'Could not undo water.');
      }
    });
  }

  function handleStartFocus(kind: '25' | '50' | 'stopwatch') {
    setFocusError(null);
    if (kind === '25') {
      startFocus({ subject: 'Deep work', mode: 'pomodoro', plannedMin: 25, kind: 'deep_work' });
      return;
    }
    if (kind === '50') {
      startFocus({ subject: 'Deep work', mode: 'countdown', plannedMin: 50, kind: 'deep_work' });
      return;
    }
    startFocus({ subject: 'Deep work', mode: 'stopwatch', plannedMin: null, kind: 'deep_work' });
  }

  function handleCompleteFocus(options?: { minDurationOverride?: number; focusRating?: number | null }) {
    setFocusError(null);
    setFocusShort(false);
    void completeFocus({
      focusRating: options?.focusRating ?? focusRating,
      minDurationOverride: options?.minDurationOverride,
    }).then((result) => {
      if (result.ok) {
        setFinishOpen(false);
        setFocusRating(null);
        return;
      }
      const elapsed = activeFocus ? computeElapsedMs(activeFocus, Date.now()) : 0;
      setFocusShort(elapsed < 30_000);
      setFocusError(result.error || 'Could not log this focus session.');
    });
  }

  function handleDiscardFocus() {
    discardFocus();
    setFinishOpen(false);
    setFocusRating(null);
    setFocusShort(false);
    setFocusError(null);
  }

  function handleCancelFinish() {
    setFinishOpen(false);
    setFocusRating(null);
    setFocusShort(false);
    setFocusError(null);
  }

  function focusModeInput(nextMode: CaptureMode) {
    window.requestAnimationFrame(() => {
      if (nextMode === 'link') linkTitleRef.current?.focus();
      else if (nextMode === 'search') searchInputRef.current?.focus();
      else noteInputRef.current?.focus();
    });
  }

  const clockStr = activeFocus ? formatFocusClock(activeFocus, nowMs) : '';
  const focusPaused = Boolean(activeFocus?.pausedAt);
  const canSave =
    mode === 'link' ? Boolean(data && linkTitle.trim()) : Boolean(data && note.trim());

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        resetCaptureUi();
        onOpenChange(false);
      }}
      className="m-auto mt-[12vh] max-h-[min(40rem,calc(100dvh-2rem))] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl border border-outline bg-surface p-0 text-on-surface backdrop:bg-black/65 backdrop:backdrop-blur-xs"
    >
      <div className="flex flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-outline-subtle px-4 py-3.5">
          <div className="min-w-0">
            <h1 id={titleId} className="font-headline text-[18px] text-on-surface">
              Quick Capture
            </h1>
            {todayDate ? (
              <p className="mt-0.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
                Today · {formatDateShort(todayDate)}
              </p>
            ) : (
              <p className="mt-0.5 font-mono text-[11px] text-on-surface-muted">Loading today…</p>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close quick capture"
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div
          role="tablist"
          aria-label="Capture mode"
          className="flex items-center gap-1 border-b border-outline-subtle px-4 py-2"
        >
          {(
            [
              { id: 'search', label: 'Search' },
              { id: 'note', label: 'Note' },
              { id: 'task', label: 'Task' },
              { id: 'link', label: 'Link' },
            ] as const
          ).map((tab) => {
            const selected = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setMode(tab.id);
                  setNoteError(null);
                  setTaskError(null);
                  setLinkError(null);
                  setNoteSaved(false);
                  setTaskSavedAs(null);
                  setLinkSaved(false);
                  setCommandError(null);
                  focusModeInput(tab.id);
                }}
                className={`inline-flex min-h-8 items-center justify-center rounded-full px-3 font-body text-[12px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
                  selected
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 px-4 py-3.5">
          <section className="flex flex-col gap-2">
            {mode === 'search' ? (
              <form onSubmit={handleSubmit} className="flex flex-col gap-2">
                <label className="sr-only" htmlFor={searchInputId}>
                  Search
                </label>
                <input
                  ref={searchInputRef}
                  id={searchInputId}
                  type="search"
                  autoComplete="off"
                  autoFocus
                  placeholder="Search notes, tasks, vault, workouts, reviews, or type a command…"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    if (commandError) setCommandError(null);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  className={`min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS_CLASS}`}
                />
                <div className="flex max-h-64 flex-col gap-1 overflow-y-auto" role="listbox" aria-label="Search results">
                  {searchRows.length === 0 ? (
                    <p className="px-1 py-2 font-body text-[12px] text-on-surface-muted">
                      {searchQuery.trim() ? 'No matches' : 'No commands available'}
                    </p>
                  ) : (
                    searchRows.map((row, index) => {
                      const selected = index === searchIndex;
                      const title = row.type === 'command' ? row.command.label : row.result.title;
                      const subtitle =
                        row.type === 'command'
                          ? 'Command'
                          : [row.result.subtitle, row.result.badge].filter(Boolean).join(' · ');
                      return (
                        <button
                          key={row.id}
                          ref={selected ? selectedRowRef : undefined}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onMouseEnter={() => setSearchIndex(index)}
                          onClick={() => {
                            setSearchIndex(index);
                            if (row.type === 'command') row.command.run();
                            else {
                              router.push(row.result.href);
                              close();
                            }
                          }}
                          className={`flex min-h-11 w-full flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors duration-100 ${FOCUS_CLASS} ${
                            selected
                              ? 'border-outline bg-surface-container text-on-surface'
                              : 'border-transparent bg-surface text-on-surface-variant hover:border-outline-subtle hover:bg-surface-container-low hover:text-on-surface'
                          }`}
                        >
                          <span className="flex w-full items-center gap-2">
                            <span className="min-w-0 flex-1 truncate font-body text-[13px] text-on-surface">
                              {title}
                            </span>
                            {row.type === 'result' && row.result.badge ? (
                              <span className="shrink-0 rounded-full border border-outline-subtle px-2 py-0.5 font-mono text-[10px] text-on-surface-muted">
                                {row.result.badge}
                              </span>
                            ) : (
                              <span className="shrink-0 font-mono text-[10px] text-on-surface-muted">
                                {row.type === 'command' ? 'Command' : row.result.kind}
                              </span>
                            )}
                          </span>
                          {row.type === 'result' ? (
                            <span className="mt-0.5 w-full truncate font-body text-[12px] text-on-surface-muted">
                              {subtitle}
                            </span>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
                {commandError ? (
                  <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                    {commandError}
                  </p>
                ) : null}
              </form>
            ) : mode === 'link' ? (
              <form onSubmit={handleSubmit} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={linkTitleId}>
                    Link title
                  </label>
                  <input
                    ref={linkTitleRef}
                    id={linkTitleId}
                    type="text"
                    maxLength={200}
                    autoComplete="off"
                    placeholder="Title"
                    value={linkTitle}
                    onChange={(event) => {
                      setLinkTitle(event.target.value);
                      setLinkTitleEdited(true);
                      if (linkError) setLinkError(null);
                      if (linkSaved) setLinkSaved(false);
                    }}
                    onKeyDown={handleInputKeyDown}
                    className={`min-h-11 w-full min-w-0 flex-1 rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS_CLASS}`}
                  />
                  <button
                    type="submit"
                    disabled={!canSave}
                    className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[13px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`}
                  >
                    Save
                  </button>
                </div>
                <label className="sr-only" htmlFor={linkUrlId}>
                  URL
                </label>
                <input
                  id={linkUrlId}
                  type="url"
                  maxLength={2000}
                  autoComplete="off"
                  placeholder="https://..."
                  value={linkUrl}
                  onChange={(event) => {
                    const next = event.target.value;
                    setLinkUrl(next);
                    if (!linkTitleEdited) {
                      const parsed = parsePureHttpUrl(next);
                      if (parsed) setLinkTitle(hostnameTitle(parsed));
                    }
                    if (linkError) setLinkError(null);
                    if (linkSaved) setLinkSaved(false);
                  }}
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData('text');
                    const url = parsePureHttpUrl(pasted);
                    if (!url) return;
                    event.preventDefault();
                    setLinkUrl(url);
                    if (!linkTitleEdited) setLinkTitle(hostnameTitle(url));
                    if (linkError) setLinkError(null);
                    if (linkSaved) setLinkSaved(false);
                  }}
                  onKeyDown={handleInputKeyDown}
                  className={`min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS_CLASS}`}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {VAULT_KINDS.map((kind) => {
                    const selected = linkKind === kind.id;
                    return (
                      <button
                        key={kind.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setLinkKind(kind.id)}
                        className={`inline-flex min-h-8 items-center justify-center rounded-full border px-3 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
                          selected
                            ? 'border-outline bg-surface-container text-on-surface'
                            : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
                        }`}
                      >
                        {kind.label}
                      </button>
                    );
                  })}
                  <HorizonSelect goals={activeGoals} value={linkGoalId} onChange={setLinkGoalId} />
                </div>
              </form>
            ) : (
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <label className="sr-only" htmlFor={noteInputId}>
                  {mode === 'task' ? 'Task' : 'Quick note'}
                </label>
                <input
                  ref={noteInputRef}
                  id={noteInputId}
                  type="text"
                  maxLength={mode === 'task' ? 200 : 600}
                  autoComplete="off"
                  autoFocus
                  placeholder={
                    mode === 'task' ? 'Add a task…' : 'Drop a quick note… use #tags to organize'
                  }
                  value={note}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (mode === 'note' && next === '/') {
                      setMode('search');
                      setNote('');
                      setSearchQuery('');
                      setSearchIndex(0);
                      focusModeInput('search');
                      return;
                    }
                    setNote(next);
                    if (noteError) setNoteError(null);
                    if (noteSaved) setNoteSaved(false);
                    if (taskError) setTaskError(null);
                    if (taskSavedAs) setTaskSavedAs(null);
                  }}
                  onPaste={handleCapturePaste}
                  onKeyDown={handleInputKeyDown}
                  className={`min-h-11 w-full min-w-0 flex-1 rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS_CLASS}`}
                />
                <button
                  type="submit"
                  disabled={!canSave}
                  className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[13px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`}
                >
                  Save
                </button>
              </form>
            )}
            {mode === 'note' && pendingTaskTitle != null ? (
              <button
                type="button"
                onClick={() => {
                  setNote(pendingTaskTitle);
                  setMode('task');
                  setNoteSaved(false);
                  setNoteError(null);
                  focusModeInput('task');
                }}
                className={`inline-flex min-h-11 w-fit items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[12px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Capture as Task instead
              </button>
            ) : null}
            {mode === 'task' && (showTop3Chip || activeGoals.length > 0) ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {showTop3Chip ? (
                  <button
                    type="button"
                    aria-pressed={addAsTop3}
                    onClick={() => setAddAsTop3((current) => !current)}
                    className={`inline-flex min-h-8 w-fit items-center justify-center rounded-full border px-3 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
                      addAsTop3
                        ? 'border-outline bg-surface-container text-on-surface'
                        : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    Top 3
                  </button>
                ) : null}
                <HorizonSelect goals={activeGoals} value={taskGoalId} onChange={setTaskGoalId} />
              </div>
            ) : null}
            {mode === 'note' && noteSaved && todayDate ? (
              <p className="font-body text-[12px] text-on-surface-variant">
                Saved to today&apos;s journal{' '}
                <Link
                  href={`/journal?date=${todayDate}`}
                  onClick={close}
                  className={`text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
                >
                  Open today →
                </Link>
              </p>
            ) : null}
            {mode === 'task' && taskSavedAs ? (
              <p className="font-body text-[12px] text-on-surface-variant">
                {taskSavedAs === 'top3' ? "Added to Today's Three" : 'Added to Inbox'}{' '}
                <Link
                  href="/today"
                  onClick={close}
                  className={`text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
                >
                  Open Today →
                </Link>
              </p>
            ) : null}
            {mode === 'link' && linkSaved ? (
              <p className="font-body text-[12px] text-on-surface-variant">
                Saved to Vault ·{' '}
                <Link
                  href="/today?view=vault"
                  onClick={close}
                  className={`text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
                >
                  Open Vault →
                </Link>
              </p>
            ) : null}
            {noteError ? (
              <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                {noteError}
              </p>
            ) : null}
            {taskError ? (
              <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                {taskError}
              </p>
            ) : null}
            {linkError ? (
              <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                {linkError}
              </p>
            ) : null}
          </section>

          {data && todayDate ? (
            <section className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="mr-auto font-mono text-[13px] text-water-cyan tabular-nums">
                  {formatBottlesLabel(todayMl, goalBottles, bottleSizeMl)}
                </p>
                <button
                  type="button"
                  onClick={() => handleLogWater(bottleSizeMl)}
                  className={`inline-flex min-h-8 items-center justify-center gap-1 rounded-full border border-outline bg-surface-container px-3 font-body text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-primary ${FOCUS_CLASS}`}
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  +1 Bottle
                </button>
                <button
                  type="button"
                  onClick={() => handleLogWater(halfBottleMl)}
                  aria-label={`Add half bottle (${halfBottleMl} ml)`}
                  className={`inline-flex min-h-8 items-center justify-center rounded-full border border-outline-subtle bg-surface px-2.5 font-mono text-[11px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  +½
                </button>
                <button
                  type="button"
                  onClick={handleUndoWater}
                  disabled={todayLogs.length === 0}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[11px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-40 ${FOCUS_CLASS}`}
                >
                  <Undo2 className="h-3 w-3" aria-hidden="true" />
                  Undo
                </button>
              </div>
              {waterError ? (
                <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                  {waterError}
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeFocus ? (
                <>
                  <span className="font-mono text-[13px] tabular-nums text-on-surface">{clockStr}</span>
                  <span className="min-w-0 truncate font-body text-[12px] text-on-surface-variant">
                    {activeFocus.subject}
                  </span>
                  {focusPaused ? (
                    <span className="font-body text-[12px] text-on-surface-muted">Paused</span>
                  ) : null}
                  <button
                    type="button"
                    onClick={focusPaused ? resumeFocus : pauseFocus}
                    className={PILL_CLASS}
                  >
                    {focusPaused ? 'Resume' : 'Pause'}
                  </button>
                  {finishOpen ? (
                    <div className="flex w-full flex-wrap items-center gap-1.5 rounded-xl border border-outline-subtle bg-surface-container-low px-2 py-1.5">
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
                              onClick={() =>
                                setFocusRating((current) => (current === value ? null : value))
                              }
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
                    <button
                      type="button"
                      onClick={() => {
                        setFinishOpen(true);
                        setFocusError(null);
                        setFocusShort(false);
                      }}
                      className={PILL_CLASS}
                    >
                      End & log
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="font-body text-[12px] text-on-surface-muted">Focus</span>
                  <button type="button" onClick={() => handleStartFocus('25')} className={PILL_CLASS}>
                    25m
                  </button>
                  <button type="button" onClick={() => handleStartFocus('50')} className={PILL_CLASS}>
                    50m
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartFocus('stopwatch')}
                    className={PILL_CLASS}
                  >
                    Stopwatch
                  </button>
                </>
              )}
            </div>
            {focusError ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                  {focusError}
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
          </section>

          <section className="flex flex-wrap items-center gap-1.5">
            {NAV_LINKS.map((item) => (
              <Link key={item.href} href={item.href} onClick={close} className={PILL_CLASS}>
                {item.label}
              </Link>
            ))}
          </section>
        </div>

        <footer className="hidden border-t border-outline-subtle px-4 py-2.5 sm:flex">
          <p className="font-mono text-[11px] text-on-surface-muted">
            Esc to close · / to search · #tag inline notes
          </p>
        </footer>
      </div>
    </dialog>
  );
}
