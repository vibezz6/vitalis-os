'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useOS } from '@/components/OSProvider';
import { formatMinutes, getClientTodayDate, getTimeOfDayNow } from '@/lib/format';
import type { FocusKind, StudySession, TimeOfDay } from '@/types/os';

const DURATION_PRESETS = [25, 45, 60, 90] as const;
const FOCUS_VALUES = [1, 2, 3, 4, 5] as const;
const TIME_OPTIONS: ReadonlyArray<{ value: TimeOfDay; label: string }> = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'night', label: 'Night' },
];

const TIME_LABEL: Record<string, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const KIND_OPTIONS: ReadonlyArray<{ value: FocusKind; label: string }> = [
  { value: 'study', label: 'Study' },
  { value: 'deep_work', label: 'Deep Work' },
  { value: 'reading', label: 'Reading' },
  { value: 'building', label: 'Building' },
];

const KIND_LABEL: Record<string, string> = {
  study: 'Study',
  deep_work: 'Deep Work',
  reading: 'Reading',
  building: 'Building',
};

const STUDY_TIMER_KEY = 'malexos:study-timer:v1';
const STUDY_TIMER_EVENT = 'malexos:study-timer';

interface StudyQuickLoggerProps {
  dayDate: string;
  sessions: StudySession[];
  variant?: 'card' | 'embedded';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatStopwatch(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

function readStudyTimer(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STUDY_TIMER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { startedAt?: unknown } | null;
    if (parsed && typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt)) {
      return parsed.startedAt;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStudyTimer(startedAt: number | null) {
  try {
    if (startedAt == null) window.localStorage.removeItem(STUDY_TIMER_KEY);
    else window.localStorage.setItem(STUDY_TIMER_KEY, JSON.stringify({ startedAt }));
  } catch {
    // Storage can be unavailable in private browsing; the in-memory timer still works.
  }
  try {
    window.dispatchEvent(new Event(STUDY_TIMER_EVENT));
  } catch {
    // Ignore environments where Event dispatch is unavailable.
  }
}

function subscribeStudyTimer(onStoreChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === STUDY_TIMER_KEY || event.key === null) onStoreChange();
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener(STUDY_TIMER_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(STUDY_TIMER_EVENT, onStoreChange);
  };
}

function getStudyTimerSnapshot(): number | null {
  return readStudyTimer();
}

function getStudyTimerServerSnapshot(): number | null {
  return null;
}

export function StudyQuickLogger({
  dayDate,
  sessions,
  variant = 'card',
}: StudyQuickLoggerProps) {
  const { data, logStudySession, deleteStudySession } = useOS();
  const uid = useId();
  const durationBtnRef = useRef<HTMLButtonElement>(null);

  const [open, setOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [subject, setSubject] = useState('');
  const [duration, setDuration] = useState<number>(45);
  const [customDuration, setCustomDuration] = useState('');
  const [focus, setFocus] = useState<number | null>(null);
  const [topic, setTopic] = useState('');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(() =>
    getTimeOfDayNow(data?.timezone),
  );
  const [notes, setNotes] = useState('');
  const [kind, setKind] = useState<FocusKind>('study');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const storedStartedAt = useSyncExternalStore(
    subscribeStudyTimer,
    getStudyTimerSnapshot,
    getStudyTimerServerSnapshot,
  );
  const [memoryStartedAt, setMemoryStartedAt] = useState<number | null>(null);
  const timerStartedAt = storedStartedAt ?? memoryStartedAt;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (timerStartedAt == null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timerStartedAt]);

  const recentSubjects = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of data?.studySessions ?? []) {
      const clean = s.subject.trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= 5) break;
    }
    return out;
  }, [data?.studySessions]);

  const totalMinutes = sessions.reduce((acc, s) => acc + s.duration_min, 0);
  const timerClock =
    timerStartedAt != null ? formatStopwatch(now - timerStartedAt) : null;

  function openForm() {
    setTimeOfDay(getTimeOfDayNow(data?.timezone));
    setError(null);
    setOpen(true);
  }

  function startTimer() {
    const startedAt = Date.now();
    writeStudyTimer(startedAt);
    setMemoryStartedAt(readStudyTimer() === startedAt ? null : startedAt);
    setNow(startedAt);
  }

  function clearTimer() {
    writeStudyTimer(null);
    setMemoryStartedAt(null);
  }

  function stopAndFill() {
    if (timerStartedAt == null) return;
    const minutes = Math.max(
      1,
      Math.min(720, Math.round((Date.now() - timerStartedAt) / 60_000)),
    );
    setCustomDuration(String(minutes));
    setTimeOfDay(getTimeOfDayNow(data?.timezone));
    clearTimer();
    setStatus(`Filled ${minutes} min from the focus timer.`);
  }

  function handleSubjectKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      // Do NOT prematurely submit when pressing Enter in Subject — move to duration
      e.preventDefault();
      durationBtnRef.current?.focus();
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanSubject = subject.trim();
    const effectiveMin = customDuration.trim() ? Number(customDuration.trim()) : duration;
    if (!cleanSubject) {
      setError('Enter a subject first.');
      return;
    }
    if (!Number.isInteger(effectiveMin) || effectiveMin < 1 || effectiveMin > 720) {
      setError('Duration must be between 1 and 720 minutes.');
      return;
    }

    setError(null);
    const label = `${formatMinutes(effectiveMin)} of ${cleanSubject}`;
    setStatus(`Logged ${label}.`);

    const prevTopic = topic;
    const prevNotes = notes;
    const prevCustomDuration = customDuration;
    const prevFocus = focus;
    const prevShowMore = showMore;
    const prevKind = kind;
    const targetDay =
      variant === 'card' && data?.timezone ? getClientTodayDate(data.timezone) : dayDate;

    const payload = {
      day_date: targetDay,
      subject: cleanSubject,
      topic: topic.trim() || null,
      duration_min: effectiveMin,
      time_of_day: timeOfDay,
      focus_rating: focus,
      notes: notes.trim() || null,
      kind,
    };

    // Optimistic reset immediately so UI feels 0ms responsive
    setTopic('');
    setNotes('');
    setCustomDuration('');
    setFocus(null);
    setShowMore(false);
    setOpen(false);

    void logStudySession(payload).then((res) => {
      if (!res.ok) {
        setTopic(prevTopic);
        setNotes(prevNotes);
        setCustomDuration(prevCustomDuration);
        setFocus(prevFocus);
        setShowMore(prevShowMore);
        setKind(prevKind);
        setError(res.error || 'Could not save study block.');
        setOpen(true);
      }
    });
  }

  function handleDelete(session: StudySession) {
    setError(null);
    setStatus(`Removed ${session.subject}.`);
    void deleteStudySession(session.id).then((res) => {
      if (!res.ok) setError(res.error || 'Could not delete study session.');
    });
  }

  const content = (
    <div className="flex flex-col gap-3.5">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="font-body text-[16px] font-semibold text-on-surface">
            {variant === 'card' ? 'Study' : 'Study Sessions'}
          </h2>
          <p className="font-mono text-[12px] text-on-surface-muted tabular-nums">
            {totalMinutes > 0
              ? `${formatMinutes(totalMinutes)} · ${sessions.length} ${sessions.length === 1 ? 'block' : 'blocks'}`
              : 'No blocks logged'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {timerClock ? (
            <button
              type="button"
              onClick={openForm}
              aria-label={`Focus timer running, ${timerClock}. Open log form.`}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] tabular-nums text-on-surface transition-colors duration-100 hover:border-outline"
            >
              Timer {timerClock}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              if (!open) {
                setTimeOfDay(getTimeOfDayNow(data?.timezone));
                setError(null);
              }
              setOpen((v) => !v);
            }}
            aria-expanded={open}
            aria-controls={`${uid}-form`}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high"
          >
            {open ? 'Close' : '+ Log block'}
          </button>
        </div>
      </header>

      {open ? (
        <form
          id={`${uid}-form`}
          onSubmit={handleSubmit}
          className="flex flex-col gap-3.5 border-t border-outline-subtle pt-3.5"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-subject`} className="font-body text-[12px] text-on-surface-muted">
              Subject
            </label>
            <input
              id={`${uid}-subject`}
              type="text"
              maxLength={80}
              autoComplete="off"
              placeholder="e.g. Computer Systems, Calculus, Reading"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onKeyDown={handleSubjectKeyDown}
              className="min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 focus:border-outline sm:text-[14px]"
            />
            {recentSubjects.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Recent subjects">
                {recentSubjects.map((item) => {
                  const active = subject.trim().toLowerCase() === item.toLowerCase();
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setSubject(item)}
                      className={`rounded-full border px-3 py-1 text-[12px] transition-colors duration-100 ${
                        active
                          ? 'border-primary bg-surface-container-high text-on-surface'
                          : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:text-on-surface'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-body text-[12px] text-on-surface-muted">Type</span>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Session type">
              {KIND_OPTIONS.map((opt) => {
                const active = kind === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setKind(opt.value)}
                    className={`min-h-10 rounded-lg border px-1 font-body text-[12px] transition-colors duration-100 ${
                      active
                        ? 'border-primary bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2">
            <span className="font-body text-[12px] text-on-surface-muted">Focus Timer</span>
            {timerStartedAt == null ? (
              <button
                type="button"
                onClick={startTimer}
                className="inline-flex min-h-9 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface"
              >
                Start timer
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[13px] tabular-nums text-on-surface" aria-live="off">
                  {timerClock}
                </span>
                <button
                  type="button"
                  onClick={stopAndFill}
                  className="inline-flex min-h-9 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface"
                >
                  Stop & fill
                </button>
                <button
                  type="button"
                  onClick={clearTimer}
                  className="inline-flex min-h-9 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
                >
                  Reset
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-body text-[12px] text-on-surface-muted">Duration</span>
            <div className="grid grid-cols-5 gap-1.5">
              {DURATION_PRESETS.map((preset, idx) => {
                const active = !customDuration.trim() && duration === preset;
                return (
                  <button
                    key={preset}
                    ref={idx === 0 ? durationBtnRef : undefined}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setDuration(preset);
                      setCustomDuration('');
                    }}
                    className={`min-h-10 rounded-lg border font-mono text-[12px] tabular-nums transition-colors duration-100 ${
                      active
                        ? 'border-primary bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {preset}m
                  </button>
                );
              })}
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={720}
                aria-label="Custom minutes"
                placeholder="Min"
                value={customDuration}
                onChange={(e) => setCustomDuration(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-2 text-center font-mono text-[12px] text-on-surface tabular-nums placeholder:text-on-surface-muted/70 focus:border-outline"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-body text-[12px] text-on-surface-muted">Focus (optional, 1–5)</span>
            <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Focus rating">
              {FOCUS_VALUES.map((val) => {
                const active = focus === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFocus(active ? null : val)}
                    className={`min-h-10 rounded-lg border font-mono text-[13px] tabular-nums transition-colors duration-100 ${
                      active
                        ? 'border-primary bg-surface-container-high text-on-surface'
                        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {val}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            aria-expanded={showMore}
            className="inline-flex items-center gap-1 self-start font-body text-[12px] text-on-surface-muted hover:text-on-surface"
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-150 ${showMore ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
            <span>{showMore ? 'Fewer details' : 'Topic, time & notes'}</span>
          </button>

          {showMore ? (
            <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/50 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${uid}-topic`} className="font-body text-[12px] text-on-surface-muted">
                    Topic
                  </label>
                  <input
                    id={`${uid}-topic`}
                    type="text"
                    maxLength={160}
                    placeholder="Chapter or problem set"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="min-h-10 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${uid}-tod`} className="font-body text-[12px] text-on-surface-muted">
                    Time of day
                  </label>
                  <select
                    id={`${uid}-tod`}
                    value={timeOfDay}
                    onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}
                    className="min-h-10 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface"
                  >
                    {TIME_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${uid}-notes`} className="font-body text-[12px] text-on-surface-muted">
                  Notes
                </label>
                <input
                  id={`${uid}-notes`}
                  type="text"
                  maxLength={1000}
                  placeholder="Key takeaway or blocker"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="min-h-10 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface"
                />
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="font-body text-[12px] text-on-surface-variant">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-primary px-4 font-body text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90"
          >
            Save study block
          </button>
        </form>
      ) : null}

      {sessions.length > 0 ? (
        <ul className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle pt-1">
          {sessions.map((session) => (
            <li key={session.id} className="flex items-start justify-between gap-3 py-2.5">
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-body text-[14px] font-medium text-on-surface">
                    {session.subject}
                  </span>
                  {session.topic ? (
                    <span className="font-body text-[12px] text-on-surface-muted">
                      {session.topic}
                    </span>
                  ) : null}
                </div>
                <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                  {formatMinutes(session.duration_min)}
                  {session.kind !== 'study'
                    ? ` · ${KIND_LABEL[session.kind] ?? session.kind}`
                    : ''}
                  {session.time_of_day ? ` · ${TIME_LABEL[session.time_of_day] ?? session.time_of_day}` : ''}
                  {session.focus_rating != null ? ` · Focus ${session.focus_rating}/5` : ''}
                </p>
                {session.notes ? (
                  <p className="mt-0.5 font-body text-[12px] text-on-surface-variant">
                    {session.notes}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => handleDelete(session)}
                aria-label={`Delete ${session.subject} study block`}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-low hover:text-on-surface"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );

  if (variant === 'embedded') {
    return content;
  }

  return (
    <article className="rounded-2xl bg-surface/85 border border-outline-subtle p-6">
      {content}
    </article>
  );
}
