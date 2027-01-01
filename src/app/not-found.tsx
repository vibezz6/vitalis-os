import Link from 'next/link';
import {
  CARD_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
} from '@/components/ui/tokens';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh w-full items-center justify-center bg-background px-4 py-12 text-on-surface">
      <section
        aria-labelledby="not-found-heading"
        className={`${CARD_CLASS} w-full max-w-md items-start text-left`}
      >
        <div className="inline-flex items-center gap-2 font-mono text-[11px] text-on-surface-muted tabular-nums">
          <span className="h-2 w-2 rounded-full bg-on-surface" aria-hidden="true" />
          <span>MalexOS · 404</span>
        </div>

        <div className="flex flex-col gap-1.5">
          <h1
            id="not-found-heading"
            className="font-headline text-[22px] leading-7 tracking-tight text-on-surface"
          >
            Page not found
          </h1>
          <p className="font-body text-[14px] leading-6 text-on-surface-muted">
            That view does not exist or may have moved. Jump straight back into your day.
          </p>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-2.5">
          <Link href="/" className={PRIMARY_PILL_CLASS}>
            Return Home
          </Link>
          <Link href="/today" className={SECONDARY_PILL_CLASS}>
            Open Today
          </Link>
        </div>
      </section>
    </main>
  );
}
