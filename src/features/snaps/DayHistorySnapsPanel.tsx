'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type ClipboardEvent,
} from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  ImagePlus,
  Search,
  Sparkles,
} from 'lucide-react';
import { CARD_CLASS, FOCUS_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';
import { formatDateLong, formatMinutes } from '@/lib/format';
import type {
  DesktopSnapItem,
  QuickNoteItem,
  StudySession,
  Task,
} from '@/types/os';
import { SnapLightbox } from './SnapLightbox';

export type DayHistoryEvent =
  | {
      kind: 'snap';
      id: string;
      timestampMs: number;
      timeIso: string;
      snap: DesktopSnapItem;
    }
  | {
      kind: 'focus';
      id: string;
      timestampMs: number;
      timeIso: string;
      subject: string;
      durationMin: number;
      isLockIn: boolean;
    }
  | {
      kind: 'task';
      id: string;
      timestampMs: number;
      timeIso: string;
      title: string;
      isPriority: boolean;
    }
  | {
      kind: 'note';
      id: string;
      timestampMs: number;
      timeIso: string;
      text: string;
    };

export function buildDayTimelineEvents(input: {
  snaps: readonly DesktopSnapItem[];
  studySessions?: readonly StudySession[];
  tasksCompleted?: readonly Task[];
  quickNotes?: readonly QuickNoteItem[];
}): DayHistoryEvent[] {
  const events: DayHistoryEvent[] = [];

  for (const snap of input.snaps) {
    const ms = Date.parse(snap.capturedAt);
    events.push({
      kind: 'snap',
      id: `snap-${snap.id}`,
      timestampMs: Number.isFinite(ms) ? ms : 0,
      timeIso: snap.capturedAt,
      snap,
    });
  }

  for (const session of input.studySessions ?? []) {
    const iso = session.started_at || session.created_at;
    const ms = Date.parse(iso);
    events.push({
      kind: 'focus',
      id: `focus-${session.id}`,
      timestampMs: Number.isFinite(ms) ? ms : 0,
      timeIso: iso,
      subject: session.subject,
      durationMin: session.duration_min,
      isLockIn: session.is_lock_in === true,
    });
  }

  for (const task of input.tasksCompleted ?? []) {
    const iso = task.completed_at || task.updated_at || task.created_at;
    const ms = Date.parse(iso);
    events.push({
      kind: 'task',
      id: `task-${task.id}`,
      timestampMs: Number.isFinite(ms) ? ms : 0,
      timeIso: iso,
      title: task.title,
      isPriority: task.is_priority === true,
    });
  }

  for (const note of input.quickNotes ?? []) {
    const ms = Date.parse(note.created_at);
    events.push({
      kind: 'note',
      id: `note-${note.id}`,
      timestampMs: Number.isFinite(ms) ? ms : 0,
      timeIso: note.created_at,
      text: note.text,
    });
  }

  events.sort((a, b) => b.timestampMs - a.timestampMs);
  return events;
}

function formatClock(iso: string, timezone: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

function hasNativeDesktopBridge(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as unknown as { malexDesktop?: { send?: (t: string, p?: unknown) => void } })
    .malexDesktop;
  return typeof bridge?.send === 'function';
}

function triggerNativeMacSnap() {
  if (typeof window === 'undefined') return;
  const bridge = (window as unknown as { malexDesktop?: { send?: (t: string, p?: unknown) => void } })
    .malexDesktop;
  bridge?.send?.('openSnap', {});
}

const EMPTY_STUDY_SESSIONS: StudySession[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_QUICK_NOTES: QuickNoteItem[] = [];
const SUBSCRIBE_NOOP = () => () => {};

interface DayHistorySnapsPanelProps {
  mode: 'day' | 'compact' | 'gallery';
  selectedDate: string;
  timezone: string;
  initialSnapId?: string | null;
  studySessions?: StudySession[];
  tasksCompleted?: Task[];
  quickNotes?: QuickNoteItem[];
  onOpenDay?: (dayDate: string) => void;
}

export function DayHistorySnapsPanel({
  mode,
  selectedDate,
  timezone,
  initialSnapId = null,
  studySessions = EMPTY_STUDY_SESSIONS,
  tasksCompleted = EMPTY_TASKS,
  quickNotes = EMPTY_QUICK_NOTES,
  onOpenDay,
}: DayHistorySnapsPanelProps) {
  const fetchKey = `${mode}:${selectedDate}`;
  const [snaps, setSnaps] = useState<DesktopSnapItem[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapSelection, setSnapSelection] = useState<{
    fromInitial: string | null;
    id: string | null;
  }>({ fromInitial: initialSnapId, id: initialSnapId });
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [galleryQuery, setGalleryQuery] = useState('');
  const [expandedClusters, setExpandedClusters] = useState<Set<string>>(() => new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loading = loadedKey !== fetchKey;
  const desktopBridgeReady = useSyncExternalStore(
    SUBSCRIBE_NOOP,
    hasNativeDesktopBridge,
    () => false,
  );
  const activeSnapId =
    snapSelection.fromInitial === initialSnapId ? snapSelection.id : initialSnapId;
  const setActiveSnapId = useCallback(
    (nextId: string | null) => {
      setSnapSelection({ fromInitial: initialSnapId, id: nextId });
    },
    [initialSnapId],
  );

  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const endpoint =
      mode === 'gallery'
        ? '/api/desktop/snaps?days=30&limit=80'
        : `/api/desktop/snaps?date=${encodeURIComponent(selectedDate)}&limit=50`;

    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not load screenshots.');
        const json = (await res.json()) as { ok?: boolean; snaps?: DesktopSnapItem[] };
        if (controller.signal.aborted) return;
        setSnaps(json.snaps ?? []);
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load screenshots.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedKey(fetchKey);
      });

    return () => controller.abort();
  }, [fetchKey, mode, refreshNonce, selectedDate]);

  // Live refresh when Mac app captures/syncs a new screenshot
  useEffect(() => {
    function onDesktopEvent(event: Event) {
      const detail = (event as CustomEvent<{ name?: string }>).detail;
      if (detail?.name === 'ocrSaved' || detail?.name === 'actionCompleted') {
        setRefreshNonce((n) => n + 1);
      }
    }
    window.addEventListener('malex-desktop', onDesktopEvent);
    return () => window.removeEventListener('malex-desktop', onDesktopEvent);
  }, []);

  async function uploadImageFile(file: File) {
    if (!file.type.startsWith('image/')) {
      setError('Choose a PNG, JPEG, or WebP screenshot.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('dayDate', selectedDate);
      form.append('sourceApp', desktopBridgeReady ? 'MalexOS' : 'Web');
      form.append('destination', mode === 'compact' ? 'web' : 'journal');
      const res = await fetch('/api/desktop/snaps', { method: 'POST', body: form });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; snap?: DesktopSnapItem; error?: string }
        | null;
      if (!res.ok || !json?.snap) {
        throw new Error(json?.error || 'Could not upload screenshot.');
      }
      const created = json.snap;
      setSnaps((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setActiveSnapId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload screenshot.');
    } finally {
      setUploading(false);
    }
  }

  function onFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void uploadImageFile(file);
  }

  function onPaste(e: ClipboardEvent<HTMLElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void uploadImageFile(file);
          return;
        }
      }
    }
  }

  const timelineEvents = useMemo(
    () =>
      buildDayTimelineEvents({
        snaps,
        studySessions,
        tasksCompleted,
        quickNotes,
      }),
    [quickNotes, snaps, studySessions, tasksCompleted],
  );

  const filteredGallerySnaps = useMemo(() => {
    const q = galleryQuery.trim().toLowerCase();
    if (!q) return snaps;
    return snaps.filter((snap) => {
      const hay = `${snap.note} ${snap.ocrExcerpt ?? ''} ${snap.sourceApp} ${snap.domain ?? ''} ${snap.dayDate}`.toLowerCase();
      return hay.includes(q);
    });
  }, [galleryQuery, snaps]);

  const galleryByDay = useMemo(() => {
    const map = new Map<string, DesktopSnapItem[]>();
    for (const snap of filteredGallerySnaps) {
      const list = map.get(snap.dayDate) ?? [];
      list.push(snap);
      map.set(snap.dayDate, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filteredGallerySnaps]);

  const handleUpdated = useCallback((updated: DesktopSnapItem) => {
    setSnaps((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  }, []);

  const handleDeleted = useCallback((deletedId: string) => {
    setSnaps((prev) => prev.filter((item) => item.id !== deletedId));
  }, []);

  const toggleCluster = useCallback((clusterKey: string) => {
    setExpandedClusters((prev) => {
      const next = new Set(prev);
      if (next.has(clusterKey)) next.delete(clusterKey);
      else next.add(clusterKey);
      return next;
    });
  }, []);

  const collapseSnapsForGrid = useCallback(
    (list: DesktopSnapItem[]) => {
      const entries: Array<{ snap: DesktopSnapItem; clusterKey: string | null; hiddenCount: number }> = [];
      const seenCluster = new Map<string, number>();
      for (const snap of list) {
        const cid = snap.clusterId;
        if (!cid) {
          entries.push({ snap, clusterKey: null, hiddenCount: 0 });
          continue;
        }
        const key = `${snap.dayDate}:${cid}`;
        const firstIdx = seenCluster.get(key);
        if (firstIdx == null) {
          seenCluster.set(key, entries.length);
          entries.push({ snap, clusterKey: key, hiddenCount: 0 });
        } else if (expandedClusters.has(key)) {
          entries.push({ snap, clusterKey: key, hiddenCount: 0 });
        } else {
          entries[firstIdx] = {
            ...entries[firstIdx],
            hiddenCount: entries[firstIdx].hiddenCount + 1,
          };
        }
      }
      return entries;
    },
    [expandedClusters],
  );

  const uploadControls = (
    <div className="flex flex-wrap items-center gap-1.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={onFileSelected}
        className="sr-only"
      />
      {desktopBridgeReady ? (
        <button
          type="button"
          onClick={triggerNativeMacSnap}
          className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] text-on-surface transition-colors hover:border-outline hover:bg-surface-container-high ${FOCUS_CLASS}`}
        >
          <Camera className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Snap Mac</span>
          <span className="font-mono text-[10px] text-on-surface-muted">⌘⇧R</span>
        </button>
      ) : null}
      <button
        type="button"
        disabled={uploading}
        onClick={() => fileInputRef.current?.click()}
        className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] text-on-surface-variant transition-colors hover:border-outline hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`}
      >
        <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{uploading ? 'Uploading…' : 'Add image'}</span>
      </button>
    </div>
  );

  // MODE 1: Searchable 30-day visual Snaps Gallery (Journal Timeline)
  if (mode === 'gallery') {
    return (
      <section onPaste={onPaste} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={galleryQuery}
              onChange={(e) => setGalleryQuery(e.target.value)}
              placeholder="Search screenshots by note, app, domain, or OCR text…"
              className={`min-h-10 w-full rounded-xl border border-outline-subtle bg-surface-container-low py-2 pr-4 pl-10 font-body text-[13px] text-on-surface placeholder:text-on-surface-muted focus:border-outline ${FOCUS_CLASS}`}
            />
          </div>
          {uploadControls}
        </div>

        {error ? (
          <p role="alert" className="font-body text-[13px] text-recovery-amber">
            {error}
          </p>
        ) : null}

        {loading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="aspect-[16/10] animate-pulse rounded-xl border border-outline-subtle bg-surface"
              />
            ))}
          </div>
        ) : galleryByDay.length === 0 ? (
          <div className="rounded-2xl border border-outline-subtle bg-surface/70 px-6 py-10 text-center">
            <p className="font-body text-[14px] text-on-surface-variant">
              {galleryQuery.trim()
                ? 'No screenshots match your search.'
                : 'No synced screenshots yet. Press ⌘⇧R on your Mac or upload/paste an image to start your visual day history.'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {galleryByDay.map(([dayDate, daySnaps]) => (
              <div key={dayDate} className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenDay?.(dayDate)}
                    className={`font-headline text-[16px] text-on-surface hover:underline ${FOCUS_CLASS}`}
                  >
                    {formatDateLong(dayDate)}
                  </button>
                  <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {daySnaps.length} {daySnaps.length === 1 ? 'snap' : 'snaps'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {collapseSnapsForGrid(daySnaps).map(({ snap, clusterKey, hiddenCount }) => (
                    <SnapThumbnailCard
                      key={snap.id}
                      snap={snap}
                      timezone={timezone}
                      clusterHiddenCount={hiddenCount}
                      clusterExpanded={clusterKey ? expandedClusters.has(clusterKey) : false}
                      onToggleCluster={clusterKey ? () => toggleCluster(clusterKey) : undefined}
                      onOpen={() => setActiveSnapId(snap.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <SnapLightbox
          snaps={filteredGallerySnaps}
          activeId={activeSnapId}
          timezone={timezone}
          onSelectId={setActiveSnapId}
          onUpdated={handleUpdated}
          onDeleted={handleDeleted}
        />
      </section>
    );
  }

  // MODE 2: Compact Today Visual Log Card (Lock-In /today workbench)
  if (mode === 'compact') {
    const visibleSnaps = snaps.slice(0, 6);
    return (
      <section onPaste={onPaste} className={`${CARD_CLASS} flex flex-col gap-3.5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-headline text-[16px] leading-5 text-on-surface">
              Visual Day Log
            </h2>
            <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">
              Screenshots &amp; snaps sync here live from your Mac (⌘⇧R) or paste (⌘V).
            </p>
          </div>
          {uploadControls}
        </div>

        {error ? (
          <p role="alert" className="font-body text-[12px] text-recovery-amber">
            {error}
          </p>
        ) : null}

        {loading ? (
          <div className="grid grid-cols-3 gap-2.5">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="aspect-[16/10] animate-pulse rounded-lg border border-outline-subtle bg-surface-container-low"
              />
            ))}
          </div>
        ) : visibleSnaps.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-outline-subtle bg-surface-container-low/50 px-4 py-3.5">
            <p className="font-body text-[13px] text-on-surface-muted">
              No screenshots captured today yet. Take a Snap on Mac or paste an image to keep visual proof of your work.
            </p>
            <Link href="/snaps" className={SECONDARY_PILL_CLASS}>
              Browse history
            </Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {visibleSnaps.map((snap) => (
                <SnapThumbnailCard
                  key={snap.id}
                  snap={snap}
                  timezone={timezone}
                  compact
                  onOpen={() => setActiveSnapId(snap.id)}
                />
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5 font-mono text-[11px] text-on-surface-muted">
              <span>
                {snaps.length} {snaps.length === 1 ? 'screenshot' : 'screenshots'} today
              </span>
              <Link
                href={`/journal?date=${encodeURIComponent(selectedDate)}`}
                className={`text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Open full day history →
              </Link>
            </div>
          </>
        )}

        <SnapLightbox
          snaps={snaps}
          activeId={activeSnapId}
          timezone={timezone}
          onSelectId={setActiveSnapId}
          onUpdated={handleUpdated}
          onDeleted={handleDeleted}
        />
      </section>
    );
  }

  // MODE 3: Full Day History & Screenshots inside /journal Write Page
  const visibleEvents = showAllTimeline ? timelineEvents : timelineEvents.slice(0, 8);
  const hiddenEventsCount = Math.max(0, timelineEvents.length - visibleEvents.length);

  return (
    <section
      onPaste={onPaste}
      aria-label="Day screenshots and activity history"
      className="flex flex-col gap-4 border-t border-outline-subtle/70 pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-headline text-[16px] leading-5 text-on-surface">
            Screenshots &amp; Day History
          </h2>
          <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">
            Visual captures, Lock-In blocks, completed tasks, and notes for this day.
          </p>
        </div>
        {uploadControls}
      </div>

      {error ? (
        <p role="alert" className="font-body text-[12px] text-recovery-amber">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="aspect-[16/10] animate-pulse rounded-xl border border-outline-subtle bg-surface-container-low"
            />
          ))}
        </div>
      ) : snaps.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {snaps.map((snap) => (
            <SnapThumbnailCard
              key={snap.id}
              snap={snap}
              timezone={timezone}
              onOpen={() => setActiveSnapId(snap.id)}
            />
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-outline-subtle bg-surface-container-low/40 px-4 py-3 font-body text-[13px] text-on-surface-muted">
          No screenshots saved for this day yet. Press <span className="font-mono text-[12px] text-on-surface-variant">⌘⇧R</span> on Mac, paste an image here, or click Add image.
        </p>
      )}

      {timelineEvents.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-on-surface-muted">
              Day Activity Log · {timelineEvents.length}
            </span>
          </div>
          <ol className="flex flex-col divide-y divide-outline-subtle/60 rounded-xl border border-outline-subtle bg-surface-container-low/40">
            {visibleEvents.map((event) => (
              <li key={event.id} className="flex items-start gap-3 px-3.5 py-2.5">
                <span className="w-14 shrink-0 pt-0.5 font-mono text-[11px] tabular-nums text-on-surface-muted">
                  {formatClock(event.timeIso, timezone)}
                </span>
                {event.kind === 'snap' ? (
                  <button
                    type="button"
                    onClick={() => setActiveSnapId(event.snap.id)}
                    className={`flex min-w-0 flex-1 items-center gap-3 text-left hover:opacity-90 ${FOCUS_CLASS}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={event.snap.imageUrl}
                      alt={event.snap.note || `Screenshot from ${event.snap.sourceApp}`}
                      loading="lazy"
                      className="h-10 w-16 shrink-0 rounded-md border border-outline-subtle object-cover bg-surface-container-lowest"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-body text-[13px] text-on-surface">
                        {event.snap.note || event.snap.ocrExcerpt || `Snap from ${event.snap.sourceApp}`}
                      </p>
                      <p className="truncate font-mono text-[11px] text-on-surface-muted">
                        Screenshot · {event.snap.sourceApp}
                        {event.snap.domain ? ` · ${event.snap.domain}` : ''}
                      </p>
                    </div>
                  </button>
                ) : event.kind === 'focus' ? (
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-recovery-green" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate font-body text-[13px] text-on-surface">
                        {event.subject}
                      </p>
                      <p className="font-mono text-[11px] text-on-surface-muted">
                        {event.isLockIn ? 'Lock-In' : 'Focus'} · {formatMinutes(event.durationMin)}
                      </p>
                    </div>
                  </div>
                ) : event.kind === 'task' ? (
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-recovery-green" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate font-body text-[13px] text-on-surface">
                        {event.title}
                      </p>
                      <p className="font-mono text-[11px] text-on-surface-muted">
                        {event.isPriority ? 'MIT completed' : 'Task completed'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-on-surface-muted" aria-hidden="true" />
                    <p className="line-clamp-2 font-body text-[13px] text-on-surface-variant">
                      {event.text}
                    </p>
                  </div>
                )}
              </li>
            ))}
          </ol>
          {hiddenEventsCount > 0 || showAllTimeline ? (
            <button
              type="button"
              onClick={() => setShowAllTimeline((prev) => !prev)}
              className={`self-start font-mono text-[11px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              {showAllTimeline ? 'Show fewer events' : `Show +${hiddenEventsCount} more events`}
            </button>
          ) : null}
        </div>
      ) : null}

      <SnapLightbox
        snaps={snaps}
        activeId={activeSnapId}
        timezone={timezone}
        onSelectId={setActiveSnapId}
        onUpdated={handleUpdated}
        onDeleted={handleDeleted}
      />
    </section>
  );
}

function SnapThumbnailCard({
  snap,
  timezone,
  compact = false,
  clusterHiddenCount = 0,
  clusterExpanded = false,
  onToggleCluster,
  onOpen,
}: {
  snap: DesktopSnapItem;
  timezone: string;
  compact?: boolean;
  clusterHiddenCount?: number;
  clusterExpanded?: boolean;
  onToggleCluster?: () => void;
  onOpen: () => void;
}) {
  const caption = snap.note || snap.ocrExcerpt || snap.sourceApp;
  return (
    <div className="relative flex flex-col overflow-hidden rounded-xl border border-outline-subtle bg-surface-container-low transition-colors hover:border-outline">
      <button
        type="button"
        onClick={onOpen}
        className={`group flex flex-1 flex-col text-left ${FOCUS_CLASS}`}
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-surface-container-lowest">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={snap.imageUrl}
            alt={caption}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
          <span className="absolute right-1.5 bottom-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-on-surface">
            {formatClock(snap.capturedAt, timezone)}
          </span>
        </div>
      <div className="flex flex-col gap-0.5 px-2.5 py-2">
        <p className="truncate font-body text-[12px] font-medium text-on-surface">
          {caption}
        </p>
        {!compact ? (
          <p className="flex items-center gap-1 truncate font-mono text-[10px] text-on-surface-muted">
            <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {snap.sourceApp}
              {snap.domain ? ` · ${snap.domain}` : ''}
            </span>
          </p>
        ) : null}
        </div>
      </button>
      {onToggleCluster && (clusterHiddenCount > 0 || clusterExpanded) ? (
        <button
          type="button"
          onClick={onToggleCluster}
          className={`border-t border-outline-subtle/70 bg-surface px-2.5 py-1 text-left font-mono text-[10px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
        >
          {clusterExpanded ? 'Collapse session stack' : `+${clusterHiddenCount} similar in session`}
        </button>
      ) : null}
    </div>
  );
}
