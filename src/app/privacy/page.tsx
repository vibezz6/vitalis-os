import Link from 'next/link';

export default function PrivacyPage() {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-1 flex-col px-4 py-10">
      <p className="font-mono text-[11px] tracking-[0.32em] text-cyan-200">VITALIS // PRIVACY</p>
      <h1 className="mt-2 text-3xl font-semibold text-white">Privacy Policy</h1>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        Vitalis HUD is an open-source, self-hosted personal biometric dashboard. This page explains how
        WHOOP and related biometric data are handled on a private instance.
      </p>

      <section className="mt-8 space-y-6 text-sm leading-7 text-slate-300">
        <div>
          <h2 className="text-lg font-medium text-white">Who this dashboard serves</h2>
          <p className="mt-2">
            Each Vitalis HUD deployment is intended for a single owner. The application is not a
            multi-tenant consumer service, and it does not operate a shared analytics platform.
          </p>
        </div>

        <div>
          <h2 className="text-lg font-medium text-white">WHOOP data storage</h2>
          <p className="mt-2">
            When the owner connects WHOOP, recovery, sleep, strain, workout, and related telemetry are
            stored strictly in the owner&apos;s private Supabase database. Every table is protected by
            per-user Row Level Security so only the authenticated owner can read or write those rows.
          </p>
        </div>

        <div>
          <h2 className="text-lg font-medium text-white">No sale or third-party sharing</h2>
          <p className="mt-2">
            Biometric data is never sold, rented, or shared with third parties for advertising,
            profiling, or resale. WHOOP is contacted only to authorize access and sync the owner&apos;s
            own metrics into this private dashboard.
          </p>
        </div>

        <div>
          <h2 className="text-lg font-medium text-white">Live heart rate</h2>
          <p className="mt-2">
            Optional Web Bluetooth heart-rate streaming stays in the browser session on the owner&apos;s
            device. Live BPM values are used to drive the HUD and are not published to a public feed.
          </p>
        </div>

        <div>
          <h2 className="text-lg font-medium text-white">Disconnect and deletion</h2>
          <p className="mt-2">
            The owner can disconnect WHOOP at any time, sign out, and delete stored telemetry, workouts,
            hydration logs, and notes from the private database. Because the app is self-hosted, the
            owner controls retention on their own Supabase project.
          </p>
        </div>

        <div>
          <h2 className="text-lg font-medium text-white">Contact</h2>
          <p className="mt-2">
            Privacy questions for a given deployment should be directed to the owner who hosts that
            Vitalis HUD instance.
          </p>
        </div>
      </section>

      <p className="mt-10">
        <Link href="/" className="text-cyan-300 underline-offset-4 hover:underline">
          Back to Bio-HUD
        </Link>
      </p>
    </main>
  );
}
