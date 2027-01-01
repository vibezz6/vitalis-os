'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Activity, Monitor, Plus, Sparkles } from 'lucide-react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { useToast } from '@/components/ui/ToastProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  INSET_CLASS,
  METRIC_TILE_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { formatMinutes } from '@/lib/format';
import {
  buildTodayAttentionSummary,
  sessionVerifiedMinutes,
  type AttentionTimelineSegment,
} from '@/lib/lockin/analytics';
import type { DesktopActivityCategory } from '@/types/os';

const CATEGORY_META: Record<
  DesktopActivityCategory,
  { label: string; barClass: string; textClass: string }
> = {
  deep_work: {
    label: 'Deep work',
    barClass: 'bg-recovery-green/85',
    textClass: 'text-recovery-green',
  },
  shallow: {
    label: 'Utility',
    barClass: 'bg-on-surface-variant/45',
    textClass: 'text-on-surface-variant',
  },
  comms: {
    label: 'Comms',
    barClass: 'bg-sleep-indigo/75',
    textClass: 'text-sleep-indigo',
  },
  call: {
    label: 'Call',
    barClass: 'bg-sleep-indigo/90',
    textClass: 'text-sleep-indigo',
  },
  distraction: {
    label: 'Distraction',
    barClass: 'bg-recovery-amber/80',
    textClass: 'text-recovery-amber',
  },
  idle: {
    label: 'Idle',
    barClass: 'bg-surface-container-highest',
    textClass: 'text-on-surface-muted',
  },
  private: {
    label: 'Private',
    barClass: 'bg-surface-container-high',
    textClass: 'text-on-surface-muted',
  },
};

export function AttentionPulseCard() {
  const { data } = useOSData();
  const { logStudySession } = useOSActions();
  const { showToast } = useToast();
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [harvesting, setHarvesting] = useState(false);

  const todayDate = data?.todayDate ?? '';
  const desktopConnected = Boolean(data?.desktopStatus?.connected);
  const trackingPaused = Boolean(data?.desktopStatus?.trackingPaused);

  const loggedStudyMinToday = useMemo(() => {
    if (!data) return 0;
    return data.studySessions
      .filter((s) => s.day_date === data.todayDate)
      .reduce((acc, s) => acc + sessionVerifiedMinutes(s), 0);
  }, [data]);

  const summary = useMemo(() => {
    if (!data) {
      return buildTodayAttentionSummary({
        blocks: [],
        todayRollup: null,
        loggedStudyMinToday: 0,
        todayDate: '',
        timezone: 'America/New_York',
      });
    }
    const todayRollup = data.desktopActivity?.days.find((d) => d.dayDate === data.todayDate) ?? null;
    return buildTodayAttentionSummary({
      blocks: data.desktopActivity?.blocks ?? [],
      todayRollup,
      loggedStudyMinToday,
      todayDate: data.todayDate,
      timezone: data.timezone,
    });
  }, [data, loggedStudyMinToday]);

  const activeSegment: AttentionTimelineSegment | null = useMemo(() => {
    if (summary.segments.length === 0) return null;
    if (selectedSegmentId) {
      const hit = summary.segments.find((s) => s.id === selectedSegmentId);
      if (hit) return hit;
    }
    return summary.segments[summary.segments.length - 1] ?? null;
  }, [selectedSegmentId, summary.segments]);

  const totalSegmentSec = useMemo(
    () => summary.segments.reduce((acc, s) => acc + s.durationSec, 0),
    [summary.segments],
  );

  async function handleHarvestUnlogged() {
    if (harvesting || summary.unloggedDeepWorkMin < 25 || !todayDate) return;
    setHarvesting(true);
    try {
      const mins = Math.min(720, Math.max(5, summary.unloggedDeepWorkMin));
      const res = await logStudySession({
        day_date: todayDate,
        subject: 'Mac Deep Work',
        kind: 'deep_work',
        duration_min: mins,
        is_lock_in: true,
        verified_sec: mins * 60,
        notes: 'Harvested from verified Mac deep-work activity',
      });
      if (res.ok) {
        showToast({ message: `Saved +${mins}m Mac deep work to Today` });
      } else if (res.error) {
        showToast({ message: res.error });
      }
    } finally {
      setHarvesting(false);
    }
  }

  return (
    <section aria-label="Mac Attention Today" className={CARD_CLASS}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Monitor className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
          <h2 className={TITLE_CLASS}>Mac Attention Today</h2>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-0.5 font-mono text-[11px] text-on-surface-muted">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                !desktopConnected
                  ? 'bg-outline'
                  : trackingPaused
                    ? 'bg-recovery-amber'
                    : 'bg-recovery-green'
              }`}
            />
            {!desktopConnected ? 'Not paired' : trackingPaused ? 'Paused' : 'Live 5m blocks'}
          </span>
          <Link
            href="/charts"
            className={`font-mono text-[11px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Deep Lab →
          </Link>
        </div>
      </header>

      {!summary.hasData ? (
        <div className={`${INSET_CLASS} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted">
            {desktopConnected
              ? 'No Mac activity blocks synced for today yet. Keep working — 5-minute blocks roll in automatically.'
              : 'Pair the MalexOS Mac app to map deep-work ribbons, app breakdowns, and context-switch cadence here.'}
          </p>
          {!desktopConnected ? (
            <Link href="/settings#desktop-companion" className={SECONDARY_PILL_CLASS}>
              Set up Mac app
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          {/* Key Attention KPI Strip */}
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Deep Work</dt>
              <dd className="font-mono text-[16px] leading-6 tabular-nums text-recovery-green">
                {formatMinutes(summary.deepWorkMin)}
              </dd>
            </div>
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Focus Share</dt>
              <dd className="font-mono text-[16px] leading-6 tabular-nums text-on-surface">
                {summary.deepWorkPct != null ? `${summary.deepWorkPct}%` : '—'}
              </dd>
            </div>
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Longest Run</dt>
              <dd className="font-mono text-[16px] leading-6 tabular-nums text-on-surface">
                {summary.longestDeepRunMin > 0 ? formatMinutes(summary.longestDeepRunMin) : '—'}
              </dd>
            </div>
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Switches / hr</dt>
              <dd className="font-mono text-[16px] leading-6 tabular-nums text-on-surface-variant">
                {summary.contextSwitchesPerHour != null
                  ? summary.contextSwitchesPerHour.toFixed(1)
                  : '—'}
              </dd>
            </div>
          </dl>

          {/* Chronological Focus Ribbon */}
          {summary.segments.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between font-mono text-[11px] text-on-surface-muted">
                <span>Focus ribbon · {summary.segments.length} blocks</span>
                <span className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-recovery-green/85" aria-hidden="true" />
                    Deep
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-sleep-indigo/80" aria-hidden="true" />
                    Comms
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-recovery-amber/80" aria-hidden="true" />
                    Drift
                  </span>
                </span>
              </div>

              <div
                role="group"
                aria-label="Today chronological focus blocks"
                className="flex h-7 w-full items-stretch gap-px overflow-hidden rounded-lg border border-outline-subtle bg-surface-container-lowest p-0.5"
              >
                {summary.segments.map((seg) => {
                  const meta = CATEGORY_META[seg.category];
                  const isActive = activeSegment?.id === seg.id;
                  const flexWeight =
                    totalSegmentSec > 0 ? Math.max(0.5, (seg.durationSec / totalSegmentSec) * 100) : 1;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onMouseEnter={() => setSelectedSegmentId(seg.id)}
                      onFocus={() => setSelectedSegmentId(seg.id)}
                      onClick={() => setSelectedSegmentId(seg.id)}
                      style={{ flexGrow: flexWeight, minWidth: '3px' }}
                      aria-label={`${seg.timeRangeLabel} ${seg.appName} ${meta.label} ${seg.durationMin} minutes`}
                      className={`h-full rounded-[2px] transition-opacity ${meta.barClass} ${
                        isActive ? 'opacity-100 ring-1 ring-on-surface' : 'opacity-75 hover:opacity-100'
                      } focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-on-surface`}
                    />
                  );
                })}
              </div>

              {activeSegment ? (
                <div className={`${INSET_CLASS} flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-[11px] tabular-nums`}>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={CATEGORY_META[activeSegment.category].textClass}>
                      {CATEGORY_META[activeSegment.category].label}
                    </span>
                    <span aria-hidden="true" className="text-on-surface-muted">·</span>
                    <span className="truncate text-on-surface">
                      {activeSegment.appName}
                      {activeSegment.domain ? ` (${activeSegment.domain})` : ''}
                    </span>
                  </div>
                  <span className="shrink-0 text-on-surface-muted">
                    {activeSegment.timeRangeLabel ? `${activeSegment.timeRangeLabel} · ` : ''}
                    {activeSegment.durationMin}m
                    {activeSegment.contextSwitches > 0
                      ? ` · ${activeSegment.contextSwitches} sw`
                      : ''}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Top Apps Horizontal Micro-Bars */}
          {summary.topApps.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between font-mono text-[11px] text-on-surface-muted">
                <span>Top apps today</span>
                <span>{formatMinutes(summary.activeMin)} active</span>
              </div>
              <ul className="flex flex-col gap-1.5">
                {summary.topApps.map((app) => {
                  const meta = CATEGORY_META[app.category];
                  return (
                    <li
                      key={app.appName}
                      className="flex flex-col gap-1 rounded-lg border border-outline-subtle/70 bg-surface-container-low/60 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-body font-medium text-on-surface">
                            {app.appName}
                          </span>
                          {app.domain ? (
                            <span className="hidden truncate font-mono text-[11px] text-on-surface-muted sm:inline">
                              {app.domain}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          <span className={meta.textClass}>{meta.label}</span>
                          <span className="text-on-surface">{formatMinutes(app.minutes)}</span>
                        </div>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high">
                        <div
                          className={`h-full rounded-full ${meta.barClass}`}
                          style={{ width: `${Math.max(4, Math.min(100, app.sharePct))}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {/* Harvest Unlogged Mac Deep Work CTA */}
          {summary.unloggedDeepWorkMin >= 25 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-recovery-green/30 bg-recovery-green/[0.06] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-[12px]">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-recovery-green" aria-hidden="true" />
                <span className="font-body text-on-surface">
                  Mac tracked{' '}
                  <span className="font-mono text-recovery-green tabular-nums">
                    +{formatMinutes(summary.unloggedDeepWorkMin)}
                  </span>{' '}
                  of unlogged deep work today.
                </span>
              </div>
              <button
                type="button"
                disabled={harvesting}
                onClick={() => void handleHarvestUnlogged()}
                className={`inline-flex min-h-8 items-center gap-1 rounded-full border border-recovery-green/45 bg-surface px-3 font-mono text-[11px] text-recovery-green transition-colors hover:bg-recovery-green/15 ${FOCUS_CLASS}`}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>{harvesting ? 'Logging…' : 'Log to Today'}</span>
              </button>
            </div>
          ) : null}

          {/* Quiet Privacy Footer */}
          <p className="flex items-center justify-between border-t border-outline-subtle/70 pt-2.5 font-mono text-[11px] text-on-surface-muted">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3 w-3" aria-hidden="true" />
              App &amp; host metadata only · zero window titles
            </span>
            <Link
              href="/settings#desktop-companion"
              className={`hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Rules →
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
