'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Dumbbell,
  Home,
  ListChecks,
  Plus,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import { AmbientTabController } from '@/components/AmbientTabController';
import { useOS } from '@/components/OSProvider';
import { QuickCapturePalette } from '@/components/QuickCapturePalette';
import { formatLastSyncedCompact } from '@/lib/format';

const NAV_ITEMS = [
  { href: '/', label: 'Home', key: '1', Icon: Home },
  { href: '/today', label: 'Today', key: '2', Icon: ListChecks },
  { href: '/workout', label: 'Workout', key: '3', Icon: Dumbbell },
  { href: '/journal', label: 'Journal', key: '4', Icon: BookOpen },
  { href: '/charts', label: 'Charts', key: '5', Icon: BarChart3 },
] as const;

export function AppShell({
  children,
  maxWidthClass = 'max-w-[1280px]',
}: {
  children: ReactNode;
  maxWidthClass?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { data, loading, syncing, syncWhoop } = useOS();
  const [errorOpen, setErrorOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tick, setTick] = useState(0);

  // Keep relative "12m ago" label fresh every minute
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Global ⌘K / Ctrl+K toggles Quick Capture, even from inputs
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Safe global navigation shortcuts (1-5), strictly ignored inside inputs
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (paletteOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const match = NAV_ITEMS.find((item) => item.key === event.key);
      if (match && match.href !== pathname) {
        event.preventDefault();
        router.push(match.href);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, pathname, router]);

  void tick;
  const whoopConnected = Boolean(data?.whoop.connected);
  const syncError = localError || data?.whoop.lastSyncError || null;
  const needsReconnect = data?.whoop.lastSyncErrorCode === 'reconnect_required';
  const lastSyncedCompact = data?.whoop.lastSyncedAt
    ? formatLastSyncedCompact(data.whoop.lastSyncedAt)
    : 'Not synced';
  const isSettings = pathname === '/settings';

  async function handleQuickSync() {
    setLocalError(null);
    const result = await syncWhoop('incremental');
    if (!result.ok && result.code !== 'sync_in_progress') {
      setLocalError(result.error || 'WHOOP sync could not complete.');
      setErrorOpen(true);
    } else if (result.ok) {
      setErrorOpen(false);
    }
  }

  return (
    <div className="min-h-dvh w-full bg-background text-on-surface flex flex-col">
      <a
        href="#main-content"
        className="skip-link fixed top-3 left-3 z-50 rounded-full bg-primary px-4 py-2 text-xs font-medium text-on-primary"
      >
        Skip to main content
      </a>

      {/* Top Header: true 3-track grid on sm+ so pill nav is dead-center */}
      <header className="sticky top-0 z-30 w-full bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1280px] items-center justify-between gap-3 px-4 pt-4 pb-3 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-8 sm:pt-5">
          {/* Left Wordmark */}
          <div className="flex items-center justify-start">
            <Link
              href="/"
              className="inline-flex min-h-10 items-center gap-2.5 rounded-full py-1 pr-2 text-on-surface transition-opacity duration-100 hover:opacity-85"
            >
              <span className="inline-block h-2 w-2 rounded-full bg-on-surface" aria-hidden="true" />
              <span className="font-headline text-[18px] leading-6 tracking-tight">MalexOS</span>
            </Link>
          </div>

          {/* Centered Floating Pill Nav (desktop & tablet) */}
          <nav aria-label="Primary" className="hidden justify-center sm:flex">
            <div className="inline-flex items-center gap-1 rounded-full border border-outline bg-surface p-1">
              {NAV_ITEMS.map((item) => {
                const active =
                  item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors duration-100 lg:px-4 ${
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

          {/* Right Quick Capture + Sync Status + Settings Gear */}
          <div className="relative flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setErrorOpen(false);
                setPaletteOpen(true);
              }}
              aria-label="Quick capture"
              aria-expanded={paletteOpen}
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-full border border-outline-subtle bg-surface text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface sm:hidden"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorOpen(false);
                setPaletteOpen(true);
              }}
              aria-label="Quick capture"
              aria-expanded={paletteOpen}
              className="hidden min-h-[38px] items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1.5 text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface sm:inline-flex"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <kbd className="font-mono text-[11px] text-on-surface-muted">⌘K</kbd>
            </button>
            {loading && !data ? (
              <div
                aria-hidden="true"
                className="h-9 w-24 animate-pulse rounded-full border border-outline-subtle bg-surface"
              />
            ) : whoopConnected ? (
              syncError && !syncing ? (
                <button
                  type="button"
                  onClick={() => setErrorOpen((open) => !open)}
                  aria-expanded={errorOpen}
                  aria-label="WHOOP sync needs attention"
                  title="WHOOP sync needs attention"
                  className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-outline bg-surface-container px-3 py-1.5 font-mono text-[12px] text-on-surface transition-colors duration-100 hover:border-primary"
                >
                  <AlertCircle className="h-3.5 w-3.5 text-recovery-amber" aria-hidden="true" />
                  <span className="inline sm:hidden lg:inline">Sync issue</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleQuickSync()}
                  disabled={syncing}
                  aria-label={
                    syncing
                      ? 'Syncing WHOOP data'
                      : `WHOOP synced ${lastSyncedCompact}. Click to sync now.`
                  }
                  title={
                    syncing
                      ? 'Syncing WHOOP data'
                      : `WHOOP synced ${lastSyncedCompact}. Click to sync now.`
                  }
                  className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1.5 font-mono text-[12px] text-on-surface-muted tabular-nums transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-70"
                >
                  <RefreshCw
                    className={`h-3 w-3 shrink-0 ${syncing ? 'animate-spin text-on-surface' : 'text-on-surface-muted'}`}
                    aria-hidden="true"
                  />
                  <span className="inline sm:hidden lg:inline">
                    {syncing ? 'Syncing…' : lastSyncedCompact}
                  </span>
                </button>
              )
            ) : (
              <Link
                href="/settings#whoop-sync"
                aria-label="Connect WHOOP"
                title="Connect WHOOP"
                className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 py-1.5 font-mono text-[12px] text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface"
              >
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-outline" aria-hidden="true" />
                <span className="inline sm:hidden lg:inline">Connect WHOOP</span>
              </Link>
            )}

            <Link
              href="/settings"
              aria-label="Settings"
              aria-current={isSettings ? 'page' : undefined}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-full border transition-colors duration-100 ${
                isSettings
                  ? 'border-primary bg-surface-container-high text-on-surface'
                  : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
              }`}
            >
              <Settings className="h-[17px] w-[17px]" aria-hidden="true" />
            </Link>

            {/* Inline Sync Error Popover */}
            {errorOpen && syncError ? (
              <div
                role="alert"
                className="absolute top-12 right-0 z-40 w-72 rounded-2xl border border-outline bg-surface-container p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-body text-[13px] leading-5 text-on-surface">{syncError}</p>
                  <button
                    type="button"
                    onClick={() => setErrorOpen(false)}
                    aria-label="Close sync message"
                    className="rounded-lg p-1 text-on-surface-muted hover:text-on-surface"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  {needsReconnect ? (
                    <a
                      href="/api/whoop/connect"
                      className="inline-flex min-h-9 flex-1 items-center justify-center rounded-full bg-primary px-3 text-[12px] font-medium text-on-primary hover:opacity-90"
                    >
                      Reconnect WHOOP
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleQuickSync()}
                      disabled={syncing}
                      className="inline-flex min-h-9 flex-1 items-center justify-center rounded-full bg-primary px-3 text-[12px] font-medium text-on-primary hover:opacity-90 disabled:opacity-50"
                    >
                      {syncing ? 'Retrying…' : 'Retry sync'}
                    </button>
                  )}
                  <Link
                    href="/settings#whoop-sync"
                    onClick={() => setErrorOpen(false)}
                    className="inline-flex min-h-9 items-center justify-center rounded-full border border-outline px-3 text-[12px] text-on-surface-variant hover:text-on-surface"
                  >
                    Settings
                  </Link>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <AmbientTabController />

      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto flex w-full flex-1 flex-col px-4 pt-3 pb-28 outline-none sm:px-8 sm:pt-4 sm:pb-16 ${maxWidthClass}`}
      >
        {children}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-outline-subtle bg-background/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-medium transition-colors duration-100 ${
                  active
                    ? 'bg-surface-container-high text-on-surface'
                    : 'text-on-surface-muted hover:text-on-surface'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <QuickCapturePalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
