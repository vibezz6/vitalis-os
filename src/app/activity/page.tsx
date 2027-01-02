'use client';

import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { CARD_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';
import { ActivityCommandView } from '@/features/activity/ActivityCommandView';

export default function ActivityPage() {
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();

  return (
    <AppShell>
      {loading && !data ? (
        <div role="status" className="mt-4 h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface">
          <span className="sr-only">Loading live activity…</span>
        </div>
      ) : data ? (
        <ActivityCommandView data={data} />
      ) : (
        <div className={`${CARD_CLASS} mx-auto mt-10 max-w-md items-center text-center`}>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error ?? 'Live activity is temporarily unavailable.'}
          </p>
          <button type="button" onClick={() => void refresh()} className={SECONDARY_PILL_CLASS}>
            Try again
          </button>
        </div>
      )}
    </AppShell>
  );
}
