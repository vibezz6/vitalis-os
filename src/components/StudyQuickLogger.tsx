'use client';

import {
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { ChevronDown, X } from 'lucide-react';
import { formatFocusClock, useLiveNowMs } from '@/components/AmbientTabController';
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

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';

interface StudyQuickLoggerProps {
  dayDate: string;
  sessions: StudySession[];
  variant?: 'card' | 'embedded';
}

function isImeComposing(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

export function StudyQuickLogger({
  dayDate,
  sessions,
  variant = 'card',
}: StudyQuickLoggerProps) {
  const { data, activeFocus, startFocus, pauseFocus, resumeFocus, logStudySession, deleteStudySession } =
    useOS();
  const uid = useId();
  const durationBtnRef = useRef<HTMLButtonElement>(null);
  const liveFocus = Boolean(activeFocus && !activeFocus.pausedAt);
  const nowMs = useLiveNowMs(liveFocus && Boolean(activeFocus));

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
  const timerClock = activeFocus ? formatFocusClock(activeFocus, nowMs) : null;

  function openForm() {
    setTimeOfDay(getTimeOfDayNow(data?.timezone));
    setError(null);
    setOpen(true);
  }

  function startLiveFocus() {
    startFocus({
      subject: subject.trim() || 'Study',
      mode: 'stopwatch',
      plannedMin: null,
      kind,
    });
  }

  function handleSubjectKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !isImeComposing(e)) {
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
          <h2 className="font-headline text-[20px] leading-6 text-on-surface">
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
              className={`inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] tabular-nums text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`}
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
            className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high ${FOCUS_CLASS}`}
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
              className={`min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`}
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
                      className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1 text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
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
                    className={`min-h-11 rounded-lg border px-1 font-body text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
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
            {activeFocus == null ? (
              <button
                type="button"
                onClick={startLiveFocus}
                className={`inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Start live focus
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[13px] tabular-nums text-on-surface" aria-live="off">
                  {timerClock}
                </span>
                {activeFocus.pausedAt ? (
                  <button
                    type="button"
                    onClick={resumeFocus}
                    className={`inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    Resume
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={pauseFocus}
                    className={`inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    Pause
                  </button>
                )}
                <Link
                  href="/today"
                  className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  Finish on Today →
                </Link>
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
                    className={`min-h-11 rounded-lg border font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS} ${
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
                className={`min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-2 text-center font-mono text-[12px] text-on-surface tabular-nums placeholder:text-on-surface-muted/70 focus:border-outline ${FOCUS_CLASS}`}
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
                    className={`min-h-11 rounded-lg border font-mono text-[13px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS} ${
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
            className={`inline-flex min-h-11 items-center gap-1 self-start font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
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
                    className={`min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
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
                    className={`min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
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
                  className={`min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3 py-1.5 font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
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
            className={`inline-flex min-h-11 w-full items-center justify-center rounded-full bg-primary px-4 font-body text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 ${FOCUS_CLASS}`}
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
                className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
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
