'use client';

import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { FOCUS_CLASS } from '@/components/ui/tokens';

type ShortcutRow = {
  keys: string[];
  label: string;
};

type ShortcutGroup = {
  title: string;
  rows: ShortcutRow[];
};

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Navigation',
    rows: [
      { keys: ['1–7'], label: 'Home, Lock-In, Tasks, Activity, Snaps, Journal, Training' },
      { keys: ['⌘\\'], label: 'Collapse / expand left rail' },
      { keys: ['⌘L'], label: 'Jump to Lock-In' },
      { keys: ['g', 'h'], label: 'Command Center' },
      { keys: ['g', 't'], label: 'Lock-In Studio' },
      { keys: ['g', 'k'], label: 'Tasks & MITs' },
      { keys: ['g', 'a'], label: 'Live Activity' },
      { keys: ['g', 'n'], label: 'Day Feed & Snaps' },
      { keys: ['g', 'g'], label: 'Goals & Habits' },
      { keys: ['g', 'v'], label: 'Scratchpad & Links' },
      { keys: ['g', 'j'], label: 'Daily Journal' },
      { keys: ['g', 'w'], label: 'Training & Lifts' },
      { keys: ['g', 'c'], label: 'Vitals & Trends' },
      { keys: ['g', 's'], label: 'Settings' },
    ],
  },
  {
    title: 'Capture & Actions',
    rows: [
      { keys: ['⌘K'], label: 'Quick Capture' },
      { keys: ['⌘/'], label: 'Search' },
      { keys: ['/'], label: 'Search' },
      { keys: ['w'], label: '+1 bottle' },
      { keys: ['?'], label: 'Shortcuts' },
    ],
  },
  {
    title: 'Workout',
    rows: [
      { keys: ['Enter'], label: 'Complete & next set' },
      { keys: ['⌘↵'], label: 'Add set' },
    ],
  },
  {
    title: 'Journal & Scratchpad',
    rows: [{ keys: ['⌘S'], label: 'Save' }],
  },
  {
    title: 'Charts',
    rows: [
      { keys: ['←', '→'], label: 'Scrub day' },
      { keys: ['Shift+←/→'], label: '±7 days' },
    ],
  },
];

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md border border-outline-subtle bg-surface-container-low px-1.5 font-mono text-[11px] text-on-surface tabular-nums">
      {children}
    </kbd>
  );
}

export function ShortcutCheatSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      return;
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

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => onOpenChange(false)}
      className="m-auto mt-[10vh] max-h-[min(40rem,calc(100dvh-2rem))] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl border border-outline bg-surface p-0 text-on-surface"
    >
      <div className="flex flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-outline-subtle px-4 py-3.5">
          <div className="min-w-0">
            <h1 id={titleId} className="font-headline text-[18px] text-on-surface">
              Keyboard shortcuts
            </h1>
            <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">
              Live MalexOS grammar. Ignored while typing or a dialog is open.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close keyboard shortcuts"
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="flex flex-col gap-4 px-4 py-3.5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="flex flex-col gap-1.5">
              <h2 className="font-body text-[12px] font-medium tracking-wide text-on-surface-muted">
                {group.title}
              </h2>
              <ul className="flex flex-col">
                {group.rows.map((row) => (
                  <li
                    key={`${group.title}:${row.label}:${row.keys.join('+')}`}
                    className="flex min-h-11 items-center justify-between gap-3 border-b border-outline-subtle/70 py-1.5 last:border-b-0"
                  >
                    <span className="font-body text-[13px] text-on-surface">{row.label}</span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {row.keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
