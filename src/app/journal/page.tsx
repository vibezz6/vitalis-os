'use client';

import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import { StudyQuickLogger } from '@/components/StudyQuickLogger';
import { WaterBottleCard } from '@/components/WaterBottleCard';
import { isoWeekStartMonday, shiftDayDate } from '@/lib/analytics/insights';
import {
  extractInlineTags,
  formatBottleAmount,
  formatDateInTimeZone,
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatMinutes,
  formatTime24,
  formatTimeShort,
  getHourInTimeZone,
  getRecoveryColorClass,
  getTimeOfDayFromHour,
  splitInlineTags,
} from '@/lib/format';
import type {
  DailyEntry,
  DaySummary,
  Experiment,
  ExperimentDay,
  OSPayload,
  QuickNoteItem,
  TimeOfDay,
  WhoopWorkout,
} from '@/types/os';

interface DayDraft {
  markdown: string;
  day_rating: number | null;
  mood: string | null;
  energy_level: number | null;
  focus_level: number | null;
  tags: string[];
  pinned: boolean;
}

interface DraftBackup extends DayDraft {
  baseRevision: number;
}

type EditorMode = 'write' | 'read';
type DayView = 'workspace' | 'timeline';

type UndoBanner =
  | { kind: 'delete'; bullet: QuickNoteItem }
  | { kind: 'promote'; bullet: QuickNoteItem; previousMarkdown: string; promotedMarkdown: string };

const AUTOSAVE_DELAY_MS = 1200;
const EDITOR_MIN_HEIGHT = 200;

const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const MOODS = ['Focused', 'Calm', 'High Energy', 'Steady', 'Tired'];
const RATING_VALUES = [1, 2, 3, 4, 5];

const PROMPT_TEMPLATES: Array<{ label: string; markdown: string }> = [
  {
    label: 'Morning Intent',
    markdown: '## Morning Intent\n\n### Priorities\n- \n\n### How I want to work today\n',
  },
  {
    label: 'Post-Session',
    markdown: '## Post-Session\n\n### What went well\n- \n\n### What to adjust next time\n',
  },
  {
    label: 'Evening Review',
    markdown: '## Evening Review\n\n### Wins\n- \n\n### Lessons\n- \n\n### Tomorrow\n',
  },
];

const inputClass =
  'min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] sm:text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline';
const quietButtonClass =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-50';
const textButtonClass =
  'inline-flex min-h-11 items-center justify-center rounded-full px-2 font-body text-xs text-on-surface-muted transition-colors duration-100 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-40';
const chevronButtonClass =
  'inline-flex h-11 w-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-30';
const archivePillClass =
  'rounded-full bg-surface-container-high px-2 py-0.5 font-mono text-[11px] tabular-nums';
const editorSurfaceClass =
  'block w-full max-w-none min-h-[200px] rounded-xl border border-outline-subtle bg-surface-container-lowest/60 px-4 py-3 font-body text-[16px] sm:text-[14px] leading-[26px] text-on-surface';
const inlineTagPillClass =
  'inline-block rounded-full border border-outline-subtle bg-surface-container-low px-1.5 py-px font-mono text-[11px] text-on-surface-variant';
const viewToggleWrapClass =
  'inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5';

function chipClass(active: boolean): string {
  return `inline-flex min-h-11 items-center rounded-full border px-3 py-1 font-body text-xs transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-40 ${
    active
      ? 'border-primary bg-primary text-on-primary'
      : 'border-outline-subtle bg-surface-container text-on-surface-variant hover:text-on-surface'
  }`;
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isValidDay(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
  const dt = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

function shiftDay(dayDate: string, delta: number): string {
  return new Date(Date.parse(`${dayDate}T12:00:00Z`) + delta * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function isTimeOfDay(value: string | null | undefined): value is TimeOfDay {
  return value === 'morning' || value === 'afternoon' || value === 'evening' || value === 'night';
}

function workoutTimeOfDay(w: WhoopWorkout, timeZone: string): TimeOfDay {
  if (isTimeOfDay(w.time_of_day)) return w.time_of_day;
  const ms = Date.parse(w.start_time);
  if (!Number.isFinite(ms)) return 'morning';
  const offset = w.timezone_offset?.trim() ?? '';
  if (offset === 'Z' || offset === 'UTC') return getTimeOfDayFromHour(new Date(ms).getUTCHours());
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (match) {
    const minutes = (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
    return getTimeOfDayFromHour(new Date(ms + minutes * 60_000).getUTCHours());
  }
  return getTimeOfDayFromHour(getHourInTimeZone(w.start_time, timeZone));
}

function isComposing(e: KeyboardEvent<HTMLElement>): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

function isImeSafeEnter(e: KeyboardEvent<HTMLInputElement>): boolean {
  return e.key === 'Enter' && !isComposing(e);
}

function experimentInterventionEnd(experiment: Experiment): string {
  return shiftDayDate(experiment.start_date, experiment.duration_days - 1);
}

function collectExperimentDates(
  experiments: Experiment[],
  experimentDays: ExperimentDay[],
): Set<string> {
  const dates = new Set<string>();
  for (const experiment of experiments) {
    const end = experimentInterventionEnd(experiment);
    let cursor = experiment.start_date;
    let guard = 0;
    while (cursor <= end && guard < 400) {
      dates.add(cursor);
      cursor = shiftDayDate(cursor, 1);
      guard += 1;
    }
  }
  for (const day of experimentDays) dates.add(day.day_date);
  return dates;
}

function experimentsCoveringDate(experiments: Experiment[], dayDate: string): Experiment[] {
  return experiments.filter((experiment) => {
    const end = experimentInterventionEnd(experiment);
    return dayDate >= experiment.start_date && dayDate <= end;
  });
}

function experimentDayLog(
  experimentDays: ExperimentDay[],
  experimentId: string,
  dayDate: string,
): ExperimentDay | null {
  return (
    experimentDays.find((day) => day.experiment_id === experimentId && day.day_date === dayDate) ??
    null
  );
}

async function journalRequest<T>(
  method: 'POST' | 'PATCH',
  body: Record<string, unknown>,
  keepalive = false,
): Promise<T> {
  const payload = JSON.stringify(body);
  const res = await fetch('/api/journal', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: keepalive && payload.length < 30_000,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'Unable to update this journal entry.');
  return json;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.';
}

function entryRevision(entry: DailyEntry | null | undefined): number {
  if (!entry || entry.id.startsWith('pending-')) return 0;
  return entry.revision ?? 0;
}

function draftFromEntry(entry: DailyEntry | null): DayDraft {
  return {
    markdown: entry?.journal_markdown ?? '',
    day_rating: entry?.day_rating ?? null,
    mood: entry?.mood ?? null,
    energy_level: entry?.energy_level ?? null,
    focus_level: entry?.focus_level ?? null,
    tags: entry?.tags ?? [],
    pinned: Boolean(entry?.pinned),
  };
}

function draftsEqual(a: DayDraft, b: DayDraft): boolean {
  return (
    a.markdown === b.markdown &&
    a.day_rating === b.day_rating &&
    a.mood === b.mood &&
    a.energy_level === b.energy_level &&
    a.focus_level === b.focus_level &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, i) => tag === b.tags[i]) &&
    a.pinned === b.pinned
  );
}

function deepFieldsMatchSaved(
  serverEntry: DailyEntry,
  saved: DayDraft,
  savedPinned: boolean,
): boolean {
  return (
    draftsEqual(draftFromEntry(serverEntry), saved) && Boolean(serverEntry.pinned) === savedPinned
  );
}

function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#/, '').toLowerCase().slice(0, 32);
}

function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = normalizeTag(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    if (result.length === 15) break;
  }
  return result;
}

function collectDistinctEntryTags(entries: DailyEntry[]): string[] {
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const raw of entry.tags ?? []) {
      const tag = normalizeTag(raw);
      if (tag) seen.add(tag);
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

function overlayHydratedMarkdown(
  live: DailyEntry | null,
  hydrated: DailyEntry | null | undefined,
): DailyEntry | null {
  if (!hydrated) return live;
  if (!live) return hydrated;
  if ((live.journal_markdown ?? '').trim() !== '') return live;
  return {
    ...live,
    journal_markdown: hydrated.journal_markdown,
    quick_notes: live.quick_notes.length > 0 ? live.quick_notes : hydrated.quick_notes,
  };
}

function weekdayUtc(dayDate: string): number {
  return new Date(`${dayDate}T12:00:00Z`).getUTCDay();
}

/** Sunday → current week; Monday → previous week; otherwise null. */
function ritualWeekStart(todayDate: string): string | null {
  const currentWeekStart = isoWeekStartMonday(todayDate);
  const dow = weekdayUtc(todayDate);
  if (dow === 0) return currentWeekStart;
  if (dow === 1) return shiftDayDate(currentWeekStart, -7);
  return null;
}

function PanelLoadingCard() {
  return (
    <div
      role="status"
      className="rounded-2xl border border-outline-subtle bg-surface p-8"
    >
      <span className="sr-only">Loading panel…</span>
      <div className="h-24 animate-pulse rounded-xl bg-surface-container-low" aria-hidden="true" />
    </div>
  );
}

const WeeklyReviewPanel = dynamic(
  () => import('@/components/journal/WeeklyReviewPanel').then((mod) => mod.WeeklyReviewPanel),
  { loading: PanelLoadingCard, ssr: false },
);

const DecisionsPanel = dynamic(
  () => import('@/components/journal/DecisionsPanel').then((mod) => mod.DecisionsPanel),
  { loading: PanelLoadingCard, ssr: false },
);

function entryPayload(
  dayDate: string,
  draft: DayDraft,
  expectedRevision?: number,
): Record<string, unknown> {
  return {
    action: 'update_day',
    day_date: dayDate,
    journal_markdown: draft.markdown,
    day_rating: draft.day_rating,
    mood: draft.mood ? draft.mood.trim().slice(0, 32) || null : null,
    energy_level: draft.energy_level,
    focus_level: draft.focus_level,
    tags: cleanTags(draft.tags),
    pinned: draft.pinned,
    ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
  };
}

function backupKey(userId: string, selectedDate: string): string {
  return `malexos:journal-draft:v2:${userId}:${selectedDate}`;
}

function ratingOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
    ? value
    : null;
}

function readBackup(key: string): DraftBackup | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DraftBackup> | null;
    if (!parsed || typeof parsed.markdown !== 'string') return null;
    return {
      markdown: parsed.markdown.slice(0, 40000),
      day_rating: ratingOrNull(parsed.day_rating),
      mood: typeof parsed.mood === 'string' && parsed.mood ? parsed.mood.slice(0, 32) : null,
      energy_level: ratingOrNull(parsed.energy_level),
      focus_level: ratingOrNull(parsed.focus_level),
      tags: Array.isArray(parsed.tags)
        ? cleanTags(parsed.tags.filter((tag): tag is string => typeof tag === 'string'))
        : [],
      pinned: parsed.pinned === true,
      baseRevision: typeof parsed.baseRevision === 'number' ? parsed.baseRevision : 0,
    };
  } catch {
    return null;
  }
}

function writeBackup(key: string, draft: DayDraft, baseRevision: number) {
  const backup: DraftBackup = {
    markdown: draft.markdown,
    day_rating: draft.day_rating,
    mood: draft.mood,
    energy_level: draft.energy_level,
    focus_level: draft.focus_level,
    tags: draft.tags,
    pinned: draft.pinned,
    baseRevision,
  };
  try {
    window.localStorage.setItem(key, JSON.stringify(backup));
  } catch {
    // Storage may be unavailable; autosave still runs from memory.
  }
}

function clearBackup(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore unavailable storage.
  }
}

function stripBackup(backup: DraftBackup): DayDraft {
  const { baseRevision: _baseRevision, ...draft } = backup;
  void _baseRevision;
  return draft;
}

/** Serializes journal writes per day so saves and bullet moves never overlap. */
const confirmedEntries = new Map<string, DailyEntry>();
const dayListeners = new Map<string, Set<(entry: DailyEntry) => void>>();



function publishEntry(key: string, entry: DailyEntry) {
  const known = confirmedEntries.get(key);
  if (known && entryRevision(known) > entryRevision(entry)) return;
  confirmedEntries.set(key, entry);
  dayListeners.get(key)?.forEach((listener) => listener(entry));
}

function newestEntry(...entries: Array<DailyEntry | null | undefined>): DailyEntry | null {
  let best: DailyEntry | null = null;
  for (const entry of entries) {
    if (!entry) continue;
    if (!best || entryRevision(entry) > entryRevision(best)) best = entry;
  }
  return best;
}

function mergeEntry(live: DailyEntry | null, confirmed: DailyEntry | null): DailyEntry | null {
  const best = newestEntry(live, confirmed);
  if (!best || !live || best === live) return best;
  const pending = live.quick_notes.filter(
    (b) => b.pending && !best.quick_notes.some((other) => other.id === b.id),
  );
  return pending.length > 0 ? { ...best, quick_notes: [...best.quick_notes, ...pending] } : best;
}

function dayPreview(entry: DailyEntry | null): string {
  const bullet = entry?.quick_notes[0]?.text.trim();
  if (bullet) return bullet;
  const line = entry?.journal_markdown
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+\.\s+)/, '').trim())
    .find((l) => l.length > 0);
  return line || 'Quiet day — click to add notes';
}

function collectDayTags(day: DaySummary): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (raw: string) => {
    const tag = raw.trim().replace(/^#+/, '').trim().toLowerCase();
    if (!tag || seen.has(tag)) return;
    seen.add(tag);
    result.push(tag);
  };
  for (const tag of day.entry?.tags ?? []) add(tag);
  for (const bullet of day.entry?.quick_notes ?? []) {
    for (const tag of extractInlineTags(bullet.text)) add(tag);
  }
  return result;
}

function matchesQuery(day: DaySummary, query: string, todayDate: string): boolean {
  const entry = day.entry;
  const haystack = [
    day.dayDate,
    formatDateShort(day.dayDate),
    formatDateRelative(day.dayDate, todayDate),
    entry?.journal_markdown ?? '',
    entry?.mood ?? '',
    ...(entry?.quick_notes.map((b) => b.text) ?? []),
    ...(entry?.quick_notes.flatMap((b) => extractInlineTags(b.text)) ?? []),
    ...(entry?.tags ?? []),
    ...collectDayTags(day),
    ...day.studySessions.flatMap((s) => [s.subject, s.topic ?? '', s.notes ?? '']),
  ];
  return haystack.some((value) => value.toLowerCase().includes(query));
}

function journalSnippet(markdown: string): string {
  const line = markdown
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+\.\s+)/, '').trim())
    .find((l) => l.length > 0);
  return line || markdown.trim();
}

function InlineNoteText({
  text,
  onSelectTag,
}: {
  text: string;
  onSelectTag?: (tag: string) => void;
}) {
  const segments = splitInlineTags(text);
  if (segments.length === 0) return text;
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind !== 'tag') {
          return <Fragment key={index}>{segment.value}</Fragment>;
        }
        if (!onSelectTag) {
          return (
            <span key={`${segment.tag}-${index}`} className={inlineTagPillClass}>
              {segment.value}
            </span>
          );
        }
        return (
          <button
            key={`${segment.tag}-${index}`}
            type="button"
            aria-label={`Filter days by #${segment.tag}`}
            onClick={() => onSelectTag(segment.tag)}
            className={`${inlineTagPillClass} align-baseline transition-colors duration-100 hover:border-outline hover:text-on-surface`}
          >
            {segment.value}
          </button>
        );
      })}
    </>
  );
}

function viewToggleButtonClass(active: boolean): string {
  return `min-h-11 rounded-full px-3.5 font-body text-xs transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface ${
    active ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

function appendBlock(base: string, block: string): string {
  const trimmed = base.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}` : block;
}

function findHeading(markdown: string, label: string): number {
  const target = label.toLowerCase();
  let offset = 0;
  for (const line of markdown.split('\n')) {
    const match = /^\s*#{1,6}\s+(.*?)\s*$/.exec(line);
    if (match && match[1].toLowerCase() === target) return offset + line.length;
    offset += line.length + 1;
  }
  return -1;
}

function undoPromotion(current: string, previous: string, promoted: string): string {
  if (current === promoted) return previous;
  const base = previous.trimEnd();
  const inserted = base ? promoted.slice(base.length) : promoted;
  const index = inserted ? current.lastIndexOf(inserted) : -1;
  if (index >= 0) return current.slice(0, index) + current.slice(index + inserted.length);
  return previous;
}

function resizeEditor(el: HTMLTextAreaElement) {
  const scrollY = window.scrollY;
  el.style.height = 'auto';
  const border = el.offsetHeight - el.clientHeight;
  el.style.height = `${Math.max(EDITOR_MIN_HEIGHT, el.scrollHeight + border)}px`;
  if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY });
}

function JournalFallback() {
  return (
    <p role="status" className="py-16 text-center font-body text-sm text-on-surface-muted">
      Loading journal…
    </p>
  );
}

export default function JournalPage() {
  return (
    <AppShell>
      <Suspense fallback={<JournalFallback />}>
        <JournalRoute />
      </Suspense>
    </AppShell>
  );
}

function weekHasData(data: OSPayload, weekStart: string): boolean {
  const weekEnd = shiftDayDate(weekStart, 6);
  return data.dayArchive.some((day) => {
    if (day.dayDate < weekStart || day.dayDate > weekEnd) return false;
    const entry = day.entry;
    const hasEntry = Boolean(
      entry &&
        (entry.quick_notes.length > 0 ||
          entry.journal_markdown.trim() !== '' ||
          entry.day_rating != null ||
          Boolean(entry.mood)),
    );
    return Boolean(
      day.whoop ||
        day.whoopWorkouts.length > 0 ||
        day.workoutSessions.length > 0 ||
        day.hydrationMl > 0 ||
        day.studySessions.length > 0 ||
        day.tasksCompletedCount > 0 ||
        day.habitLoggedCount > 0 ||
        hasEntry,
    );
  });
}

function shouldDefaultToReview(data: OSPayload): boolean {
  const weekStart = ritualWeekStart(data.todayDate);
  if (!weekStart) return false;
  const saved = (data.weeklyReviews ?? []).some((review) => review.week_start_date === weekStart);
  if (saved) return false;
  return weekHasData(data, weekStart);
}

type JournalView = 'days' | 'review' | 'decisions';

function JournalViewSwitch({
  view,
  onChange,
}: {
  view: JournalView;
  onChange: (next: JournalView) => void;
}) {
  return (
    <div role="group" aria-label="Journal view" className={viewToggleWrapClass}>
      <button
        type="button"
        aria-pressed={view === 'days'}
        onClick={() => onChange('days')}
        className={viewToggleButtonClass(view === 'days')}
      >
        Days
      </button>
      <button
        type="button"
        aria-pressed={view === 'review'}
        onClick={() => onChange('review')}
        className={viewToggleButtonClass(view === 'review')}
      >
        Review
      </button>
      <button
        type="button"
        aria-pressed={view === 'decisions'}
        onClick={() => onChange('decisions')}
        className={viewToggleButtonClass(view === 'decisions')}
      >
        Decisions
      </button>
    </div>
  );
}

function JournalRoute() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data, loading, error, refresh } = useOS();
  const requested = searchParams.get('date');
  const requestedView = searchParams.get('view');
  const [override, setOverride] = useState<{ from: string | null; date: string } | null>(null);
  if (override && override.from !== requested) setOverride(null);

  if (!data) {
    if (loading) return <JournalFallback />;
    return (
      <div className="flex flex-col items-center gap-4 py-16">
        <p role="alert" className="font-body text-sm text-on-surface-variant">
          {error ?? 'Journal data is unavailable.'}
        </p>
        <button type="button" className={quietButtonClass} onClick={() => void refresh()}>
          Try again
        </button>
      </div>
    );
  }

  const todayDate = data.todayDate;
  const urlDate = isValidDay(requested) && requested <= todayDate ? requested : todayDate;
  const selectedDate =
    override && override.from === requested && override.date <= todayDate ? override.date : urlDate;

  function selectDate(next: string) {
    if (!isValidDay(next) || next > todayDate || next === selectedDate) return;
    setOverride({ from: requested, date: next });
    router.replace(`/journal?date=${next}`, { scroll: false });
  }

  const view: JournalView =
    requestedView === 'decisions'
      ? 'decisions'
      : requestedView === 'review'
        ? 'review'
        : requestedView === 'days' || requested
          ? 'days'
          : shouldDefaultToReview(data)
            ? 'review'
            : 'days';

  function setView(next: JournalView) {
    if (next === view) return;
    if (next === 'review') {
      router.replace('/journal?view=review', { scroll: false });
      return;
    }
    if (next === 'decisions') {
      router.replace('/journal?view=decisions', { scroll: false });
      return;
    }
    router.replace('/journal?view=days', { scroll: false });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Journal</h1>
        <JournalViewSwitch view={view} onChange={setView} />
      </div>
      {view === 'decisions' ? (
        <DecisionsPanel />
      ) : view === 'review' ? (
        <WeeklyReviewPanel />
      ) : (
        <JournalArchive
          key={data.user.id}
          data={data}
          selectedDate={selectedDate}
          onSelectDate={selectDate}
        />
      )}
    </div>
  );
}

function DatePicker({
  selectedDate,
  todayDate,
  onSelectDate,
}: {
  selectedDate: string;
  todayDate: string;
  onSelectDate: (day: string) => void;
}) {
  const relative = formatDateRelative(selectedDate, todayDate);
  const label =
    relative === 'Today' || relative === 'Yesterday'
      ? `${formatDateShort(selectedDate)} · ${relative}`
      : formatDateShort(selectedDate);

  return (
    <label className="relative inline-flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3 font-mono text-[12px] tabular-nums text-on-surface focus-within:border-outline">
      <span className="truncate">{label}</span>
      <input
        type="date"
        aria-label="Choose journal date"
        value={selectedDate}
        max={todayDate}
        onChange={(e) => onSelectDate(e.target.value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            // The native control still opens on its own.
          }
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 text-[16px] sm:text-[14px]"
      />
    </label>
  );
}

function JournalArchive({
  data,
  selectedDate,
  onSelectDate,
}: {
  data: OSPayload;
  selectedDate: string;
  onSelectDate: (day: string) => void;
}) {
  const uid = useId();
  const { applyEntryUpdate } = useOS();
  const todayDate = data.todayDate;
  const dayArchive = data.dayArchive;
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [loadedDays, setLoadedDays] = useState<Record<string, true>>({});
  const [hydratedDays, setHydratedDays] = useState<Record<string, DailyEntry | null>>({});
  const [remoteError, setRemoteError] = useState<{ day: string; message: string } | null>(null);
  const [remoteAttempt, setRemoteAttempt] = useState(0);

  const showSearch = dayArchive.length > 0;
  const pinnedCount = dayArchive.filter((item) => item.entry?.pinned === true).length;
  const pinnedFilterActive = pinnedOnly && pinnedCount > 0;
  const archivedDay = dayArchive.find((d) => d.dayDate === selectedDate) ?? null;
  const cachedEntry = data.dailyEntries.find((e) => e.day_date === selectedDate) ?? null;
  const oldestEntry = data.dailyEntries[data.dailyEntries.length - 1]?.day_date;
  const hydratedEntry = hydratedDays[selectedDate];
  const bulkMarkdown = (hydratedEntry?.journal_markdown ?? cachedEntry?.journal_markdown ?? '').trim();
  const olderThan14Days = selectedDate < shiftDayDate(todayDate, -14);
  const needsMissingEntry =
    (!cachedEntry || cachedEntry.id.startsWith('pending-')) &&
    data.dailyEntries.length >= 100 &&
    oldestEntry != null &&
    selectedDate < oldestEntry &&
    !loadedDays[selectedDate];
  const needsMarkdownHydration =
    olderThan14Days && bulkMarkdown === '' && hydratedDays[selectedDate] === undefined;
  const needsRemote = needsMissingEntry || needsMarkdownHydration;
  const tagSuggestions = useMemo(
    () => collectDistinctEntryTags(data.dailyEntries),
    [data.dailyEntries],
  );

  useEffect(() => {
    if (!needsRemote) return;
    const controller = new AbortController();
    const day = selectedDate;
    fetch(`/api/journal?date=${encodeURIComponent(day)}&day_date=${encodeURIComponent(day)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load this day.');
        const json = (await res.json()) as {
          entry?: DailyEntry | null;
          entries?: DailyEntry[];
        };
        if (controller.signal.aborted) return;
        const entry =
          json.entry ?? json.entries?.find((item) => item.day_date === day) ?? null;
        if (entry) applyEntryUpdate(entry);
        setLoadedDays((prev) => ({ ...prev, [day]: true }));
        setHydratedDays((prev) => ({ ...prev, [day]: entry }));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setRemoteError({ day, message: errorMessage(err) });
      });
    return () => controller.abort();
  }, [needsRemote, selectedDate, remoteAttempt, applyEntryUpdate]);

  const activeQuery = showSearch ? query.trim().toLowerCase() : '';
  const experimentDates = useMemo(
    () => collectExperimentDates(data.experiments ?? [], data.experimentDays ?? []),
    [data.experiments, data.experimentDays],
  );
  const allTags = useMemo(() => {
    const frequency = new Map<string, number>();
    for (const item of dayArchive) {
      for (const tag of collectDayTags(item)) {
        frequency.set(tag, (frequency.get(tag) ?? 0) + 1);
      }
    }
    return [...frequency.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 12)
      .map(([tag]) => tag);
  }, [dayArchive]);
  const filterTags =
    activeTag && !allTags.includes(activeTag) ? [activeTag, ...allTags].slice(0, 12) : allTags;
  const filteredDays = useMemo(
    () =>
      dayArchive.filter((day) => {
        if (activeQuery && !matchesQuery(day, activeQuery, todayDate)) return false;
        if (activeTag && !collectDayTags(day).includes(activeTag)) return false;
        if (pinnedFilterActive && day.entry?.pinned !== true) return false;
        return true;
      }),
    [dayArchive, activeQuery, activeTag, pinnedFilterActive, todayDate],
  );

  const fallbackStudy = archivedDay
    ? archivedDay.studySessions
    : data.studySessions.filter((s) => s.day_date === selectedDate);
  const fallbackFocusMinutes = fallbackStudy.reduce((acc, s) => acc + s.duration_min, 0);
  const fallbackTasksCompleted = archivedDay
    ? archivedDay.tasksCompleted
    : data.tasks.filter(
        (task) => task.status === 'done' && task.completed_day_date === selectedDate,
      );
  const fallbackHabitLogs = archivedDay
    ? archivedDay.habitLogs
    : data.habitLogs.filter((log) => log.day_date === selectedDate);
  const fallbackHabitCompletedCount = fallbackHabitLogs.filter((log) => log.completed === true).length;
  const fallbackHabitLoggedCount = fallbackHabitLogs.length;
  const resolvedEntry = overlayHydratedMarkdown(archivedDay?.entry ?? cachedEntry, hydratedEntry);
  const day: DaySummary = archivedDay
    ? { ...archivedDay, entry: resolvedEntry }
    : {
        dayDate: selectedDate,
        whoop: data.allHistoryMetrics.find((m) => m.day_date === selectedDate) ?? null,
        whoopWorkouts: data.whoopWorkouts.filter(
          (w) => formatDateInTimeZone(new Date(w.start_time), data.timezone) === selectedDate,
        ),
        workoutSessions: data.workoutSessions.filter((s) => s.day_date === selectedDate),
        hydrationMl: data.hydration.byDay[selectedDate] ?? 0,
        studySessions: fallbackStudy,
        studyMinutes: fallbackFocusMinutes,
        focusMinutes: fallbackFocusMinutes,
        tasksCompleted: fallbackTasksCompleted,
        tasksCompletedCount: fallbackTasksCompleted.length,
        mitCompletedCount: fallbackTasksCompleted.filter((task) => task.is_priority === true).length,
        habitLogs: fallbackHabitLogs,
        habitCompletedCount: fallbackHabitCompletedCount,
        habitLoggedCount: fallbackHabitLoggedCount,
        habitCompletionRate:
          fallbackHabitLoggedCount > 0
            ? Math.round((fallbackHabitCompletedCount / fallbackHabitLoggedCount) * 100) / 100
            : null,
        entry: resolvedEntry,
      };

  const visibleDays =
    !archivedDay && !activeQuery && !activeTag && !pinnedFilterActive
      ? [...filteredDays, day].sort((a, b) => (a.dayDate < b.dayDate ? 1 : -1))
      : filteredDays;

  const remoteFailed = remoteError?.day === selectedDate ? remoteError.message : null;

  function pickFromArchive(next: string) {
    setArchiveOpen(false);
    onSelectDate(next);
  }

  function selectTag(tag: string) {
    setActiveTag((current) => (current === tag ? null : tag));
    setArchiveOpen(true);
  }

  return (
    <div className="flex flex-col gap-4 pt-2">
      <div className="flex flex-col gap-3 lg:hidden">
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            aria-expanded={archiveOpen}
            aria-controls={`${uid}-archive`}
            onClick={() => setArchiveOpen((open) => !open)}
            className={`${quietButtonClass} gap-1.5`}
          >
            Archive ({dayArchive.length})
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-150 ${archiveOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
        <nav aria-label="Journal day navigation" className="flex items-center gap-2">
          <button
            type="button"
            className={`${quietButtonClass} shrink-0`}
            onClick={() => onSelectDate(shiftDay(selectedDate, -1))}
          >
            ← Prev
          </button>
          <DatePicker selectedDate={selectedDate} todayDate={todayDate} onSelectDate={onSelectDate} />
          <button
            type="button"
            className={`${quietButtonClass} shrink-0`}
            disabled={selectedDate >= todayDate}
            onClick={() => onSelectDate(shiftDay(selectedDate, 1))}
          >
            Next →
          </button>
        </nav>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <aside
          id={`${uid}-archive`}
          aria-label="Day Archive"
          className={`${archiveOpen ? 'flex' : 'hidden lg:flex'} min-w-0 flex-col gap-4 lg:sticky lg:top-24 lg:col-span-4`}
        >
          <div className="hidden items-baseline justify-end gap-3 lg:flex">
            <span className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {dayArchive.length} {dayArchive.length === 1 ? 'day' : 'days'}
            </span>
          </div>

          <div className="hidden items-center gap-2 lg:flex">
            <label htmlFor={`${uid}-date`} className="sr-only">
              Jump to date
            </label>
            <input
              id={`${uid}-date`}
              type="date"
              value={selectedDate}
              max={todayDate}
              onChange={(e) => onSelectDate(e.target.value)}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-mono text-[16px] sm:text-[14px] tabular-nums text-on-surface focus:border-outline"
            />
            {selectedDate < todayDate ? (
              <button
                type="button"
                className={quietButtonClass}
                onClick={() => onSelectDate(todayDate)}
              >
                Today
              </button>
            ) : null}
          </div>

          {showSearch ? (
            <search className="relative flex items-center">
              <label htmlFor={`${uid}-search`} className="sr-only">
                Filter notes, bullets, tags, or subjects
              </label>
              <Search
                className="pointer-events-none absolute left-3 h-4 w-4 text-on-surface-muted"
                aria-hidden="true"
              />
              <input
                id={`${uid}-search`}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter notes, bullets, tags, or subjects"
                className="min-h-10 w-full rounded-lg border border-outline-subtle bg-surface-container-low py-2 pr-3 pl-9 font-body text-[16px] sm:text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline"
              />
            </search>
          ) : null}

          {filterTags.length > 0 || pinnedCount > 0 ? (
            <div role="group" aria-label="Filter archive" className="flex flex-wrap items-center gap-1.5">
              {pinnedCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={pinnedFilterActive}
                  onClick={() => setPinnedOnly((current) => !current)}
                  className={`inline-flex min-h-11 items-center rounded-full border px-2.5 py-0.5 font-body text-xs transition-colors duration-100 ${
                    pinnedFilterActive
                      ? 'border-outline bg-surface-container-high text-on-surface'
                      : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
                  }`}
                >
                  Pinned ({pinnedCount})
                </button>
              ) : null}
              {filterTags.map((tag) => {
                const active = activeTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveTag((current) => (current === tag ? null : tag))}
                    className={`inline-flex min-h-11 items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface ${
                      active
                        ? 'border-outline bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
              {activeTag ? (
                <button
                  type="button"
                  onClick={() => setActiveTag(null)}
                  className="inline-flex min-h-11 items-center rounded-full px-2 font-body text-xs text-on-surface-muted transition-colors duration-100 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
                >
                  Clear
                </button>
              ) : null}
            </div>
          ) : null}

          <p role="status" className="sr-only">
            {activeQuery || activeTag || pinnedFilterActive ? `${filteredDays.length} matching days` : ''}
          </p>

          {visibleDays.length === 0 ? (
            <p className="rounded-xl border border-outline-subtle bg-surface p-4 font-body text-[13px] text-on-surface-muted">
              No days match that filter.
            </p>
          ) : (
            <ul className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto p-0.5 lg:max-h-[calc(100vh-17rem)]">
              {visibleDays.map((item) => (
                <li key={item.dayDate}>
                  <ArchiveRow
                    day={item}
                    todayDate={todayDate}
                    inExperiment={experimentDates.has(item.dayDate)}
                    active={item.dayDate === selectedDate}
                    onSelect={() => pickFromArchive(item.dayDate)}
                  />
                </li>
              ))}
            </ul>
          )}
        </aside>

        <div className="min-w-0 lg:col-span-8">
          {needsRemote && remoteFailed ? (
            <div className="flex flex-col items-start gap-3 rounded-2xl border border-outline-subtle bg-surface p-8">
              <p role="alert" className="font-body text-sm text-on-surface">
                {remoteFailed}
              </p>
              <button
                type="button"
                className={quietButtonClass}
                onClick={() => {
                  setRemoteError(null);
                  setRemoteAttempt((n) => n + 1);
                }}
              >
                Try again
              </button>
            </div>
          ) : needsRemote ? (
            <p
              role="status"
              className="rounded-2xl border border-outline-subtle bg-surface p-8 font-body text-sm text-on-surface-muted"
            >
              Loading {formatDateLong(selectedDate)}…
            </p>
          ) : (
            <DayWorkspace
              key={selectedDate}
              data={data}
              day={day}
              selectedDate={selectedDate}
              onSelectDate={onSelectDate}
              onSelectTag={selectTag}
              tagSuggestions={tagSuggestions}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function ArchiveRow({
  day,
  todayDate,
  inExperiment,
  active,
  onSelect,
}: {
  day: DaySummary;
  todayDate: string;
  inExperiment: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const relative = formatDateRelative(day.dayDate, todayDate);
  const relativeTag = relative === 'Today' || relative === 'Yesterday' ? relative : null;
  const recovery = toNumber(day.whoop?.recovery_score);
  const sleep = toNumber(day.whoop?.sleep_duration_min);
  const noteCount = day.entry?.quick_notes.length ?? 0;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'date' : undefined}
      className={`flex min-h-11 w-full flex-col gap-2 rounded-xl border p-4 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface ${
        active
          ? 'bg-surface-container border-outline'
          : 'bg-surface border-outline-subtle hover:bg-surface-container-low'
      }`}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="flex items-baseline gap-2">
          <span className="font-body text-sm font-medium text-on-surface">
            {formatDateShort(day.dayDate)}
          </span>
          {relativeTag ? (
            <span className="font-mono text-[11px] text-on-surface-muted">{relativeTag}</span>
          ) : null}
        </span>
      </span>

      <span className="line-clamp-2 font-body text-[13px] leading-5 text-on-surface-variant">
        {dayPreview(day.entry)}
      </span>

      {recovery != null || sleep != null || noteCount > 0 || inExperiment ? (
        <span className="flex flex-wrap items-center gap-1">
          {inExperiment ? (
            <span
              className={`${archivePillClass} border border-outline-subtle text-on-surface-variant`}
              title="Experiment intervention day"
            >
              Exp
            </span>
          ) : null}
          {recovery != null ? (
            <span className={`${archivePillClass} ${getRecoveryColorClass(recovery)}`}>
              {Math.round(recovery)}%
            </span>
          ) : null}
          {sleep != null ? (
            <span className={`${archivePillClass} text-sleep-indigo`}>
              <span className="sr-only">Sleep </span>
              {formatMinutes(sleep)}
            </span>
          ) : null}
          {noteCount > 0 ? (
            <span className={`${archivePillClass} text-on-surface-muted`}>
              {noteCount} note{noteCount === 1 ? '' : 's'}
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}

interface SyncState {
  draft: DayDraft;
  saved: DayDraft;
  revision: number;
  timer: number | null;
  tagText: string;
  inFlight: number;
}

function DayWorkspace({
  data,
  day,
  selectedDate,
  onSelectDate,
  onSelectTag,
  tagSuggestions,
}: {
  data: OSPayload;
  day: DaySummary;
  selectedDate: string;
  onSelectDate: (day: string) => void;
  onSelectTag?: (tag: string) => void;
  tagSuggestions: string[];
}) {
  const uid = useId();
  const { applyEntryUpdate, appendQuickBullet, enqueueJournalDay, createTask, logExperimentDay } =
    useOS();
  const todayDate = data.todayDate;
  const storageKey = backupKey(data.user.id, selectedDate);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const [initial] = useState(() => {
    const entry = newestEntry(day.entry, confirmedEntries.get(storageKey));
    const saved = draftFromEntry(entry);
    const backup = readBackup(storageKey);
    const backupDraft = backup
      ? { ...stripBackup(backup), pinned: typeof backup.pinned === 'boolean' ? backup.pinned : saved.pinned }
      : null;
    const restored = backupDraft && !draftsEqual(backupDraft, saved) ? backupDraft : null;
    return { entry, saved, restored, revision: restored && backup ? backup.baseRevision : entryRevision(entry) };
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

  const [mode, setMode] = useState<EditorMode>(() =>
    selectedDate !== todayDate && (initial.restored ?? initial.saved).markdown.trim() !== ''
      ? 'read'
      : 'write',
  );
  const [dayView, setDayView] = useState<DayView>('workspace');
  const [caret, setCaret] = useState<{ index: number; token: number } | null>(null);
  const appliedCaretRef = useRef(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [bulletText, setBulletText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [tagText, setTagText] = useState('');
  const [undo, setUndo] = useState<UndoBanner | null>(null);
  const [sentTaskIds, setSentTaskIds] = useState<Record<string, true>>({});
  const [openBulletMenuId, setOpenBulletMenuId] = useState<string | null>(null);

  const dirty = !draftsEqual(draft, saved);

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
      // Keep local edits; only advance the baseline when the server copy is unchanged.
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
          if (sync.timer != null) {
            window.clearTimeout(sync.timer);
            sync.timer = null;
          }
          return false;
        }

        const savedEntry = json?.entry ?? null;
        if (!res.ok || !savedEntry) {
          throw new Error(json?.error || 'Unable to save this journal entry.');
        }
        const confirmedDraft = draftFromEntry(savedEntry);
        sync.saved = confirmedDraft;
        sync.revision = entryRevision(savedEntry);
        savedPinnedRef.current = Boolean(savedEntry.pinned);
        if (draftsEqual(sync.draft, snapshot)) {
          sync.draft = confirmedDraft;
          setDraft(confirmedDraft);
        }
        setSaved(confirmedDraft);
        const backup = readBackup(storageKey);
        if (backup) {
          if (draftsEqual(backup, snapshot)) clearBackup(storageKey);
          else writeBackup(storageKey, stripBackup(backup), sync.revision);
        }
        setConfirmed(savedEntry);
        commitEntry(savedEntry);
        conflictRef.current = null;
        conflictPausedRef.current = false;
        setConflictEntry(null);
        setConflictPaused(false);
        return true;
      } catch (err) {
        setSaveError(errorMessage(err));
        return false;
      } finally {
        sync.inFlight -= 1;
        setSaving(false);
      }
    },
    [applyEntryUpdate, commitEntry, selectedDate, storageKey],
  );

  const setLocalDraft = useCallback(
    (next: DayDraft) => {
      const sync = syncRef.current;
      sync.draft = next;
      setDraft(next);
      if (sync.inFlight === 0 && draftsEqual(next, sync.saved)) clearBackup(storageKey);
      else writeBackup(storageKey, next, sync.revision);
    },
    [storageKey],
  );

  const commitPendingTag = useCallback(() => {
    const sync = syncRef.current;
    const raw = sync.tagText;
    if (!raw) return;
    sync.tagText = '';
    setTagText('');
    const tags = cleanTags([...sync.draft.tags, ...raw.split(',')]);
    if (tags.length !== sync.draft.tags.length) setLocalDraft({ ...sync.draft, tags });
  }, [setLocalDraft]);

  const flush = useCallback(
    (options: { keepalive?: boolean; includeTag?: boolean } = {}): Promise<boolean> => {
      const sync = syncRef.current;
      if (sync.timer != null) {
        window.clearTimeout(sync.timer);
        sync.timer = null;
      }
      if (options.includeTag) commitPendingTag();
      if (conflictPausedRef.current) return Promise.resolve(false);
      if (sync.inFlight === 0 && draftsEqual(sync.draft, sync.saved)) return Promise.resolve(true);
      sync.inFlight += 1;
      return enqueueJournalDay(selectedDate, async () => {
        try {
          return await persist(options.keepalive ?? false);
        } finally {
          sync.inFlight -= 1;
        }
      });
    },
    [commitPendingTag, enqueueJournalDay, persist, selectedDate],
  );

  const schedule = useCallback(() => {
    if (conflictPausedRef.current) return;
    const sync = syncRef.current;
    if (sync.timer != null) window.clearTimeout(sync.timer);
    sync.timer = window.setTimeout(() => {
      sync.timer = null;
      void flush();
    }, AUTOSAVE_DELAY_MS);
  }, [flush]);

  function update(patch: Partial<DayDraft>) {
    setLocalDraft({ ...syncRef.current.draft, ...patch });
    schedule();
  }

  useEffect(() => {
    const listeners = dayListeners.get(storageKey) ?? new Set<(next: DailyEntry) => void>();
    listeners.add(adoptEntry);
    dayListeners.set(storageKey, listeners);
    return () => {
      listeners.delete(adoptEntry);
    };
  }, [adoptEntry, storageKey]);

  const liveEntry = day.entry;
  useEffect(() => {
    if (!liveEntry || entryRevision(liveEntry) === 0) return;
    const known = confirmedEntries.get(storageKey);
    if (known && entryRevision(known) >= entryRevision(liveEntry)) return;
    const serverEntry: DailyEntry = {
      ...liveEntry,
      quick_notes: liveEntry.quick_notes.filter((b) => !b.pending),
    };
    publishEntry(storageKey, serverEntry);
  }, [liveEntry, storageKey]);

  useEffect(() => {
    const sync = syncRef.current;
    const backup = readBackup(storageKey);
    if (backup && draftsEqual(backup, sync.saved) && draftsEqual(sync.draft, sync.saved)) {
      clearBackup(storageKey);
    }
    if (!draftsEqual(sync.draft, sync.saved)) schedule();

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flush({ keepalive: true, includeTag: true });
    };
    const onPageHide = () => {
      void flush({ keepalive: true, includeTag: true });
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void flush({ includeTag: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('keydown', onKeyDown);
      void flush({ keepalive: true, includeTag: true });
    };
  }, [flush, schedule, storageKey]);

  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), undo.kind === 'delete' ? 6000 : 12000);
    return () => window.clearTimeout(id);
  }, [undo]);

  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el || mode !== 'write' || dayView !== 'workspace') return;
    resizeEditor(el);
    if (caret && caret.token !== appliedCaretRef.current) {
      appliedCaretRef.current = caret.token;
      const index = Math.min(caret.index, el.value.length);
      el.focus();
      el.setSelectionRange(index, index);
    }
  }, [draft.markdown, mode, caret, dayView]);

  useEffect(() => {
    if (mode !== 'write' || dayView !== 'workspace') return;
    const el = editorRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      resizeEditor(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode, dayView]);

  function focusEditorAt(index: number) {
    setMode('write');
    setCaret((prev) => ({ index, token: (prev?.token ?? 0) + 1 }));
  }

  async function run(key: string, task: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setError(null);
    setNotice('');
    try {
      await task();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function addBullet() {
    const text = bulletText.trim();
    if (!text) return;
    setBulletText('');
    setError(null);
    setNotice('Quick note added.');
    void appendQuickBullet(selectedDate, text).then((result) => {
      if (!result.ok) {
        setError(result.error || 'Could not save quick note.');
        setBulletText((current) => current || text);
      }
    });
  }

  function startEdit(b: QuickNoteItem) {
    setEditingId(b.id);
    setEditingText(b.text);
  }

  function saveEdit(b: QuickNoteItem) {
    const text = editingText.trim();
    if (!text) {
      setError('A quick note cannot be empty.');
      return;
    }
    if (text === b.text) {
      setEditingId(null);
      return;
    }
    void run(`edit-${b.id}`, async () => {
      await enqueueJournalDay(selectedDate, async () => {
        const result = await journalRequest<{ entry: DailyEntry }>('PATCH', {
          action: 'update_bullet',
          day_date: selectedDate,
          bullet_id: b.id,
          text,
        });
        commitEntry(result.entry);
      });
      setEditingId(null);
      setNotice('Quick note updated.');
    });
  }

  function deleteBullet(b: QuickNoteItem) {
    void run(`delete-${b.id}`, async () => {
      await enqueueJournalDay(selectedDate, async () => {
        const result = await journalRequest<{ entry: DailyEntry }>('PATCH', {
          action: 'delete_bullet',
          day_date: selectedDate,
          bullet_id: b.id,
        });
        commitEntry(result.entry);
      });
      setUndo({ kind: 'delete', bullet: { id: b.id, text: b.text, created_at: b.created_at } });
    });
  }

  function replaceMarkdown(nextEntry: DailyEntry) {
    const sync = syncRef.current;
    const serverDraft = draftFromEntry(nextEntry);
    const wasClean = draftsEqual(sync.draft, sync.saved);
    sync.saved = serverDraft;
    sync.revision = entryRevision(nextEntry);
    savedPinnedRef.current = Boolean(nextEntry.pinned);
    sync.draft = wasClean ? serverDraft : { ...sync.draft, markdown: serverDraft.markdown };
    setSaved(serverDraft);
    setDraft(sync.draft);
    if (draftsEqual(sync.draft, serverDraft)) clearBackup(storageKey);
    else {
      writeBackup(storageKey, sync.draft, sync.revision);
      schedule();
    }
    setConfirmed(nextEntry);
    commitEntry(nextEntry);
  }

  function promoteBulletToTask(b: QuickNoteItem) {
    if (sentTaskIds[b.id] || b.pending) return;
    const title = b.text.trim().slice(0, 200);
    if (!title) return;
    setSentTaskIds((prev) => ({ ...prev, [b.id]: true }));
    setError(null);
    void createTask({ title, scheduled_date: selectedDate }).then((result) => {
      if (!result.ok) {
        setSentTaskIds((prev) => {
          const next = { ...prev };
          delete next[b.id];
          return next;
        });
        setError(result.error || 'Could not send to Tasks.');
        return;
      }
      setNotice('Sent to Tasks');
    });
  }

  function promoteBullet(b: QuickNoteItem) {
    void run(`promote-${b.id}`, async () => {
      commitPendingTag();
      const sync = syncRef.current;
      if (sync.timer != null) {
        window.clearTimeout(sync.timer);
        sync.timer = null;
      }
      const promoted = await enqueueJournalDay(selectedDate, async () => {
        if (!(await persist(false))) {
          throw new Error('Save your journal changes before expanding this note.');
        }
        const result = await journalRequest<{
          entry: DailyEntry;
          promotedBullet?: QuickNoteItem;
          previousMarkdown?: string;
        }>('PATCH', {
          action: 'promote_bullet',
          day_date: selectedDate,
          bullet_id: b.id,
        });
        replaceMarkdown(result.entry);
        return result;
      });
      const markdown = promoted.entry.journal_markdown;
      focusEditorAt(markdown.length);
      const bullet = promoted.promotedBullet ?? b;
      setUndo({
        kind: 'promote',
        bullet: { id: bullet.id, text: bullet.text, created_at: bullet.created_at },
        previousMarkdown: promoted.previousMarkdown ?? '',
        promotedMarkdown: markdown,
      });
    });
  }

  function runUndo(banner: UndoBanner) {
    void run('undo', async () => {
      commitPendingTag();
      const sync = syncRef.current;
      if (sync.timer != null) {
        window.clearTimeout(sync.timer);
        sync.timer = null;
      }
      await enqueueJournalDay(selectedDate, async () => {
        if (!(await persist(false))) {
          throw new Error('Save your journal changes before undoing.');
        }
        const current = syncRef.current.saved.markdown;
        const markdown =
          banner.kind === 'promote'
            ? undoPromotion(current, banner.previousMarkdown, banner.promotedMarkdown)
            : current;
        const result = await journalRequest<{ entry: DailyEntry }>('PATCH', {
          action: 'restore_bullet',
          day_date: selectedDate,
          bullet: banner.bullet,
          journal_markdown: markdown,
        });
        replaceMarkdown(result.entry);
      });
      setUndo(null);
      setNotice('Quick note restored.');
    });
  }

  function insertTemplate(template: (typeof PROMPT_TEMPLATES)[number]) {
    const current = syncRef.current.draft.markdown;
    const existing = findHeading(current, template.label);
    if (existing >= 0) {
      setNotice(`${template.label} is already in this entry.`);
      focusEditorAt(existing);
      return;
    }
    const next = appendBlock(current, template.markdown);
    update({ markdown: next });
    focusEditorAt(next.length);
  }

  function onEditorKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || isComposing(e)) {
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

  function onTagChange(value: string) {
    syncRef.current.tagText = value;
    setTagText(value);
  }

  function finishTag() {
    if (!syncRef.current.tagText) return;
    commitPendingTag();
    if (!draftsEqual(syncRef.current.draft, syncRef.current.saved)) schedule();
  }

  function onBulletSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    addBullet();
  }

  const metrics = day.whoop;
  const recovery = toNumber(metrics?.recovery_score);
  const hrv = toNumber(metrics?.hrv_rmssd_milli);
  const rhr = toNumber(metrics?.resting_heart_rate);
  const sleep = toNumber(metrics?.sleep_duration_min);
  const strain = toNumber(metrics?.strain);
  const steps = toNumber(metrics?.step_count);
  const consistency = toNumber(metrics?.sleep_consistency);
  const napMin = toNumber(metrics?.nap_total_min);
  const coveringExperiments = experimentsCoveringDate(data.experiments ?? [], selectedDate);
  const bullets = entry?.quick_notes ?? [];
  const locked = (busy?.startsWith('promote-') ?? false) || busy === 'undo';
  const moods = draft.mood && !MOODS.includes(draft.mood) ? [...MOODS, draft.mood] : MOODS;

  const workoutChips = [
    ...day.whoopWorkouts.map((w) => {
      const s = toNumber(w.strain);
      return {
        key: `whoop-${w.id}`,
        label: [
          w.sport_name || 'Workout',
          s != null ? `${s.toFixed(1)} Strain` : null,
          TIME_OF_DAY_LABELS[workoutTimeOfDay(w, data.timezone)],
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }),
    ...day.workoutSessions.map((session) => {
      const volume = Math.round(toNumber(session.total_volume_lb) ?? 0);
      return {
        key: `session-${session.id}`,
        label: [
          session.title,
          `${session.sets.length} set${session.sets.length === 1 ? '' : 's'}`,
          volume > 0 ? `${volume.toLocaleString('en-US')} lb` : null,
          formatTime24(session.started_at, data.timezone),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }),
  ];

  const saveStatus = saving ? 'Saving…' : dirty ? 'Unsaved' : 'Saved';

  return (
    <section
      aria-label="Inside-the-Day Workspace"
      className="flex flex-col gap-6 rounded-2xl border border-outline-subtle bg-surface p-4 sm:p-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-subtle pb-4">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label="Previous day"
            className={chevronButtonClass}
            onClick={() => onSelectDate(shiftDay(selectedDate, -1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <h2 className="min-w-0 truncate font-headline text-[20px] leading-7 text-on-surface">
            {formatDateLong(selectedDate)}
          </h2>
          <button
            type="button"
            aria-label="Next day"
            className={chevronButtonClass}
            disabled={selectedDate >= todayDate}
            onClick={() => onSelectDate(shiftDay(selectedDate, 1))}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={draft.pinned}
            onClick={() => update({ pinned: !syncRef.current.draft.pinned })}
            className={`${quietButtonClass} min-h-11`}
          >
            {draft.pinned ? 'Pinned' : 'Pin'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {draft.day_rating != null ? (
            <span className={`${archivePillClass} text-on-surface-variant`}>
              Rating {draft.day_rating}
            </span>
          ) : null}
          {draft.mood ? (
            <span className={`${archivePillClass} text-on-surface-variant`}>{draft.mood}</span>
          ) : null}
          {draft.energy_level != null ? (
            <span className={`${archivePillClass} text-on-surface-variant`}>
              Energy {draft.energy_level}
            </span>
          ) : (
            <div role="group" aria-label="Energy 1–5" className="flex items-center gap-1">
              <span className="font-body text-[11px] text-on-surface-muted">Energy</span>
              {RATING_VALUES.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={draft.energy_level === value}
                  onClick={() => update({ energy_level: value })}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-2 font-mono text-[11px] tabular-nums text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
                >
                  {value}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Day view" className={viewToggleWrapClass}>
            {(['workspace', 'timeline'] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={dayView === view}
                onClick={() => setDayView(view)}
                className={viewToggleButtonClass(dayView === view)}
              >
                {view === 'workspace' ? 'Workspace' : 'Timeline'}
              </button>
            ))}
          </div>
          <span role="status" aria-live="polite" className="font-mono text-[11px] text-on-surface-muted">
            {saveStatus}
          </span>
          {dirty && !saving ? (
            <button
              type="button"
              className={`${quietButtonClass} px-3 py-1 text-xs`}
              title="Save (Cmd/Ctrl+S)"
              onClick={() => void flush({ includeTag: true })}
            >
              Save
            </button>
          ) : null}
        </div>
      </header>

      {saveError ? (
        <p
          role="alert"
          className="rounded-xl border border-outline bg-surface-container px-4 py-3 font-body text-[13px] text-on-surface"
        >
          {saveError} Your draft is kept on this device.
        </p>
      ) : null}

      {coveringExperiments.length > 0 ? (
        <div className="flex flex-col gap-2">
          {coveringExperiments.map((experiment) => {
            const log = experimentDayLog(data.experimentDays ?? [], experiment.id, selectedDate);
            return (
              <div
                key={experiment.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2"
              >
                <p className="min-w-0 flex-1 font-mono text-[12px] leading-4 text-on-surface-variant tabular-nums">
                  Experiment · {experiment.title}
                </p>
                <div
                  role="group"
                  aria-label={`Adherence for ${experiment.title}`}
                  className="flex flex-wrap gap-1.5"
                >
                  <button
                    type="button"
                    aria-pressed={log?.adhered === true}
                    onClick={() => void logExperimentDay(experiment.id, selectedDate, true)}
                    className={`inline-flex min-h-11 items-center rounded-full border px-3 font-body text-[13px] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface ${
                      log?.adhered === true
                        ? 'border-outline bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    Adhered
                  </button>
                  <button
                    type="button"
                    aria-pressed={log?.adhered === false}
                    onClick={() => void logExperimentDay(experiment.id, selectedDate, false)}
                    className={`inline-flex min-h-11 items-center rounded-full border px-3 font-body text-[13px] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface ${
                      log?.adhered === false
                        ? 'border-outline bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    Skipped
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {dayView === 'timeline' ? (
        <DayTimeline
          data={data}
          day={day}
          selectedDate={selectedDate}
          bullets={bullets}
          journalMarkdown={draft.markdown}
          onOpenWorkspace={() => setDayView('workspace')}
          onSelectTag={onSelectTag}
        />
      ) : (
        <>
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-outline bg-surface-container px-4 py-3 font-body text-[13px] text-on-surface"
        >
          {error}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {notice}
      </p>

      <section
        aria-labelledby={`${uid}-studio`}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id={`${uid}-studio`} className="font-body text-xs font-medium text-on-surface-muted">
            Journal entry
          </h3>
          <div
            role="group"
            aria-label="Editor mode"
            className="inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5"
          >
            {(['write', 'read'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={viewToggleButtonClass(mode === m)}
              >
                {m === 'write' ? 'Write' : 'Read'}
              </button>
            ))}
          </div>
        </div>

        <div
          role="group"
          aria-label="Journal templates"
          className="flex flex-wrap items-center gap-1.5"
        >
          {PROMPT_TEMPLATES.map((t) => {
            const inserted = findHeading(draft.markdown, t.label) >= 0;
            return (
              <button
                key={t.label}
                type="button"
                className={chipClass(false)}
                aria-disabled={inserted}
                disabled={locked}
                title={inserted ? `${t.label} is already in this entry` : `Insert ${t.label}`}
                onClick={() => insertTemplate(t)}
              >
                {inserted ? `✓ ${t.label}` : t.label}
              </button>
            );
          })}
        </div>

        {conflictPaused ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-3"
          >
            <p className="font-body text-[13px] text-on-surface">
              This day was edited on another tab or device.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!conflictEntry}
                onClick={() => {
                  const serverEntry = conflictRef.current ?? conflictEntry;
                  if (!serverEntry) return;
                  const nextSaved = draftFromEntry(serverEntry);
                  const sync = syncRef.current;
                  sync.draft = nextSaved;
                  sync.saved = nextSaved;
                  sync.revision = entryRevision(serverEntry);
                  savedPinnedRef.current = Boolean(serverEntry.pinned);
                  setDraft(nextSaved);
                  setSaved(nextSaved);
                  setConfirmed(serverEntry);
                  clearBackup(storageKey);
                  applyEntryUpdate(serverEntry);
                  publishEntry(storageKey, serverEntry);
                  conflictRef.current = null;
                  conflictPausedRef.current = false;
                  setConflictEntry(null);
                  setConflictPaused(false);
                  setSaveError(null);
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-full border border-outline bg-surface px-4 font-body text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-50"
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
                  ).then((ok) => {
                    if (ok && !draftsEqual(syncRef.current.draft, syncRef.current.saved)) schedule();
                  });
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-4 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
              >
                Keep my version
              </button>
            </div>
          </div>
        ) : null}

        <div className="w-full max-w-none">
          {mode === 'write' ? (
            <>
              <label htmlFor={`${uid}-editor`} className="sr-only">
                Journal entry for {formatDateLong(selectedDate)}
              </label>
              <textarea
                id={`${uid}-editor`}
                ref={editorRef}
                value={draft.markdown}
                maxLength={40000}
                readOnly={locked}
                rows={1}
                onChange={(e) => update({ markdown: e.target.value })}
                onKeyDown={onEditorKeyDown}
                placeholder="Write about this day. Use # for headings and - for lists."
                className={`${editorSurfaceClass} resize-none overflow-hidden placeholder:text-on-surface-muted focus:border-outline`}
              />
            </>
          ) : (
            <MarkdownPreview source={draft.markdown} />
          )}
        </div>

        <fieldset
          disabled={locked}
          className="flex min-w-0 flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-3 sm:p-4"
        >
          <legend className="sr-only">Daily check-in</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <RatingSelector
              label="Day Rating"
              value={draft.day_rating}
              onChange={(day_rating) => update({ day_rating })}
            />
            <RatingSelector
              label="Energy"
              value={draft.energy_level}
              onChange={(energy_level) => update({ energy_level })}
            />
            <RatingSelector
              label="Focus"
              value={draft.focus_level}
              onChange={(focus_level) => update({ focus_level })}
            />
          </div>

          <ControlRow label="Mood">
            {moods.map((mood) => (
              <button
                key={mood}
                type="button"
                aria-pressed={draft.mood === mood}
                className={chipClass(draft.mood === mood)}
                onClick={() => update({ mood: draft.mood === mood ? null : mood })}
              >
                {mood}
              </button>
            ))}
          </ControlRow>

          <ControlRow label="Tags">
            {Array.from(new Set(draft.tags)).map((tag) => (
              <span
                key={tag}
                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container pr-1 pl-2.5 font-mono text-[11px] text-on-surface-variant"
              >
                #{tag}
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => update({ tags: draft.tags.filter((t) => t !== tag) })}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
                >
                  ×
                </button>
              </span>
            ))}
            <label htmlFor={`${uid}-tag`} className="sr-only">
              Add tag
            </label>
            <input
              id={`${uid}-tag`}
              type="text"
              maxLength={33}
              autoComplete="off"
              list={`${uid}-tag-suggestions`}
              value={tagText}
              placeholder="#tags"
              disabled={draft.tags.length >= 15}
              onChange={(e) => onTagChange(e.target.value)}
              onBlur={finishTag}
              onKeyDown={(e) => {
                if (isImeSafeEnter(e) || (e.key === ',' && !isComposing(e))) {
                  e.preventDefault();
                  finishTag();
                }
              }}
              className="min-h-11 w-28 rounded-full border border-outline-subtle bg-surface px-3 py-0.5 font-mono text-[16px] sm:text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline disabled:opacity-40"
            />
            <datalist id={`${uid}-tag-suggestions`}>
              {tagSuggestions.map((tag) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
          </ControlRow>
        </fieldset>
      </section>

      <section aria-label="Biometrics and hydration" className="flex flex-col gap-3 border-t border-outline-subtle pt-6">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
          <Metric label="Recovery" tone={getRecoveryColorClass(recovery)}>
            {recovery != null ? `${Math.round(recovery)}%` : '—'}
          </Metric>
          <Metric label="HRV" tone={hrv != null ? 'text-on-surface' : 'text-on-surface-muted'}>
            {hrv != null ? `${Math.round(hrv)} ms` : '—'}
          </Metric>
          <Metric label="RHR" tone={rhr != null ? 'text-on-surface' : 'text-on-surface-muted'}>
            {rhr != null ? `${Math.round(rhr)} bpm` : '—'}
          </Metric>
          <Metric label="Sleep" tone={sleep != null ? 'text-sleep-indigo' : 'text-on-surface-muted'}>
            {formatMinutes(sleep)}
          </Metric>
          <Metric label="Strain" tone={strain != null ? 'text-on-surface' : 'text-on-surface-muted'}>
            {strain != null ? strain.toFixed(1) : '—'}
          </Metric>
          {day.whoop && steps != null ? (
            <Metric label="Steps">{`${Math.round(steps).toLocaleString()} steps`}</Metric>
          ) : null}
          {day.whoop && consistency != null ? (
            <Metric label="Sleep consistency" tone="text-sleep-indigo">
              {`${Math.round(consistency)}% consistency`}
            </Metric>
          ) : null}
          {day.whoop && napMin != null && napMin > 0 ? (
            <Metric label="Nap">{`+${Math.round(napMin)}m nap`}</Metric>
          ) : null}
        </dl>

        {workoutChips.length > 0 ? (
          <ul aria-label="Workouts this day" className="flex flex-wrap gap-1.5">
            {workoutChips.map((chip) => (
              <li
                key={chip.key}
                className="rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-1 font-mono text-[11px] tabular-nums text-on-surface-variant"
              >
                {chip.label}
              </li>
            ))}
          </ul>
        ) : null}

        {day.tasksCompletedCount > 0 || day.habitLoggedCount > 0 || day.focusMinutes > 0 ? (
          <p
            aria-label="Execution this day"
            className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums text-on-surface-variant"
          >
            {day.tasksCompletedCount > 0 ? (
              <span>
                {day.tasksCompletedCount} tasks done
                {day.mitCompletedCount > 0 ? ` (${day.mitCompletedCount} MIT)` : ''}
              </span>
            ) : null}
            {day.habitLoggedCount > 0 ? (
              <span>
                {day.habitCompletedCount}/{day.habitLoggedCount} protocol
              </span>
            ) : null}
            {day.focusMinutes > 0 ? <span>{formatMinutes(day.focusMinutes)} focus</span> : null}
          </p>
        ) : null}

        <WaterBottleCard dayDate={selectedDate} variant="inline" />
      </section>

      <section
        aria-labelledby={`${uid}-bullets`}
        className="flex flex-col gap-3 border-t border-outline-subtle pt-6"
      >
        <h3 id={`${uid}-bullets`} className="font-body text-xs font-medium text-on-surface-muted">
          Quick notes
        </h3>
        <form onSubmit={onBulletSubmit} className="flex items-center gap-2">
          <label htmlFor={`${uid}-bullet`} className="sr-only">
            New quick note
          </label>
          <input
            id={`${uid}-bullet`}
            type="text"
            maxLength={600}
            autoComplete="off"
            enterKeyHint="send"
            value={bulletText}
            placeholder={
              selectedDate === todayDate
                ? 'Quick note for today…'
                : 'Quick note for ' + formatDateShort(selectedDate) + '…'
            }
            onChange={(e) => setBulletText(e.target.value)}
            onKeyDown={(e) => {
              if (isImeSafeEnter(e)) {
                e.preventDefault();
                addBullet();
              }
            }}
            className={`${inputClass} min-w-0 flex-1`}
          />
          <button type="submit" className={`${quietButtonClass} min-h-11`} disabled={!bulletText.trim()}>
            Add
          </button>
        </form>

        {bullets.length > 0 ? (
          <ul className="flex flex-col divide-y divide-outline-subtle">
            {bullets.map((b) => {
              const disabled = busy !== null || Boolean(b.pending);
              return (
                <li
                  key={b.id}
                  className="group flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2"
                >
                  <span aria-hidden="true" className="font-mono text-sm text-on-surface-muted">
                    -
                  </span>
                  {editingId === b.id ? (
                    <form
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveEdit(b);
                      }}
                    >
                      <label htmlFor={`${uid}-edit-${b.id}`} className="sr-only">
                        Edit quick note
                      </label>
                      <input
                        id={`${uid}-edit-${b.id}`}
                        type="text"
                        autoFocus
                        maxLength={600}
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (isImeSafeEnter(e)) {
                            e.preventDefault();
                            saveEdit(b);
                          } else if (e.key === 'Escape') {
                            setEditingId(null);
                          }
                        }}
                        className={`${inputClass} min-w-0 flex-1`}
                      />
                      <button type="submit" className={quietButtonClass} disabled={busy !== null}>
                        Save
                      </button>
                      <button type="button" className={textButtonClass} onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <div
                        className={`min-w-0 flex-1 basis-40 break-words font-body text-sm leading-6 ${
                          b.pending ? 'text-on-surface-variant' : 'text-on-surface'
                        }`}
                      >
                        <InlineNoteText text={b.text} onSelectTag={onSelectTag} />
                      </div>
                      <time
                        dateTime={b.created_at}
                        className="ml-auto font-mono text-[11px] tabular-nums text-on-surface-muted"
                      >
                        {formatTime24(b.created_at, data.timezone)}
                      </time>
                      <button
                        type="button"
                        aria-label={`More actions for quick note: ${b.text}`}
                        aria-expanded={openBulletMenuId === b.id}
                        aria-controls={`${uid}-bullet-actions-${b.id}`}
                        onClick={() =>
                          setOpenBulletMenuId((current) => (current === b.id ? null : b.id))
                        }
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-high hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <div
                        id={`${uid}-bullet-actions-${b.id}`}
                        className={`${
                          openBulletMenuId === b.id ? 'flex' : 'hidden'
                        } w-full flex-wrap items-center gap-1 group-hover:flex group-focus-within:flex`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenBulletMenuId(null);
                            startEdit(b);
                          }}
                          disabled={disabled}
                          aria-label={`Edit quick note: ${b.text}`}
                          className={textButtonClass}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenBulletMenuId(null);
                            promoteBullet(b);
                          }}
                          disabled={disabled}
                          aria-label={`Expand quick note into journal: ${b.text}`}
                          className="inline-flex min-h-11 items-center rounded-full border border-outline-subtle px-2.5 font-body text-xs text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-40"
                        >
                          Expand
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenBulletMenuId(null);
                            promoteBulletToTask(b);
                          }}
                          disabled={disabled || Boolean(sentTaskIds[b.id])}
                          aria-label={
                            sentTaskIds[b.id]
                              ? `Sent to Tasks: ${b.text}`
                              : `Send quick note to Tasks: ${b.text}`
                          }
                          className={textButtonClass}
                        >
                          {sentTaskIds[b.id] ? 'Sent to Tasks' : '→ Task'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenBulletMenuId(null);
                            deleteBullet(b);
                          }}
                          disabled={disabled}
                          aria-label={`Delete quick note: ${b.text}`}
                          className={`${textButtonClass} hover:text-on-surface`}
                        >
                          Delete
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}

        {undo ? (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-1.5 font-body text-[13px] text-on-surface-variant"
          >
            <span>
              {undo.kind === 'promote' ? 'Moved to journal' : 'Note deleted'} ·{' '}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => runUndo(undo)}
                className="min-h-11 font-medium text-on-surface underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface disabled:opacity-50"
              >
                Undo
              </button>
            </span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setUndo(null)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ) : null}
      </section>

      <section aria-label="Study sessions for this day" className="border-t border-outline-subtle pt-6">
        <StudyQuickLogger dayDate={selectedDate} sessions={day.studySessions} variant="embedded" />
      </section>
        </>
      )}
    </section>
  );
}

type TimelineEvent = {
  id: string;
  timestamp: string;
  sortMs: number;
  dotClass: string;
  title: ReactNode;
  detail?: ReactNode;
};

function pushTimelineEvent(
  events: TimelineEvent[],
  event: Omit<TimelineEvent, 'sortMs'> & { timestamp: string },
) {
  const sortMs = Date.parse(event.timestamp);
  if (!Number.isFinite(sortMs)) return;
  events.push({ ...event, sortMs });
}

function collectTimelineEvents(
  data: OSPayload,
  day: DaySummary,
  selectedDate: string,
  bullets: QuickNoteItem[],
  onSelectTag?: (tag: string) => void,
): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const whoop = day.whoop;

  if (whoop?.sleep_start) {
    pushTimelineEvent(events, {
      id: `sleep-start-${whoop.id}`,
      timestamp: whoop.sleep_start,
      dotClass: 'bg-sleep-indigo',
      title: 'Sleep started',
    });
  }

  if (whoop?.sleep_end) {
    const duration = toNumber(whoop.sleep_duration_min);
    const recovery = toNumber(whoop.recovery_score);
    const hrv = toNumber(whoop.hrv_rmssd_milli);
    const rhr = toNumber(whoop.resting_heart_rate);
    const summary: ReactNode[] = [];
    if (duration != null) summary.push(formatMinutes(duration));
    if (recovery != null) {
      summary.push(
        <span key="recovery" className={getRecoveryColorClass(recovery)}>
          {Math.round(recovery)}%
        </span>,
      );
    }
    if (hrv != null) summary.push(`HRV ${Math.round(hrv)} ms`);
    if (rhr != null) summary.push(`RHR ${Math.round(rhr)} bpm`);

    pushTimelineEvent(events, {
      id: `wake-${whoop.id}`,
      timestamp: whoop.sleep_end,
      dotClass: 'bg-sleep-indigo',
      title: 'Woke up',
      detail:
        summary.length > 0 ? (
          <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            {summary.map((part, index) => (
              <Fragment key={index}>
                {index > 0 ? ' · ' : null}
                {part}
              </Fragment>
            ))}
          </p>
        ) : undefined,
    });
  }

  for (const log of data.hydration.logs) {
    if (log.day_date !== selectedDate) continue;
    const drink = log.drink_type?.trim() ?? '';
    pushTimelineEvent(events, {
      id: `hydration-${log.id}`,
      timestamp: log.logged_at,
      dotClass: 'bg-water-cyan',
      title: (
        <span className="font-mono text-[13px] tabular-nums text-water-cyan">
          +{formatBottleAmount(log.amount_ml, data.hydration.bottleSizeMl)}
          {drink && drink !== 'water' ? ` · ${drink}` : ''}
        </span>
      ),
    });
  }

  for (const bullet of bullets) {
    pushTimelineEvent(events, {
      id: `note-${bullet.id}`,
      timestamp: bullet.created_at,
      dotClass: 'bg-on-surface-muted',
      title: (
        <span className="break-words font-body text-sm leading-6 text-on-surface">
          <InlineNoteText text={bullet.text} onSelectTag={onSelectTag} />
        </span>
      ),
    });
  }

  for (const workout of day.whoopWorkouts) {
    const strain = toNumber(workout.strain);
    const duration = toNumber(workout.duration_min);
    const avgHr = toNumber(workout.avg_hr);
    const parts = [
      strain != null ? `${strain.toFixed(1)} strain` : null,
      duration != null ? formatMinutes(duration) : null,
      avgHr != null ? `Avg ${Math.round(avgHr)} bpm` : null,
    ].filter((part): part is string => part != null);
    pushTimelineEvent(events, {
      id: `whoop-workout-${workout.id}`,
      timestamp: workout.start_time,
      dotClass: 'bg-on-surface-muted',
      title: workout.sport_name || 'Workout',
      detail:
        parts.length > 0 ? (
          <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">{parts.join(' · ')}</p>
        ) : undefined,
    });
  }

  for (const session of day.workoutSessions) {
    const volume = Math.round(toNumber(session.total_volume_lb) ?? 0);
    const setCount = session.sets.length;
    const parts = [
      `${setCount} set${setCount === 1 ? '' : 's'}`,
      volume > 0 ? `${volume.toLocaleString('en-US')} lb` : null,
    ].filter((part): part is string => part != null);
    pushTimelineEvent(events, {
      id: `strength-${session.id}`,
      timestamp: session.started_at,
      dotClass: 'bg-on-surface-muted',
      title: session.title,
      detail: (
        <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">{parts.join(' · ')}</p>
      ),
    });
  }

  for (const session of day.studySessions) {
    const focus = toNumber(session.focus_rating);
    const parts = [
      session.topic?.trim() ? session.topic.trim() : null,
      formatMinutes(session.duration_min),
      focus != null ? `Focus ${Math.round(focus)}/5` : null,
    ].filter((part): part is string => part != null);
    pushTimelineEvent(events, {
      id: `study-${session.id}`,
      timestamp: session.created_at,
      dotClass: 'bg-on-surface-muted',
      title: session.subject,
      detail: (
        <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">{parts.join(' · ')}</p>
      ),
    });
  }

  for (const task of day.tasksCompleted) {
    if (!task.completed_at) continue;
    pushTimelineEvent(events, {
      id: `task-${task.id}`,
      timestamp: task.completed_at,
      dotClass: 'bg-on-surface',
      title: `Completed: ${task.title}`,
      detail: task.is_priority ? (
        <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">MIT</p>
      ) : undefined,
    });
  }

  const habitNameById = new Map(data.habits.map((habit) => [habit.id, habit.name]));
  for (const log of day.habitLogs) {
    if (log.completed !== true) continue;
    const habitName = habitNameById.get(log.habit_id) ?? log.habit_key;
    pushTimelineEvent(events, {
      id: `habit-${log.id}`,
      timestamp: log.logged_at,
      dotClass: 'bg-on-surface-muted',
      title: `Protocol · ${habitName}`,
    });
  }

  return events.sort((a, b) => a.sortMs - b.sortMs || a.id.localeCompare(b.id));
}

function DayTimeline({
  data,
  day,
  selectedDate,
  bullets,
  journalMarkdown,
  onOpenWorkspace,
  onSelectTag,
}: {
  data: OSPayload;
  day: DaySummary;
  selectedDate: string;
  bullets: QuickNoteItem[];
  journalMarkdown: string;
  onOpenWorkspace: () => void;
  onSelectTag?: (tag: string) => void;
}) {
  const events = useMemo(
    () => collectTimelineEvents(data, day, selectedDate, bullets, onSelectTag),
    [data, day, selectedDate, bullets, onSelectTag],
  );
  const reflection = journalMarkdown.trim();
  const snippet = reflection ? journalSnippet(reflection) : '';

  return (
    <section aria-label="Day timeline" className="flex flex-col gap-5">
      {events.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 px-4 py-5">
          <p className="font-body text-[14px] leading-6 text-on-surface-muted text-pretty">
            No timestamped events recorded for {formatDateShort(selectedDate)} yet.
          </p>
          <button type="button" className={quietButtonClass} onClick={onOpenWorkspace}>
            Back to Workspace
          </button>
        </div>
      ) : (
        <ol className="relative ml-1.5 flex flex-col border-l border-outline-subtle">
          {events.map((event) => (
            <li key={event.id} className="relative pb-5 pl-6 last:pb-0">
              <span
                aria-hidden="true"
                className={`absolute top-1.5 left-0 h-2 w-2 -translate-x-1/2 rounded-full ${event.dotClass}`}
              />
              <time
                dateTime={event.timestamp}
                className="font-mono text-[11px] tabular-nums text-on-surface-muted"
              >
                {formatTimeShort(event.timestamp, data.timezone)}
              </time>
              <div className="mt-0.5 font-body text-[14px] leading-6 text-on-surface">{event.title}</div>
              {event.detail ? <div className="mt-0.5">{event.detail}</div> : null}
            </li>
          ))}
        </ol>
      )}

      {reflection ? (
        <div className="flex flex-col gap-2 rounded-xl border border-outline-subtle bg-surface-container-low/60 px-4 py-4">
          <p className="font-body text-xs font-medium text-on-surface-muted">Journal entry</p>
          <p className="line-clamp-3 font-body text-[14px] leading-6 text-on-surface-variant text-pretty">
            {snippet}
          </p>
          <button
            type="button"
            className={`${quietButtonClass} self-start`}
            onClick={onOpenWorkspace}
          >
            Open in Workspace →
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Metric({
  label,
  tone = 'text-on-surface',
  children,
}: {
  label: string;
  tone?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="font-body text-[11px] text-on-surface-muted">{label}</dt>
      <dd className={`font-mono text-[13px] tabular-nums ${tone}`}>{children}</dd>
    </div>
  );
}

function ControlRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span aria-hidden="true" className="w-16 shrink-0 font-body text-xs text-on-surface-muted">
        {label}
      </span>
      {children}
    </div>
  );
}

function RatingSelector({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <span aria-hidden="true" className="font-body text-xs text-on-surface-muted">
        {label}
      </span>
      <div className="flex items-center gap-1">
        {RATING_VALUES.map((n) => {
          const active = value === n;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={active}
              aria-label={`${label} ${n} of 5`}
              onClick={() => onChange(active ? null : n)}
              className={`min-h-11 min-w-11 rounded-full border font-mono text-[11px] tabular-nums transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface ${
                active
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-subtle bg-surface-container text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; start: number; items: string[] }
  | { kind: 'paragraph'; lines: string[] };

function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let current: MarkdownBlock | null = null;

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      current = null;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1].length as 1 | 2 | 3,
        text: heading[2].trim(),
      });
      current = null;
      continue;
    }
    const bullet = /^-(?:\s+(.*))?$/.exec(line);
    if (bullet) {
      const text = (bullet[1] ?? '').trim();
      if (!text) continue;
      if (current?.kind === 'ul') {
        current.items.push(text);
      } else {
        current = { kind: 'ul', items: [text] };
        blocks.push(current);
      }
      continue;
    }
    const ordered = /^(\d{1,9})\.\s+(.*)$/.exec(line);
    if (ordered) {
      const text = ordered[2].trim();
      if (current?.kind === 'ol') {
        current.items.push(text);
      } else {
        current = { kind: 'ol', start: Number(ordered[1]), items: [text] };
        blocks.push(current);
      }
      continue;
    }
    if (current?.kind === 'paragraph') {
      current.lines.push(line);
    } else {
      current = { kind: 'paragraph', lines: [line] };
      blocks.push(current);
    }
  }
  return blocks;
}

function safeHref(raw: string): string | null {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return null;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return null;
  }
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

const INLINE_PATTERN =
  /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(?=\S)(.+?)\*\*|\*(?=[^\s*])([^*]+?)\*/g;

function renderInline(text: string, allowLinks = true): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = new RegExp(INLINE_PATTERN.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = index;
    index += 1;
    const [whole, code, linkLabel, linkUrl, bold, italic] = match;
    if (code !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-surface-container-high px-1 py-0.5 font-mono text-[0.9em] text-on-surface"
        >
          {code}
        </code>,
      );
    } else if (linkLabel !== undefined && linkUrl !== undefined) {
      const href = allowLinks ? safeHref(linkUrl) : null;
      nodes.push(
        href ? (
          <a
            key={key}
            href={href}
            target={href.startsWith('mailto:') ? undefined : '_blank'}
            rel="noopener noreferrer"
            className="underline decoration-outline underline-offset-2 hover:decoration-on-surface"
          >
            {renderInline(linkLabel, false)}
          </a>
        ) : (
          <Fragment key={key}>{renderInline(linkLabel, false)}</Fragment>
        ),
      );
    } else if (bold !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {renderInline(bold, allowLinks)}
        </strong>,
      );
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{renderInline(italic, allowLinks)}</em>);
    }
    last = match.index + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function MarkdownPreview({ source }: { source: string }) {
  const blocks = parseMarkdown(source);
  if (blocks.length === 0) {
    return (
      <div className={editorSurfaceClass}>
        <p className="text-on-surface-muted">Nothing written for this day yet.</p>
      </div>
    );
  }

  return (
    <div className={`${editorSurfaceClass} break-words`}>
      <div className="flex flex-col gap-3">
        {blocks.map((block, i) => {
          if (block.kind === 'heading') {
            if (block.level === 1) {
              return (
                <h4 key={i} className="font-headline text-[24px] leading-[30px] text-balance">
                  {renderInline(block.text)}
                </h4>
              );
            }
            if (block.level === 2) {
              return (
                <h4 key={i} className="font-headline text-[20px] leading-7 text-balance">
                  {renderInline(block.text)}
                </h4>
              );
            }
            return (
              <h5 key={i} className="font-body text-[15px] font-semibold text-on-surface-variant">
                {renderInline(block.text)}
              </h5>
            );
          }
          if (block.kind === 'ul') {
            return (
              <ul key={i} className="flex list-disc flex-col gap-1 pl-5 marker:text-on-surface-muted">
                {block.items.map((text, j) => (
                  <li key={j}>{renderInline(text)}</li>
                ))}
              </ul>
            );
          }
          if (block.kind === 'ol') {
            return (
              <ol
                key={i}
                start={block.start}
                className="flex list-decimal flex-col gap-1 pl-5 marker:text-on-surface-muted"
              >
                {block.items.map((text, j) => (
                  <li key={j}>{renderInline(text)}</li>
                ))}
              </ol>
            );
          }
          return (
            <p key={i} className="text-pretty">
              {block.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 ? <br /> : null}
                  {renderInline(line)}
                </Fragment>
              ))}
            </p>
          );
        })}
      </div>
    </div>
  );
}
