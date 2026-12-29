'use client';

import Link from 'next/link';
import { useId, useMemo, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { Undo2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { HologramMount } from '@/components/HologramMount';
import { useOS } from '@/components/OSProvider';
import {
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatLiters,
  formatMinutes,
  formatTime24,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getRecoveryStatusLabel,
  getStrainTarget,
  getTimeOfDayNow,
} from '@/lib/format';
import type { OSPayload, QuickNoteItem, TimeOfDay } from '@/types/os';

const CARD_CLASS = 'rounded-2xl bg-surface/85 border border-outline-subtle p-6 flex flex-col gap-3';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const MONO_CLASS = 'font-mono text-[12px] text-on-surface-muted tabular-nums';
const HEADLINE_CLASS = 'font-headline text-[28px] leading-[34px] tabular-nums text-on-surface';
const INPUT_CLASS =
  'min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[14px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline';
const PRIMARY_PILL_CLASS =
  'inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_PILL_CLASS =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low/80 px-4 text-[14px] font-medium text-on-surface transition-colors duration-100 hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50';
const LABEL_CLASS = 'font-body text-[12px] font-medium text-on-surface-muted';

const SUBJECT_PRESETS = ['Systems', 'Algorithms', 'Reading'] as const;
const DURATION_PRESETS = [25, 45, 60, 90] as const;
const TIME_OF_DAY_OPTIONS: ReadonlyArray<{ value: TimeOfDay; label: string }> = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'night', label: 'Night' },
];
const FOCUS_OPTIONS = [1, 2, 3, 4, 5] as const;

function toNumber(value: number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function formatPercent(value: number | null | undefined): string {
  const n = toNumber(value);
  return n == null ? '—' : `${Math.round(n)}%`;
}

function formatUnit(value: number | null | undefined, unit: string): string {
  const n = toNumber(value);
  return n == null ? '—' : `${Math.round(n)} ${unit}`;
}

function chipClass(selected: boolean, compact = false): string {
  return `inline-flex min-h-11 items-center justify-center rounded-lg border text-[13px] transition-colors duration-100 ${
    compact ? 'px-1 font-mono tabular-nums' : 'px-3 font-body'
  } ${
    selected
      ? 'border-primary bg-surface-container-high text-on-surface'
      : 'border-outline-subtle bg-surface-container-low/60 text-on-surface-muted hover:border-outline hover:text-on-surface'
  }`;
}

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

async function settle(action: () => Promise<boolean>): Promise<boolean> {
  try {
    return await action();
  } catch {
    return false;
  }
}

interface RecentBullet extends QuickNoteItem {
  dayDate: string;
}

function newestFirst(notes: QuickNoteItem[]): QuickNoteItem[] {
  return [...notes].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function collectRecentBullets(data: OSPayload): RecentBullet[] {
  const bullets: RecentBullet[] = [];
  const todayEntry = data.dailyEntries.find((entry) => entry.day_date === data.todayDate);

  for (const note of newestFirst(todayEntry?.quick_notes ?? [])) {
    if (bullets.length >= 3) return bullets;
    bullets.push({ ...note, dayDate: data.todayDate });
  }

  const recentDays = [...data.dayArchive]
    .filter((day) => day.dayDate < data.todayDate)
    .sort((a, b) => (a.dayDate < b.dayDate ? 1 : -1));

  for (const day of recentDays) {
    for (const note of newestFirst(day.entry?.quick_notes ?? [])) {
      if (bullets.length >= 3) return bullets;
      bullets.push({ ...note, dayDate: day.dayDate });
    }
  }

  return bullets;
}

function ProgressBar({ value, fillClass, label }: { value: number; fillClass: string; label: string }) {
  const width = clampPercent(value);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
      className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-200 ease-out ${fillClass}`}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

function AwaitingSync() {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-[13px] text-on-surface-muted">
      <span>Awaiting WHOOP sync</span>
      <Link
        href="/settings#whoop-sync"
        className="rounded text-on-surface underline decoration-outline underline-offset-4 transition-colors duration-100 hover:decoration-on-surface"
      >
        Open WHOOP settings
      </Link>
    </p>
  );
}

function SkeletonCard({ tall = false }: { tall?: boolean }) {
  return (
    <div className={`${CARD_CLASS} motion-safe:animate-pulse`} aria-hidden="true">
      <div className="h-4 w-28 rounded bg-surface-container-high" />
      <div className={`${tall ? 'h-12 w-32' : 'h-8 w-40'} rounded bg-surface-container`} />
      <div className="h-1 w-full rounded-full bg-surface-container-high" />
      <div className="h-3 w-3/4 rounded bg-surface-container" />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading home"
      className="grid grid-cols-1 items-start gap-6 pt-2 lg:grid-cols-12 lg:items-center"
    >
      <div className="flex flex-col gap-4 lg:col-span-4">
        <SkeletonCard tall />
        <SkeletonCard />
        <SkeletonCard />
      </div>
      <div className="flex justify-center py-4 lg:col-span-4" aria-hidden="true">
        <div className="recovery-aura-neutral aspect-[3/4] w-full max-w-sm rounded-2xl border border-outline-subtle/70 motion-safe:animate-pulse" />
      </div>
      <div className="flex flex-col gap-4 lg:col-span-4">
        <SkeletonCard />
        <SkeletonCard tall />
        <SkeletonCard />
      </div>
      <span className="sr-only">Loading your daily overview…</span>
    </div>
  );
}

function PhysiologicalEssentials({ data }: { data: OSPayload }) {
  const latestMetrics = data.latestMetrics;
  const recoveryScore = toNumber(latestMetrics?.recovery_score);

  const deep = toNumber(latestMetrics?.deep_min);
  const rem = toNumber(latestMetrics?.rem_min);
  const light = toNumber(latestMetrics?.light_min);
  const sleepSegments = [
    { key: 'deep', minutes: deep ?? 0, className: 'bg-sleep-indigo' },
    { key: 'rem', minutes: rem ?? 0, className: 'bg-sleep-indigo/70' },
    { key: 'light', minutes: light ?? 0, className: 'bg-sleep-indigo/35' },
  ].filter((segment) => segment.minutes > 0);

  const strain = toNumber(latestMetrics?.strain);
  const kilojoule = toNumber(latestMetrics?.kilojoule);
  const sleepEfficiency = toNumber(latestMetrics?.sleep_efficiency);

  return (
    <section aria-label="Physiological Essentials" className="flex flex-col gap-4 lg:col-span-4">
      <article className={CARD_CLASS}>
        <header className="flex items-center justify-between gap-2">
          <h2 className={TITLE_CLASS}>WHOOP Recovery</h2>
          <span
            className={`inline-block h-2 w-2 rounded-full ${getRecoveryBgClass(recoveryScore)}`}
            aria-hidden="true"
          />
        </header>
        <div className="flex flex-wrap items-baseline gap-3">
          <span
            className={`font-display text-[48px] leading-[54px] tabular-nums ${getRecoveryColorClass(recoveryScore)}`}
          >
            {formatPercent(recoveryScore)}
          </span>
          <span className="font-body text-[12px] text-on-surface-variant">
            {getRecoveryStatusLabel(recoveryScore)}
          </span>
        </div>
        <ProgressBar
          value={recoveryScore ?? 0}
          fillClass={getRecoveryBgClass(recoveryScore)}
          label="WHOOP recovery"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={MONO_CLASS}>
            {formatPercent(recoveryScore)} Recovery · {formatUnit(latestMetrics?.hrv_rmssd_milli, 'ms')} HRV ·{' '}
            {formatUnit(latestMetrics?.resting_heart_rate, 'BPM')} RHR
          </p>
          {latestMetrics?.day_date ? (
            <time
              dateTime={latestMetrics.day_date}
              title={`Synced cycle from ${formatDateLong(latestMetrics.day_date)}`}
              className="rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[11px] text-on-surface-muted tabular-nums"
            >
              <span className="sr-only">Cycle date </span>
              {formatDateShort(latestMetrics.day_date)}
            </time>
          ) : null}
        </div>
        {!latestMetrics ? <AwaitingSync /> : null}
        {latestMetrics?.user_calibrating ? (
          <p className="font-body text-[12px] text-on-surface-muted">WHOOP is still calibrating your baseline.</p>
        ) : null}
      </article>

      <article className={CARD_CLASS}>
        <header className="flex items-center justify-between gap-2">
          <h2 className={TITLE_CLASS}>Sleep</h2>
          <span
            className="font-mono text-[12px] text-sleep-indigo tabular-nums"
            title="Sleep performance"
          >
            <span className="sr-only">Sleep performance </span>
            {formatPercent(latestMetrics?.sleep_performance)}
          </span>
        </header>
        <p className={HEADLINE_CLASS}>
          {formatMinutes(toNumber(latestMetrics?.sleep_duration_min))}
          <span className="text-on-surface-muted" aria-hidden="true">
            {' · '}
          </span>
          <span title="Sleep efficiency">
            <span className="sr-only">, sleep efficiency </span>
            {formatPercent(sleepEfficiency)}
          </span>
          <span className="ml-1.5 font-mono text-[11px] text-on-surface-muted" aria-hidden="true">
            eff
          </span>
        </p>
        <div className="flex h-1.5 w-full gap-1" aria-hidden="true">
          {sleepSegments.length > 0 ? (
            sleepSegments.map((segment) => (
              <div
                key={segment.key}
                className={`h-full basis-0 rounded-full ${segment.className}`}
                style={{ flexGrow: segment.minutes }}
              />
            ))
          ) : (
            <div className="h-full w-full rounded-full bg-surface-container-high" />
          )}
        </div>
        <p className={MONO_CLASS}>
          {formatMinutes(deep)} Deep · {formatMinutes(rem)} REM · {formatMinutes(light)} Light
        </p>
      </article>

      <article className={CARD_CLASS}>
        <header className="flex items-center justify-between gap-2">
          <h2 className={TITLE_CLASS}>Day Strain</h2>
          <span className="font-body text-[12px] text-on-surface-variant tabular-nums">
            {getStrainTarget(latestMetrics?.recovery_score)}
          </span>
        </header>
        <div className="flex items-baseline justify-between gap-2">
          <span className={HEADLINE_CLASS}>{strain != null ? Number(strain).toFixed(1) : '—'}</span>
          <span className={MONO_CLASS}>
            {kilojoule != null
              ? Math.round(Number(kilojoule) * 0.239006).toLocaleString() + ' kcal'
              : '—'}
          </span>
        </div>
        <ProgressBar
          value={strain != null ? Math.min(100, (strain / 21) * 100) : 0}
          fillClass="bg-on-surface"
          label="Day strain"
        />
      </article>
    </section>
  );
}

function WaterCard({ data }: { data: OSPayload }) {
  const { logWater, undoWater } = useOS();
  const [pending, setPending] = useState<250 | 500 | 'undo' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { todayMl, effectiveGoalMl, strainBonusMl } = data.hydration;
  const percent = effectiveGoalMl > 0 ? Math.round((todayMl / effectiveGoalMl) * 100) : 0;

  const run = async (kind: 250 | 500 | 'undo') => {
    if (pending != null) return;
    setPending(kind);
    setError(null);
    const ok = await settle(() => (kind === 'undo' ? undoWater(data.todayDate) : logWater(kind)));
    if (!ok) setError(kind === 'undo' ? 'Could not undo the last water entry.' : 'Could not log water.');
    setPending(null);
  };

  return (
    <article className={CARD_CLASS} aria-busy={pending != null}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Water</h2>
        <div className="flex items-center gap-2">
          {data.hydration.todayLogs.length > 0 ? (
            <button
              type="button"
              onClick={() => void run('undo')}
              disabled={pending != null}
              aria-label="Undo last water entry"
              className="-my-2.5 inline-flex min-h-11 items-center gap-1 rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50"
            >
              <Undo2 className="h-3 w-3" aria-hidden="true" />
              {pending === 'undo' ? 'Undoing…' : 'Undo'}
            </button>
          ) : null}
          <span className="font-mono text-[12px] text-water-cyan tabular-nums">{percent}%</span>
        </div>
      </header>
      <div className="flex flex-col gap-1">
        <p className={HEADLINE_CLASS}>
          {formatLiters(todayMl)} / {formatLiters(effectiveGoalMl)}
        </p>
        {strainBonusMl > 0 ? <p className={MONO_CLASS}>{`+${strainBonusMl}ml strain bonus`}</p> : null}
      </div>
      <ProgressBar value={percent} fillClass="bg-water-cyan" label="Water intake" />
      <footer className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => void run(250)}
          disabled={pending != null}
          className={`${SECONDARY_PILL_CLASS} flex-1 tabular-nums`}
        >
          {pending === 250 ? 'Adding…' : '+250ml'}
        </button>
        <button
          type="button"
          onClick={() => void run(500)}
          disabled={pending != null}
          className={`${SECONDARY_PILL_CLASS} flex-1 tabular-nums`}
        >
          {pending === 500 ? 'Adding…' : '+500ml'}
        </button>
      </footer>
      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
    </article>
  );
}

function QuickJournalCard({ data }: { data: OSPayload }) {
  const { appendQuickBullet } = useOS();
  const noteInputId = useId();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  const todayDate = data.todayDate;
  const bullets = useMemo(() => collectRecentBullets(data), [data]);

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = text.trim();
    if (!note || saving) return;
    setSaving(true);
    setError(null);
    setStatus('');
    const ok = await settle(() => appendQuickBullet(todayDate, note));
    if (ok) {
      setText('');
      setStatus('Quick note saved.');
    } else {
      setError('Could not save this note. Try again.');
    }
    setSaving(false);
  };

  return (
    <article className={CARD_CLASS}>
      <header className="flex items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Quick Journal</h2>
        <Link
          href="/journal"
          className="-my-2.5 inline-flex min-h-11 items-center rounded-full px-1 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
        >
          Open journal
        </Link>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} className="flex items-center gap-2">
        <label className="sr-only" htmlFor={noteInputId}>
          Quick note for today
        </label>
        <input
          id={noteInputId}
          name="quick-note"
          type="text"
          autoComplete="off"
          maxLength={600}
          placeholder="- quick note for today..."
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={handleImeSafeEnter}
          className={`${INPUT_CLASS} flex-1`}
        />
        <button type="submit" disabled={saving || !text.trim()} className={PRIMARY_PILL_CLASS}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </form>

      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {status}
      </p>

      <div className="border-t border-outline-subtle pt-2">
        {bullets.length > 0 ? (
          <ul className="flex flex-col divide-y divide-outline-subtle">
            {bullets.map(({ id, dayDate, created_at, text: bulletText }) => (
              <li key={`${dayDate}-${id}`}>
                <Link
                  href={`/journal?date=${dayDate}`}
                  className="-mx-2 flex min-h-11 flex-col gap-1 rounded-lg px-2 py-2 transition-colors duration-100 hover:bg-surface-container-low"
                >
                  <span className={MONO_CLASS}>
                    {formatDateRelative(dayDate, todayDate)} · {formatTime24(created_at)}
                  </span>
                  <span
                    className={`line-clamp-2 font-body text-[14px] leading-5 break-words text-pretty ${
                      dayDate === todayDate ? 'text-on-surface' : 'text-on-surface-variant'
                    }`}
                  >
                    {bulletText}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pt-1 font-body text-[13px] leading-5 text-on-surface-muted text-pretty">
            Drop a quick bullet above—click inside any day in Journal to expand it.
          </p>
        )}
      </div>
    </article>
  );
}

function StudyCard({ data }: { data: OSPayload }) {
  const { logStudySession } = useOS();
  const formId = useId();
  const subjectId = useId();
  const topicId = useId();
  const durationId = useId();
  const timeId = useId();

  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [duration, setDuration] = useState('45');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(() => getTimeOfDayNow());
  const [focus, setFocus] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  const todaySessions = data.studySessions.filter((session) => session.day_date === data.todayDate);
  const todayStudyMin = todaySessions.reduce((total, session) => total + Number(session.duration_min), 0);

  const subjectSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const suggestions: string[] = [];
    for (const candidate of [...data.studySessions.map((s) => s.subject), ...SUBJECT_PRESETS]) {
      const trimmed = candidate.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      suggestions.push(trimmed);
      if (suggestions.length >= 4) break;
    }
    return suggestions;
  }, [data.studySessions]);

  const toggle = () => {
    if (!open) {
      setTimeOfDay(getTimeOfDayNow());
      setStatus('');
      setError(null);
    }
    setOpen((value) => !value);
  };

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const cleanSubject = subject.trim();
    const minutes = Number(duration);
    if (!cleanSubject) {
      setError('Add a subject for this study block.');
      return;
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) {
      setError('Duration must be a whole number between 1 and 720 minutes.');
      return;
    }

    setSaving(true);
    setError(null);
    setStatus('');
    const ok = await settle(() =>
      logStudySession({
        day_date: data.todayDate,
        subject: cleanSubject,
        topic: topic.trim() || null,
        duration_min: minutes,
        time_of_day: timeOfDay,
        focus_rating: focus,
      }),
    );
    setSaving(false);

    if (!ok) {
      setError('Could not log this study block. Try again.');
      return;
    }

    setTopic('');
    setFocus(null);
    setOpen(false);
    setStatus(`Logged ${formatMinutes(minutes)} of ${cleanSubject}.`);
  };

  return (
    <article className={CARD_CLASS}>
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className={TITLE_CLASS}>Study</h2>
          <p className={MONO_CLASS}>
            {formatMinutes(todayStudyMin)} today
            {todaySessions.length > 0
              ? ` · ${todaySessions.length} ${todaySessions.length === 1 ? 'block' : 'blocks'}`
              : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={formId}
          className={`${SECONDARY_PILL_CLASS} shrink-0`}
        >
          {open ? 'Close' : '+ Log block'}
        </button>
      </header>

      <div id={formId} hidden={!open}>
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex flex-col gap-4 border-t border-outline-subtle pt-4"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={subjectId} className={LABEL_CLASS}>
              Subject
            </label>
            <input
              id={subjectId}
              name="study-subject"
              type="text"
              autoComplete="off"
              maxLength={80}
              required
              placeholder="Systems, Algorithms, Reading"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              onKeyDown={handleImeSafeEnter}
              className={INPUT_CLASS}
            />
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested subjects">
              {subjectSuggestions.map((suggestion) => {
                const selected = subject.trim().toLowerCase() === suggestion.toLowerCase();
                return (
                  <button
                    key={suggestion}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSubject(suggestion)}
                    className={`${chipClass(selected)} max-w-full truncate`}
                  >
                    {suggestion}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={topicId} className={LABEL_CLASS}>
              Topic <span className="font-normal">(optional)</span>
            </label>
            <input
              id={topicId}
              name="study-topic"
              type="text"
              autoComplete="off"
              maxLength={160}
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              onKeyDown={handleImeSafeEnter}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={durationId} className={LABEL_CLASS}>
              Duration (minutes)
            </label>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Duration presets">
              {DURATION_PRESETS.map((preset) => {
                const selected = Number(duration) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setDuration(String(preset))}
                    className={chipClass(selected, true)}
                  >
                    {preset}m
                  </button>
                );
              })}
            </div>
            <input
              id={durationId}
              name="study-duration"
              type="number"
              inputMode="numeric"
              autoComplete="off"
              min={1}
              max={720}
              step={1}
              required
              placeholder="Custom minutes"
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
              onKeyDown={handleImeSafeEnter}
              className={`${INPUT_CLASS.replace('font-body', 'font-mono')} tabular-nums`}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={timeId} className={LABEL_CLASS}>
              Time of day
            </label>
            <select
              id={timeId}
              name="study-time-of-day"
              autoComplete="off"
              value={timeOfDay}
              onChange={(event) => setTimeOfDay(event.target.value as TimeOfDay)}
              className={INPUT_CLASS}
            >
              {TIME_OF_DAY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className={`${LABEL_CLASS} mb-1.5`}>Focus (1–5)</legend>
            <div className="grid grid-cols-5 gap-1.5">
              {FOCUS_OPTIONS.map((rating) => {
                const selected = focus === rating;
                return (
                  <button
                    key={rating}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`Focus ${rating} of 5`}
                    onClick={() => setFocus(selected ? null : rating)}
                    className={chipClass(selected, true)}
                  >
                    {rating}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {error ? (
            <p role="alert" className="font-body text-[12px] text-on-surface-variant">
              {error}
            </p>
          ) : null}

          <button type="submit" disabled={saving} className={`${PRIMARY_PILL_CLASS} w-full`}>
            {saving ? 'Saving…' : 'Save study block'}
          </button>
        </form>
      </div>

      <p role="status" className={status ? 'font-body text-[12px] text-on-surface-variant' : 'sr-only'}>
        {status}
      </p>
    </article>
  );
}

function HomeDashboard({ data }: { data: OSPayload }) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start lg:items-center pt-2">
      <PhysiologicalEssentials data={data} />

      <section aria-label="Body Baseline" className="flex flex-col items-center justify-center lg:col-span-4">
        <HologramMount
          recoveryScore={toNumber(data.latestMetrics?.recovery_score)}
          lastSyncedAt={data.whoop.lastSyncedAt}
          whoopConnected={data.whoop.connected}
        />
      </section>

      <section aria-label="Daily Inputs" className="flex flex-col gap-4 lg:col-span-4">
        <WaterCard data={data} />
        <QuickJournalCard data={data} />
        <StudyCard data={data} />
      </section>
    </div>
  );
}

export default function HomePage() {
  const { data, loading, error, refresh } = useOS();
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  return (
    <AppShell>
      <h1 className="sr-only">Home</h1>
      {loading && !data ? (
        <HomeSkeleton />
      ) : data ? (
        <>
          {error ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline bg-surface px-4 py-2 text-[13px] text-on-surface-variant"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void retry()}
                disabled={retrying}
                className={SECONDARY_PILL_CLASS}
              >
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          ) : null}
          <HomeDashboard data={data} />
        </>
      ) : error ? (
        <section className={`${CARD_CLASS} mx-auto mt-10 w-full max-w-md`}>
          <h2 className={TITLE_CLASS}>Unable to load your overview</h2>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void retry()}
            disabled={retrying}
            className={`${PRIMARY_PILL_CLASS} self-start`}
          >
            {retrying ? 'Retrying…' : 'Try again'}
          </button>
        </section>
      ) : (
        <HomeSkeleton />
      )}
    </AppShell>
  );
}
