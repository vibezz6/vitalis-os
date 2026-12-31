import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'How MalexOS stores and handles personal biometric and daily data.',
};

const WHOOP_SCOPES: ReadonlyArray<{ scope: string; purpose: string }> = [
  { scope: 'read:recovery', purpose: 'Recovery score, heart rate variability, and resting heart rate.' },
  { scope: 'read:cycles', purpose: 'Daily physiological cycles, strain, and energy expenditure.' },
  { scope: 'read:sleep', purpose: 'Sleep duration, stages, performance, and efficiency.' },
  { scope: 'read:workout', purpose: 'Recorded workouts, their strain, and heart rate zones.' },
  { scope: 'read:profile', purpose: 'Basic WHOOP profile details used to identify the connected account.' },
  { scope: 'read:body_measurement', purpose: 'Height, weight, and maximum heart rate.' },
  { scope: 'offline', purpose: 'A refresh token so syncing can continue without signing in to WHOOP each time.' },
];

const LINK_CLASS =
  'inline-flex min-h-11 items-center rounded-full border border-outline-subtle bg-surface px-4 font-body text-[14px] text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-low';

function Section({ index, title, children }: { index: string; title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-outline-subtle pt-8 sm:grid-cols-[48px_1fr] sm:gap-6">
      <span className="font-mono text-[12px] leading-7 text-on-surface-muted tabular-nums" aria-hidden="true">
        {index}
      </span>
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className="font-headline text-[20px] leading-7 text-on-surface">{title}</h2>
        <div className="flex flex-col gap-3 font-body text-[16px] leading-7 text-on-surface-variant text-pretty">
          {children}
        </div>
      </div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <main className="max-w-[760px] mx-auto px-6 py-16 w-full flex-1 bg-background text-on-surface">
      <nav aria-label="Back" className="mb-12 flex flex-wrap items-center gap-2">
        <Link href="/" className={LINK_CLASS}>
          Back to home
        </Link>
        <Link href="/login" className={LINK_CLASS}>
          Sign in
        </Link>
      </nav>

      <header className="mb-12 flex flex-col gap-4">
        <p className="font-mono text-[12px] text-on-surface-muted tabular-nums">Privacy policy</p>
        <h1 className="font-display text-[40px] leading-[46px] text-on-surface sm:text-[48px] sm:leading-[54px]">
          Your data stays yours
        </h1>
        <p className="font-body text-[16px] leading-7 text-on-surface-variant text-pretty">
          MalexOS is a self-hosted personal operating system built for a single owner. This page explains what
          it reads from WHOOP, where your information is stored, and how you stay in control of it.
        </p>
      </header>

      <div className="flex flex-col gap-10">
        <Section index="01" title="Self-hosted and single-owner">
          <p>
            Each MalexOS deployment is run by its owner and locked to one owner account. It is not a
            multi-tenant service, and there is no central MalexOS server collecting data from the people who
            run it.
          </p>
        </Section>

        <Section index="02" title="WHOOP API v2 access">
          <p>
            Connecting WHOOP is optional. MalexOS requests only the read-only scopes below, plus offline
            access for background syncing. It cannot change anything in your WHOOP account.
          </p>
          <dl className="mt-1 divide-y divide-outline-subtle rounded-2xl border border-outline-subtle bg-surface">
            {WHOOP_SCOPES.map(({ scope, purpose }) => (
              <div key={scope} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-baseline sm:gap-4">
                <dt className="shrink-0 sm:w-48">
                  <code className="font-mono text-[12px] text-on-surface tabular-nums">{scope}</code>
                </dt>
                <dd className="font-body text-[14px] leading-6 text-on-surface-muted">{purpose}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section index="03" title="Storage in Supabase Postgres">
          <p>
            Synced WHOOP metrics, workouts, study sessions, hydration logs, and journal entries are stored in
            the Supabase Postgres database configured for this deployment.
          </p>
          <p>
            Every table enforces strict per-user Row Level Security. Each row is tied to its owner, and the
            database only allows that authenticated owner to read or write it.
          </p>
        </Section>

        <Section index="04" title="No third-party tracking">
          <p>
            MalexOS includes no advertising trackers and does not sell, rent, or share your personal data with
            third-party analytics or advertising services. Insights and correlations are computed from your
            own records inside your deployment.
          </p>
        </Section>

        <Section index="05" title="Export and disconnect">
          <p>
            From{' '}
            <Link
              href="/settings"
              className="rounded text-on-surface underline decoration-outline underline-offset-4 transition-colors duration-100 hover:decoration-on-surface"
            >
              Settings
            </Link>
            , you can export your data as JSON or CSV. Exports leave out WHOOP access tokens. You can revoke WHOOP
            access anytime from your WHOOP account settings to stop further syncing.
          </p>
          <p>
            Because the deployment is self-hosted, retention and deletion of stored records remain under the
            owner&apos;s control in their own Supabase project.
          </p>
        </Section>

        <Section index="06" title="MalexOS Desktop (macOS Companion)">
          <p>
            Pairing a Mac is optional. When you connect MalexOS Desktop, the companion uploads only
            5-minute aggregated app categories and hostnames. It never uploads screenshots, keystrokes,
            or window titles.
          </p>
          <p>
            Password managers, banking apps, and private browsing windows are automatically redacted.
            On-demand ⌘⇧V Vision OCR runs entirely on-device; only the text you confirm is saved.
          </p>
          <p>
            You can pause tracking or revoke a paired Mac instantly from{' '}
            <Link
              href="/settings#malexos-desktop"
              className="rounded text-on-surface underline decoration-outline underline-offset-4 transition-colors duration-100 hover:decoration-on-surface"
            >
              Settings
            </Link>
            .
          </p>
        </Section>

        <Section index="07" title="Contact">
          <p>Questions about a particular deployment should go to the owner who hosts that instance.</p>
        </Section>
      </div>

      <footer className="mt-16 flex flex-wrap items-center gap-2 border-t border-outline-subtle pt-8">
        <Link href="/" className={LINK_CLASS}>
          Back to home
        </Link>
        <Link href="/login" className={LINK_CLASS}>
          Sign in
        </Link>
      </footer>
    </main>
  );
}
