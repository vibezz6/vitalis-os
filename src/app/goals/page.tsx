'use client';

import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { DailyProtocolPanel } from '@/components/today/DailyProtocolPanel';
import { HorizonsPanel } from '@/components/today/HorizonsPanel';
import { CARD_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';

export default function GoalsPage() {
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();

  return (
    <AppShell>
      {loading && !data ? (
        <div role="status" className="mt-4 h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface">
          <span className="sr-only">Loading goals &amp; habits…</span>
        </div>
      ) : data ? (
        <div className="flex flex-col gap-6 pt-1">
          <header className="border-b border-outline-subtle pb-4">
            <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">
              Goals &amp; Habits
            </h1>
            <p className="mt-1 font-body text-[13px] text-on-surface-muted">
              Daily rituals by time window paired with your quarterly horizons and compounding focus.
            </p>
          </header>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-5">
              <DailyProtocolPanel />
            </div>
            <div className="min-w-0 lg:col-span-7">
              <HorizonsPanel />
            </div>
          </div>
        </div>
      ) : (
        <div className={`${CARD_CLASS} mx-auto mt-10 max-w-md items-center text-center`}>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error ?? 'Goals & Habits are temporarily unavailable.'}
          </p>
          <button type="button" onClick={() => void refresh()} className={SECONDARY_PILL_CLASS}>
            Try again
          </button>
        </div>
      )}
    </AppShell>
  );
}
