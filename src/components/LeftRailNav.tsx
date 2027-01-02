'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, useSyncExternalStore, type ComponentType } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  BookOpen,
  Camera,
  CheckSquare,
  ChevronDown,
  Compass,
  Droplets,
  Dumbbell,
  FileCheck2,
  FlaskConical,
  HelpCircle,
  Inbox,
  LayoutGrid,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Sparkles,
  Target,
} from 'lucide-react';
import { useLiveNowMs } from '@/components/AmbientTabController';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { isMalexDesktopApp, postDesktopBridgeMessage } from '@/lib/desktop/bridge';
import { elapsedFocusMs, formatElapsedClock } from '@/lib/focus/clock';
import {
  formatLastSyncedCompact,
  formatMinutes,
  getRecoveryBgClass,
  getRecoveryColorClass,
} from '@/lib/format';
import { toNum } from '@/lib/math';
import { computeAutopilotBriefing } from '@/lib/v3/autopilot';
import type { ActiveFocusSession, OSPayload } from '@/types/os';

const GROUPS_STORAGE_KEY = 'malexos:rail-groups:v3';
const GROUPS_EVENT = 'malexos:rail-groups-change';

export type RailGroupId = 'focus' | 'memory' | 'body' | 'system';

const DEFAULT_OPEN_GROUPS: Record<RailGroupId, boolean> = {
  focus: true,
  memory: true,
  body: true,
  system: false,
};

function subscribeGroups(cb: () => void): () => void {
  window.addEventListener('storage', cb);
  window.addEventListener(GROUPS_EVENT, cb);
  return () => {
    window.removeEventListener('storage', cb);
    window.removeEventListener(GROUPS_EVENT, cb);
  };
}

function readGroupsRaw(): string {
  try {
    return window.localStorage.getItem(GROUPS_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function parseGroups(raw: string): Record<RailGroupId, boolean> {
  if (!raw) return DEFAULT_OPEN_GROUPS;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<RailGroupId, boolean>>;
    return {
      focus: typeof parsed.focus === 'boolean' ? parsed.focus : DEFAULT_OPEN_GROUPS.focus,
      memory: typeof parsed.memory === 'boolean' ? parsed.memory : DEFAULT_OPEN_GROUPS.memory,
      body: typeof parsed.body === 'boolean' ? parsed.body : DEFAULT_OPEN_GROUPS.body,
      system: typeof parsed.system === 'boolean' ? parsed.system : DEFAULT_OPEN_GROUPS.system,
    };
  } catch {
    return DEFAULT_OPEN_GROUPS;
  }
}

function writeGroupOpen(id: RailGroupId, open: boolean) {
  const current = parseGroups(readGroupsRaw());
  if (current[id] === open) return;
  const next = { ...current, [id]: open };
  try {
    window.localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new Event(GROUPS_EVENT));
}

interface RailItem {
  id: string;
  href: string;
  label: string;
  Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  badge?: string | null;
  badgeTone?: 'green' | 'amber' | 'indigo' | 'cyan' | 'muted';
  dotClass?: string | null;
  simple?: boolean;
  match?: (pathname: string, view: string | null) => boolean;
}

const BADGE_TONE_CLASS: Record<NonNullable<RailItem['badgeTone']>, string> = {
  green: 'text-recovery-green',
  amber: 'text-recovery-amber',
  indigo: 'text-sleep-indigo',
  cyan: 'text-water-cyan',
  muted: 'text-on-surface-muted',
};

export interface LeftRailNavProps {
  data: OSPayload | null;
  activeFocus: ActiveFocusSession | null;
  railCollapsed: boolean;
  simpleMode: boolean;
  loading: boolean;
  syncing: boolean;
  syncError: string | null;
  onToggleRail: () => void;
  onOpenPalette: (tab: 'note' | 'search') => void;
  onOpenShortcuts: () => void;
  onOpenSleep: () => void;
  onQuickSync: () => void;
  onToggleSyncError: () => void;
  onQuickWater: () => void;
  syncTriggerRef: React.RefObject<HTMLButtonElement | null>;
}

export function LeftRailNav({
  data,
  activeFocus,
  railCollapsed,
  simpleMode,
  loading,
  syncing,
  syncError,
  onToggleRail,
  onOpenPalette,
  onOpenShortcuts,
  onOpenSleep,
  onQuickSync,
  onToggleSyncError,
  onQuickWater,
  syncTriggerRef,
}: LeftRailNavProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const viewParam = searchParams.get('view');

  const rawGroups = useSyncExternalStore(subscribeGroups, readGroupsRaw, () => '');
  const openGroups = useMemo(() => parseGroups(rawGroups), [rawGroups]);
  const [waterPulsing, setWaterPulsing] = useState(false);

  const lockInActive = Boolean(activeFocus && activeFocus.pausedAt == null);
  const nowMs = useLiveNowMs(lockInActive);
  const liveClock = activeFocus ? formatElapsedClock(elapsedFocusMs(activeFocus, nowMs)) : null;

  const briefing = useMemo(() => (data ? computeAutopilotBriefing(data) : null), [data]);

  const whoopConnected = Boolean(data?.whoop.connected);
  const lastSyncedCompact = data?.whoop.lastSyncedAt
    ? formatLastSyncedCompact(data.whoop.lastSyncedAt)
    : 'Not synced';
  const todayMetric = data?.currentVitals.primary;
  const recoveryScore = toNum(todayMetric?.recovery_score);
  const sleepMin = toNum(todayMetric?.sleep_duration_min);
  const hrvMs = toNum(todayMetric?.hrv_rmssd_milli);

  const desktopConnected = Boolean(data?.desktopStatus?.connected);
  const trackingPaused = Boolean(data?.desktopStatus?.trackingPaused);
  const todayMac = data?.desktopActivity?.days.find((d) => d.dayDate === data.todayDate) ?? null;
  const deepSharePct =
    todayMac && todayMac.activeMin > 0
      ? Math.round((todayMac.deepWorkMin / todayMac.activeMin) * 100)
      : null;

  const openVaultCount = useMemo(
    () => (data?.vaultItems ?? []).filter((item) => item.status !== 'done').length,
    [data?.vaultItems],
  );
  const activeExperimentsCount = useMemo(
    () => (data?.experiments ?? []).filter((exp) => exp.status === 'active').length,
    [data?.experiments],
  );

  const focusItems: RailItem[] = [
    {
      id: 'lockin',
      href: '/today',
      label: 'Lock-In Studio',
      Icon: Target,
      badge: liveClock ?? (briefing && briefing.todayVerifiedMin > 0 ? formatMinutes(briefing.todayVerifiedMin) : null),
      badgeTone: lockInActive ? 'green' : activeFocus ? 'amber' : 'muted',
      dotClass: lockInActive ? 'bg-recovery-green' : activeFocus ? 'bg-recovery-amber' : null,
      simple: true,
    },
    {
      id: 'tasks',
      href: '/tasks',
      label: 'Tasks & MITs',
      Icon: CheckSquare,
      badge: briefing
        ? briefing.plannedMitCount > 0
          ? `${briefing.completedMitCount}/${Math.min(3, briefing.plannedMitCount)} MIT`
          : briefing.openTaskCount > 0
            ? `${briefing.openTaskCount}`
            : null
        : null,
      badgeTone:
        briefing && briefing.overdueTaskCount > 0
          ? 'amber'
          : briefing && briefing.plannedMitCount > 0 && briefing.completedMitCount >= briefing.plannedMitCount
            ? 'green'
            : 'muted',
      simple: true,
    },
    {
      id: 'activity',
      href: '/activity',
      label: 'Live Activity',
      Icon: Activity,
      badge: deepSharePct != null ? `${deepSharePct}% deep` : desktopConnected ? (trackingPaused ? 'Paused' : 'Live') : null,
      badgeTone: !desktopConnected ? 'muted' : trackingPaused ? 'amber' : 'green',
      dotClass: desktopConnected ? (trackingPaused ? 'bg-recovery-amber' : 'bg-recovery-green') : null,
      simple: false,
    },
    {
      id: 'goals',
      href: '/goals',
      label: 'Goals & Habits',
      Icon: Compass,
      badge: briefing && briefing.dueHabitsRemaining > 0 ? `${briefing.dueHabitsRemaining} due` : null,
      badgeTone: briefing && briefing.dueHabitsRemaining > 0 ? 'amber' : 'muted',
      simple: false,
    },
  ];

  const memoryItems: RailItem[] = [
    {
      id: 'snaps',
      href: '/snaps',
      label: 'Day Feed & Snaps',
      Icon: Camera,
      badge: null,
      badgeTone: 'muted',
      simple: true,
    },
    {
      id: 'journal',
      href: '/journal',
      label: 'Daily Journal',
      Icon: BookOpen,
      simple: true,
      match: (p, v) => p === '/journal' && v !== 'review' && v !== 'decisions',
    },
    {
      id: 'vault',
      href: '/vault',
      label: 'Scratchpad & Links',
      Icon: Inbox,
      badge: openVaultCount > 0 ? `${openVaultCount}` : null,
      badgeTone: 'muted',
      simple: false,
    },
  ];

  const bodyItems: RailItem[] = [
    {
      id: 'workout',
      href: '/workout',
      label: 'Training & Lifts',
      Icon: Dumbbell,
      simple: true,
    },
    {
      id: 'charts',
      href: '/charts',
      label: 'Vitals & Trends',
      Icon: BarChart3,
      badge: sleepMin != null ? formatMinutes(sleepMin) : null,
      badgeTone: 'indigo',
      simple: false,
      match: (p, v) => p === '/charts' && v !== 'deep' && v !== 'lab',
    },
    {
      id: 'deep-lab',
      href: '/charts?view=deep',
      label: 'Deep Dive & Lab',
      Icon: FlaskConical,
      badge: activeExperimentsCount > 0 ? `${activeExperimentsCount} lab` : null,
      badgeTone: 'muted',
      simple: false,
      match: (p, v) => p === '/charts' && (v === 'deep' || v === 'lab'),
    },
  ];

  const systemItems: RailItem[] = [
    {
      id: 'reviews',
      href: '/journal?view=review',
      label: 'Weekly Review',
      Icon: FileCheck2,
      simple: false,
      match: (p, v) => p === '/journal' && v === 'review',
    },
    {
      id: 'decisions',
      href: '/journal?view=decisions',
      label: 'Decisions Log',
      Icon: Scale,
      simple: false,
      match: (p, v) => p === '/journal' && v === 'decisions',
    },
    {
      id: 'guides',
      href: '/guides',
      label: 'Guides & Keys',
      Icon: HelpCircle,
      simple: false,
    },
    {
      id: 'settings',
      href: '/settings',
      label: 'Settings',
      Icon: Settings,
      simple: true,
    },
  ];

  const groups: Array<{
    id: RailGroupId;
    label: string;
    summaryBadge?: string | null;
    summaryBadgeClass?: string;
    items: RailItem[];
    includeSleepAction?: boolean;
  }> = [
    {
      id: 'focus',
      label: 'Focus & Work',
      summaryBadge: lockInActive
        ? 'LIVE'
        : briefing && briefing.todayVerifiedMin > 0
          ? formatMinutes(briefing.todayVerifiedMin)
          : briefing && briefing.openTaskCount > 0
            ? `${briefing.openTaskCount} open`
            : null,
      summaryBadgeClass: lockInActive ? 'text-recovery-green' : 'text-on-surface-muted',
      items: simpleMode ? focusItems.filter((i) => i.simple) : focusItems,
    },
    {
      id: 'memory',
      label: 'Memory & Capture',
      summaryBadge: openVaultCount > 0 && !simpleMode ? `${openVaultCount}` : null,
      summaryBadgeClass: 'text-on-surface-muted',
      items: simpleMode ? memoryItems.filter((i) => i.simple) : memoryItems,
    },
    {
      id: 'body',
      label: 'Body & Recovery',
      summaryBadge: recoveryScore != null ? `${Math.round(recoveryScore)}%` : null,
      summaryBadgeClass: getRecoveryColorClass(recoveryScore),
      items: simpleMode ? bodyItems.filter((i) => i.simple) : bodyItems,
      includeSleepAction: true,
    },
    {
      id: 'system',
      label: 'System',
      items: simpleMode ? systemItems.filter((i) => i.simple) : systemItems,
    },
  ];

  function isItemActive(item: RailItem): boolean {
    if (item.match) return item.match(pathname, viewParam);
    return item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  function handleQuickSnap() {
    if (isMalexDesktopApp()) {
      postDesktopBridgeMessage('openSnap', {});
    } else {
      router.push('/snaps');
    }
  }

  function handleWaterTap() {
    setWaterPulsing(true);
    onQuickWater();
    window.setTimeout(() => setWaterPulsing(false), 320);
  }

  const todayBottles = briefing?.todayBottles ?? 0;
  const goalBottles = briefing?.goalBottles ?? 7;
  const waterPct = Math.min(100, Math.round((todayBottles / Math.max(1, goalBottles)) * 100));

  return (
    <aside
      aria-label="MalexOS Navigation Rail"
      className={`os-rail-scroll sticky top-0 hidden h-dvh shrink-0 flex-col justify-between overflow-y-auto border-r border-outline-subtle bg-surface transition-[width] duration-150 ease-out lg:flex ${
        railCollapsed ? 'w-[64px] px-2 py-3.5' : 'w-[256px] px-3 py-3.5'
      }`}
    >
      <div className="flex flex-col gap-3">
        {/* Brand + Collapse */}
        <div
          className={`flex items-center ${railCollapsed ? 'justify-center' : 'justify-between px-1.5'}`}
        >
          {!railCollapsed ? (
            <Link
              href="/"
              className={`inline-flex min-h-9 items-center gap-2 rounded-lg text-on-surface transition-opacity duration-100 hover:opacity-85 ${FOCUS_CLASS}`}
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  lockInActive ? 'bg-recovery-green' : getRecoveryBgClass(recoveryScore)
                }`}
                aria-hidden="true"
              />
              <span className="font-headline text-[17px] leading-6 tracking-tight">MalexOS</span>
              <span className="rounded-full border border-outline-subtle bg-surface-container-low px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase tracking-[0.06em] text-on-surface-muted">
                v3
              </span>
            </Link>
          ) : null}
          <button
            type="button"
            onClick={onToggleRail}
            aria-label={railCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
            title={railCollapsed ? 'Expand rail (⌘\\)' : 'Collapse rail (⌘\\)'}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
          >
            {railCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Instant Command Search Trigger */}
        {!railCollapsed ? (
          <button
            type="button"
            onClick={() => onOpenPalette('search')}
            className={`flex min-h-9 items-center justify-between gap-2 rounded-xl border border-outline-subtle bg-surface-container-lowest px-3 text-[12px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <span className="inline-flex items-center gap-2">
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Jump or capture…</span>
            </span>
            <kbd className="rounded border border-outline-subtle bg-surface px-1.5 py-0.5 font-mono text-[10px]">
              ⌘K
            </kbd>
          </button>
        ) : null}

        {/* Primary Pinned Home / Command Center */}
        <nav aria-label="Primary" className="flex flex-col gap-2">
          <Link
            href="/"
            aria-current={pathname === '/' ? 'page' : undefined}
            title={railCollapsed ? 'Command Center' : undefined}
            className={`group flex min-h-10 items-center rounded-xl px-2.5 text-[13px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
              railCollapsed ? 'justify-center' : 'justify-between gap-2'
            } ${
              pathname === '/'
                ? 'border border-outline-subtle bg-surface-container-high text-on-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                : 'border border-transparent text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <LayoutGrid className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!railCollapsed ? <span className="truncate">Command Center</span> : null}
            </span>
            {!railCollapsed && briefing ? (
              <span
                className={`shrink-0 rounded-full border border-outline-subtle bg-surface px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                  briefing.executionScore.overall >= 70
                    ? 'text-recovery-green'
                    : 'text-on-surface-muted'
                }`}
                title={`Daily Execution Score: ${briefing.executionScore.overall}/100`}
              >
                {briefing.executionScore.overall}
              </span>
            ) : null}
          </Link>

          {/* Collapsed Mode: Clean Icon Strip */}
          {railCollapsed ? (
            <div className="flex flex-col items-center gap-1 border-t border-outline-subtle pt-2">
              {[...focusItems, ...memoryItems, ...bodyItems]
                .filter((i) => !simpleMode || i.simple)
                .map((item) => {
                  const active = isItemActive(item);
                  const Icon = item.Icon;
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      title={item.badge ? `${item.label} (${item.badge})` : item.label}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors duration-100 ${FOCUS_CLASS} ${
                        active
                          ? 'border border-outline-subtle bg-surface-container-high text-on-surface'
                          : 'border border-transparent text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {item.dotClass ? (
                        <span
                          aria-hidden="true"
                          className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${item.dotClass}`}
                        />
                      ) : null}
                    </Link>
                  );
                })}
            </div>
          ) : (
            /* Expanded Mode: Native <details> Expandable Tabs with Live Info */
            <div className="flex flex-col gap-1.5 border-t border-outline-subtle/70 pt-2.5">
              {groups.map((group) => (
                <details
                  key={group.id}
                  open={openGroups[group.id]}
                  onToggle={(e) => {
                    writeGroupOpen(group.id, e.currentTarget.open);
                  }}
                  className="v3-rail-group rounded-xl"
                >
                  <summary
                    className={`flex min-h-8 select-none items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] font-medium uppercase tracking-[0.06em] text-on-surface-muted transition-colors hover:bg-surface-container-low/70 hover:text-on-surface ${FOCUS_CLASS}`}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <ChevronDown
                        className="v3-rail-chevron h-3.5 w-3.5 shrink-0 opacity-70"
                        aria-hidden="true"
                      />
                      <span className="truncate">{group.label}</span>
                    </span>
                    {group.summaryBadge ? (
                      <span
                        className={`shrink-0 font-mono text-[10px] font-normal normal-case tracking-normal tabular-nums ${
                          group.summaryBadgeClass ?? 'text-on-surface-muted'
                        }`}
                      >
                        {group.summaryBadge}
                      </span>
                    ) : null}
                  </summary>

                  <div className="mt-0.5 flex flex-col gap-0.5 pb-1 pl-1">
                    {group.items.map((item) => {
                      const active = isItemActive(item);
                      const Icon = item.Icon;
                      return (
                        <Link
                          key={item.id}
                          href={item.href}
                          aria-current={active ? 'page' : undefined}
                          className={`group flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-100 ${FOCUS_CLASS} ${
                            active
                              ? 'border border-outline-subtle bg-surface-container-high text-on-surface'
                              : 'border border-transparent text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.badge || item.dotClass ? (
                            <span className="inline-flex shrink-0 items-center gap-1.5">
                              {item.dotClass ? (
                                <span
                                  aria-hidden="true"
                                  className={`h-1.5 w-1.5 rounded-full ${item.dotClass}`}
                                />
                              ) : null}
                              {item.badge ? (
                                <span
                                  className={`font-mono text-[10px] tabular-nums ${
                                    BADGE_TONE_CLASS[item.badgeTone ?? 'muted']
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </Link>
                      );
                    })}

                    {group.includeSleepAction ? (
                      <button
                        type="button"
                        onClick={onOpenSleep}
                        className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 text-left text-[13px] font-medium text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Moon className="h-3.5 w-3.5 shrink-0 text-sleep-indigo" aria-hidden="true" />
                          <span className="truncate">Sleep Sanctuary</span>
                        </span>
                        {briefing?.targetBedtimeClock ? (
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-sleep-indigo">
                            {briefing.targetBedtimeClock}
                          </span>
                        ) : null}
                      </button>
                    ) : null}
                  </div>
                </details>
              ))}
            </div>
          )}
        </nav>
      </div>

      {/* Live Micro-Dock at Bottom of Rail */}
      <div className="mt-3 flex flex-col gap-2 border-t border-outline-subtle pt-3">
        {railCollapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleWaterTap}
              aria-label="Log 1 bottle of water"
              title={`Water ${todayBottles}/${goalBottles} (+1 bottle)`}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-water-cyan transition-colors hover:bg-surface-container-low ${FOCUS_CLASS}`}
            >
              <Droplets className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenSleep}
              aria-label="Sleep Sanctuary"
              title="Enter Sleep Sanctuary"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-sleep-indigo transition-colors hover:bg-surface-container-low ${FOCUS_CLASS}`}
            >
              <Moon className="h-4 w-4" aria-hidden="true" />
            </button>
            <Link
              href="/settings"
              aria-label="Settings"
              title="Settings"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-on-surface-muted transition-colors hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <>
            {/* 1-Tap Hydration Strip */}
            {data ? (
              <div className="flex flex-col gap-1.5 rounded-xl border border-outline-subtle bg-surface-container-lowest px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-water-cyan">
                    <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {todayBottles}/{goalBottles}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleWaterTap}
                    className={`inline-flex min-h-6 items-center gap-1 rounded-full border border-water-cyan/35 bg-water-cyan/10 px-2 font-mono text-[10px] font-medium text-water-cyan transition-transform hover:bg-water-cyan/20 active:scale-95 ${
                      waterPulsing ? 'scale-95' : ''
                    } ${FOCUS_CLASS}`}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    1 bottle
                  </button>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high">
                  <div
                    className="h-full rounded-full bg-water-cyan transition-[width] duration-200"
                    style={{ width: `${waterPct}%` }}
                  />
                </div>
              </div>
            ) : null}

            {/* Live WHOOP Pulse + Instant Capture Row */}
            <div className="flex items-center justify-between gap-1.5 px-1">
              {loading && !data ? (
                <div className="h-7 flex-1 animate-pulse rounded-lg bg-surface-container-low" />
              ) : whoopConnected ? (
                syncError && !syncing ? (
                  <button
                    ref={syncTriggerRef}
                    type="button"
                    onClick={onToggleSyncError}
                    className={`inline-flex min-h-7 flex-1 items-center justify-between gap-1.5 rounded-lg border border-outline bg-surface-container px-2 font-mono text-[10px] text-on-surface ${FOCUS_CLASS}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <AlertCircle className="h-3 w-3 text-recovery-amber" aria-hidden="true" />
                      WHOOP issue
                    </span>
                    <span>Fix</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onQuickSync}
                    disabled={syncing}
                    title={hrvMs != null ? `HRV ${Math.round(hrvMs)} ms · Sync WHOOP` : 'Sync WHOOP'}
                    className={`inline-flex min-h-7 flex-1 items-center gap-1.5 rounded-lg px-1.5 font-mono text-[10px] text-on-surface-muted transition-colors hover:bg-surface-container-low hover:text-on-surface disabled:opacity-60 ${FOCUS_CLASS}`}
                  >
                    <RefreshCw
                      className={`h-3 w-3 shrink-0 ${syncing ? 'animate-spin text-on-surface' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {syncing ? 'Syncing…' : `WHOOP ${lastSyncedCompact}`}
                    </span>
                  </button>
                )
              ) : (
                <Link
                  href="/settings#whoop-sync"
                  className={`inline-flex min-h-7 flex-1 items-center gap-1.5 rounded-lg px-1.5 font-mono text-[10px] text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  Connect WHOOP
                </Link>
              )}

              <button
                type="button"
                onClick={handleQuickSnap}
                title="Capture or open Screenshots"
                className={`inline-flex h-7 items-center gap-1 rounded-lg border border-outline-subtle bg-surface-container-low px-2 font-mono text-[10px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <Camera className="h-3 w-3" aria-hidden="true" />
                Snap
              </button>
            </div>

            {!simpleMode ? (
              <div className="flex items-center justify-between px-1.5 font-mono text-[10px] text-on-surface-muted/70">
                <button
                  type="button"
                  onClick={() => onOpenPalette('note')}
                  className="hover:text-on-surface"
                >
                  ⌘K Quick Add
                </button>
                <button type="button" onClick={onOpenShortcuts} className="hover:text-on-surface">
                  ? Keys
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </aside>
  );
}
