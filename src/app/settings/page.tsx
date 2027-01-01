'use client';

import dynamic from 'next/dynamic';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { DesktopCompanionCard } from '@/components/settings/DesktopCompanionCard';
import { SimplicityModeSettingsCard } from '@/features/settings/SimplicityModeSettingsCard';
import { GuidesSettingsCard } from '@/features/settings/GuidesSettingsCard';
import { V2EcosystemSettingsCard } from '@/features/settings/V2EcosystemSettingsCard';
import { WhoopCard } from '@/features/settings/WhoopSettingsCard';
import { ProfileCard } from '@/features/settings/ProfileBodySettingsCards';
import { AccountCard } from '@/features/settings/AccountSettingsCard';
import {
  BTN_SECONDARY,
  FOCUS,
  SECTIONS,
  isSectionId,
  type SectionId,
} from '@/features/settings/settingsShared';
import { useSimpleMode } from '@/lib/ui/simple-mode';

const LifeOSCard = dynamic(
  () => import('@/features/settings/LifeOsSettingsCard').then((mod) => mod.LifeOSCard),
  { ssr: false },
);

const CommitmentsCard = dynamic(
  () => import('@/features/settings/CommitmentsSettingsCard').then((mod) => mod.CommitmentsCard),
  { ssr: false },
);

const ExercisesDataCard = dynamic(
  () => import('@/features/settings/ExercisesDataSettingsCard').then((mod) => mod.ExercisesDataCard),
  { ssr: false },
);

export default function SettingsPage() {
  return (
    <AppShell maxWidthClass="max-w-[1040px]">
      <Suspense fallback={<SettingsSkeleton />}>
        <SettingsView />
      </Suspense>
    </AppShell>
  );
}

function SettingsSkeleton() {
  return (
    <div role="status" className="grid grid-cols-1 gap-10 pt-2 lg:grid-cols-12">
      <span className="sr-only">Loading settings</span>
      <div className="h-40 animate-pulse rounded-2xl bg-surface lg:col-span-3" aria-hidden="true" />
      <div className="flex flex-col gap-6 lg:col-span-9" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-48 animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
        ))}
      </div>
    </div>
  );
}

function SettingsView() {
  const searchParams = useSearchParams();
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();
  const [active, setActive] = useState<SectionId>('simplicity');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const { simpleMode } = useSimpleMode();
  const whoopParam = searchParams.get('whoop');
  const ready = data != null;

  // Sections mount after data loads, so honor deep links like /settings#whoop-sync then.
  useEffect(() => {
    if (!ready) return;
    const hash = window.location.hash.slice(1);
    if (!isSectionId(hash)) return;
    const frame = window.requestAnimationFrame(() => {
      setActive(hash);
      document.getElementById(hash)?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  return (
    <div className="grid grid-cols-1 gap-10 pt-2 lg:grid-cols-12">
      <aside className="flex flex-col gap-6 lg:sticky lg:top-28 lg:col-span-3 lg:self-start">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Settings</h1>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted">Sync, preferences, and data</p>
        </div>

        <nav
          aria-label="Settings sections"
          className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:border-l lg:border-outline-subtle lg:pb-0"
        >
          {SECTIONS.map((section) => {
            const isActive = active === section.id;
            return (
              <a
                key={section.id}
                href={`#${section.id}`}
                onClick={() => setActive(section.id)}
                aria-current={isActive ? 'location' : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-3.5 font-body text-[13px] leading-5 font-medium transition-colors duration-100 lg:-ml-px lg:rounded-none lg:border-0 lg:border-l lg:px-0 lg:py-2 lg:pl-4 lg:text-[14px] ${FOCUS} ${
                  isActive
                    ? 'border-outline bg-surface-container-high text-on-surface lg:border-primary lg:bg-transparent'
                    : 'border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface lg:border-transparent lg:bg-transparent'
                }`}
              >
                {section.label}
              </a>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-col gap-6 lg:col-span-9">
        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-5 py-4 text-[14px] text-on-surface-variant"
          >
            <span>{error}</span>
            <button type="button" onClick={() => void refresh()} className={BTN_SECONDARY}>
              Retry
            </button>
          </div>
        ) : null}

        {data ? (
          <>
            <SimplicityModeSettingsCard />
            <GuidesSettingsCard />
            <WhoopCard data={data} whoopParam={whoopParam} />
            <V2EcosystemSettingsCard />
            <ProfileCard data={data} />
            <DesktopCompanionCard />
            {simpleMode ? (
              <details
                open={advancedOpen}
                onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
                className="obsidian-disclosure rounded-2xl border border-outline-subtle bg-surface p-5"
              >
                <summary className={`flex cursor-pointer list-none items-center justify-between font-body text-[14px] font-medium text-on-surface-variant marker:hidden hover:text-on-surface ${FOCUS}`}>
                  <span>Advanced settings, commitments &amp; data backups</span>
                  <span className="font-mono text-[11px] text-on-surface-muted">
                    {advancedOpen ? 'Collapse' : 'Expand'}
                  </span>
                </summary>
                {advancedOpen ? (
                  <div className="mt-5 flex flex-col gap-6">
                    <LifeOSCard data={data} />
                    <CommitmentsCard data={data} />
                    <ExercisesDataCard data={data} />
                  </div>
                ) : null}
              </details>
            ) : (
              <>
                <LifeOSCard data={data} />
                <CommitmentsCard data={data} />
                <ExercisesDataCard data={data} />
              </>
            )}
            <AccountCard email={data.user.email} />
          </>
        ) : loading ? (
          <div role="status" className="flex flex-col gap-6">
            <span className="sr-only">Loading settings</span>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                aria-hidden="true"
                className="h-48 animate-pulse rounded-2xl border border-outline-subtle bg-surface"
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

