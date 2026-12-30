'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Plus, RefreshCw, Undo2, X } from 'lucide-react';
import { useOS } from '@/components/OSProvider';
import {
  formatBottlesLabel,
  formatDateRelative,
  formatDateShort,
  formatLiters,
  getClientTodayDate,
  getRecoveryColorClass,
} from '@/lib/format';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const PILL_CLASS = `inline-flex min-h-8 items-center justify-center rounded-full border border-outline-subtle bg-surface px-3 font-body text-[12px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/workout', label: 'Workout' },
  { href: '/journal', label: 'Journal' },
  { href: '/charts', label: 'Charts' },
  { href: '/settings', label: 'Settings' },
] as const;

function toScore(value: number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function QuickCapturePalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, syncing, appendQuickBullet, logWater, undoWater, syncWhoop } = useOS();
  const titleId = useId();
  const noteInputId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);

  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [waterError, setWaterError] = useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const todayDate = data ? getClientTodayDate(data.timezone) : null;
  const bottleSizeMl = data?.hydration.bottleSizeMl || 500;
  const halfBottleMl = Math.max(50, Math.round(bottleSizeMl / 2));
  const goalBottles = data?.hydration.goalBottles || 7;
  const goalMl = data?.hydration.goalMl || bottleSizeMl * goalBottles;
  const todayMl = todayDate && data ? (data.hydration.byDay[todayDate] ?? 0) : 0;
  const todayLogs =
    todayDate && data ? data.hydration.logs.filter((log) => log.day_date === todayDate) : [];
  const recentDays = data ? data.dayArchive.slice(0, 3) : [];

  function close() {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
      return;
    }
    onOpenChange(false);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      const frame = window.requestAnimationFrame(() => {
        noteInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (dialog.open) dialog.close();
  }, [open]);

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

  function handleNoteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    saveNote();
  }

  function handleNoteKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    if (event.nativeEvent.isComposing) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    saveNote();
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

  function handleWhoopSync() {
    setSyncFeedback(null);
    void syncWhoop('incremental').then((result) => {
      if (result.ok) {
        setSyncFeedback('Synced');
        return;
      }
      if (result.code === 'sync_in_progress') return;
      setSyncFeedback(result.error || 'WHOOP sync could not complete.');
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => onOpenChange(false)}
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

        <div className="flex flex-col gap-4 px-4 py-4">
          <section className="flex flex-col gap-2">
            <form onSubmit={handleNoteSubmit} className="flex items-center gap-2">
              <label className="sr-only" htmlFor={noteInputId}>
                Quick note
              </label>
              <input
                ref={noteInputRef}
                id={noteInputId}
                type="text"
                maxLength={600}
                autoComplete="off"
                autoFocus
                placeholder="Drop a quick note… use #tags to organize"
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  if (noteError) setNoteError(null);
                  if (noteSaved) setNoteSaved(false);
                }}
                onKeyDown={handleNoteKeyDown}
                className={`min-h-11 w-full min-w-0 flex-1 rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS_CLASS}`}
              />
              <button
                type="submit"
                disabled={!data || !note.trim()}
                className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[13px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`}
              >
                Save
              </button>
            </form>
            {noteSaved && todayDate ? (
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
            {noteError ? (
              <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                {noteError}
              </p>
            ) : null}
          </section>

          {data && todayDate ? (
            <section className="flex flex-col gap-2.5 rounded-xl border border-outline-subtle bg-surface-container-low px-3.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-mono text-[13px] text-water-cyan tabular-nums">
                  {formatBottlesLabel(todayMl, goalBottles, bottleSizeMl)}
                </p>
                <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                  {formatLiters(todayMl)} / {formatLiters(goalMl)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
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
                {todayLogs.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleUndoWater}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[11px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <Undo2 className="h-3 w-3" aria-hidden="true" />
                    Undo
                  </button>
                ) : null}
              </div>
              {waterError ? (
                <p role="alert" className="font-body text-[12px] text-on-surface-variant">
                  {waterError}
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {NAV_LINKS.map((item) => (
                <Link key={item.href} href={item.href} onClick={close} className={PILL_CLASS}>
                  {item.label}
                </Link>
              ))}
            </div>

            {recentDays.length > 0 && todayDate ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {recentDays.map((day) => {
                  const recovery = toScore(day.whoop?.recovery_score);
                  const bulletCount = day.entry?.quick_notes.length ?? 0;
                  return (
                    <Link
                      key={day.dayDate}
                      href={`/journal?date=${day.dayDate}`}
                      onClick={close}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] text-on-surface-muted tabular-nums transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                    >
                      <span>{formatDateRelative(day.dayDate, todayDate)}</span>
                      {recovery != null ? (
                        <span className={getRecoveryColorClass(recovery)}>
                          {Math.round(recovery)}%
                        </span>
                      ) : bulletCount > 0 ? (
                        <span>
                          {bulletCount} {bulletCount === 1 ? 'note' : 'notes'}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            ) : null}

            {data?.whoop.connected ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleWhoopSync}
                  disabled={syncing}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface px-3 font-mono text-[11px] text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-70 ${FOCUS_CLASS}`}
                >
                  <RefreshCw
                    className={`h-3 w-3 ${syncing ? 'animate-spin text-on-surface' : ''}`}
                    aria-hidden="true"
                  />
                  {syncing ? 'Syncing…' : 'Sync WHOOP'}
                </button>
                {syncFeedback ? (
                  <span className="font-mono text-[11px] text-on-surface-muted">{syncFeedback}</span>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>

        <footer className="hidden border-t border-outline-subtle px-4 py-2.5 sm:flex">
          <p className="font-mono text-[11px] text-on-surface-muted">
            Esc to close · #tag inline notes
          </p>
        </footer>
      </div>
    </dialog>
  );
}
