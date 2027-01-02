'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, History, Sparkles, Star } from 'lucide-react';
import { shiftDayDate } from '@/lib/analytics/insights';
import { buildDailyEvidenceSummary } from '@/lib/journal/daily-evidence';
import { useOSActions } from '@/components/OSProvider';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { formatDateLong } from '@/lib/format';
import { isImeComposing } from '@/lib/ui/ime';
import type { DailyEntry, DaySummary, OSPayload, QuickNoteItem } from '@/types/os';
import { JournalDayContextLine } from './JournalDayContextLine';
import { DayHistorySnapsPanel } from '@/features/snaps/DayHistorySnapsPanel';
import { JournalQuickThoughts, type QuickThoughtUndo } from './JournalQuickThoughts';
import { VoiceDumpButton } from './VoiceDumpButton';
import {
  backupKey,
  cleanTags,
  clearBackup,
  deepFieldsMatchSaved,
  draftFromEntry,
  draftsEqual,
  entryPayload,
  entryRevision,
  getConfirmedEntry,
  JOURNAL_MOODS,
  JOURNAL_RATINGS,
  journalRequest,
  mergeEntry,
  newestEntry,
  normalizeTag,
  publishEntry,
  readBackup,
  STARTER_PROMPTS,
  stripBackup,
  subscribeEntry,
  undoPromotion,
  writeBackup,
  type DayDraft,
} from './journalSync';

const AUTOSAVE_DELAY_MS = 1100;
const MIN_EDITOR_HEIGHT = 240;

interface SyncState {
  draft: DayDraft;
  saved: DayDraft;
  revision: number;
  timer: number | null;
  tagText: string;
  inFlight: number;
}

function resizeTextareaFallback(el: HTMLTextAreaElement) {
  if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return;
  const scrollY = window.scrollY;
  el.style.height = 'auto';
  el.style.height = `${Math.max(MIN_EDITOR_HEIGHT, el.scrollHeight + 4)}px`;
  if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY });
}

export function JournalWritePage({
  data,
  day,
  selectedDate,
  initialSnapId = null,
  simpleMode,
  tagSuggestions,
  onOpenHistory,
  onSelectTag,
}: {
  data: OSPayload;
  day: DaySummary;
  selectedDate: string;
  initialSnapId?: string | null;
  simpleMode: boolean;
  tagSuggestions: string[];
  onOpenHistory: () => void;
  onSelectTag?: (tag: string) => void;
}) {
  const uid = useId();
  const router = useRouter();
  const { applyEntryUpdate, appendQuickBullet, enqueueJournalDay, createTask } = useOSActions();
  const todayDate = data.todayDate;
  const storageKey = backupKey(data.user.id, selectedDate);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const [initial] = useState(() => {
    const entry = newestEntry(day.entry, getConfirmedEntry(storageKey));
    const saved = draftFromEntry(entry);
    const backup = readBackup(storageKey);
    const backupDraft = backup
      ? {
          ...stripBackup(backup),
          pinned: typeof backup.pinned === 'boolean' ? backup.pinned : saved.pinned,
        }
      : null;
    const restored = backupDraft && !draftsEqual(backupDraft, saved) ? backupDraft : null;
    return {
      entry,
      saved,
      restored,
      revision: restored && backup ? backup.baseRevision : entryRevision(entry),
    };
  });

  const [confirmed, setConfirmed] = useState<DailyEntry | null>(initial.entry);
  const entry = mergeEntry(day.entry, confirmed);
  const [draft, setDraft] = useState<DayDraft>(initial.restored ?? initial.saved);
  const [saved, setSaved] = useState<DayDraft>(initial.saved);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflictEntry, setConflictEntry] = useState<DailyEntry | null>(null);
  const [conflictPaused, setConflictPaused] = useState(false);
  const conflictRef = useRef<DailyEntry | null>(null);
  const conflictPausedRef = useRef(false);
  const savedPinnedRef = useRef(Boolean(initial.entry?.pinned));

  const syncRef = useRef<SyncState>({
    draft: initial.restored ?? initial.saved,
    saved: initial.saved,
    revision: initial.revision,
    timer: null,
    tagText: '',
    inFlight: 0,
  });

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<QuickThoughtUndo | null>(null);
  const [sentTaskIds, setSentTaskIds] = useState<Record<string, true>>({});
  const [tagText, setTagText] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [simpleCheckInOpen, setSimpleCheckInOpen] = useState(false);

  const dirty = !draftsEqual(draft, saved);
  const locked = (busy?.startsWith('promote-') ?? false) || busy === 'undo';

  const adoptEntry = useCallback(
    (next: DailyEntry) => {
      const sync = syncRef.current;
      const nextSaved = draftFromEntry(next);
      const wasClean = draftsEqual(sync.draft, sync.saved);
      setConfirmed(next);
      if (wasClean) {
        sync.draft = nextSaved;
        sync.saved = nextSaved;
        sync.revision = entryRevision(next);
        savedPinnedRef.current = Boolean(next.pinned);
        setDraft(nextSaved);
        setSaved(nextSaved);
        return;
      }
      if (draftsEqual(sync.draft, nextSaved)) {
        sync.saved = nextSaved;
        sync.revision = entryRevision(next);
        savedPinnedRef.current = Boolean(next.pinned);
        setSaved(nextSaved);
        const backup = readBackup(storageKey);
        if (backup && draftsEqual(backup, nextSaved)) clearBackup(storageKey);
        return;
      }
      if (draftsEqual(sync.saved, nextSaved)) {
        sync.revision = Math.max(sync.revision, entryRevision(next));
      }
    },
    [storageKey],
  );

  const commitEntry = useCallback(
    (next: DailyEntry) => {
      publishEntry(storageKey, next);
      applyEntryUpdate(next);
    },
    [applyEntryUpdate, storageKey],
  );

  const persist = useCallback(
    async (
      keepalive: boolean,
      options: { forceOverwrite?: boolean; expectedRevision?: number; allowAutoMerge?: boolean } = {},
    ): Promise<boolean> => {
      const sync = syncRef.current;
      if (conflictPausedRef.current && !options.forceOverwrite) return false;
      if (draftsEqual(sync.draft, sync.saved)) return true;
      const snapshot = sync.draft;
      sync.inFlight += 1;
      setSaving(true);
      setSaveError(null);
      try {
        const sendUpdate = async (expectedRevision: number | undefined) => {
          const payload = JSON.stringify(entryPayload(selectedDate, snapshot, expectedRevision));
          const res = await fetch('/api/journal', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: keepalive && payload.length < 30_000,
          });
          const json = (await res.json().catch(() => null)) as
            | { entry?: DailyEntry | null; error?: string; conflict?: boolean }
            | null;
          return { res, json };
        };

        const initialRevision = options.forceOverwrite
          ? options.expectedRevision
          : (options.expectedRevision ?? sync.revision);
        let { res, json } = await sendUpdate(initialRevision);

        if (res.status === 409 && json?.conflict) {
          const serverEntry: DailyEntry | null = json.entry ?? null;
          const allowAutoMerge = options.allowAutoMerge !== false && !options.forceOverwrite;
          if (
            allowAutoMerge &&
            serverEntry &&
            deepFieldsMatchSaved(serverEntry, sync.saved, savedPinnedRef.current)
          ) {
            applyEntryUpdate(serverEntry);
            sync.revision = entryRevision(serverEntry);
            savedPinnedRef.current = Boolean(serverEntry.pinned);
            ({ res, json } = await sendUpdate(sync.revision));
          }
        }

        if (res.status === 409 && json?.conflict) {
          const serverEntry: DailyEntry | null = json.entry ?? null;
          conflictRef.current = serverEntry;
          conflictPausedRef.current = true;
          setConflictEntry(serverEntry);
          setConflictPaused(true);
          writeBackup(storageKey, sync.draft, sync.revision);
          setSaveError(null);
          return false;
        }

        if (!res.ok || !json?.entry) {
          throw new Error(json?.error || 'Could not save journal entry.');
        }

        const savedEntry = json.entry;
        const confirmedDraft = draftFromEntry(savedEntry);
        sync.saved = confirmedDraft;
        sync.revision = entryRevision(savedEntry);
        savedPinnedRef.current = Boolean(savedEntry.pinned);
        setSaved(confirmedDraft);
        setConfirmed(savedEntry);

        if (draftsEqual(sync.draft, confirmedDraft)) {
          clearBackup(storageKey);
        } else {
          writeBackup(storageKey, sync.draft, sync.revision);
        }
        commitEntry(savedEntry);
        return true;
      } catch (err) {
        writeBackup(storageKey, sync.draft, sync.revision);
        setSaveError(err instanceof Error ? err.message : 'Unable to save journal entry.');
        return false;
      } finally {
        sync.inFlight = Math.max(0, sync.inFlight - 1);
        if (sync.inFlight === 0) setSaving(false);
      }
    },
    [applyEntryUpdate, commitEntry, selectedDate, storageKey],
  );

  const commitPendingTag = useCallback(() => {
    const raw = syncRef.current.tagText;
    const tag = normalizeTag(raw);
    syncRef.current.tagText = '';
    setTagText('');
    if (!tag) return;
    const nextTags = cleanTags([...syncRef.current.draft.tags, tag]);
    if (nextTags.length === syncRef.current.draft.tags.length) return;
    const next = { ...syncRef.current.draft, tags: nextTags };
    syncRef.current.draft = next;
    setDraft(next);
    writeBackup(storageKey, next, syncRef.current.revision);
  }, [storageKey]);

  const flush = useCallback(
    async (options: { keepalive?: boolean; includeTag?: boolean } = {}) => {
      const sync = syncRef.current;
      if (options.includeTag) commitPendingTag();
      if (sync.timer != null) {
        window.clearTimeout(sync.timer);
        sync.timer = null;
      }
      if (draftsEqual(sync.draft, sync.saved)) return;
      await enqueueJournalDay(selectedDate, () => persist(Boolean(options.keepalive)));
    },
    [commitPendingTag, enqueueJournalDay, persist, selectedDate],
  );

  const schedule = useCallback(() => {
    const sync = syncRef.current;
    if (sync.timer != null) window.clearTimeout(sync.timer);
    sync.timer = window.setTimeout(() => {
      sync.timer = null;
      void enqueueJournalDay(selectedDate, () => persist(false));
    }, AUTOSAVE_DELAY_MS);
  }, [enqueueJournalDay, persist, selectedDate]);

  const update = useCallback(
    (patch: Partial<DayDraft>) => {
      const sync = syncRef.current;
      const next: DayDraft = { ...sync.draft, ...patch };
      sync.draft = next;
      setDraft(next);
      setSaveError(null);
      if (draftsEqual(next, sync.saved)) {
        clearBackup(storageKey);
        if (sync.timer != null) {
          window.clearTimeout(sync.timer);
          sync.timer = null;
        }
        return;
      }
      writeBackup(storageKey, next, sync.revision);
      schedule();
    },
    [schedule, storageKey],
  );

  useEffect(() => {
    return subscribeEntry(storageKey, adoptEntry);
  }, [adoptEntry, storageKey]);

  useEffect(() => {
    const incoming = day.entry;
    if (!incoming) return;
    const id = window.setTimeout(() => adoptEntry(incoming), 0);
    return () => window.clearTimeout(id);
  }, [adoptEntry, day.entry]);

  useEffect(() => {
    const sync = syncRef.current;
    if (initial.restored) {
      schedule();
    }
    return () => {
      if (sync.timer != null) {
        window.clearTimeout(sync.timer);
        sync.timer = null;
      }
      if (!draftsEqual(sync.draft, sync.saved)) {
        writeBackup(storageKey, sync.draft, sync.revision);
        void enqueueJournalDay(selectedDate, () => persist(true));
      }
    };
  }, [enqueueJournalDay, initial.restored, persist, schedule, selectedDate, storageKey]);

  // Cmd/Ctrl+S saves immediately
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void flush({ includeTag: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flush]);

  useLayoutEffect(() => {
    const el = editorRef.current;
    if (el) resizeTextareaFallback(el);
  }, [draft.markdown]);

  function focusEditorAt(pos: number) {
    window.requestAnimationFrame(() => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  }

  function insertStarterPrompt(markdown: string) {
    update({ markdown });
    focusEditorAt(markdown.length);
  }

  function onEditorKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || isImeComposing(e)) {
      return;
    }
    const el = e.currentTarget;
    const { selectionStart, selectionEnd, value } = el;
    if (selectionStart !== selectionEnd) return;
    const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
    const line = value.slice(lineStart, selectionStart);
    const match = /^(\s*)- (.*)$/.exec(line);
    if (!match) return;
    e.preventDefault();
    if (match[2].trim() === '') {
      const next = value.slice(0, lineStart) + value.slice(selectionStart);
      update({ markdown: next });
      focusEditorAt(lineStart);
      return;
    }
    const insertion = `\n${match[1]}- `;
    const next = value.slice(0, selectionStart) + insertion + value.slice(selectionStart);
    if (next.length > 40000) return;
    update({ markdown: next });
    focusEditorAt(selectionStart + insertion.length);
  }

  async function runBulletTask(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update thought.');
    } finally {
      setBusy(null);
    }
  }

  function replaceFromServer(next: DailyEntry) {
    const sync = syncRef.current;
    const nextDraft = draftFromEntry(next);
    sync.draft = nextDraft;
    sync.saved = nextDraft;
    sync.revision = entryRevision(next);
    savedPinnedRef.current = Boolean(next.pinned);
    setDraft(nextDraft);
    setSaved(nextDraft);
    setConfirmed(next);
    clearBackup(storageKey);
    commitEntry(next);
  }

  function handleAddThought(text: string) {
    setError(null);
    void appendQuickBullet(selectedDate, text).then((res) => {
      if (!res.ok) setError(res.error || 'Could not add thought.');
    });
  }

  function handleSaveThoughtEdit(bullet: QuickNoteItem, nextText: string) {
    void runBulletTask(`edit-${bullet.id}`, async () => {
      const res = await enqueueJournalDay(selectedDate, () =>
        journalRequest<{ entry: DailyEntry }>('PATCH', {
          action: 'edit_bullet',
          day_date: selectedDate,
          bullet_id: bullet.id,
          text: nextText,
        }),
      );
      setConfirmed(res.entry);
      commitEntry(res.entry);
    });
  }

  function handleDeleteThought(bullet: QuickNoteItem) {
    void runBulletTask(`delete-${bullet.id}`, async () => {
      const res = await enqueueJournalDay(selectedDate, () =>
        journalRequest<{ entry: DailyEntry }>('PATCH', {
          action: 'delete_bullet',
          day_date: selectedDate,
          bullet_id: bullet.id,
        }),
      );
      setConfirmed(res.entry);
      commitEntry(res.entry);
      setUndo({
        kind: 'delete',
        bullet: { id: bullet.id, text: bullet.text, created_at: bullet.created_at },
      });
    });
  }

  function handlePromoteThought(bullet: QuickNoteItem) {
    void runBulletTask(`promote-${bullet.id}`, async () => {
      commitPendingTag();
      if (syncRef.current.timer != null) {
        window.clearTimeout(syncRef.current.timer);
        syncRef.current.timer = null;
      }
      const promoted = await enqueueJournalDay(selectedDate, async () => {
        if (!(await persist(false))) {
          throw new Error('Save journal changes first before moving this thought.');
        }
        const res = await journalRequest<{
          entry: DailyEntry;
          promotedBullet?: QuickNoteItem;
          previousMarkdown?: string;
        }>('PATCH', {
          action: 'promote_bullet',
          day_date: selectedDate,
          bullet_id: bullet.id,
        });
        replaceFromServer(res.entry);
        return res;
      });
      const moved = promoted.promotedBullet ?? bullet;
      setUndo({
        kind: 'promote',
        bullet: { id: moved.id, text: moved.text, created_at: moved.created_at },
        previousMarkdown: promoted.previousMarkdown ?? '',
        promotedMarkdown: promoted.entry.journal_markdown,
      });
      focusEditorAt(promoted.entry.journal_markdown.length);
    });
  }

  function handleSendThoughtToTask(bullet: QuickNoteItem) {
    const title = bullet.text.trim().slice(0, 160);
    if (!title) return;
    setSentTaskIds((prev) => ({ ...prev, [bullet.id]: true }));
    void createTask({ title, scheduled_date: todayDate }).then((res) => {
      if (!res.ok) {
        setSentTaskIds((prev) => {
          const next = { ...prev };
          delete next[bullet.id];
          return next;
        });
        setError(res.error || 'Could not send to tasks.');
      }
    });
  }

  function handleUndoThought(banner: QuickThoughtUndo) {
    void runBulletTask('undo', async () => {
      await enqueueJournalDay(selectedDate, async () => {
        if (!(await persist(false))) {
          throw new Error('Save journal changes before undoing.');
        }
        const current = syncRef.current.saved.markdown;
        const markdown =
          banner.kind === 'promote'
            ? undoPromotion(current, banner.previousMarkdown, banner.promotedMarkdown)
            : current;
        const res = await journalRequest<{ entry: DailyEntry }>('PATCH', {
          action: 'restore_bullet',
          day_date: selectedDate,
          bullet: banner.bullet,
          journal_markdown: markdown,
        });
        replaceFromServer(res.entry);
      });
      setUndo(null);
    });
  }

  const bullets = entry?.quick_notes ?? [];
  const isEmptyPage = draft.markdown.trim() === '';
  const moods =
    draft.mood && !JOURNAL_MOODS.includes(draft.mood as (typeof JOURNAL_MOODS)[number])
      ? [...JOURNAL_MOODS, draft.mood]
      : [...JOURNAL_MOODS];

  const showCheckInBody = !simpleMode || simpleCheckInOpen || draft.mood != null || draft.day_rating != null;
  const saveLabel = saving ? 'Saving…' : dirty ? 'Unsaved' : 'Saved';
  const evidence = buildDailyEvidenceSummary(data, selectedDate);

  // Ctrl+Option+Left / Right flips journal days without losing keyboard flow
  useEffect(() => {
    const onFlip = (event: globalThis.KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        router.push(`/journal?date=${shiftDayDate(selectedDate, -1)}`);
      } else if (event.key === "ArrowRight" && selectedDate < todayDate) {
        event.preventDefault();
        router.push(`/journal?date=${shiftDayDate(selectedDate, 1)}`);
      }
    };
    window.addEventListener("keydown", onFlip);
    return () => window.removeEventListener("keydown", onFlip);
  }, [router, selectedDate, todayDate]);

  function handleInsertEvidenceReview() {
    const current = syncRef.current.draft.markdown.trim();
    const next = current ? `${current}\n\n${evidence.markdownDraft}` : evidence.markdownDraft;
    update({ markdown: next });
    focusEditorAt(next.length);
  }

  return (
    <article className="mx-auto flex w-full max-w-[680px] flex-col gap-6 rounded-2xl border border-outline-subtle bg-surface px-5 py-6 sm:px-9 sm:py-8">
      {/* Quiet Editorial Header */}
      <header className="flex flex-col gap-2 border-b border-outline-subtle/70 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-headline text-[24px] leading-[30px] text-on-surface sm:text-[26px]">
            {formatDateLong(selectedDate)}
          </h2>

          <div className="flex items-center gap-1.5">
            <span
              role="status"
              aria-live="polite"
              className={`mr-1 font-mono text-[11px] tabular-nums ${
                dirty && !saving ? 'text-on-surface' : 'text-on-surface-muted'
              }`}
            >
              {saveLabel}
            </span>

            {dirty && !saving ? (
              <button
                type="button"
                onClick={() => void flush({ includeTag: true })}
                className={`rounded-full border border-outline bg-surface-container-low px-2.5 py-1 font-body text-[11px] text-on-surface hover:bg-surface-container-high ${FOCUS_CLASS}`}
              >
                Save
              </button>
            ) : null}

            <button
              type="button"
              aria-pressed={draft.pinned}
              aria-label={draft.pinned ? 'Unpin entry' : 'Pin entry'}
              title={draft.pinned ? 'Pinned' : 'Pin this day'}
              onClick={() => update({ pinned: !syncRef.current.draft.pinned })}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${FOCUS_CLASS} ${
                draft.pinned
                  ? 'border-outline bg-surface-container-high text-on-surface'
                  : 'border-transparent text-on-surface-muted hover:border-outline-subtle hover:text-on-surface'
              }`}
            >
              <Star
                className={`h-4 w-4 ${draft.pinned ? 'fill-current' : ''}`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={onOpenHistory}
              aria-label="Open past days"
              title="Past days"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Past days</span>
            </button>
          </div>
        </div>

        {/* 1-Line Whisper-Quiet Auto Context Strip */}
        <JournalDayContextLine
          day={day}
          timezone={data.timezone}
          simpleMode={simpleMode}
        />

        {evidence.dueDecisions.length > 0 ? (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-outline bg-surface-container-low px-3 py-2">
            <span className="font-body text-[12px] text-on-surface">
              {evidence.dueDecisions.length}{' '}
              {evidence.dueDecisions.length === 1 ? 'decision' : 'decisions'} due for review:{' '}
              <span className="text-on-surface-muted">
                {evidence.dueDecisions
                  .slice(0, 2)
                  .map((d) => d.title)
                  .join(' · ')}
              </span>
            </span>
            <button
              type="button"
              onClick={() => router.push('/journal?view=decisions')}
              className={`font-mono text-[11px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Review →
            </button>
          </div>
        ) : null}

        {/* Evidence-Backed 3-Bullet Review + Calm On-This-Day Callback */}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-start gap-2">
            <button
              type="button"
              onClick={handleInsertEvidenceReview}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] text-on-surface-variant transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Insert Today in Review (3 bullets)
            </button>
            <VoiceDumpButton
              onInsertMarkdown={(md) => {
                const current = syncRef.current.draft.markdown.trim();
                const next = current ? `${current}\n\n${md}` : md;
                update({ markdown: next });
                focusEditorAt(next.length);
              }}
              onAddTasks={async (titles) => {
                for (const title of titles) {
                  await createTask({ title, scheduled_date: selectedDate });
                }
              }}
            />
          </div>
          {evidence.onThisDay ? (
            <button
              type="button"
              onClick={() => router.push(`/journal?date=${evidence.onThisDay?.dayDate}`)}
              className={`max-w-full truncate font-mono text-[11px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
              title={evidence.onThisDay.excerpt}
            >
              {evidence.onThisDay.label}: “{evidence.onThisDay.excerpt}”
            </button>
          ) : null}
        </div>
      </header>

      {saveError ? (
        <p
          role="alert"
          className="rounded-xl border border-outline bg-surface-container px-4 py-3 font-body text-[13px] text-on-surface"
        >
          {saveError} Your draft is safe on this device.
        </p>
      ) : null}

      {conflictPaused ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-3"
        >
          <p className="font-body text-[13px] text-on-surface">
            This day was updated on another tab or device.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!conflictEntry}
              onClick={() => {
                const serverEntry = conflictRef.current ?? conflictEntry;
                if (!serverEntry) return;
                replaceFromServer(serverEntry);
                conflictRef.current = null;
                conflictPausedRef.current = false;
                setConflictEntry(null);
                setConflictPaused(false);
              }}
              className={`rounded-full border border-outline bg-surface px-4 py-1.5 font-body text-[12px] font-medium text-on-surface ${FOCUS_CLASS}`}
            >
              Load latest
            </button>
            <button
              type="button"
              onClick={() => {
                const serverEntry = conflictRef.current ?? conflictEntry;
                conflictRef.current = null;
                conflictPausedRef.current = false;
                setConflictEntry(null);
                setConflictPaused(false);
                void enqueueJournalDay(selectedDate, () =>
                  persist(false, {
                    forceOverwrite: true,
                    expectedRevision: serverEntry ? entryRevision(serverEntry) : undefined,
                  }),
                );
              }}
              className={`rounded-full border border-outline-subtle px-4 py-1.5 font-body text-[12px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Keep mine
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-2.5 font-body text-[13px] text-on-surface">
          {error}
        </p>
      ) : null}

      {/* Paper-First Writing Canvas */}
      <div className="flex flex-col gap-3">
        <label htmlFor={`${uid}-paper`} className="sr-only">
          Journal entry for {formatDateLong(selectedDate)}
        </label>
        <textarea
          id={`${uid}-paper`}
          ref={editorRef}
          value={draft.markdown}
          maxLength={40000}
          readOnly={locked}
          onChange={(e) => update({ markdown: e.target.value })}
          onKeyDown={onEditorKeyDown}
          placeholder="What's on your mind today?"
          style={{ fieldSizing: 'content' } as React.CSSProperties}
          className={`block min-h-[240px] w-full resize-none bg-transparent font-body text-[16px] leading-[1.75] text-on-surface placeholder:text-on-surface-muted/70 focus:outline-none`}
        />

        {/* Gentle Starter Prompts — shown ONLY while the page is blank */}
        {isEmptyPage ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt.label}
                type="button"
                title={prompt.hint}
                onClick={() => insertStarterPrompt(prompt.markdown)}
                className={`rounded-full border border-outline-subtle bg-surface-container-low/70 px-3 py-1.5 font-body text-[12px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                {prompt.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Compact Quick Thoughts Stream */}
      <JournalQuickThoughts
        selectedDate={selectedDate}
        todayDate={todayDate}
        timezone={data.timezone}
        bullets={bullets}
        busy={busy}
        undo={undo}
        sentTaskIds={sentTaskIds}
        onAdd={handleAddThought}
        onSaveEdit={handleSaveThoughtEdit}
        onPromote={handlePromoteThought}
        onSendToTask={handleSendThoughtToTask}
        onDelete={handleDeleteThought}
        onUndo={handleUndoThought}
        onDismissUndo={() => setUndo(null)}
        onSelectTag={onSelectTag}
      />

      {/* Visual Day History — Screenshots + Timeline of Focus, Tasks & Thoughts */}
      <DayHistorySnapsPanel
        mode="day"
        selectedDate={selectedDate}
        timezone={data.timezone}
        initialSnapId={initialSnapId}
        studySessions={day.studySessions}
        tasksCompleted={day.tasksCompleted}
        quickNotes={bullets}
      />

      {/* Gentle 1-Tap Check-In Footer (BELOW your writing, never blocking it) */}
      <footer className="flex flex-col gap-3 border-t border-outline-subtle/70 pt-5">
        {!showCheckInBody ? (
          <button
            type="button"
            onClick={() => setSimpleCheckInOpen(true)}
            className={`self-start rounded-full border border-outline-subtle px-3 py-1.5 font-body text-[12px] text-on-surface-muted hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
          >
            + Add check-in
          </button>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 font-mono text-[11px] text-on-surface-muted">Feeling</span>
              {moods.map((mood) => {
                const active = draft.mood === mood;
                return (
                  <button
                    key={mood}
                    type="button"
                    aria-pressed={active}
                    onClick={() => update({ mood: active ? null : mood })}
                    className={`min-h-8 rounded-full border px-3 font-body text-[12px] transition-colors ${FOCUS_CLASS} ${
                      active
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    {mood}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span className="mr-1 font-mono text-[11px] text-on-surface-muted">Day</span>
                {JOURNAL_RATINGS.map((n) => {
                  const active = draft.day_rating === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={active}
                      aria-label={`Day rating ${n} of 5`}
                      onClick={() => update({ day_rating: active ? null : n })}
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-full border font-mono text-[12px] tabular-nums transition-colors ${FOCUS_CLASS} ${
                        active
                          ? 'border-on-surface bg-on-surface text-background'
                          : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>

              {!simpleMode ? (
                <button
                  type="button"
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen((prev) => !prev)}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 font-body text-[12px] text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  <span>{detailsOpen ? 'Hide details' : '+ Details'}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${detailsOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
            </div>

            {!simpleMode && detailsOpen ? (
              <div className="mt-1 flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-3.5">
                <div className="flex flex-wrap items-center gap-4">
                  <MiniRating
                    label="Energy"
                    value={draft.energy_level}
                    onChange={(energy_level) => update({ energy_level })}
                  />
                  <MiniRating
                    label="Focus"
                    value={draft.focus_level}
                    onChange={(focus_level) => update({ focus_level })}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 font-mono text-[11px] text-on-surface-muted">Tags</span>
                  {draft.tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full border border-outline-subtle bg-surface px-2.5 py-0.5 font-mono text-[11px] text-on-surface-variant"
                    >
                      #{tag}
                      <button
                        type="button"
                        aria-label={`Remove tag ${tag}`}
                        onClick={() => update({ tags: draft.tags.filter((t) => t !== tag) })}
                        className="text-on-surface-muted hover:text-on-surface"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    maxLength={33}
                    list={`${uid}-tags`}
                    value={tagText}
                    placeholder="#add-tag"
                    disabled={draft.tags.length >= 15}
                    onChange={(e) => {
                      syncRef.current.tagText = e.target.value;
                      setTagText(e.target.value);
                    }}
                    onBlur={() => {
                      if (!syncRef.current.tagText) return;
                      commitPendingTag();
                      if (!draftsEqual(syncRef.current.draft, syncRef.current.saved)) schedule();
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ',') && !isImeComposing(e)) {
                        e.preventDefault();
                        commitPendingTag();
                        if (!draftsEqual(syncRef.current.draft, syncRef.current.saved)) schedule();
                      }
                    }}
                    className={`h-8 w-28 rounded-full border border-outline-subtle bg-surface px-2.5 font-mono text-[12px] text-on-surface placeholder:text-on-surface-muted ${FOCUS_CLASS}`}
                  />
                  <datalist id={`${uid}-tags`}>
                    {tagSuggestions.map((tag) => (
                      <option key={tag} value={tag} />
                    ))}
                  </datalist>
                </div>
              </div>
            ) : null}
          </>
        )}
      </footer>
    </article>
  );
}

function MiniRating({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="font-mono text-[11px] text-on-surface-muted">{label}</span>
      {JOURNAL_RATINGS.map((n) => {
        const active = value === n;
        return (
          <button
            key={n}
            type="button"
            aria-pressed={active}
            aria-label={`${label} ${n} of 5`}
            onClick={() => onChange(active ? null : n)}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full border font-mono text-[11px] tabular-nums ${FOCUS_CLASS} ${
              active
                ? 'border-on-surface bg-on-surface text-background'
                : 'border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface'
            }`}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}
