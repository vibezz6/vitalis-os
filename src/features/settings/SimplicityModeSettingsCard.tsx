'use client';

import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { useSimpleMode } from '@/lib/ui/simple-mode';

export function SimplicityModeSettingsCard() {
  const { simpleMode, setSimpleMode } = useSimpleMode();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleToggle() {
    if (busy) return;
    const next = !simpleMode;
    setBusy(true);
    setNotice(null);
    const res = await setSimpleMode(next);
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Could not update Simple Mode.');
    } else {
      setNotice(
        next
          ? 'Simple Mode enabled across Web, Mac app, and Menu Bar.'
          : 'Calm Standard mode restored across Web, Mac app, and Menu Bar.',
      );
    }
  }

  return (
    <section
      id="simplicity"
      aria-labelledby="simplicity-heading"
      className="flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-xl flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
            <h2 id="simplicity-heading" className="font-headline text-[20px] leading-6 text-on-surface">
              Simple Mode
            </h2>
            <span className="rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-on-surface-muted">
              {simpleMode ? 'Active' : 'Off'}
            </span>
          </div>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted text-pretty">
            Drops the entire Mac app — Home, Lock-In, Journal, the macOS menu bar title, popover,
            right-click menu, and floating timer — down one notch simpler. Nothing is ever deleted;
            everything remains reachable via ⌘K or by switching back.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={simpleMode}
          aria-label="Toggle Simple Mode across MalexOS"
          disabled={busy}
          onClick={() => void handleToggle()}
          className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 disabled:opacity-60 ${FOCUS_CLASS} ${
            simpleMode
              ? 'border-primary bg-primary'
              : 'border-outline bg-surface-container-low'
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-6 w-6 rounded-full transition-transform duration-150 ${
              simpleMode
                ? 'translate-x-7 bg-on-primary'
                : 'translate-x-1 bg-on-surface-muted'
            }`}
          />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          className={`flex flex-col gap-1.5 rounded-xl border p-3.5 transition-colors ${
            !simpleMode
              ? 'border-outline bg-surface-container-low'
              : 'border-outline-subtle bg-surface-container-lowest/50 opacity-70'
          }`}
        >
          <span className="font-mono text-[11px] uppercase tracking-wider text-on-surface-muted">
            Calm Standard
          </span>
          <p className="font-mono text-[12px] text-on-surface">
            Mac Task Bar: <span className="text-recovery-green">●</span> 78% · 4/8
          </p>
          <p className="font-body text-[12px] leading-4 text-on-surface-muted">
            2-tab popover (Now · Capture), expandable WHOOP details, habits, Saved Links, and Insights.
          </p>
        </div>

        <div
          className={`flex flex-col gap-1.5 rounded-xl border p-3.5 transition-colors ${
            simpleMode
              ? 'border-outline bg-surface-container-low'
              : 'border-outline-subtle bg-surface-container-lowest/50 opacity-70'
          }`}
        >
          <span className="font-mono text-[11px] uppercase tracking-wider text-on-surface-muted">
            Simple Mode
          </span>
          <p className="font-mono text-[12px] text-on-surface">
            Mac Task Bar: <span className="text-recovery-green">●</span> 78%
          </p>
          <p className="font-body text-[12px] leading-4 text-on-surface-muted">
            Tabless compact popover, 4-item sidebar, Recovery + Sleep only on Home, Pure Paper Journal.
          </p>
        </div>
      </div>

      {notice ? (
        <p role="status" className="font-body text-[12px] text-on-surface-variant">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
