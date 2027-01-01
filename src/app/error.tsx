'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import {
  CARD_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
} from '@/components/ui/tokens';

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[MalexOS] Route error boundary caught:', error);
  }, [error]);

  return (
    <main className="flex min-h-dvh w-full items-center justify-center bg-background px-4 py-12 text-on-surface">
      <section
        role="alert"
        aria-labelledby="route-error-heading"
        className={`${CARD_CLASS} w-full max-w-md items-start text-left`}
      >
        <div className="inline-flex items-center gap-2 font-mono text-[11px] text-on-surface-muted">
          <span className="h-2 w-2 rounded-full bg-on-surface" aria-hidden="true" />
          <span>MalexOS</span>
        </div>

        <div className="flex flex-col gap-1.5">
          <h1
            id="route-error-heading"
            className="font-headline text-[22px] leading-7 tracking-tight text-on-surface"
          >
            Something interrupted this view
          </h1>
          <p className="font-body text-[14px] leading-6 text-on-surface-muted">
            Your saved logs and health data are safe. Try reloading this view or return to Home.
          </p>
        </div>

        {error.digest ? (
          <p className="font-mono text-[11px] text-on-surface-muted/80 tabular-nums">
            Ref: {error.digest}
          </p>
        ) : null}

        <div className="mt-1 flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={() => reset()} className={PRIMARY_PILL_CLASS}>
            Try again
          </button>
          <Link href="/" className={SECONDARY_PILL_CLASS}>
            Return Home
          </Link>
        </div>
      </section>
    </main>
  );
}
