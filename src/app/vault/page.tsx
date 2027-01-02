'use client';

import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { ScratchpadPanel } from '@/components/today/ScratchpadPanel';
import { CARD_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';
import { SavedLinksPanel } from '@/features/journal/SavedLinksPanel';

export default function VaultPage() {
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();

  return (
    <AppShell>
      {loading && !data ? (
        <div role="status" className="mt-4 h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface">
          <span className="sr-only">Loading Scratchpad &amp; Links…</span>
        </div>
      ) : data ? (
        <div className="flex flex-col gap-6 pt-1">
          <header className="border-b border-outline-subtle pb-4">
            <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">
              Scratchpad &amp; Links
            </h1>
            <p className="mt-1 font-body text-[13px] text-on-surface-muted">
              Fast working memory — jot rough thoughts and promote any line straight into a Task, Journal note, or Saved Link.
            </p>
          </header>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-5">
              <ScratchpadPanel />
            </div>
            <div className="min-w-0 lg:col-span-7">
              <SavedLinksPanel />
            </div>
          </div>
        </div>
      ) : (
        <div className={`${CARD_CLASS} mx-auto mt-10 max-w-md items-center text-center`}>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error ?? 'Scratchpad & Links are temporarily unavailable.'}
          </p>
          <button type="button" onClick={() => void refresh()} className={SECONDARY_PILL_CLASS}>
            Try again
          </button>
        </div>
      )}
    </AppShell>
  );
}
