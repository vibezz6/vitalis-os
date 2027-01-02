'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { tinykeys } from 'tinykeys';
import {
  Activity,
  Camera,
  CheckSquare,
  LayoutGrid,
  Moon,
  Plus,
  Settings,
  Target,
  X,
} from 'lucide-react';
import { AmbientTabController } from '@/components/AmbientTabController';
import { LeftRailNav } from '@/components/LeftRailNav';
import { useOSActions, useOSData, useOSFocus, useOSMeta } from '@/components/OSProvider';
import { QuickCapturePalette, type CaptureTab } from '@/components/QuickCapturePalette';
import { ShortcutCheatSheet } from '@/components/ShortcutCheatSheet';
import { ToastProvider, useToast } from '@/components/ui/ToastProvider';
import { FOCUS_CLASS, KEYCAP_CLASS } from '@/components/ui/tokens';
import { NightSanctuaryModal } from '@/features/sleep/NightSanctuaryModal';
import { formatLastSyncedCompact } from '@/lib/format';
import { useSimpleMode } from '@/lib/ui/simple-mode';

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

const SHORTCUT_ROUTES = [
  { href: '/', key: '1' },
  { href: '/today', key: '2' },
  { href: '/tasks', key: '3' },
  { href: '/activity', key: '4' },
  { href: '/snaps', key: '5' },
  { href: '/journal', key: '6' },
  { href: '/workout', key: '7' },
] as const;

const MOBILE_NAV_ITEMS = [
  { href: '/', mobileLabel: 'Home', Icon: LayoutGrid, simple: true },
  { href: '/tasks', mobileLabel: 'Tasks', Icon: CheckSquare, simple: true },
  { href: '/today', mobileLabel: 'Lock-In', Icon: Target, simple: true },
  { href: '/snaps', mobileLabel: 'Snaps', Icon: Camera, simple: true },
  { href: '/activity', mobileLabel: 'Activity', Icon: Activity, simple: false },
] as const;

const G_CHORDS: Record<string, string> = {
  h: '/',
  t: '/today',
  l: '/today',
  k: '/tasks',
  a: '/activity',
  n: '/snaps',
  g: '/goals',
  v: '/vault',
  w: '/workout',
  j: '/journal',
  c: '/charts',
  s: '/settings',
  r: '/journal?view=review',
  d: '/journal?view=decisions',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.closest('.cm-editor'));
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
  const { syncWhoop, logWater, undoWater, retryFailedMutations, dismissFailedMutations, refresh } =
    useOSActions();
  const { showToast, dismissToast } = useToast();
  const { simpleMode } = useSimpleMode();
  const visibleMobileNav = simpleMode
    ? MOBILE_NAV_ITEMS.filter((item) => item.simple)
    : MOBILE_NAV_ITEMS;

  const railCollapsed = useSyncExternalStore(
    subscribeRailCollapsed,
    getRailCollapsedSnapshot,
    getRailCollapsedServerSnapshot,
  );
  const [sleepOpen, setSleepOpen] = useState(false);
  const [errorOpen, setErrorOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteInitialTab, setPaletteInitialTab] = useState<CaptureTab>('note');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tick, setTick] = useState(0);

  const stateRef = useRef({
    paletteOpen: false,
    shortcutsOpen: false,
    sleepOpen: false,
    pathname: "/",
    data,
  });
  useEffect(() => {
    stateRef.current = { paletteOpen, shortcutsOpen, sleepOpen, pathname, data };
  }, [data, paletteOpen, pathname, shortcutsOpen, sleepOpen]);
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

  function handleQuickWater() {
    if (!data) return;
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
    const win = window as Window & { __malexosNavigate?: (path: string) => boolean };
    win.__malexosNavigate = (rawPath: string) => {
      const target = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      if (target !== stateRef.current.pathname) {
        router.push(target);
      }
      return true;
    };

    let lastWakeRefreshAt = 0;
    const onDesktopEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ name?: string; payload?: { path?: string } }>).detail;
      if (detail?.name === 'openSleepSanctuary') {
        setSleepOpen(true);
      } else if (detail?.name === 'closeSleepSanctuary') {
        setSleepOpen(false);
      } else if (detail?.name === 'navigate' && typeof detail.payload?.path === 'string') {
        win.__malexosNavigate?.(detail.payload.path);
      } else if (detail?.name === 'wake') {
        const now = Date.now();
        if (now - lastWakeRefreshAt >= 5000) {
          lastWakeRefreshAt = now;
          void refresh(true);
        }
      }
    };
    window.addEventListener('malex-desktop', onDesktopEvent);
    return () => {
      window.removeEventListener('malex-desktop', onDesktopEvent);
      if (win.__malexosNavigate) delete win.__malexosNavigate;
    };
  }, [refresh, router]);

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

  // Unified global hotkeys & G-navigation chords powered by tinykeys
  useEffect(() => {
    const canFireUnmodified = (event: KeyboardEvent) => {
      const s = stateRef.current;
      if (s.paletteOpen || s.shortcutsOpen || s.sleepOpen || isDialogOpen()) return false;
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return false;
      return !isTypingTarget(event.target);
    };

    const go = (href: string) => (event: KeyboardEvent) => {
      if (!canFireUnmodified(event)) return;
      event.preventDefault();
      if (href !== stateRef.current.pathname) router.push(href);
    };

    const bindings: Record<string, (event: KeyboardEvent) => void> = {
      "$mod+KeyK": (event) => {
        if (event.repeat || event.altKey) return;
        event.preventDefault();
        if (stateRef.current.paletteOpen) {
          setPaletteOpen(false);
        } else {
          setShortcutsOpen(false);
          setPaletteInitialTab("search");
          setPaletteOpen(true);
        }
      },
      "$mod+Slash": (event) => {
        if (event.repeat || event.altKey || isDialogOpen()) return;
        event.preventDefault();
        setErrorOpen(false);
        setShortcutsOpen(false);
        setPaletteInitialTab("search");
        setPaletteOpen(true);
      },
      "$mod+Backslash": (event) => {
        if (event.repeat || event.altKey || isDialogOpen()) return;
        event.preventDefault();
        toggleRail();
      },
      "$mod+KeyL": (event) => {
        if (event.repeat || event.altKey || event.shiftKey || isDialogOpen() || isTypingTarget(event.target)) return;
        event.preventDefault();
        if (stateRef.current.pathname !== "/today") router.push("/today");
      },
      Slash: (event) => {
        if (!canFireUnmodified(event)) return;
        event.preventDefault();
        setErrorOpen(false);
        setPaletteInitialTab("search");
        setPaletteOpen(true);
      },
      "Shift+Slash": (event) => {
        if (!canFireUnmodified(event)) return;
        event.preventDefault();
        setErrorOpen(false);
        setPaletteOpen(false);
        setShortcutsOpen(true);
      },
      KeyW: (event) => {
        if (!canFireUnmodified(event)) return;
        const current = stateRef.current.data;
        if (!current) return;
        event.preventDefault();
        const bottleSizeMl = current.hydration.bottleSizeMl || 500;
        const todayDate = current.todayDate;
        void logWater(bottleSizeMl, todayDate).then((result) => {
          if (!result.ok) dismissToast();
        });
        showToast({
          message: "+1 bottle",
          action: {
            label: "Undo",
            onClick: () => {
              void undoWater(todayDate);
            },
          },
        });
      },
    };

    for (const [chordKey, href] of Object.entries(G_CHORDS)) {
      bindings[`g ${chordKey}`] = go(href);
    }
    for (const item of SHORTCUT_ROUTES) {
      bindings[item.key] = go(item.href);
    }

    return tinykeys(window, bindings);
  }, [dismissToast, logWater, router, showToast, undoWater]);

  void tick;
  const whoopConnected = Boolean(data?.whoop.connected);
  const syncError = localError || data?.whoop.lastSyncError || null;
  const needsReconnect = data?.whoop.lastSyncErrorCode === 'reconnect_required';
  const lastSyncedCompact = data?.whoop.lastSyncedAt
    ? formatLastSyncedCompact(data.whoop.lastSyncedAt)
    : 'Not synced';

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

  return (
    <div className="min-h-dvh w-full bg-background text-on-surface lg:grid lg:grid-cols-[auto_minmax(0,1fr)]">
      <a
        href="#main-content"
        className={`skip-link fixed top-3 left-3 z-50 rounded-full bg-primary px-4 py-2 text-xs font-medium text-on-primary ${FOCUS_CLASS}`}
      >
        Skip to main content
      </a>

      {/* MalexOS v3.0 Expandable Left Command Rail */}
      <Suspense fallback={<div className="hidden w-[256px] shrink-0 border-r border-outline-subtle bg-surface lg:block" />}>
        <LeftRailNav
          data={data}
          activeFocus={activeFocus}
          railCollapsed={railCollapsed}
          simpleMode={simpleMode}
          loading={loading}
          syncing={syncing}
          syncError={syncError}
          onToggleRail={toggleRail}
          onOpenPalette={openPalette}
          onOpenShortcuts={openShortcuts}
          onOpenSleep={() => setSleepOpen(true)}
          onQuickSync={() => void handleQuickSync()}
          onToggleSyncError={() => setErrorOpen((open) => !open)}
          onQuickWater={handleQuickWater}
          syncTriggerRef={syncTriggerRef}
        />
      </Suspense>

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
            {visibleMobileNav.map(({ href, mobileLabel, Icon }) => {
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
