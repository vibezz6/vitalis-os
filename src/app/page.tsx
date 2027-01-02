'use client';

import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import {
  CARD_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { CommandCenter } from '@/features/v3/CommandCenter';

function HomeSkeleton() {
  return (
    <div role="status" aria-label="Loading Command Center" className="flex flex-col gap-5 pt-2">
      <div className="h-36 rounded-2xl border border-outline-subtle bg-surface motion-safe:animate-pulse" />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <div className="h-44 rounded-2xl border border-outline-subtle bg-surface motion-safe:animate-pulse" />
        <div className="h-44 rounded-2xl border border-outline-subtle bg-surface motion-safe:animate-pulse" />
        <div className="h-44 rounded-2xl border border-outline-subtle bg-surface motion-safe:animate-pulse" />
      </div>
      <span className="sr-only">Loading Command Center…</span>
    </div>
  );
}

export default function HomePage() {
  const { data, insights } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  return (
    <AppShell>
      {loading && !data ? (
        <HomeSkeleton />
      ) : data ? (
        <>
          {error ? (
            <div
              role="alert"
              className={`${CARD_CLASS} mb-4 flex-row flex-wrap items-center justify-between gap-3 px-4 py-2 text-[13px] text-on-surface-variant sm:px-4`}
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
          <CommandCenter data={data} insights={insights} />
        </>
      ) : error ? (
        <section className={`${CARD_CLASS} mx-auto mt-10 w-full max-w-md`}>
          <h2 className={TITLE_CLASS}>Unable to load Command Center</h2>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant text-pretty">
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
