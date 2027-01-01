'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { formatDateRelative, formatDateShort, getRecoveryColorClass } from '@/lib/format';
import { toNum } from '@/lib/math';
import type { DaySummary } from '@/types/os';
import { dayPreview, matchesJournalQuery } from './journalSync';

export function JournalHistoryDrawer({
  open,
  days,
  selectedDate,
  todayDate,
  onSelectDate,
  onClose,
}: {
  open: boolean;
  days: DaySummary[];
  selectedDate: string;
  todayDate: string;
  onSelectDate: (dayDate: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Safari fallback for light-dismiss when `closedby="any"` is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const onClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };
    dialog.addEventListener('click', onClick);
    return () => dialog.removeEventListener('click', onClick);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return days.slice(0, 60);
    return days.filter((day) => matchesJournalQuery(day, q, todayDate)).slice(0, 60);
  }, [days, query, todayDate]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-label="Past journal days"
      onClose={onClose}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-[360px] border-l border-outline-subtle bg-surface p-0 text-on-surface backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-outline-subtle px-5 py-4">
          <div>
            <h2 className="font-headline text-[18px] leading-6 text-on-surface">Past Days</h2>
            <p className="font-mono text-[11px] text-on-surface-muted">{days.length} recorded</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history"
            className={`inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="border-b border-outline-subtle px-4 py-3">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-on-surface-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to a day or keyword…"
              className={`min-h-10 w-full rounded-xl border border-outline-subtle bg-surface-container-low py-1.5 pr-3 pl-8 font-body text-[13px] text-on-surface placeholder:text-on-surface-muted focus:border-outline ${FOCUS_CLASS}`}
            />
          </div>
        </div>

        <ul className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center font-body text-[13px] text-on-surface-muted">
              No matching days.
            </li>
          ) : (
            filtered.map((day) => {
              const active = day.dayDate === selectedDate;
              const preview = dayPreview(day.entry);
              const recovery = toNum(day.whoop?.recovery_score);
              const rel = formatDateRelative(day.dayDate, todayDate);
              return (
                <li key={day.dayDate}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectDate(day.dayDate);
                      onClose();
                    }}
                    className={`flex w-full flex-col gap-1 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${FOCUS_CLASS} ${
                      active
                        ? 'border-outline bg-surface-container text-on-surface'
                        : 'border-transparent hover:border-outline-subtle hover:bg-surface-container-low'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-body text-[13px] font-medium text-on-surface">
                        {formatDateShort(day.dayDate)}
                        {rel === 'Today' || rel === 'Yesterday' ? (
                          <span className="font-mono text-[11px] font-normal text-on-surface-muted">
                            · {rel}
                          </span>
                        ) : null}
                        {day.entry?.pinned ? (
                          <Star className="h-3 w-3 fill-current text-on-surface-variant" aria-hidden="true" />
                        ) : null}
                      </span>
                      {recovery != null ? (
                        <span className={`font-mono text-[11px] tabular-nums ${getRecoveryColorClass(recovery)}`}>
                          {Math.round(recovery)}%
                        </span>
                      ) : null}
                    </div>
                    <p className="line-clamp-2 font-body text-[12px] leading-5 text-on-surface-muted">
                      {preview || 'No entry yet'}
                    </p>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </dialog>
  );
}
