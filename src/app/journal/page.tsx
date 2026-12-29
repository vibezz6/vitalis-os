'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import {
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { Search, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import {
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatLiters,
  formatMinutes,
  formatTime24,
  getRecoveryColorClass,
  getTimeOfDayNow,
} from '@/lib/format';
import type {
  DailyEntry,
  DaySummary,
  OSPayload,
  QuickNoteItem,
  StudySession,
  TimeOfDay,
  WhoopWorkout,
} from '@/types/os';

interface DayDraft {
  journal_markdown: string;
  day_rating: number | null;
  mood: string | null;
  energy_level: number | null;
  focus_level: number | null;
  tags: string[];
}

interface RemoteDay {
  entry: DailyEntry | null;
  studySessions: StudySession[];
}

type EditorMode = 'write' | 'read';

const TIME_OF_DAY_OPTIONS: TimeOfDay[] = ['morning', 'afternoon', 'evening', 'night'];
const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const MOODS = ['Focused', 'Calm', 'High Energy', 'Steady', 'Tired'];
const RATING_VALUES = [1, 2, 3, 4, 5];
const STUDY_DURATIONS = [25, 45, 60, 90];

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
  'w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-sm text-on-surface placeholder:text-on-surface-muted focus:border-outline';
const labelClass = 'font-body text-xs text-on-surface-muted';
const quietButtonClass =
  'inline-flex items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 py-1.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50';
const primaryButtonClass =
  'rounded-full bg-primary text-on-primary px-5 py-2 text-sm font-medium transition-opacity duration-100 hover:opacity-90 disabled:opacity-50';
const archivePillClass =
  'rounded-full bg-surface-container-high px-2 py-0.5 font-mono text-[11px] tabular-nums';

function chipClass(active: boolean): string {
  return `rounded-full border px-3 py-1 font-body text-xs transition-colors duration-100 ${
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

function timeOfDayForHour(hour: number): TimeOfDay {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 20) return 'evening';
  return 'night';
}

function workoutTimeOfDay(w: WhoopWorkout): TimeOfDay {
  if (isTimeOfDay(w.time_of_day)) return w.time_of_day;
  const ms = Date.parse(w.start_time);
  if (!Number.isFinite(ms)) return 'morning';
  const offset = w.timezone_offset?.trim() ?? '';
  if (offset === 'Z' || offset === 'UTC') return timeOfDayForHour(new Date(ms).getUTCHours());
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (match) {
    const minutes = (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
    return timeOfDayForHour(new Date(ms + minutes * 60_000).getUTCHours());
  }
  return timeOfDayForHour(new Date(ms).getHours());
}

function isImeSafeEnter(e: KeyboardEvent<HTMLInputElement>): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing;
}

async function journalRequest<T>(method: 'POST' | 'PATCH', body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/journal', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'Unable to update this journal entry.');
  return json;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.';
}

function draftFromEntry(entry: DailyEntry | null): DayDraft {
  return {
    journal_markdown: entry?.journal_markdown ?? '',
    day_rating: entry?.day_rating ?? null,
    mood: entry?.mood ?? null,
    energy_level: entry?.energy_level ?? null,
    focus_level: entry?.focus_level ?? null,
    tags: entry?.tags ?? [],
  };
}

function draftsEqual(a: DayDraft, b: DayDraft): boolean {
  return (
    a.journal_markdown === b.journal_markdown &&
    a.day_rating === b.day_rating &&
    a.mood === b.mood &&
    a.energy_level === b.energy_level &&
    a.focus_level === b.focus_level &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, i) => tag === b.tags[i])
  );
}

function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#/, '').slice(0, 32);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length === 15) break;
  }
  return result;
}

function entryPayload(dayDate: string, draft: DayDraft): Record<string, unknown> {
  return {
    action: 'upsert_day',
    day_date: dayDate,
    journal_markdown: draft.journal_markdown,
    day_rating: draft.day_rating,
    mood: draft.mood ? draft.mood.trim().slice(0, 32) || null : null,
    energy_level: draft.energy_level,
    focus_level: draft.focus_level,
    tags: cleanTags(draft.tags),
  };
}

function dayPreview(entry: DailyEntry | null): string {
  const bullet = entry?.quick_notes[0]?.text.trim();
  if (bullet) return bullet;
  const line = entry?.journal_markdown
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*•]\s+)/, '').trim())
    .find((l) => l.length > 0);
  return line || 'Quiet day — click to add notes';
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
    ...(entry?.tags ?? []),
    ...day.studySessions.flatMap((s) => [s.subject, s.topic ?? '', s.notes ?? '']),
  ];
  return haystack.some((value) => value.toLowerCase().includes(query));
}

function appendBlock(base: string, block: string): string {
  const trimmed = base.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}` : block;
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

function JournalRoute() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data, loading, error, refresh } = useOS();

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

  const requested = searchParams.get('date');
  const selectedDate =
    isValidDay(requested) && requested <= data.todayDate ? requested : data.todayDate;

  function selectDate(next: string) {
    if (!data || !isValidDay(next) || next > data.todayDate) return;
    router.replace(`/journal?date=${next}`, { scroll: false });
  }

  return <JournalArchive data={data} selectedDate={selectedDate} onSelectDate={selectDate} />;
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
  const todayDate = data.todayDate;
  const dayArchive = data.dayArchive;
  const [query, setQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<string, DayDraft>>({});
  const [remoteDays, setRemoteDays] = useState<Record<string, RemoteDay>>({});
  const [remoteError, setRemoteError] = useState<{ day: string; message: string } | null>(null);
  const [remoteAttempt, setRemoteAttempt] = useState(0);

  const archivedDay = dayArchive.find((d) => d.dayDate === selectedDate) ?? null;
  const oldestEntry = data.dailyEntries[data.dailyEntries.length - 1]?.day_date;
  const entryOutOfWindow =
    !archivedDay?.entry &&
    data.dailyEntries.length >= 180 &&
    oldestEntry != null &&
    selectedDate < oldestEntry;
  const studyOutOfWindow =
    selectedDate < shiftDay(todayDate, -95) || data.studySessions.length >= 300;
  const needsRemote = entryOutOfWindow || studyOutOfWindow;
  const remote = remoteDays[selectedDate];

  useEffect(() => {
    if (!needsRemote || remote) return;
    const controller = new AbortController();
    const day = selectedDate;
    Promise.all([
      fetch(`/api/journal?day_date=${day}`, { cache: 'no-store', signal: controller.signal }),
      fetch(`/api/study?day_date=${day}`, { cache: 'no-store', signal: controller.signal }),
    ])
      .then(async ([journalRes, studyRes]) => {
        if (!journalRes.ok || !studyRes.ok) throw new Error('Unable to load this day.');
        const journal = (await journalRes.json()) as { entry?: DailyEntry | null };
        const study = (await studyRes.json()) as { sessions?: StudySession[] };
        if (controller.signal.aborted) return;
        setRemoteDays((prev) => ({
          ...prev,
          [day]: { entry: journal.entry ?? null, studySessions: study.sessions ?? [] },
        }));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setRemoteError({ day, message: errorMessage(err) });
      });
    return () => controller.abort();
  }, [needsRemote, remote, selectedDate, remoteAttempt]);

  const filteredDays = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? dayArchive.filter((day) => matchesQuery(day, q, todayDate)) : dayArchive;
  }, [dayArchive, query, todayDate]);

  const baseDay: DaySummary = archivedDay ?? {
    dayDate: selectedDate,
    whoop:
      data.historyMetrics.find((m) => m.day_date === selectedDate) ??
      (data.latestMetrics?.day_date === selectedDate ? data.latestMetrics : null),
    whoopWorkouts: [],
    workoutSessions: [],
    hydrationMl: data.hydration.byDay[selectedDate] ?? 0,
    studySessions: data.studySessions.filter((s) => s.day_date === selectedDate),
    studyMinutes: 0,
    entry: data.dailyEntries.find((e) => e.day_date === selectedDate) ?? null,
  };

  const studySessions = remote && studyOutOfWindow ? remote.studySessions : baseDay.studySessions;
  const day: DaySummary = {
    ...baseDay,
    entry: remote && entryOutOfWindow ? remote.entry : baseDay.entry,
    studySessions,
    studyMinutes: studySessions.reduce((acc, s) => acc + s.duration_min, 0),
    hydrationMl: data.hydration.byDay[selectedDate] ?? baseDay.hydrationMl,
  };

  const visibleDays =
    !archivedDay && !query.trim()
      ? [...filteredDays, day].sort((a, b) => (a.dayDate < b.dayDate ? 1 : -1))
      : filteredDays;

  const remoteFailed = remoteError?.day === selectedDate ? remoteError.message : null;
  const remotePending = needsRemote && !remote && !remoteFailed;

  function setDraft(dayDate: string, next: DayDraft | null) {
    setDrafts((prev) => {
      const copy = { ...prev };
      if (next) copy[dayDate] = next;
      else delete copy[dayDate];
      return copy;
    });
  }

  function clearDraftIfUnchanged(dayDate: string, snapshot: DayDraft) {
    setDrafts((prev) => {
      const current = prev[dayDate];
      if (!current || !draftsEqual(current, snapshot)) return prev;
      const copy = { ...prev };
      delete copy[dayDate];
      return copy;
    });
  }

  function updateRemoteEntry(dayDate: string, entry: DailyEntry) {
    setRemoteDays((prev) =>
      prev[dayDate] ? { ...prev, [dayDate]: { ...prev[dayDate], entry } } : prev,
    );
  }

  async function reloadRemoteStudy(dayDate: string) {
    if (!remoteDays[dayDate]) return;
    const res = await fetch(`/api/study?day_date=${dayDate}`, { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as { sessions?: StudySession[] };
    setRemoteDays((prev) =>
      prev[dayDate]
        ? { ...prev, [dayDate]: { ...prev[dayDate], studySessions: json.sessions ?? [] } }
        : prev,
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-2">
      <aside
        aria-label="Day Archive"
        className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-24 lg:col-span-4"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Journal</h1>
          <span className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            {dayArchive.length} days
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor={`${uid}-date`} className="sr-only">
            Jump to date
          </label>
          <input
            id={`${uid}-date`}
            type="date"
            value={selectedDate}
            max={todayDate}
            onChange={(e) => onSelectDate(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-mono text-sm tabular-nums text-on-surface focus:border-outline"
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
            className="w-full rounded-lg border border-outline-subtle bg-surface-container-low py-2 pr-3 pl-9 font-body text-sm text-on-surface placeholder:text-on-surface-muted focus:border-outline"
          />
        </search>

        <p role="status" className="sr-only">
          {query.trim() ? `${filteredDays.length} matching days` : ''}
        </p>

        {visibleDays.length === 0 ? (
          <p className="rounded-xl border border-outline-subtle bg-surface p-4 font-body text-[13px] text-on-surface-muted">
            No days match that search.
          </p>
        ) : (
          <ul className="flex max-h-[420px] flex-col gap-2 overflow-y-auto p-0.5 lg:max-h-[calc(100vh-17rem)]">
            {visibleDays.map((item) => (
              <li key={item.dayDate}>
                <ArchiveRow
                  day={item}
                  todayDate={todayDate}
                  active={item.dayDate === selectedDate}
                  unsaved={
                    drafts[item.dayDate] != null &&
                    !draftsEqual(drafts[item.dayDate], draftFromEntry(item.entry))
                  }
                  onSelect={() => onSelectDate(item.dayDate)}
                />
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="min-w-0 lg:col-span-8">
        {remotePending ? (
          <p
            role="status"
            className="rounded-2xl border border-outline-subtle bg-surface p-8 font-body text-sm text-on-surface-muted"
          >
            Loading {formatDateLong(selectedDate)}…
          </p>
        ) : remoteFailed && !remote ? (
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
        ) : (
          <DayWorkspace
            key={selectedDate}
            day={day}
            selectedDate={selectedDate}
            draft={drafts[selectedDate] ?? null}
            onDraftChange={(next) => setDraft(selectedDate, next)}
            onDraftSaved={(snapshot) => clearDraftIfUnchanged(selectedDate, snapshot)}
            onEntryUpdated={(entry) => updateRemoteEntry(selectedDate, entry)}
            onStudyChanged={() => reloadRemoteStudy(selectedDate)}
          />
        )}
      </div>
    </div>
  );
}

function ArchiveRow({
  day,
  todayDate,
  active,
  unsaved,
  onSelect,
}: {
  day: DaySummary;
  todayDate: string;
  active: boolean;
  unsaved: boolean;
  onSelect: () => void;
}) {
  const relative = formatDateRelative(day.dayDate, todayDate);
  const relativeTag = relative === 'Today' || relative === 'Yesterday' ? relative : null;
  const rating = day.entry?.day_rating ?? null;
  const recovery = toNumber(day.whoop?.recovery_score);
  const sleep = toNumber(day.whoop?.sleep_duration_min);
  const bulletCount = day.entry?.quick_notes.length ?? 0;
  const hasWorkout = day.whoopWorkouts.length > 0 || day.workoutSessions.length > 0;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'date' : undefined}
      className={`flex w-full flex-col gap-2 rounded-xl border p-4 text-left transition-colors duration-100 ${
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
          {unsaved ? (
            <span className="font-mono text-[11px] text-on-surface-muted">Unsaved</span>
          ) : null}
        </span>
        {rating != null ? (
          <span className="flex items-center gap-1">
            <span className="sr-only">Day rating {rating} of 5</span>
            {RATING_VALUES.map((n) => (
              <span
                key={n}
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${n <= rating ? 'bg-on-surface' : 'bg-outline'}`}
              />
            ))}
          </span>
        ) : null}
      </span>

      <span className="line-clamp-2 font-body text-[13px] leading-5 text-on-surface-variant">
        {dayPreview(day.entry)}
      </span>

      {recovery != null ||
      sleep != null ||
      day.hydrationMl > 0 ||
      bulletCount > 0 ||
      day.studyMinutes > 0 ||
      hasWorkout ? (
        <span className="flex flex-wrap items-center gap-1">
          {recovery != null ? (
            <span className={`${archivePillClass} ${getRecoveryColorClass(recovery)}`}>
              <span className="sr-only">Recovery </span>
              {Math.round(recovery)}%
            </span>
          ) : null}
          {sleep != null ? (
            <span className={`${archivePillClass} text-sleep-indigo`}>
              <span className="sr-only">Sleep </span>
              {formatMinutes(sleep)}
            </span>
          ) : null}
          {day.hydrationMl > 0 ? (
            <span className={`${archivePillClass} text-water-cyan`}>
              <span className="sr-only">Hydration </span>
              {formatLiters(day.hydrationMl)}
            </span>
          ) : null}
          {bulletCount > 0 ? (
            <span className={`${archivePillClass} text-on-surface-muted`}>
              {bulletCount} bullet{bulletCount === 1 ? '' : 's'}
            </span>
          ) : null}
          {day.studyMinutes > 0 ? (
            <span className={`${archivePillClass} text-on-surface-muted`}>
              {formatMinutes(day.studyMinutes)} study
            </span>
          ) : null}
          {hasWorkout ? (
            <span className={`${archivePillClass} text-on-surface-muted`}>Workout</span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}

function DayWorkspace({
  day,
  selectedDate,
  draft: storedDraft,
  onDraftChange,
  onDraftSaved,
  onEntryUpdated,
  onStudyChanged,
}: {
  day: DaySummary;
  selectedDate: string;
  draft: DayDraft | null;
  onDraftChange: (next: DayDraft) => void;
  onDraftSaved: (snapshot: DayDraft) => void;
  onEntryUpdated: (entry: DailyEntry) => void;
  onStudyChanged: () => Promise<void>;
}) {
  const uid = useId();
  const { refresh, logWater } = useOS();
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const [latestEntry, setLatestEntry] = useState<DailyEntry | null>(null);
  const entry =
    latestEntry &&
    (!day.entry || Date.parse(latestEntry.updated_at) > Date.parse(day.entry.updated_at))
      ? latestEntry
      : day.entry;
  const saved = draftFromEntry(entry);
  const draft = storedDraft ?? saved;
  const dirty = storedDraft != null && !draftsEqual(storedDraft, saved);

  const [mode, setMode] = useState<EditorMode>('write');
  const [focusToken, setFocusToken] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [bulletText, setBulletText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [tagText, setTagText] = useState('');
  const [waterBusy, setWaterBusy] = useState(false);

  useEffect(() => {
    if (focusToken === 0) return;
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
    el.scrollTop = el.scrollHeight;
  }, [focusToken]);

  function update(patch: Partial<DayDraft>) {
    onDraftChange({ ...draft, ...patch });
  }

  function focusEditor() {
    setMode('write');
    setFocusToken((n) => n + 1);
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

  function rememberEntry(next: DailyEntry) {
    setLatestEntry(next);
    onEntryUpdated(next);
  }

  async function persistDraft(snapshot: DayDraft) {
    const { entry } = await journalRequest<{ entry: DailyEntry }>(
      'POST',
      entryPayload(selectedDate, snapshot),
    );
    rememberEntry(entry);
    return entry;
  }

  function saveEntry() {
    const snapshot = draft;
    void run('save', async () => {
      await persistDraft(snapshot);
      await refresh();
      onDraftSaved(snapshot);
    });
  }

  function addBullet() {
    const text = bulletText.trim();
    if (!text) return;
    void run('bullet', async () => {
      const { entry } = await journalRequest<{ entry: DailyEntry }>('POST', {
        action: 'append_bullet',
        day_date: selectedDate,
        text,
      });
      rememberEntry(entry);
      setBulletText('');
      await refresh();
      setNotice('Quick note added.');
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
      const { entry } = await journalRequest<{ entry: DailyEntry }>('PATCH', {
        action: 'update_bullet',
        day_date: selectedDate,
        bullet_id: b.id,
        text,
      });
      rememberEntry(entry);
      setEditingId(null);
      await refresh();
      setNotice('Quick note updated.');
    });
  }

  function deleteBullet(b: QuickNoteItem) {
    void run(`delete-${b.id}`, async () => {
      const { entry } = await journalRequest<{ entry: DailyEntry }>('PATCH', {
        action: 'delete_bullet',
        day_date: selectedDate,
        bullet_id: b.id,
      });
      rememberEntry(entry);
      await refresh();
      setNotice('Quick note deleted.');
    });
  }

  function promoteBullet(b: QuickNoteItem) {
    const snapshot = draft;
    const wasDirty = dirty;
    void run(`promote-${b.id}`, async () => {
      if (wasDirty) await persistDraft(snapshot);
      const { entry } = await journalRequest<{ entry: DailyEntry }>('PATCH', {
        action: 'promote_bullet',
        day_date: selectedDate,
        bullet_id: b.id,
      });
      rememberEntry(entry);
      await refresh();
      onDraftSaved(snapshot);
      focusEditor();
      setNotice('Quick note moved into the journal.');
    });
  }

  async function addWater() {
    setWaterBusy(true);
    setError(null);
    try {
      const ok = await logWater(250, selectedDate);
      if (!ok) throw new Error('Unable to log water.');
      setNotice('Added 250ml of water.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWaterBusy(false);
    }
  }

  function addTag() {
    const tag = tagText.trim().replace(/^#/, '');
    if (!tag) return;
    if (draft.tags.length >= 15) {
      setError('You can add up to 15 tags.');
      return;
    }
    update({ tags: cleanTags([...draft.tags, tag]) });
    setTagText('');
  }

  function onBulletSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    addBullet();
  }

  const metrics = day.whoop;
  const recovery = toNumber(metrics?.recovery_score);
  const hrv = toNumber(metrics?.hrv_rmssd_milli);
  const rhr = toNumber(metrics?.resting_heart_rate);
  const sleep = toNumber(metrics?.sleep_duration_min);
  const strain = toNumber(metrics?.strain);
  const dayHydrationMl = day.hydrationMl;
  const bullets = entry?.quick_notes ?? [];
  const promoting = busy?.startsWith('promote-') ?? false;
  const moods = draft.mood && !MOODS.includes(draft.mood) ? [...MOODS, draft.mood] : MOODS;

  const workoutChips = [
    ...day.whoopWorkouts.map((w) => {
      const s = toNumber(w.strain);
      return {
        key: `whoop-${w.id}`,
        label: [
          w.sport_name || 'Workout',
          s != null ? `${s.toFixed(1)} Strain` : null,
          TIME_OF_DAY_LABELS[workoutTimeOfDay(w)],
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }),
    ...day.workoutSessions.map((session) => {
      const started = new Date(session.started_at);
      return {
        key: `session-${session.id}`,
        label: [
          session.title,
          `${session.sets.length} set${session.sets.length === 1 ? '' : 's'}`,
          Number.isNaN(started.getTime())
            ? null
            : TIME_OF_DAY_LABELS[timeOfDayForHour(started.getHours())],
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }),
  ];

  const saveStatus = busy === 'save' ? 'Saving…' : dirty ? 'Unsaved changes' : 'Saved';

  return (
    <section
      aria-label="Inside-the-Day Workspace"
      className="rounded-2xl bg-surface border border-outline-subtle p-6 sm:p-8 flex flex-col gap-6"
    >
      <header className="flex flex-col gap-4 border-b border-outline-subtle pb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-headline text-[20px] leading-7 text-on-surface">
            {formatDateLong(selectedDate)}
          </h2>
          <div className="ml-auto flex items-center gap-3">
            <span role="status" className="font-mono text-[11px] text-on-surface-muted">
              {saveStatus}
            </span>
            <button
              type="button"
              className={primaryButtonClass}
              disabled={busy !== null}
              onClick={saveEntry}
            >
              Save Entry
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
          <Metric label="Recovery" tone={getRecoveryColorClass(recovery)}>
            {recovery != null ? `${Math.round(recovery)}%` : '—'}
          </Metric>
          <Metric label="HRV">{hrv != null ? `${Math.round(hrv)} ms` : '—'}</Metric>
          <Metric label="RHR">{rhr != null ? `${Math.round(rhr)} bpm` : '—'}</Metric>
          <Metric label="Sleep" tone={sleep != null ? 'text-sleep-indigo' : undefined}>
            {formatMinutes(sleep)}
          </Metric>
          <Metric label="Strain">{strain != null ? strain.toFixed(1) : '—'}</Metric>
          <Metric label="Hydration" tone="text-water-cyan">
            <span className="flex flex-wrap items-center gap-2">
              {formatLiters(dayHydrationMl)}
              <button
                type="button"
                onClick={() => void addWater()}
                disabled={waterBusy}
                aria-label={`Add 250ml of water to ${formatDateShort(selectedDate)}`}
                className="rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50"
              >
                +250ml
              </button>
            </span>
          </Metric>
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
      </header>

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

      <section aria-labelledby={`${uid}-bullets`} className="flex flex-col gap-3">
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
            value={bulletText}
            placeholder="- drop a quick note for this day..."
            onChange={(e) => setBulletText(e.target.value)}
            onKeyDown={(e) => {
              if (isImeSafeEnter(e)) {
                e.preventDefault();
                addBullet();
              }
            }}
            className={`${inputClass} min-w-0 flex-1`}
          />
          <button
            type="submit"
            className={quietButtonClass}
            disabled={busy !== null || !bulletText.trim()}
          >
            Add
          </button>
        </form>

        {bullets.length > 0 ? (
          <ul className="flex flex-col divide-y divide-outline-subtle">
            {bullets.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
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
                    <button
                      type="button"
                      className="px-2 py-1 font-body text-xs text-on-surface-muted hover:text-on-surface"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <p
                      className="min-w-0 flex-1 break-words font-body text-sm leading-6 text-on-surface"
                      onDoubleClick={() => startEdit(b)}
                      title="Double-click to edit"
                    >
                      {b.text}
                    </p>
                    <time
                      dateTime={b.created_at}
                      className="font-mono text-[11px] tabular-nums text-on-surface-muted"
                    >
                      {formatTime24(b.created_at)}
                    </time>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEdit(b)}
                        disabled={busy !== null}
                        aria-label={`Edit quick note: ${b.text}`}
                        className="rounded-full px-2 py-1 font-body text-xs text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => promoteBullet(b)}
                        disabled={busy !== null}
                        aria-label={`Expand quick note into journal: ${b.text}`}
                        className="rounded-full border border-outline-subtle px-2.5 py-1 font-body text-xs text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50"
                      >
                        Expand →
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteBullet(b)}
                        disabled={busy !== null}
                        aria-label={`Delete quick note: ${b.text}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-high hover:text-on-surface disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section
        aria-labelledby={`${uid}-studio`}
        className="flex flex-col gap-4 border-t border-outline-subtle pt-6"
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
                className={`rounded-full px-3 py-1 font-body text-xs transition-colors duration-100 ${
                  mode === m
                    ? 'bg-surface-container-high text-on-surface'
                    : 'text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {m === 'write' ? 'Write' : 'Read'}
              </button>
            ))}
          </div>
        </div>

        <fieldset
          disabled={promoting}
          className="flex min-w-0 flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
        >
          <legend className="sr-only">Journal entry details</legend>
          <ControlRow label="Prompt">
            {PROMPT_TEMPLATES.map((t) => (
              <button
                key={t.label}
                type="button"
                className={chipClass(false)}
                onClick={() => {
                  update({ journal_markdown: appendBlock(draft.journal_markdown, t.markdown) });
                  focusEditor();
                }}
              >
                {t.label}
              </button>
            ))}
          </ControlRow>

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

          <ControlRow label="Tags">
            {Array.from(new Set(draft.tags)).map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full border border-outline-subtle bg-surface-container py-0.5 pr-1 pl-2.5 font-mono text-[11px] text-on-surface-variant"
              >
                #{tag}
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => update({ tags: draft.tags.filter((t) => t !== tag) })}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface"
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
              maxLength={32}
              value={tagText}
              placeholder="+ tag"
              onChange={(e) => setTagText(e.target.value)}
              onKeyDown={(e) => {
                if (isImeSafeEnter(e)) {
                  e.preventDefault();
                  addTag();
                }
              }}
              className="w-24 rounded-full border border-outline-subtle bg-surface px-2.5 py-1 font-mono text-[11px] text-on-surface placeholder:text-on-surface-muted"
            />
          </ControlRow>
        </fieldset>

        {mode === 'write' ? (
          <div className="flex flex-col">
            <label htmlFor={`${uid}-editor`} className="sr-only">
              Journal entry for {formatDateLong(selectedDate)}
            </label>
            <textarea
              id={`${uid}-editor`}
              ref={editorRef}
              value={draft.journal_markdown}
              maxLength={40000}
              readOnly={promoting}
              onChange={(e) => update({ journal_markdown: e.target.value })}
              placeholder="Write about this day. Use # or ## for headings and - for lists."
              className="font-body text-[16px] leading-[26px] min-h-[240px] w-full resize-y bg-transparent rounded-lg py-2 text-on-surface placeholder:text-on-surface-muted"
            />
          </div>
        ) : (
          <MarkdownPreview source={draft.journal_markdown} />
        )}
      </section>

      <StudySection
        selectedDate={selectedDate}
        studySessions={day.studySessions}
        dayStudyMinutes={day.studyMinutes}
        onChanged={onStudyChanged}
      />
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
      <span aria-hidden="true" className="w-14 shrink-0 font-body text-xs text-on-surface-muted">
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
              className={`h-7 w-7 rounded-full border font-mono text-[11px] tabular-nums transition-colors duration-100 ${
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
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; items: string[] }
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
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
      current = null;
      continue;
    }
    const item = /^[-*•](?:\s+(.*))?$/.exec(line);
    if (item) {
      const text = (item[1] ?? '').trim();
      if (!text) continue;
      if (current?.kind === 'list') {
        current.items.push(text);
      } else {
        current = { kind: 'list', items: [text] };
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

function MarkdownPreview({ source }: { source: string }) {
  const blocks = parseMarkdown(source);
  if (blocks.length === 0) {
    return (
      <p className="min-h-[240px] py-2 font-body text-[16px] leading-[26px] text-on-surface-muted">
        Nothing written for this day yet.
      </p>
    );
  }

  return (
    <div className="flex min-h-[240px] max-w-prose flex-col gap-4 py-2 font-body text-[16px] leading-[26px] text-on-surface">
      {blocks.map((block, i) => {
        if (block.kind === 'heading') {
          if (block.level === 1) {
            return (
              <h4 key={i} className="font-headline text-[28px] leading-[34px] text-balance">
                {block.text}
              </h4>
            );
          }
          if (block.level === 2) {
            return (
              <h4 key={i} className="font-headline text-[20px] leading-7 text-balance">
                {block.text}
              </h4>
            );
          }
          return (
            <h5 key={i} className="font-body text-[15px] font-medium text-on-surface-variant">
              {block.text}
            </h5>
          );
        }
        if (block.kind === 'list') {
          return (
            <ul key={i} className="flex list-disc flex-col gap-1 pl-5 marker:text-on-surface-muted">
              {block.items.map((text, j) => (
                <li key={j}>{text}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i} className="whitespace-pre-line text-pretty">
            {block.lines.join('\n')}
          </p>
        );
      })}
    </div>
  );
}

function StudySection({
  selectedDate,
  studySessions,
  dayStudyMinutes,
  onChanged,
}: {
  selectedDate: string;
  studySessions: StudySession[];
  dayStudyMinutes: number;
  onChanged: () => Promise<void>;
}) {
  const uid = useId();
  const { logStudySession, deleteStudySession } = useOS();
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [duration, setDuration] = useState('45');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('morning');
  const [focus, setFocus] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  function toggle() {
    if (!open) setTimeOfDay(getTimeOfDayNow());
    setOpen(!open);
  }

  async function submit() {
    if (busy) return;
    const cleanSubject = subject.trim();
    const minutes = Number(duration);
    if (!cleanSubject) {
      setError('Enter a subject for this study session.');
      return;
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) {
      setError('Duration must be a whole number between 1 and 720 minutes.');
      return;
    }
    setBusy('create');
    setError(null);
    setStatus('');
    try {
      const ok = await logStudySession({
        day_date: selectedDate,
        subject: cleanSubject,
        topic: topic.trim() || null,
        duration_min: minutes,
        time_of_day: timeOfDay,
        focus_rating: focus,
        notes: notes.trim() || null,
      });
      if (!ok) throw new Error('Unable to log this study session.');
      await onChanged();
      setSubject('');
      setTopic('');
      setNotes('');
      setFocus(null);
      setOpen(false);
      setStatus(`Logged ${formatMinutes(minutes)} of ${cleanSubject}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove(session: StudySession) {
    if (busy) return;
    setBusy(session.id);
    setError(null);
    setStatus('');
    try {
      const ok = await deleteStudySession(session.id);
      if (!ok) throw new Error('Unable to delete this study session.');
      await onChanged();
      setStatus(`Deleted ${session.subject} study session.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function onEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (isImeSafeEnter(e)) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <section
      aria-labelledby={`${uid}-heading`}
      className="border-t border-outline-subtle pt-6 flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h3 id={`${uid}-heading`} className="font-headline text-[20px] leading-7 text-on-surface">
            Study Sessions
          </h3>
          <span className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            {formatMinutes(dayStudyMinutes)}
          </span>
        </div>
        <button
          type="button"
          className={quietButtonClass}
          aria-expanded={open}
          aria-controls={`${uid}-form`}
          onClick={toggle}
        >
          {open ? 'Close' : '+ Log Study'}
        </button>
      </div>

      <p role="status" className={status ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
        {status}
      </p>
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-outline bg-surface-container px-4 py-3 font-body text-[13px] text-on-surface"
        >
          {error}
        </p>
      ) : null}

      <form
        id={`${uid}-form`}
        hidden={!open}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-outline-subtle bg-surface-container-low p-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-subject`} className={labelClass}>
              Subject
            </label>
            <input
              id={`${uid}-subject`}
              type="text"
              required
              maxLength={80}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onKeyDown={onEnter}
              className={inputClass}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-topic`} className={labelClass}>
              Topic (optional)
            </label>
            <input
              id={`${uid}-topic`}
              type="text"
              maxLength={160}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              onKeyDown={onEnter}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor={`${uid}-duration`} className={labelClass}>
              Duration (minutes)
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {STUDY_DURATIONS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={Number(duration) === mins}
                  className={`${chipClass(Number(duration) === mins)} tabular-nums`}
                  onClick={() => setDuration(String(mins))}
                >
                  {mins}
                </button>
              ))}
              <input
                id={`${uid}-duration`}
                type="number"
                inputMode="numeric"
                min={1}
                max={720}
                step={1}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                onKeyDown={onEnter}
                className="ml-1 w-20 rounded-lg border border-outline-subtle bg-surface px-2 py-1.5 text-center font-mono text-[13px] tabular-nums text-on-surface"
              />
            </div>
          </div>

          <div role="group" aria-label="Time of day" className="flex flex-col gap-1.5">
            <span aria-hidden="true" className={labelClass}>
              Time of day
            </span>
            <div className="flex flex-wrap gap-1.5">
              {TIME_OF_DAY_OPTIONS.map((tod) => (
                <button
                  key={tod}
                  type="button"
                  aria-pressed={timeOfDay === tod}
                  className={chipClass(timeOfDay === tod)}
                  onClick={() => setTimeOfDay(tod)}
                >
                  {TIME_OF_DAY_LABELS[tod]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-end">
            <RatingSelector label="Focus" value={focus} onChange={setFocus} />
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor={`${uid}-notes`} className={labelClass}>
              Notes (optional)
            </label>
            <input
              id={`${uid}-notes`}
              type="text"
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={onEnter}
              className={inputClass}
            />
          </div>

          <div className="flex justify-end sm:col-span-2">
            <button type="submit" className={primaryButtonClass} disabled={busy !== null}>
              {busy === 'create' ? 'Logging…' : 'Log study session'}
            </button>
          </div>
        </div>
      </form>

      {studySessions.length === 0 ? (
        <p className="font-body text-[13px] text-on-surface-muted">
          No study sessions logged for this day.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {studySessions.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-body text-sm font-medium text-on-surface">{s.subject}</span>
                  {s.topic ? (
                    <span className="font-body text-[13px] text-on-surface-variant">{s.topic}</span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums text-on-surface-variant">
                  <span>{formatMinutes(s.duration_min)}</span>
                  {isTimeOfDay(s.time_of_day) ? (
                    <span className="rounded-full border border-outline-subtle bg-surface-container px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                      {TIME_OF_DAY_LABELS[s.time_of_day]}
                    </span>
                  ) : null}
                  {s.focus_rating != null ? <span>Focus {s.focus_rating}/5</span> : null}
                </div>
                {s.notes ? (
                  <p className="font-body text-[13px] text-on-surface-muted">{s.notes}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void remove(s)}
                disabled={busy !== null}
                aria-label={`Delete ${s.subject} study session`}
                className="rounded-full px-3 py-1.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-high hover:text-on-surface disabled:opacity-50"
              >
                {busy === s.id ? 'Deleting…' : 'Delete'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
