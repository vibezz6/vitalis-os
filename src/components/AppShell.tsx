'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Dumbbell,
  LayoutGrid,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings,
  Target,
  X,
} from 'lucide-react';
import { AmbientTabController } from '@/components/AmbientTabController';
import { useOSActions, useOSData, useOSFocus, useOSMeta } from '@/components/OSProvider';
import { QuickCapturePalette, type CaptureTab } from '@/components/QuickCapturePalette';
import { ShortcutCheatSheet } from '@/components/ShortcutCheatSheet';
import { ToastProvider, useToast } from '@/components/ui/ToastProvider';
import { FOCUS_CLASS, KEYCAP_CLASS } from '@/components/ui/tokens';
import { NightSanctuaryModal } from '@/features/sleep/NightSanctuaryModal';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import {
  formatLastSyncedCompact,
  getRecoveryBgClass,
  getRecoveryColorClass,
} from '@/lib/format';

const RAIL_STORAGE_KEY = 'malexos:rail-collapsed:v2';
const RAIL_EVENT = 'malexos:rail-toggle';

function subscribeRailCollapsed(cb: () => void): () => void {
  window.addEventListener('storage', cb);
  window.addEventListener(RAIL_EVENT, cb);
  return () => {
    window.removeEventListener('storage', cb);
    window.removeEventListener(RAIL_EVENT, cb);
  };
}

function getRailCollapsedSnapshot(): boolean {
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function getRailCollapsedServerSnapshot(): boolean {
  return false;
}

const NAV_ITEMS = [
  { href: '/', label: 'Home', mobileLabel: 'Home', key: '1', Icon: LayoutGrid, simple: true },
  { href: '/today', label: 'Lock-In', mobileLabel: 'Lock-In', key: '2', Icon: Target, simple: true },
  { href: '/workout', label: 'Training', mobileLabel: 'Training', key: '3', Icon: Dumbbell, simple: true },
  { href: '/journal', label: 'Journal', mobileLabel: 'Journal', key: '4', Icon: BookOpen, simple: true },
  { href: '/charts', label: 'Insights', mobileLabel: 'Insights', key: '5', Icon: BarChart3, simple: false },
] as const;

const G_CHORDS: Record<string, string> = {
  h: '/',
  t: '/today',
  l: '/today',
  w: '/workout',
  j: '/journal',
  c: '/charts',
  s: '/settings',
  v: '/journal?tab=saved',
  r: '/journal?view=review',
  d: '/journal?view=decisions',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isDialogOpen(): boolean {
  return Boolean(document.querySelector('dialog[open]'));
}

function AppShellFrame({
  children,
  maxWidthClass = 'max-w-[1360px]',
}: {
  children: ReactNode;
  maxWidthClass?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { data } = useOSData();
  const { loading, syncing, queuedMutationCount, failedMutationCount } = useOSMeta();
  const { activeFocus, focusSyncError } = useOSFocus();
  const { syncWhoop, logWater, undoWater, retryFailedMutations, dismissFailedMutations } =
    useOSActions();
  const { showToast, dismissToast } = useToast();
  const { simpleMode } = useSimpleMode();
  const visibleNavItems = simpleMode ? NAV_ITEMS.filter((item) => item.simple) : NAV_ITEMS;

  const railCollapsed = useSyncExternalStore(subscribeRailCollapsed, getRailCollapsedSnapshot, getRailCollapsedServerSnapshot);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [errorOpen, setErrorOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteInitialTab, setPaletteInitialTab] = useState<CaptureTab>('note');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tick, setTick] = useState(0);

  const gPendingRef = useRef(false);
  const gTimeoutRef = useRef<number | null>(null);
  const syncTriggerRef = useRef<HTMLButtonElement>(null);
  const syncPopoverRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const lastSyncedAtRef = useRef<string | null | undefined>(data?.whoop?.lastSyncedAt);

  function toggleRail() {
    const next = !getRailCollapsedSnapshot();
    try {
      window.localStorage.setItem(RAIL_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore
    }
    window.dispatchEvent(new Event(RAIL_EVENT));
  }

  function clearGChord() {
    gPendingRef.current = false;
    if (gTimeoutRef.current != null) {
      window.clearTimeout(gTimeoutRef.current);
      gTimeoutRef.current = null;
    }
  }

  function openPalette(tab: CaptureTab) {
    setErrorOpen(false);
    setShortcutsOpen(false);
    setPaletteInitialTab(tab);
    setPaletteOpen(true);
  }

  function openShortcuts() {
    setErrorOpen(false);
    setPaletteOpen(false);
    setShortcutsOpen(true);
  }

  // Keep relative "4m ago" label fresh every minute ONLY while visible
  useEffect(() => {
    const isHidden = () =>
      document.visibilityState === 'hidden' || document.documentElement.dataset.malexBg === '1';
    let id: number | null = null;
    const stop = () => {
      if (id != null) {
        window.clearInterval(id);
        id = null;
      }
    };
    const start = () => {
      if (id != null || isHidden()) return;
      id = window.setInterval(() => {
        if (isHidden()) {
          stop();
          return;
        }
        setTick((t) => t + 1);
      }, 60_000);
    };
    const onVisibility = () => {
      if (isHidden()) {
        stop();
      } else {
        setTick((t) => t + 1);
        start();
      }
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('malex-desktop', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('malex-desktop', onVisibility);
    };
  }, []);

  useEffect(() => {
    const onDesktopEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ name?: string }>).detail;
      if (detail?.name === 'openSleepSanctuary') {
        setSleepOpen(true);
      } else if (detail?.name === 'closeSleepSanctuary') {
        setSleepOpen(false);
      }
    };
    window.addEventListener('malex-desktop', onDesktopEvent);
    return () => window.removeEventListener('malex-desktop', onDesktopEvent);
  }, []);

  useEffect(() => {
    const nextSyncedAt = data?.whoop?.lastSyncedAt;
    if (data?.whoop?.lastSyncError == null && nextSyncedAt !== lastSyncedAtRef.current) {
      setLocalError(null);
    }
    lastSyncedAtRef.current = nextSyncedAt;
  }, [data?.whoop?.lastSyncError, data?.whoop?.lastSyncedAt]);

  useEffect(() => {
    const header = headerRef.current;
    const rootStyle = typeof document !== 'undefined' ? document.documentElement?.style : undefined;
    if (!header) return;

    const applyHeaderHeight = () => {
      const height = header.getBoundingClientRect().height;
      rootStyle?.setProperty('--app-header-h', `${Math.ceil(height)}px`);
    };

    applyHeaderHeight();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        rootStyle?.removeProperty('--app-header-h');
      };
    }

    const observer = new ResizeObserver(() => applyHeaderHeight());
    observer.observe(header);
    return () => {
      observer.disconnect();
      rootStyle?.removeProperty('--app-header-h');
    };
  }, []);

  useEffect(() => {
    if (!errorOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setErrorOpen(false);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (syncPopoverRef.current?.contains(target)) return;
      if (syncTriggerRef.current?.contains(target)) return;
      setErrorOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [errorOpen]);

  useEffect(() => {
    return () => {
      if (gTimeoutRef.current != null) window.clearTimeout(gTimeoutRef.current);
    };
  }, []);

  // Global Cmd+K (Command), Cmd+/ (Search), Cmd+\ (Toggle Left Rail), Cmd+L (Lock-In Studio)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey) return;

      const lower = event.key.toLowerCase();
      if (lower === 'k') {
        event.preventDefault();
        if (paletteOpen) {
          setPaletteOpen(false);
        } else {
          setShortcutsOpen(false);
          setPaletteInitialTab('note');
          setPaletteOpen(true);
        }
        return;
      }
      if (event.key === '/') {
        if (isDialogOpen()) return;
        event.preventDefault();
        setErrorOpen(false);
        setShortcutsOpen(false);
        setPaletteInitialTab('search');
        setPaletteOpen(true);
        return;
      }
      if (event.key === '\\') {
        if (isDialogOpen()) return;
        event.preventDefault();
        toggleRail();
        return;
      }
      if (lower === 'l' && !event.shiftKey) {
        if (isDialogOpen() || isTypingTarget(event.target)) return;
        event.preventDefault();
        if (pathname !== '/today') router.push('/today');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, pathname, router]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (paletteOpen || shortcutsOpen || sleepOpen || isDialogOpen()) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.repeat) return;

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      if (gPendingRef.current) {
        const href = G_CHORDS[key];
        clearGChord();
        if (href) {
          event.preventDefault();
          if (href !== pathname) router.push(href);
        }
        return;
      }

      if (key === 'g') {
        event.preventDefault();
        gPendingRef.current = true;
        gTimeoutRef.current = window.setTimeout(() => {
          gPendingRef.current = false;
          gTimeoutRef.current = null;
        }, 800);
        return;
      }

      if (key === '/') {
        event.preventDefault();
        setErrorOpen(false);
        setPaletteInitialTab('search');
        setPaletteOpen(true);
        return;
      }

      if (event.key === '?') {
        event.preventDefault();
        setErrorOpen(false);
        setPaletteOpen(false);
        setShortcutsOpen(true);
        return;
      }

      if (key === 'w') {
        if (!data) return;
        event.preventDefault();
        const bottleSizeMl = data.hydration.bottleSizeMl || 500;
        const todayDate = data.todayDate;
        void logWater(bottleSizeMl, todayDate).then((result) => {
          if (!result.ok) dismissToast();
        });
        showToast({
          message: '+1 bottle',
          action: {
            label: 'Undo',
            onClick: () => {
              void undoWater(todayDate);
            },
          },
        });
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
  }, [
    data,
    dismissToast,
    logWater,
    paletteOpen,
    pathname,
    router,
    shortcutsOpen,
    showToast,
    sleepOpen,
    undoWater,
  ]);

  void tick;
  const whoopConnected = Boolean(data?.whoop.connected);
  const syncError = localError || data?.whoop.lastSyncError || null;
  const needsReconnect = data?.whoop.lastSyncErrorCode === 'reconnect_required';
  const lastSyncedCompact = data?.whoop.lastSyncedAt
    ? formatLastSyncedCompact(data.whoop.lastSyncedAt)
    : 'Not synced';
  const isSettings = pathname === '/settings';

  const todayMetric = data?.currentVitals.primary;
  const recoveryScore =
    todayMetric?.recovery_score != null ? Math.round(Number(todayMetric.recovery_score)) : null;
  const hrvMs =
    todayMetric?.hrv_rmssd_milli != null ? Math.round(Number(todayMetric.hrv_rmssd_milli)) : null;

  const trimmedFocusError = focusSyncError?.trim() || null;
  const osStatusLabel = trimmedFocusError
    ? trimmedFocusError
    : queuedMutationCount > 0
      ? queuedMutationCount === 1
        ? '1 change queued'
        : `${queuedMutationCount} changes queued`
      : null;

  async function handleRetryFailedMutations() {
    if (retryingFailed) return;
    setRetryingFailed(true);
    try {
      await retryFailedMutations();
    } finally {
      setRetryingFailed(false);
    }
  }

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

  const lockInActive = Boolean(activeFocus && activeFocus.pausedAt == null);

  return (
    <div className="min-h-dvh w-full bg-background text-on-surface lg:grid lg:grid-cols-[auto_minmax(0,1fr)]">
      <a
        href="#main-content"
        className={`skip-link fixed top-3 left-3 z-50 rounded-full bg-primary px-4 py-2 text-xs font-medium text-on-primary ${FOCUS_CLASS}`}
      >
        Skip to main content
      </a>

      {/* Concept 2: Collapsible Spatial Left-Rail OS (Desktop lg+) */}
      <aside
        aria-label="MalexOS Navigation Rail"
        className={`os-rail-scroll sticky top-0 hidden h-dvh shrink-0 flex-col justify-between overflow-y-auto border-r border-outline-subtle bg-surface transition-[width] duration-150 ease-out lg:flex ${
          railCollapsed ? 'w-[64px] px-2 py-4' : 'w-[216px] px-3 py-4'
        }`}
      >
        <div className="flex flex-col gap-5">
          <div
            className={`flex items-center ${railCollapsed ? 'justify-center' : 'justify-between px-1.5'}`}
          >
            {!railCollapsed ? (
              <Link
                href="/"
                className={`inline-flex min-h-9 items-center gap-2.5 rounded-lg text-on-surface transition-opacity duration-100 hover:opacity-85 ${FOCUS_CLASS}`}
              >
                <span className="inline-block h-2 w-2 rounded-full bg-on-surface" aria-hidden="true" />
                <span className="font-headline text-[17px] leading-6 tracking-tight">MalexOS</span>
              </Link>
            ) : null}
            <button
              type="button"
              onClick={toggleRail}
              aria-label={railCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
              title={railCollapsed ? 'Expand rail (⌘\\)' : 'Collapse rail (⌘\\)'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
            >
              {railCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          <nav aria-label="Primary" className="flex flex-col gap-1">
            {visibleNavItems.map(({ href, label, Icon }) => {
              const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
              const showLockInDot = href === '/today' && lockInActive;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  title={railCollapsed ? label : undefined}
                  className={`group flex min-h-10 items-center rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
                    railCollapsed ? 'justify-center' : 'justify-between gap-2.5'
                  } ${
                    active
                      ? 'border border-outline-subtle bg-surface-container-high text-on-surface'
                      : 'border border-transparent text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {!railCollapsed ? <span className="truncate">{label}</span> : null}
                  </span>
                  {!railCollapsed && showLockInDot ? (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-recovery-green"
                      aria-label="Lock-In active"
                    />
                  ) : null}
                </Link>
              );
            })}
          </nav>

          {/* Biological Pulse & Focus Readout inside Rail */}
          <div className="border-t border-outline-subtle pt-4">
            {railCollapsed ? (
              <div className="flex flex-col items-center gap-2">
                <span
                  title={
                    recoveryScore != null
                      ? `WHOOP Recovery ${recoveryScore}%${hrvMs != null ? ` · ${hrvMs} ms HRV` : ''}`
                      : 'WHOOP'
                  }
                  className={`h-2.5 w-2.5 rounded-full ${getRecoveryBgClass(recoveryScore)}`}
                />
                {whoopConnected ? (
                  <button
                    type="button"
                    onClick={() => void handleQuickSync()}
                    disabled={syncing}
                    aria-label="Sync WHOOP"
                    title={`WHOOP synced ${lastSyncedCompact}`}
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncing ? 'animate-spin text-on-surface' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 px-1.5">
                <div className="flex items-center justify-between gap-2 font-mono text-[12px] tabular-nums">
                  <span className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${getRecoveryBgClass(recoveryScore)}`}
                      aria-hidden="true"
                    />
                    <span className={getRecoveryColorClass(recoveryScore)}>
                      {recoveryScore != null ? `${recoveryScore}%` : '—'}
                    </span>
                  </span>
                  {!simpleMode ? (
                    <span className="text-on-surface-muted">
                      {hrvMs != null ? `${hrvMs} ms HRV` : whoopConnected ? 'WHOOP' : 'Unlinked'}
                    </span>
                  ) : null}
                </div>

                {!simpleMode || activeFocus ? (
                  <Link
                    href="/today"
                    className={`flex items-center gap-2 rounded-lg border border-outline-subtle bg-surface-container-lowest px-2.5 py-1.5 font-mono text-[11px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        lockInActive ? 'bg-recovery-green' : 'bg-outline'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {lockInActive
                        ? `Lock-In: ${activeFocus?.subject}`
                        : activeFocus
                          ? `Paused: ${activeFocus.subject}`
                          : 'Lock-In Ready'}
                    </span>
                  </Link>
                ) : null}

                {loading && !data ? (
                  <div className="h-8 animate-pulse rounded-lg bg-surface-container-low" />
                ) : whoopConnected ? (
                  syncError && !syncing ? (
                    <button
                      ref={syncTriggerRef}
                      type="button"
                      onClick={() => setErrorOpen((open) => !open)}
                      className={`flex min-h-8 items-center justify-between rounded-lg border border-outline bg-surface-container px-2.5 font-mono text-[11px] text-on-surface ${FOCUS_CLASS}`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <AlertCircle className="h-3 w-3" aria-hidden="true" />
                        Sync issue
                      </span>
                      <span>View</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleQuickSync()}
                      disabled={syncing}
                      className={`flex min-h-8 items-center justify-between rounded-lg px-2 font-mono text-[11px] text-on-surface-muted transition-colors hover:bg-surface-container-low hover:text-on-surface disabled:opacity-60 ${FOCUS_CLASS}`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <RefreshCw
                          className={`h-3 w-3 ${syncing ? 'animate-spin text-on-surface' : ''}`}
                          aria-hidden="true"
                        />
                        {syncing ? 'Syncing…' : lastSyncedCompact}
                      </span>
                      <span className="text-[10px] text-on-surface-muted/60">WHOOP</span>
                    </button>
                  )
                ) : (
                  <Link
                    href="/settings#whoop-sync"
                    className={`flex min-h-8 items-center gap-1.5 rounded-lg px-2 font-mono text-[11px] text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-outline" aria-hidden="true" />
                    Connect WHOOP
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Pinned Bottom Rail Controls */}
        <div className="flex flex-col gap-1.5 border-t border-outline-subtle pt-3">
          <button
            type="button"
            onClick={() => setSleepOpen(true)}
            title="Enter Sleep Mode — Night Sanctuary"
            className={`flex min-h-10 items-center rounded-lg border border-outline-subtle bg-surface-container-lowest px-2.5 text-[13px] font-medium text-on-surface-variant transition-colors duration-100 hover:border-outline hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS} ${
              railCollapsed ? 'justify-center' : 'justify-between gap-2'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Moon className="h-4 w-4 text-sleep-indigo" aria-hidden="true" />
              {!railCollapsed ? <span>Sleep Mode</span> : null}
            </span>
            {!railCollapsed ? (
              <span
                className="inline-flex h-4 w-7 items-center rounded-full border border-outline-subtle bg-surface p-0.5"
                aria-hidden="true"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-on-surface-muted" />
              </span>
            ) : null}
          </button>

          <Link
            href="/settings"
            aria-current={isSettings ? 'page' : undefined}
            title={railCollapsed ? 'Settings' : undefined}
            className={`flex min-h-10 items-center rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
              railCollapsed ? 'justify-center' : 'gap-2.5'
            } ${
              isSettings
                ? 'border border-outline-subtle bg-surface-container-high text-on-surface'
                : 'border border-transparent text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface'
            }`}
          >
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!railCollapsed ? <span>Settings</span> : null}
          </Link>

          {!railCollapsed && !simpleMode ? (
            <div className="mt-1 flex items-center justify-between px-2 pt-1 font-mono text-[10px] text-on-surface-muted/70">
              <button
                type="button"
                onClick={() => openPalette('note')}
                className="hover:text-on-surface"
              >
                ⌘K Command
              </button>
              <button type="button" onClick={openShortcuts} className="hover:text-on-surface">
                ? Keys
              </button>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          ref={headerRef}
          className="sticky top-0 z-30 w-full border-b border-outline-subtle bg-background/92 backdrop-blur-md lg:border-b-0 lg:bg-transparent lg:backdrop-blur-none"
        >
          {/* Mobile Failed Sync Recovery Strip */}
          {failedMutationCount > 0 ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 border-b border-outline-subtle bg-surface px-4 py-2 font-mono text-[11px] text-on-surface lg:hidden"
            >
              <span className="truncate">
                {failedMutationCount === 1
                  ? '1 change failed to sync'
                  : `${failedMutationCount} changes failed to sync`}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={retryingFailed}
                  onClick={() => void handleRetryFailedMutations()}
                  className={`rounded-full bg-primary px-2.5 py-1 text-[11px] font-medium text-on-primary disabled:opacity-50 ${FOCUS_CLASS}`}
                >
                  {retryingFailed ? 'Retrying…' : 'Retry'}
                </button>
                <button
                  type="button"
                  onClick={() => dismissFailedMutations()}
                  className={`rounded-full border border-outline-subtle px-2.5 py-1 text-[11px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  Dismiss
                </button>
              </span>
            </div>
          ) : null}

          {/* Mobile Bar */}
          <div className="flex items-center justify-between gap-2 px-4 py-3 lg:hidden">
            <Link
              href="/"
              className={`inline-flex min-h-10 items-center gap-2 rounded-full text-on-surface ${FOCUS_CLASS}`}
            >
              <span className="inline-block h-2 w-2 rounded-full bg-on-surface" aria-hidden="true" />
              <span className="font-headline text-[17px] tracking-tight">MalexOS</span>
            </Link>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openPalette('note')}
                aria-label="Quick capture"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setSleepOpen(true)}
                aria-label="Sleep Mode"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-outline-subtle bg-surface text-sleep-indigo ${FOCUS_CLASS}`}
              >
                <Moon className="h-4 w-4" aria-hidden="true" />
              </button>
              <Link
                href="/settings"
                aria-label="Settings"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-outline-subtle bg-surface text-on-surface-muted ${FOCUS_CLASS}`}
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          {/* Desktop Quiet Utility Row */}
          <div className={`mx-auto hidden w-full items-center justify-between gap-3 px-8 pt-4 pb-1 lg:flex ${maxWidthClass}`}>
            <div className="flex items-center gap-2">
              {failedMutationCount > 0 ? (
                <div
                  role="alert"
                  className="inline-flex min-h-8 items-center gap-2 rounded-full border border-outline bg-surface py-1 pr-1.5 pl-3 font-mono text-[11px] text-on-surface tabular-nums"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-recovery-amber" aria-hidden="true" />
                  <span>
                    {failedMutationCount === 1
                      ? '1 change failed to sync'
                      : `${failedMutationCount} changes failed to sync`}
                  </span>
                  <button
                    type="button"
                    disabled={retryingFailed}
                    onClick={() => void handleRetryFailedMutations()}
                    className={`rounded-full bg-primary px-2.5 py-0.5 font-body text-[11px] font-medium text-on-primary hover:opacity-90 disabled:opacity-50 ${FOCUS_CLASS}`}
                  >
                    {retryingFailed ? 'Retrying…' : 'Retry'}
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissFailedMutations()}
                    className={`rounded-full px-2 py-0.5 font-body text-[11px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
              {osStatusLabel ? (
                <p
                  role="status"
                  className="inline-flex min-h-8 items-center rounded-full border border-outline-subtle bg-surface px-3 font-mono text-[11px] text-on-surface-muted tabular-nums"
                >
                  {osStatusLabel}
                </p>
              ) : null}
            </div>

            <div className="relative flex items-center gap-2">
              <button
                type="button"
                onClick={() => openPalette('note')}
                aria-label="Quick capture"
                aria-expanded={paletteOpen}
                className={`inline-flex min-h-9 items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 text-[12px] text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Capture</span>
                <kbd className={KEYCAP_CLASS}>⌘K</kbd>
              </button>

              {whoopConnected && !simpleMode ? (
                <button
                  type="button"
                  onClick={() => void handleQuickSync()}
                  disabled={syncing}
                  className={`inline-flex min-h-9 items-center gap-2 rounded-full border border-outline-subtle bg-surface px-3 font-mono text-[11px] text-on-surface-muted tabular-nums transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-60 ${FOCUS_CLASS}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      syncError ? 'bg-recovery-red' : 'bg-recovery-green'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{syncing ? 'Syncing…' : `WHOOP ${lastSyncedCompact}`}</span>
                </button>
              ) : null}

              {errorOpen && syncError ? (
                <div
                  ref={syncPopoverRef}
                  role="alert"
                  className="absolute top-11 right-0 z-40 w-72 rounded-2xl border border-outline-subtle bg-surface p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-body text-[13px] leading-5 text-on-surface">{syncError}</p>
                    <button
                      type="button"
                      onClick={() => setErrorOpen(false)}
                      aria-label="Close sync message"
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    {needsReconnect ? (
                      <a
                        href="/api/whoop/connect"
                        className={`inline-flex min-h-9 flex-1 items-center justify-center rounded-full bg-primary px-3 text-[12px] font-medium text-on-primary hover:opacity-90 ${FOCUS_CLASS}`}
                      >
                        Reconnect WHOOP
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleQuickSync()}
                        disabled={syncing}
                        className={`inline-flex min-h-9 flex-1 items-center justify-center rounded-full bg-primary px-3 text-[12px] font-medium text-on-primary hover:opacity-90 disabled:opacity-50 ${FOCUS_CLASS}`}
                      >
                        {syncing ? 'Retrying…' : 'Retry sync'}
                      </button>
                    )}
                    <Link
                      href="/settings#whoop-sync"
                      onClick={() => setErrorOpen(false)}
                      className={`inline-flex min-h-9 items-center justify-center rounded-full border border-outline px-3 text-[12px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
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
          className={`mx-auto flex w-full min-w-0 flex-1 flex-col px-4 pt-3 pb-28 outline-none sm:px-8 sm:pt-3 sm:pb-14 ${maxWidthClass}`}
        >
          {children}
        </main>

        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-outline-subtle bg-background/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden"
        >
          <div className={`mx-auto grid max-w-md gap-1 ${simpleMode ? 'grid-cols-4' : 'grid-cols-5'}`}>
            {visibleNavItems.map(({ href, mobileLabel, Icon }) => {
              const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-full px-1 py-1 text-[11px] font-medium ${FOCUS_CLASS} ${
                    active ? 'bg-primary text-on-primary' : 'text-on-surface-muted'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  <span>{mobileLabel}</span>
                </Link>
              );
            })}
          </div>
        </nav>

        <QuickCapturePalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          initialTab={paletteInitialTab}
        />
        <ShortcutCheatSheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        {sleepOpen ? <NightSanctuaryModal open={sleepOpen} onClose={() => setSleepOpen(false)} /> : null}
      </div>
    </div>
  );
}

export function AppShell({
  children,
  maxWidthClass = 'max-w-[1360px]',
}: {
  children: ReactNode;
  maxWidthClass?: string;
}) {
  return (
    <ToastProvider>
      <AppShellFrame maxWidthClass={maxWidthClass}>{children}</AppShellFrame>
    </ToastProvider>
  );
}
