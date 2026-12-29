'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { RefreshCw, Settings } from 'lucide-react';
import { useOS } from '@/components/OSProvider';
import { formatLastSynced } from '@/lib/format';
import type { ReactNode } from 'react';

const NAV_ITEMS = [
  { href: '/', label: 'Home' },
  { href: '/workout', label: 'Workout' },
  { href: '/journal', label: 'Journal' },
  { href: '/charts', label: 'Charts' },
] as const;

export function AppShell({
  children,
  maxWidthClass = 'max-w-[1280px]',
}: {
  children: ReactNode;
  maxWidthClass?: string;
}) {
  const pathname = usePathname();
  const { data, syncing, syncWhoop } = useOS();

  const whoopConnected = Boolean(data?.whoop.connected);
  const lastSyncedLabel = data?.whoop.lastSyncedAt
    ? formatLastSynced(data.whoop.lastSyncedAt)
    : null;
  const isSettings = pathname === '/settings';

  return (
    <div className="min-h-screen w-full bg-background text-on-surface flex flex-col">
      <a
        href="#main-content"
        className="skip-link fixed top-3 left-3 z-50 rounded-full bg-primary px-4 py-2 text-xs font-medium text-on-primary"
      >
        Skip to main content
      </a>

      {/* Floating Top Pill Navigation Shell */}
      <header className="sticky top-0 z-30 w-full bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 pt-5 pb-3 sm:px-8">
          {/* Left Wordmark */}
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 rounded-full py-1 pr-2 text-on-surface transition-opacity duration-100 hover:opacity-85"
          >
            <span className="inline-block h-2 w-2 rounded-full bg-on-surface" aria-hidden="true" />
            <span className="font-headline text-[18px] leading-6 tracking-tight">MalexOS</span>
          </Link>

          {/* Centered Floating Pill Nav */}
          <nav
            aria-label="Primary"
            className="order-3 mx-auto flex w-full items-center justify-center sm:order-2 sm:w-auto"
          >
            <div className="inline-flex items-center gap-1 rounded-full border border-outline bg-surface p-1">
              {NAV_ITEMS.map((item) => {
                const active =
                  item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors duration-100 ${
                      active
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </nav>

          {/* Right WHOOP Sync Pill + Settings Gear */}
          <div className="order-2 flex items-center gap-2.5 sm:order-3">
            {whoopConnected ? (
              <button
                type="button"
                onClick={() => void syncWhoop('incremental')}
                disabled={syncing}
                aria-label={
                  syncing
                    ? 'Syncing WHOOP data'
                    : `WHOOP synced ${lastSyncedLabel ?? ''}. Click to sync now.`
                }
                className="inline-flex min-h-[36px] items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1.5 text-xs text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-60"
              >
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    syncing ? 'animate-pulse bg-recovery-amber' : 'bg-recovery-green'
                  }`}
                  aria-hidden="true"
                />
                <span className="hidden font-mono text-[12px] tabular-nums md:inline">
                  {syncing ? 'Syncing…' : lastSyncedLabel ? `WHOOP · ${lastSyncedLabel}` : 'WHOOP'}
                </span>
                <span className="font-mono text-[12px] tabular-nums md:hidden">
                  {syncing ? 'Sync…' : 'WHOOP'}
                </span>
                <RefreshCw
                  className={`h-3 w-3 text-on-surface-muted ${syncing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            ) : (
              <Link
                href="/settings#whoop-sync"
                className="inline-flex min-h-[36px] items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1.5 font-mono text-[12px] text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface"
              >
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full bg-outline"
                  aria-hidden="true"
                />
                <span>Connect WHOOP</span>
              </Link>
            )}

            <Link
              href="/settings"
              aria-label="Settings"
              aria-current={isSettings ? 'page' : undefined}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors duration-100 ${
                isSettings
                  ? 'border-primary bg-surface-container-high text-on-surface'
                  : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
              }`}
            >
              <Settings className="h-[17px] w-[17px]" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto flex w-full flex-1 flex-col px-4 pt-4 pb-16 outline-none sm:px-8 ${maxWidthClass}`}
      >
        {children}
      </main>
    </div>
  );
}
