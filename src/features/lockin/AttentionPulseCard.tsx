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
  buildWeeklyFocusRhythm,
  sessionVerifiedMinutes,
  type AttentionTimelineSegment,
  type WeeklyRhythmDay,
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
    label: 'Drift',
    barClass: 'bg-recovery-amber/80',
    textClass: 'text-recovery-amber',
  },
  idle: {
    label: 'Away',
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
  const [selectedRhythmDay, setSelectedRhythmDay] = useState<string | null>(null);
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

  const weeklyRhythm = useMemo(() => {
    if (!data) return null;
    return buildWeeklyFocusRhythm({
      studySessions: data.studySessions,
      metrics: data.allHistoryMetrics,
      desktopDays: data.desktopActivity?.days ?? [],
      todayDate: data.todayDate,
    });
  }, [data]);

  const activeRhythmDay: WeeklyRhythmDay | null = useMemo(() => {
    if (!weeklyRhythm || weeklyRhythm.days.length === 0) return null;
    if (selectedRhythmDay) {
      const hit = weeklyRhythm.days.find((d) => d.dayDate === selectedRhythmDay);
      if (hit) return hit;
    }
    return weeklyRhythm.days[weeklyRhythm.days.length - 1] ?? null;
  }, [selectedRhythmDay, weeklyRhythm]);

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
        notes: 'Added from Mac deep-work activity',
      });
      if (res.ok) {
        showToast({ message: `Added ${mins}m from Mac to today` });
      } else if (res.error) {
        showToast({ message: res.error });
      }
    } finally {
      setHarvesting(false);
    }
  }

  return (
    <section aria-label="Mac Today" className={CARD_CLASS}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Monitor className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
          <h2 className={`${TITLE_CLASS} text-balance`}>Mac Today</h2>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-0.5 font-body text-[11px] text-on-surface-muted">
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
            {!desktopConnected ? 'Not connected' : trackingPaused ? 'Paused' : 'Live'}
          </span>
          <Link
            href="/charts?view=deep"
            className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Deep Dive →
          </Link>
        </div>
      </header>

      {!summary.hasData ? (
        <div className={`${INSET_CLASS} flex flex-wrap items-center justify-between gap-3 px-4 py-3.5`}>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted text-pretty">
            {desktopConnected
              ? 'No Mac activity logged yet today. Precision spans sync automatically as you work.'
              : 'Connect the Mac app to see your daily timeline, top apps, and focus rhythm here.'}
          </p>
          {!desktopConnected ? (
            <Link href="/settings#malexos-desktop" className={SECONDARY_PILL_CLASS}>
              Connect Mac app
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          {/* Key Attention KPI Strip */}
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Deep work</dt>
              <dd className="font-mono text-[16px] leading-6 tabular-nums text-recovery-green">
                {formatMinutes(summary.deepWorkMin)}
              </dd>
            </div>
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Deep share</dt>
              <dd className="font-mono text-[16px] leading-6 tabular-nums text-on-surface">
                {summary.deepWorkPct != null ? `${summary.deepWorkPct}%` : '—'}
              </dd>
            </div>
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[11px] text-on-surface-muted">Best stretch</dt>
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

          {/* Chronological Timeline */}
          {summary.segments.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 font-body text-[12px] text-on-surface-muted">
                <span>
                  Timeline{' '}
                  <span className="font-mono text-[11px] tabular-nums">
                    · {summary.segments.length} {summary.segments.length === 1 ? 'block' : 'blocks'}
                  </span>
                </span>
                <span className="flex items-center gap-3 text-[11px]">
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
                aria-label="Today focus timeline"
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
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={CATEGORY_META[activeSegment.category].textClass}>
                      {CATEGORY_META[activeSegment.category].label}
                    </span>
                    <span aria-hidden="true" className="text-on-surface-muted">·</span>
                    <span className="truncate text-on-surface">
                      {activeSegment.appName}
                      {activeSegment.domain ? ` (${activeSegment.domain})` : ''}
                    </span>
                    {activeSegment.projectLabel ? (
                      <span className="rounded-full border border-outline-subtle bg-surface px-2 py-0.5 text-[10px] text-on-surface-variant">
                        {activeSegment.projectLabel}
                      </span>
                    ) : null}
                    {activeSegment.engagementMode && activeSegment.engagementMode !== 'true_afk' ? (
                      <span className="text-[10px] text-on-surface-muted">
                        {activeSegment.engagementMode === 'active_creation'
                          ? 'Creating'
                          : activeSegment.engagementMode === 'active_reading'
                            ? 'Reading'
                            : activeSegment.engagementMode === 'passive_media'
                              ? 'Media'
                              : activeSegment.engagementMode === 'active_call'
                                ? 'On Call'
                                : null}
                      </span>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-on-surface-muted">
                    {activeSegment.timeRangeLabel ? `${activeSegment.timeRangeLabel} · ` : ''}
                    {activeSegment.durationMin}m
                    {activeSegment.focusQuality != null ? ` · Q${activeSegment.focusQuality}` : ''}
                    {activeSegment.contextSwitches > 0
                      ? ` · ${activeSegment.contextSwitches} ${activeSegment.contextSwitches === 1 ? 'switch' : 'switches'}`
                      : ''}
                    {activeSegment.microGlances > 0
                      ? ` · ${activeSegment.microGlances} ${activeSegment.microGlances === 1 ? 'glance' : 'glances'}`
                      : ''}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Top Apps */}
          {summary.topApps.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between font-body text-[12px] text-on-surface-muted">
                <span>Top apps</span>
                <span className="font-mono text-[11px] tabular-nums">{formatMinutes(summary.activeMin)} active</span>
              </div>
              <ul className="flex flex-col gap-1.5">
                {summary.topApps.map((app) => {
                  const meta = CATEGORY_META[app.category];
                  return (
                    <li
                      key={app.appName}
                      className="flex flex-col gap-1.5 rounded-xl border border-outline-subtle/70 bg-surface-container-low/70 px-3 py-2"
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

          {/* Add Unlogged Mac Deep Work */}
          {summary.unloggedDeepWorkMin >= 25 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-recovery-green/30 bg-recovery-green/[0.06] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-[13px]">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-recovery-green" aria-hidden="true" />
                <span className="font-body text-on-surface text-pretty">
                  You have{' '}
                  <span className="font-mono text-recovery-green tabular-nums">
                    {formatMinutes(summary.unloggedDeepWorkMin)}
                  </span>{' '}
                  of unlogged deep work on Mac today.
                </span>
              </div>
              <button
                type="button"
                disabled={harvesting}
                onClick={() => void handleHarvestUnlogged()}
                className={`inline-flex min-h-8 items-center gap-1 rounded-full border border-recovery-green/45 bg-surface px-3 font-body text-[12px] font-medium text-recovery-green transition-colors hover:bg-recovery-green/15 ${FOCUS_CLASS}`}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{harvesting ? 'Adding…' : 'Add to today'}</span>
              </button>
            </div>
          ) : null}
        </>
      )}

      {/* This Week 7-Day Rhythm */}
      {weeklyRhythm && (weeklyRhythm.totalVerifiedMin7d > 0 || weeklyRhythm.days.some((d) => d.macDeepWorkMin > 0)) ? (
        <div className="flex flex-col gap-2.5 border-t border-outline-subtle/70 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="font-body text-on-surface-muted">
              This week ·{' '}
              <span className="font-mono text-on-surface tabular-nums">
                {formatMinutes(weeklyRhythm.totalVerifiedMin7d)}
              </span>
              {weeklyRhythm.daysHitTarget > 0 ? (
                <span className="font-mono text-[11px] text-recovery-green tabular-nums">
                  {' '}· {weeklyRhythm.daysHitTarget}/7 goal days
                </span>
              ) : null}
            </span>
            {weeklyRhythm.deltaMin != null ? (
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  weeklyRhythm.deltaMin >= 0 ? 'text-recovery-green' : 'text-on-surface-muted'
                }`}
              >
                {weeklyRhythm.deltaMin >= 0 ? '+' : '−'}
                {formatMinutes(Math.abs(weeklyRhythm.deltaMin))} vs last week
              </span>
            ) : null}
          </div>

          <div
            role="group"
            aria-label="Last 7 days focus rhythm"
            className="grid grid-cols-7 gap-2"
          >
            {weeklyRhythm.days.map((day) => {
              const selected = activeRhythmDay?.dayDate === day.dayDate;
              const barPct =
                day.verifiedMin > 0 ? Math.max(10, day.pctOfTarget) : day.macDeepWorkMin > 0 ? 8 : 0;
              return (
                <button
                  key={day.dayDate}
                  type="button"
                  onMouseEnter={() => setSelectedRhythmDay(day.dayDate)}
                  onFocus={() => setSelectedRhythmDay(day.dayDate)}
                  onClick={() => setSelectedRhythmDay(day.dayDate)}
                  aria-label={`${day.weekdayShort}: ${formatMinutes(day.verifiedMin)} logged of ${formatMinutes(day.targetMin)} goal`}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border px-1 py-2 transition-colors ${FOCUS_CLASS} ${
                    selected
                      ? 'border-outline bg-surface-container-low'
                      : 'border-transparent hover:border-outline-subtle'
                  }`}
                >
                  <div className="flex h-12 w-3 items-end overflow-hidden rounded-full bg-surface-container-high">
                    {barPct > 0 ? (
                      <div
                        className={`w-full rounded-full ${
                          day.hitTarget
                            ? 'bg-recovery-green'
                            : day.verifiedMin > 0
                              ? 'bg-on-surface/80'
                              : 'bg-on-surface-muted/35'
                        }`}
                        style={{ height: `${barPct}%` }}
                      />
                    ) : null}
                  </div>
                  <span
                    className={`font-mono text-[10px] ${
                      day.isToday ? 'font-semibold text-on-surface' : 'text-on-surface-muted'
                    }`}
                  >
                    {day.weekdayShort}
                  </span>
                </button>
              );
            })}
          </div>

          {activeRhythmDay ? (
            <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
              <span className="text-on-surface">
                {activeRhythmDay.isToday ? 'Today' : activeRhythmDay.weekdayShort}
              </span>
              {' · '}
              {activeRhythmDay.verifiedMin > 0
                ? `${formatMinutes(activeRhythmDay.verifiedMin)} logged (${activeRhythmDay.pctOfTarget}% of ${formatMinutes(activeRhythmDay.targetMin)} goal)`
                : `No sessions yet (${formatMinutes(activeRhythmDay.targetMin)} goal)`}
              {activeRhythmDay.macDeepWorkMin > 0
                ? ` · ${formatMinutes(activeRhythmDay.macDeepWorkMin)} Mac deep`
                : ''}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Quiet Privacy Footer */}
      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-subtle/70 pt-3 font-body text-[12px] text-on-surface-muted">
        <span className="inline-flex items-center gap-1.5">
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          Private · app & project basenames only, zero titles or keystrokes
        </span>
        <Link
          href="/settings#malexos-desktop"
          className={`hover:text-on-surface ${FOCUS_CLASS}`}
        >
          Mac settings →
        </Link>
      </p>
    </section>
  );
}
