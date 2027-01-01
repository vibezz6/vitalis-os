'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Check, CheckCircle2, Trash2, X } from 'lucide-react';
import {
  FOCUS_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
} from '@/components/ui/tokens';
import { formatElapsedClock } from '@/lib/focus/clock';
import { formatMinutes } from '@/lib/format';
import type { ActiveFocusSession, Task } from '@/types/os';

const RATING_LABELS: Record<number, string> = {
  1: 'Scattered',
  2: 'Drifting',
  3: 'Steady',
  4: 'Locked in',
  5: 'Flow state',
};

interface LockInReceiptDialogProps {
  open: boolean;
  session: ActiveFocusSession | null;
  elapsedMs: number;
  linkedTask: Task | null;
  submitting: boolean;
  onClose: () => void;
  onSave: (payload: {
    focusRating: number;
    notes: string;
    completeLinkedTask: boolean;
    allowShort: boolean;
  }) => Promise<void>;
  onDiscard: () => void;
}

export function LockInReceiptDialog({
  open,
  session,
  elapsedMs,
  linkedTask,
  submitting,
  onClose,
  onSave,
  onDiscard,
}: LockInReceiptDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const noteId = useId();
  const [rating, setRating] = useState<number>(4);
  const [notes, setNotes] = useState('');
  const [completeTask, setCompleteTask] = useState(false);

  const isUnderMinimum = elapsedMs < 30_000;
  const durationMin = Math.max(1, Math.round(elapsedMs / 60_000));
  const openLinkedTask = linkedTask && linkedTask.status !== 'done' ? linkedTask : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Safari fallback for light-dismiss when closedby="any" is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setRating(4);
      setNotes('');
      setCompleteTask(false);
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    if ('closedBy' in HTMLDialogElement.prototype) {
      return () => {
        dialog.removeEventListener('close', handleClose);
      };
    }

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
    };
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [open, onClose]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    await onSave({
      focusRating: rating,
      notes: notes.trim(),
      completeLinkedTask: Boolean(openLinkedTask && completeTask),
      allowShort: isUnderMinimum,
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-2xl border border-outline-subtle bg-surface p-0 text-on-surface shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
    >
      {session ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-5 p-6">
          <header className="flex items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-recovery-green">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>SESSION RECEIPT</span>
              </div>
              <h1
                id={titleId}
                className="mt-1 font-headline text-[20px] leading-6 text-on-surface"
              >
                {session.subject}
              </h1>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close session receipt"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full border border-outline-subtle text-on-surface-muted hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </header>

          {/* Verified Duration Strip */}
          <div className={`${INSET_CLASS} flex items-center justify-between gap-3 px-4 py-3`}>
            <div>
              <p className="font-mono text-[11px] text-on-surface-muted">Verified Duration</p>
              <p className="mt-0.5 font-mono text-[24px] leading-7 text-on-surface tabular-nums">
                {formatElapsedClock(elapsedMs)}
              </p>
            </div>
            <div className="text-right">
              <p className="font-mono text-[11px] text-on-surface-muted">Will log</p>
              <p className="mt-0.5 font-mono text-[14px] text-on-surface-variant tabular-nums">
                {formatMinutes(durationMin)} · {session.kind.replace('_', ' ')}
              </p>
            </div>
          </div>

          {isUnderMinimum ? (
            <p className="rounded-xl border border-recovery-amber/35 bg-recovery-amber/10 px-3.5 py-2.5 font-body text-[12px] leading-5 text-recovery-amber">
              This block is under 30 seconds. You can still log it as 1m or discard it cleanly.
            </p>
          ) : null}

          {/* Focus Quality Selector */}
          <fieldset className="flex flex-col gap-2">
            <legend className="flex w-full items-center justify-between font-body text-[12px] text-on-surface-muted">
              <span>Focus quality</span>
              <span className="font-mono text-[11px] text-on-surface-variant">
                {rating}/5 · {RATING_LABELS[rating]}
              </span>
            </legend>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((value) => {
                const selected = rating === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setRating(value)}
                    className={`min-h-10 rounded-xl border font-mono text-[13px] tabular-nums transition-colors ${FOCUS_CLASS} ${
                      selected
                        ? 'border-primary bg-primary text-on-primary font-semibold'
                        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
                    }`}
                  >
                    {value}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Optional Takeaway Note */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="font-body text-[12px] text-on-surface-muted">
              What did you finish or learn? <span className="text-on-surface-muted/70">(optional)</span>
            </label>
            <input
              id={noteId}
              type="text"
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Finished 18 chain-rule problems, 0 errors…"
              className={INPUT_CLASS}
            />
          </div>

          {/* Linked MIT Quick Checkoff */}
          {openLinkedTask ? (
            <label className={`${INSET_CLASS} flex cursor-pointer items-center gap-3 px-3.5 py-2.5`}>
              <input
                type="checkbox"
                checked={completeTask}
                onChange={(e) => setCompleteTask(e.target.checked)}
                className="h-4 w-4 rounded border-outline accent-on-surface"
              />
              <span className="min-w-0 flex-1 truncate font-body text-[13px] text-on-surface">
                Mark MIT done: <span className="text-on-surface-variant">{openLinkedTask.title}</span>
              </span>
            </label>
          ) : null}

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-subtle pt-4">
            <button
              type="button"
              disabled={submitting}
              onClick={onDiscard}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border border-outline-subtle px-3.5 font-body text-[12px] text-on-surface-muted transition-colors hover:border-recovery-red/50 hover:text-recovery-red ${FOCUS_CLASS}`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Discard</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className={SECONDARY_PILL_CLASS}
              >
                Keep going
              </button>
              <button
                type="submit"
                autoFocus
                disabled={submitting}
                className={PRIMARY_PILL_CLASS}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? 'Saving…' : isUnderMinimum ? 'Log 1m' : 'Save Session'}</span>
              </button>
            </div>
          </footer>
        </form>
      ) : null}
    </dialog>
  );
}
