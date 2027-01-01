'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Mic, X } from 'lucide-react';
import { computeElapsedMs, formatFocusClock, useLiveNowMs } from '@/components/AmbientTabController';
import { useOSActions, useOSData, useOSFocus } from '@/components/OSProvider';
import {
  FOCUS_CLASS,
  INPUT_CLASS,
  KEYCAP_CLASS,
  PRIMARY_PILL_CLASS,
  SEGMENTED_WRAP_CLASS,
} from '@/components/ui/tokens';
import { formatDateShort, getClientTodayDate } from '@/lib/format';
import { DEFAULT_LOCK_IN_PRESETS, sanitizeLockInPresets } from '@/lib/lockin/presets';
import { buildSearchIndex, querySearchIndex, type OSSearchResult } from '@/lib/os/search';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import type { Goal, Task, VaultKind } from '@/types/os';

const PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[12px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const QUIET_ACTION_CLASS = `inline-flex min-h-11 items-center rounded-full px-2 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`;
const RATING_BTN_CLASS = `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS}`;
const SAVE_BTN_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline bg-surface-container-low px-3 font-body text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`;
const FOCUS_RATINGS = [1, 2, 3, 4, 5] as const;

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

const SEARCH_GROUP_ORDER = [
  'Commands',
  'Tasks',
  'Journal',
  'Saved Links',
  'Focus',
  'Workout',
  'Horizons',
  'Protocol',
  'Lab',
  'Decisions',
  'Commitments',
] as const;

function searchGroupLabel(row: PaletteRow): string {
  if (row.type === 'command') return 'Commands';
  switch (row.result.kind) {
    case 'task':
      return 'Tasks';
    case 'journal':
    case 'review':
      return 'Journal';
    case 'vault':
      return 'Saved Links';
    case 'study':
      return 'Focus';
    case 'workout':
      return 'Workout';
    case 'horizon':
      return 'Horizons';
    case 'habit':
      return 'Protocol';
    case 'experiment':
    case 'benchmark':
      return 'Lab';
    case 'decision':
      return 'Decisions';
    case 'commitment':
      return 'Commitments';
    default:
      return 'Saved Links';
  }
}

function groupSearchRows(rows: PaletteRow[]): PaletteRow[] {
  const buckets = new Map<string, PaletteRow[]>();
  for (const row of rows) {
    const label = searchGroupLabel(row);
    const bucket = buckets.get(label);
    if (bucket) bucket.push(row);
    else buckets.set(label, [row]);
  }
  const grouped: PaletteRow[] = [];
  for (const label of SEARCH_GROUP_ORDER) {
    const bucket = buckets.get(label);
    if (bucket) grouped.push(...bucket);
  }
  for (const [label, bucket] of buckets) {
    if (!(SEARCH_GROUP_ORDER as readonly string[]).includes(label)) grouped.push(...bucket);
  }
  return grouped;
}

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

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0?: { transcript?: string };
};

type SpeechRecognitionEventLike = {
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const speechWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function subscribeSpeechSupport(): () => void {
  return () => undefined;
}

function getSpeechSupportSnapshot(): boolean {
  return getSpeechRecognitionCtor() != null;
}

function getSpeechSupportServerSnapshot(): boolean {
  return false;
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
    <label className="inline-flex min-h-11 items-center">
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
  const { data } = useOSData();
  const { activeFocus, startFocus, pauseFocus, resumeFocus, completeFocus, discardFocus } =
    useOSFocus();
  const {
    appendQuickBullet,
    createTask,
    createVaultItem,
    logWater,
    syncWhoop,
    updateProfile,
  } = useOSActions();
  const { simpleMode, setSimpleMode } = useSimpleMode();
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
  const [focusError, setFocusError] = useState<string | null>(null);
  const [focusShort, setFocusShort] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [focusRating, setFocusRating] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRowIndex, setSelectedRowIndex] = useState(0);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const dictationBaseRef = useRef('');
  const speechSupported = useSyncExternalStore(
    subscribeSpeechSupport,
    getSpeechSupportSnapshot,
    getSpeechSupportServerSnapshot,
  );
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
      setSelectedRowIndex(0);
      setCommandError(null);
    }
    if (listening) setListening(false);
  }

  const dictationAllowed = open && (mode === 'note' || mode === 'task');
  if (!dictationAllowed && listening) {
    setListening(false);
  }

  const todayDate = data ? getClientTodayDate(data.timezone) : null;
  const bottleSizeMl = data?.hydration.bottleSizeMl || 500;
  const freeMitSlot = todayDate && data ? nextFreeMitSlot(data.tasks, todayDate) : null;
  const showTop3Chip = mode === 'task' && freeMitSlot != null;
  const activeGoals = data?.goals.filter((goal) => goal.status === 'active') ?? [];
  const liveFocus = Boolean(activeFocus && !activeFocus.pausedAt);
  const liveFocusClock = Boolean(open && liveFocus);
  const nowMs = useLiveNowMs(liveFocusClock);
  const pendingTaskTitle = mode === 'note' ? taskCaptureTitle(note) : null;
  const searchIndex = useMemo(() => (data ? buildSearchIndex(data) : null), [data]);
  const deferredSearchQuery = useDeferredValue(searchQuery);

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
      const presets = data?.profile.lock_in_presets
        ? sanitizeLockInPresets(data.profile.lock_in_presets)
        : [...DEFAULT_LOCK_IN_PRESETS];
      for (const preset of presets.slice(0, 5)) {
        list.push({
          id: `cmd-lockin-${preset.key}`,
          label: `Start Lock-In: ${preset.label}`,
          run: () => {
            setCommandError(null);
            startFocus({
              subject: preset.label,
              mode: preset.defaultMode,
              plannedMin: preset.defaultMode === 'stopwatch' ? null : preset.defaultPlannedMin,
              kind: preset.kind,
              isLockIn: true,
              presetKey: preset.key,
            });
            closePalette();
          },
        });
      }
      list.push(
        {
          id: 'cmd-focus',
          label: 'Start 25m focus',
          run: () => {
            setCommandError(null);
            startFocus({ subject: 'Deep work', mode: 'pomodoro', plannedMin: 25, kind: 'deep_work' });
          },
        },
        {
          id: 'cmd-focus-50',
          label: 'Start 50m focus',
          run: () => {
            setCommandError(null);
            startFocus({ subject: 'Deep work', mode: 'countdown', plannedMin: 50, kind: 'deep_work' });
          },
        },
      );
    }
    list.push(
      {
        id: 'cmd-simple-mode',
        label: simpleMode ? 'Turn Simple Mode off (Standard)' : 'Turn Simple Mode on',
        run: () => {
          const next = !simpleMode;
          setSimpleMode(next);
          void updateProfile({ simple_mode: next });
          closePalette();
        },
      },
      {
        id: 'cmd-sleep-mode',
        label: 'Enter Sleep Mode (Night Sanctuary)',
        run: () => {
          closePalette();
          window.dispatchEvent(
            new CustomEvent('malex-desktop', { detail: { name: 'openSleepSanctuary' } }),
          );
        },
      },
    );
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
        label: 'Open Saved Links',
        run: () => {
          router.push('/journal?tab=saved');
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
        id: 'cmd-decisions',
        label: 'Open Decisions',
        run: () => {
          router.push('/journal?view=decisions');
          closePalette();
        },
      },
      {
        id: 'cmd-lab',
        label: 'Open N-of-1 Lab',
        run: () => {
          router.push('/charts?view=lab');
          closePalette();
        },
      },
      {
        id: 'cmd-commitments',
        label: 'Open Commitments',
        run: () => {
          router.push('/settings#commitments');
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
    setSimpleMode,
    simpleMode,
    startFocus,
    syncWhoop,
    todayDate,
    updateProfile,
  ]);

  const searchRows = useMemo<PaletteRow[]>(() => {
    const query = deferredSearchQuery.trim();
    const visibleCommands = query
      ? commands.filter((command) => commandMatches(command.label, query))
      : commands;
    const rows: PaletteRow[] = visibleCommands.map((command) => ({
      id: command.id,
      type: 'command',
      command,
    }));
    if (searchIndex && query) {
      for (const result of querySearchIndex(searchIndex, query)) {
        rows.push({ id: result.id, type: 'result', result });
      }
    }
    return groupSearchRows(rows);
  }, [commands, deferredSearchQuery, searchIndex]);

  const searchQueryKey = `${searchQuery}::${searchRows.length}`;
  const [trackedSearchKey, setTrackedSearchKey] = useState(searchQueryKey);
  if (searchQueryKey !== trackedSearchKey) {
    setTrackedSearchKey(searchQueryKey);
    setSelectedRowIndex(0);
  }

  const stopDictation = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Recognition may already be stopped.
      }
    }
    setListening(false);
  }, []);

  function toggleDictation() {
    if (listening) {
      stopDictation();
      noteInputRef.current?.focus();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    dictationBaseRef.current = note;
    recognition.onresult = (event) => {
      let spoken = '';
      for (let i = 0; i < event.results.length; i += 1) {
        spoken += event.results[i]?.[0]?.transcript ?? '';
      }
      const base = dictationBaseRef.current.trim();
      const nextSpoken = spoken.trim();
      const joined = [base, nextSpoken].filter(Boolean).join(base && nextSpoken ? ' ' : '');
      const max = mode === 'task' ? 200 : 600;
      setNote(joined.slice(0, max));
      if (noteError) setNoteError(null);
      if (noteSaved) setNoteSaved(false);
      if (taskError) setTaskError(null);
      if (taskSavedAs) setTaskSavedAs(null);
    };
    recognition.onerror = () => {
      stopDictation();
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListening(false);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
    }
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
    setSelectedRowIndex(0);
    setCommandError(null);
    stopDictation();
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
  }, [selectedRowIndex, mode]);

  useEffect(() => {
    if (dictationAllowed) return;
    const recognition = recognitionRef.current;
    if (!recognition) return;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognitionRef.current = null;
    try {
      recognition.abort();
    } catch {
      // Recognition may already be stopped.
    }
  }, [dictationAllowed]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  function captureUrl(url: string) {
    stopDictation();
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
    stopDictation();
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
    stopDictation();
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
    const row = searchRows[selectedRowIndex] ?? searchRows[0];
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
      setSelectedRowIndex((current) => {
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
      className="m-auto mt-[12vh] max-h-[min(40rem,calc(100dvh-2rem))] w-[calc(100%-1.5rem)] max-w-[36rem] overflow-hidden rounded-2xl border border-outline-subtle bg-surface p-0 text-on-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      <div className="flex max-h-[inherit] flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-outline-subtle px-4 py-3.5">
          <div className="min-w-0">
            <h1 id={titleId} className="font-headline text-[18px] text-on-surface text-balance">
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
          <div className="flex shrink-0 items-center gap-2">
            <kbd className={KEYCAP_CLASS}>esc</kbd>
            <button
              type="button"
              onClick={close}
              aria-label="Close quick capture"
              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div
          role="tablist"
          aria-label="Capture mode"
          className={`${SEGMENTED_WRAP_CLASS} mx-4 mt-3 max-w-full overflow-x-auto`}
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
                  stopDictation();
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
                className={`inline-flex min-h-11 items-center justify-center rounded-full px-3.5 font-body text-[12px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
                  selected
                    ? 'bg-surface-container-high text-on-surface'
                    : 'text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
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
                  placeholder="Search or run a command…"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    if (commandError) setCommandError(null);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  className={`${INPUT_CLASS} min-h-12 text-[16px] sm:text-[15px]`}
                />
                <div className="flex max-h-80 flex-col gap-1 overflow-y-auto" role="listbox" aria-label="Search results">
                  {searchRows.length === 0 ? (
                    <p className="px-1 py-2 font-body text-[12px] text-on-surface-muted">
                      {searchQuery.trim() ? 'No matches' : 'No commands available'}
                    </p>
                  ) : (
                    searchRows.map((row, index) => {
                      const selected = index === selectedRowIndex;
                      const title = row.type === 'command' ? row.command.label : row.result.title;
                      const group = searchGroupLabel(row);
                      const prevGroup = index > 0 ? searchGroupLabel(searchRows[index - 1]!) : null;
                      const badge =
                        row.type === 'command'
                          ? 'Command'
                          : row.result.badge || searchGroupLabel(row);
                      return (
                        <div key={row.id}>
                          {group !== prevGroup ? (
                            <p className="px-2 pt-2 pb-1 font-body text-[11px] font-medium tracking-wide text-on-surface-muted">
                              {group}
                            </p>
                          ) : null}
                          <button
                            ref={selected ? selectedRowRef : undefined}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onMouseEnter={() => setSelectedRowIndex(index)}
                            onClick={() => {
                              setSelectedRowIndex(index);
                              if (row.type === 'command') row.command.run();
                              else {
                                router.push(row.result.href);
                                close();
                              }
                            }}
                            className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-100 ${FOCUS_CLASS} ${
                              selected
                                ? 'bg-surface-container-high text-on-surface'
                                : 'text-on-surface-variant hover:bg-surface-container-low'
                            }`}
                          >
                            <span className="min-w-0 flex-1 truncate font-body text-[14px]">{title}</span>
                            <span className={KEYCAP_CLASS}>{badge}</span>
                            {selected ? <kbd className={KEYCAP_CLASS}>↵</kbd> : null}
                          </button>
                        </div>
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
                    className={`${INPUT_CLASS} flex-1`}
                  />
                  <button
                    type="submit"
                    disabled={!canSave}
                    className={PRIMARY_PILL_CLASS}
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
                  className={INPUT_CLASS}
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
                        className={`inline-flex min-h-11 items-center justify-center rounded-full border px-3 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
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
                      stopDictation();
                      setMode('search');
                      setNote('');
                      setSearchQuery('');
                      setSelectedRowIndex(0);
                      focusModeInput('search');
                      return;
                    }
                    if (listening) dictationBaseRef.current = next;
                    setNote(next);
                    if (noteError) setNoteError(null);
                    if (noteSaved) setNoteSaved(false);
                    if (taskError) setTaskError(null);
                    if (taskSavedAs) setTaskSavedAs(null);
                  }}
                  onPaste={handleCapturePaste}
                  onKeyDown={handleInputKeyDown}
                  className={`${INPUT_CLASS} flex-1`}
                />
                {speechSupported && (mode === 'note' || mode === 'task') ? (
                  <button
                    type="button"
                    onClick={toggleDictation}
                    aria-pressed={listening}
                    aria-label="Dictate note"
                    className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors duration-100 ${FOCUS_CLASS} ${
                      listening
                        ? 'border-outline bg-surface-container text-on-surface'
                        : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="submit"
                  disabled={!canSave}
                  className={PRIMARY_PILL_CLASS}
                >
                  Save
                </button>
              </form>
            )}
            {listening ? (
              <p role="status" className="font-body text-[12px] text-on-surface-muted">
                Listening…
              </p>
            ) : null}
            {mode === 'note' && pendingTaskTitle != null ? (
              <button
                type="button"
                onClick={() => {
                  stopDictation();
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
                    className={`inline-flex min-h-11 w-fit items-center justify-center rounded-full border px-3 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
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
                  className={`inline-flex min-h-11 items-center text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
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
                  className={`inline-flex min-h-11 items-center text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
                >
                  Open Lock-In →
                </Link>
              </p>
            ) : null}
            {mode === 'link' && linkSaved ? (
              <p className="font-body text-[12px] text-on-surface-variant">
                Saved to Saved Links ·{' '}
                <Link
                  href="/journal?tab=saved"
                  onClick={close}
                  className={`inline-flex min-h-11 items-center text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
                >
                  Open Saved Links →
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

          {activeFocus ? (
            <section className="flex flex-col gap-1.5 border-t border-outline-subtle pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-body text-[12px] text-on-surface-muted">Running focus</span>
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
          ) : null}
        </div>

        <footer className="hidden items-center justify-between border-t border-outline-subtle px-4 py-2.5 sm:flex">
          <p className="flex items-center gap-2 font-body text-[12px] text-on-surface-muted">
            <kbd className={KEYCAP_CLASS}>↑</kbd>
            <kbd className={KEYCAP_CLASS}>↓</kbd> Move
            <kbd className={KEYCAP_CLASS}>↵</kbd> Run
            <kbd className={KEYCAP_CLASS}>esc</kbd> Close
          </p>
          <p className="font-mono text-[11px] text-on-surface-muted">/ search · #tag notes</p>
        </footer>
      </div>
    </dialog>
  );
}
