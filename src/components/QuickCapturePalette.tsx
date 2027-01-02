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
import { Command } from 'cmdk';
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
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateShort, getClientTodayDate } from '@/lib/format';
import { DEFAULT_LOCK_IN_PRESETS, sanitizeLockInPresets } from '@/lib/lockin/presets';
import { buildSearchIndex, querySearchIndex, type OSSearchResult } from '@/lib/os/search';
import { parseTaskNlpSync, preloadTaskDateParser } from '@/lib/tasks/nlp-parser';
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
  'Snaps',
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
    case 'snap':
      return 'Snaps';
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

function parseDecisionQuickCapture(text: string): { title: string; choice: string } | null {
  const match = /^(?:\/decision|decision:|dec:)\s+(.+)$/i.exec(text.trim());
  if (!match) return null;
  const body = match[1].trim();
  if (!body) return null;
  const [rawTitle, ...rest] = body.split('|');
  const title = rawTitle.trim().slice(0, 160);
  const choice = (rest.join('|').trim() || title).slice(0, 400);
  return title ? { title, choice } : null;
}

type DeepArchiveResult = {
  kind: string;
  source_id: string;
  title: string;
  snippet: string;
  day_date: string | null;
  href: string;
  score: number;
};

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
    createDecision,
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

  const [mode, setMode] = useState<CaptureMode>(initialTab);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [decisionSaved, setDecisionSaved] = useState(false);
  const [addAsTop3, setAddAsTop3] = useState(true);
  const [taskGoalId, setTaskGoalId] = useState('');
  const [taskSavedAs, setTaskSavedAs] = useState<'top3' | 'inbox' | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [dismissedNlpIds, setDismissedNlpIds] = useState<Set<string>>(() => new Set());
  const [chronoReady, setChronoReady] = useState(false);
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
  const [archiveResults, setArchiveResults] = useState<DeepArchiveResult[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveQueriedFor, setArchiveQueriedFor] = useState('');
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
  const pendingDecision = mode === 'note' ? parseDecisionQuickCapture(note) : null;
  const parsedTask = useMemo(() => {
    void chronoReady;
    if (mode !== 'task' || !note.trim()) return null;
    return parseTaskNlpSync(note, {
      dismissedIds: dismissedNlpIds,
      timeZone: data?.timezone,
    });
  }, [chronoReady, data?.timezone, dismissedNlpIds, mode, note]);
  const searchIndex = useMemo(() => (data ? buildSearchIndex(data) : null), [data]);
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const closePalette = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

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
  }, [
    closePalette,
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
    setDismissedNlpIds(new Set());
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
    setDecisionSaved(false);
    setSearchQuery('');
    setArchiveResults([]);
    setArchiveLoading(false);
    setArchiveQueriedFor('');
    setCommandError(null);
    stopDictation();
  }

  const close = closePalette;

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
    if (!open || mode !== 'task' || chronoReady) return;
    let active = true;
    void preloadTaskDateParser().then(() => {
      if (active) setChronoReady(true);
    });
    return () => { active = false; };
  }, [open, mode, chronoReady]);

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

  function runDeepArchiveSearch(rawQuery: string) {
    const q = rawQuery.trim();
    if (q.length < 2) return;
    setArchiveLoading(true);
    setCommandError(null);
    setArchiveQueriedFor(q);
    void fetch(`/api/search/hybrid?q=${encodeURIComponent(q)}&limit=12`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('Archive search unavailable.');
        const body = (await res.json()) as { results?: DeepArchiveResult[] };
        setArchiveResults(Array.isArray(body.results) ? body.results : []);
      })
      .catch((err: unknown) => {
        setArchiveResults([]);
        setCommandError(err instanceof Error ? err.message : 'Archive search failed.');
      })
      .finally(() => {
        setArchiveLoading(false);
      });
  }

  function saveNote() {
    if (!data || !todayDate) return;
    stopDictation();
    const text = note.trim();
    if (!text) return;

    const decision = parseDecisionQuickCapture(text);
    if (decision) {
      setNote('');
      setNoteError(null);
      setNoteSaved(false);
      setDecisionSaved(true);
      void createDecision({
        decided_date: todayDate,
        title: decision.title,
        choice: decision.choice,
        review_date: shiftDayDate(todayDate, 30),
        confidence: 3,
      }).then((result) => {
        if (result.ok) return;
        setNote((current) => (current === '' ? text : current));
        setDecisionSaved(false);
        setNoteError(result.error || 'Could not log decision.');
      });
      return;
    }

    setNote('');
    setNoteError(null);
    setDecisionSaved(false);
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

    const parsed = parseTaskNlpSync(text, {
      dismissedIds: dismissedNlpIds,
      timeZone: data.timezone,
    });
    const resolvedSlot = parsed.prioritySlot ?? (showTop3Chip && addAsTop3 ? freeMitSlot : null);
    const asTop3 = Boolean(resolvedSlot && (parsed.prioritySlot != null || (showTop3Chip && addAsTop3)));
    const goalId = taskGoalId || null;

    setNote('');
    setDismissedNlpIds(new Set());
    setTaskError(null);
    setTaskSavedAs(asTop3 ? 'top3' : 'inbox');

    void createTask({
      title: parsed.cleanTitle,
      scheduled_date: asTop3 ? todayDate : parsed.scheduledDate,
      due_date: parsed.dueDate,
      is_priority: asTop3,
      priority_slot: asTop3 ? resolvedSlot : null,
      goal_id: goalId,
      category: parsed.project,
      tags: parsed.tags.length > 0 ? parsed.tags : undefined,
      estimate_min: parsed.estimateMin,
      recur_rule: parsed.recurRule,
      recur_weekday: parsed.recurWeekday,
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
              <Command shouldFilter={false} label="Search or run a command" className="flex flex-col gap-2">
                <label className="sr-only" htmlFor={searchInputId}>
                  Search
                </label>
                <Command.Input
                  ref={searchInputRef}
                  id={searchInputId}
                  autoComplete="off"
                  autoFocus
                  placeholder="Search tasks, journal, snaps, or run a command…"
                  value={searchQuery}
                  onValueChange={(value) => {
                    setSearchQuery(value);
                    if (archiveResults.length > 0 || archiveQueriedFor) {
                      setArchiveResults([]);
                      setArchiveQueriedFor('');
                    }
                    if (commandError) setCommandError(null);
                  }}
                  className={`${INPUT_CLASS} min-h-12 text-[16px] sm:text-[15px]`}
                />
                <Command.List className="flex max-h-80 flex-col gap-1 overflow-y-auto">
                  {searchRows.length === 0 && archiveResults.length === 0 && deferredSearchQuery.trim().length < 2 ? (
                    <Command.Empty className="px-1 py-2 font-body text-[12px] text-on-surface-muted">
                      {searchQuery.trim() ? 'No matches' : 'No commands available'}
                    </Command.Empty>
                  ) : (
                    Array.from(
                      searchRows.reduce((map, row) => {
                        const group = searchGroupLabel(row);
                        const list = map.get(group);
                        if (list) list.push(row);
                        else map.set(group, [row]);
                        return map;
                      }, new Map<string, PaletteRow[]>()),
                    ).map(([group, rows]) => (
                      <Command.Group
                        key={group}
                        heading={group}
                        className="**:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:pt-2 **:[[cmdk-group-heading]]:pb-1 **:[[cmdk-group-heading]]:font-body **:[[cmdk-group-heading]]:text-[11px] **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:tracking-wide **:[[cmdk-group-heading]]:text-on-surface-muted"
                      >
                        {rows.map((row) => {
                          const title = row.type === 'command' ? row.command.label : row.result.title;
                          const badge =
                            row.type === 'command'
                              ? 'Command'
                              : row.result.badge || group;
                          return (
                            <Command.Item
                              key={row.id}
                              value={row.id}
                              onSelect={() => {
                                if (row.type === 'command') {
                                  row.command.run();
                                } else {
                                  router.push(row.result.href);
                                  close();
                                }
                              }}
                              className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-on-surface-variant transition-colors duration-100 select-none hover:bg-surface-container-low data-[selected=true]:bg-surface-container-high data-[selected=true]:text-on-surface ${FOCUS_CLASS}`}
                            >
                              <span className="min-w-0 flex-1 truncate font-body text-[14px]">{title}</span>
                              <span className={KEYCAP_CLASS}>{badge}</span>
                            </Command.Item>
                          );
                        })}
                      </Command.Group>
                    ))
                  )}
                  {deferredSearchQuery.trim().length >= 2 &&
                  parseDecisionQuickCapture(deferredSearchQuery) &&
                  todayDate ? (
                    <Command.Group
                      heading="Quick Log"
                      className="**:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:pt-2 **:[[cmdk-group-heading]]:pb-1 **:[[cmdk-group-heading]]:font-body **:[[cmdk-group-heading]]:text-[11px] **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:tracking-wide **:[[cmdk-group-heading]]:text-on-surface-muted"
                    >
                      <Command.Item
                        value="cmd-log-decision-inline"
                        onSelect={() => {
                          const parsed = parseDecisionQuickCapture(deferredSearchQuery);
                          if (!parsed || !todayDate) return;
                          void createDecision({
                            decided_date: todayDate,
                            title: parsed.title,
                            choice: parsed.choice,
                            review_date: shiftDayDate(todayDate, 30),
                            confidence: 3,
                          }).then((res) => {
                            if (res.ok) {
                              router.push('/journal?view=decisions');
                              close();
                            } else {
                              setCommandError(res.error || 'Could not log decision.');
                            }
                          });
                        }}
                        className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-on-surface-variant transition-colors duration-100 select-none hover:bg-surface-container-low data-[selected=true]:bg-surface-container-high data-[selected=true]:text-on-surface ${FOCUS_CLASS}`}
                      >
                        <span className="min-w-0 flex-1 truncate font-body text-[14px]">
                          Log Decision: “{parseDecisionQuickCapture(deferredSearchQuery)?.title}”
                        </span>
                        <span className={KEYCAP_CLASS}>30d review</span>
                      </Command.Item>
                    </Command.Group>
                  ) : null}
                  {deferredSearchQuery.trim().length >= 2 ? (
                    <Command.Group
                      heading="Deep Archive"
                      className="**:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:pt-2 **:[[cmdk-group-heading]]:pb-1 **:[[cmdk-group-heading]]:font-body **:[[cmdk-group-heading]]:text-[11px] **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:tracking-wide **:[[cmdk-group-heading]]:text-on-surface-muted"
                    >
                      <Command.Item
                        value="cmd-search-deep-archive"
                        onSelect={() => runDeepArchiveSearch(deferredSearchQuery)}
                        className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-on-surface-variant transition-colors duration-100 select-none hover:bg-surface-container-low data-[selected=true]:bg-surface-container-high data-[selected=true]:text-on-surface ${FOCUS_CLASS}`}
                      >
                        <span className="min-w-0 flex-1 truncate font-body text-[13px]">
                          {archiveLoading
                            ? 'Searching full Postgres archive…'
                            : `Search full archive for “${deferredSearchQuery.trim()}”`}
                        </span>
                        <span className={KEYCAP_CLASS}>Archive</span>
                      </Command.Item>
                      {archiveResults.map((hit) => (
                        <Command.Item
                          key={`archive-${hit.kind}-${hit.source_id}`}
                          value={`archive-${hit.kind}-${hit.source_id}`}
                          onSelect={() => {
                            router.push(hit.href);
                            close();
                          }}
                          className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-on-surface-variant transition-colors duration-100 select-none hover:bg-surface-container-low data-[selected=true]:bg-surface-container-high data-[selected=true]:text-on-surface ${FOCUS_CLASS}`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-body text-[14px] text-on-surface">{hit.title}</p>
                            {hit.snippet ? (
                              <p className="truncate font-body text-[11px] text-on-surface-muted">
                                {hit.snippet}
                              </p>
                            ) : null}
                          </div>
                          <span className={KEYCAP_CLASS}>{hit.kind}</span>
                        </Command.Item>
                      ))}
                      {!archiveLoading &&
                      archiveQueriedFor === deferredSearchQuery.trim() &&
                      archiveResults.length === 0 ? (
                        <p className="px-3 py-1.5 font-body text-[12px] text-on-surface-muted">
                          No historical archive matches.
                        </p>
                      ) : null}
                    </Command.Group>
                  ) : null}
                </Command.List>
                {commandError ? (
                  <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                    {commandError}
                  </p>
                ) : null}
              </Command>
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
                    mode === 'task' ? 'Add a task… #project ~30m ^deep tomorrow' : 'Drop a quick note… #tags or decision: Title | Choice'
                  }
                  value={note}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (mode === 'note' && next === '/') {
                      stopDictation();
                      setMode('search');
                      setNote('');
                      setSearchQuery('');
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
            {mode === 'note' && pendingDecision ? (
              <p className="inline-flex w-fit items-center gap-1.5 rounded-full border border-outline bg-surface-container-low px-3 py-1 font-mono text-[11px] text-on-surface-variant">
                Decision log · “{pendingDecision.title}” · 30d review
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
            {mode === 'task' && parsedTask && parsedTask.tokens.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Parsed task attributes">
                {parsedTask.tokens.map((tok) => (
                  <button
                    key={tok.id}
                    type="button"
                    onClick={() =>
                      setDismissedNlpIds((prev) => {
                        const next = new Set(prev);
                        next.add(tok.id);
                        return next;
                      })
                    }
                    title="Click to keep as literal text"
                    className={`inline-flex min-h-7 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <span>{tok.label}</span>
                    <X className="h-3 w-3 opacity-70" aria-hidden="true" />
                  </button>
                ))}
              </div>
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
            {mode === 'note' && decisionSaved ? (
              <p className="font-body text-[12px] text-on-surface-variant">
                Decision logged with 30-day review reminder{' '}
                <Link
                  href="/journal?view=decisions"
                  onClick={close}
                  className={`inline-flex min-h-11 items-center text-on-surface underline-offset-2 hover:underline ${FOCUS_CLASS}`}
                >
                  Open Decisions →
                </Link>
              </p>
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
