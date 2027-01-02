'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Flame,
  Monitor,
  Pause,
  Play,
  Plus,
  Sparkles,
} from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';
import { MacFocusPhysiologyCard } from '@/components/charts/MacFocusPhysiologyCard';
import { useToast } from '@/components/ui/ToastProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  INSET_CLASS,
  METRIC_TILE_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { ActivitySwimlaneGantt } from '@/components/activity/ActivitySwimlaneGantt';
import { AttentionPulseCard } from '@/features/lockin/AttentionPulseCard';
import { formatLastSyncedCompact, formatMinutes } from '@/lib/format';
import { computeActivityIntelligence } from '@/lib/v3/autopilot';
import type { OSPayload } from '@/types/os';

export function ActivityCommandView({
  data,
}: {
  data: OSPayload;
}) {
  const { logStudySession, refresh } = useOSActions();
  const { showToast } = useToast();
  const [harvesting, setHarvesting] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);

  const intel = useMemo(() => computeActivityIntelligence(data), [data]);
  const desktopConnected = Boolean(data.desktopStatus?.connected);
  const trackingPaused = Boolean(data.desktopStatus?.trackingPaused);
  const lastSeen = data.desktopStatus?.lastSeenAt
    ? formatLastSyncedCompact(data.desktopStatus.lastSeenAt)
    : null;

  const maxHourlyMin = useMemo(
    () =>
      Math.max(
        10,
        ...intel.hourlyProfile.map((h) => Math.max(h.activeMin, h.deepWorkMin + h.distractionMin)),
      ),
    [intel.hourlyProfile],
  );

  async function handleHarvest() {
    if (harvesting || intel.unloggedDeepWorkMin < 25) return;
    setHarvesting(true);
    try {
      const mins = Math.min(720, Math.max(5, intel.unloggedDeepWorkMin));
      const res = await logStudySession({
        day_date: data.todayDate,
        subject: 'Mac Deep Work',
        kind: 'deep_work',
        duration_min: mins,
        is_lock_in: true,
        verified_sec: mins * 60,
        notes: 'Claimed from 24/7 Mac Activity Intelligence',
      });
      if (res.ok) showToast({ message: `Claimed +${mins}m Mac deep work` });
      else if (res.error) showToast({ message: res.error });
    } finally {
      setHarvesting(false);
    }
  }

  async function handleTogglePassiveTracking() {
    if (togglingPause || !desktopConnected) return;
    setTogglingPause(true);
    try {
      const listRes = await fetch('/api/desktop/devices', { cache: 'no-store' });
      if (!listRes.ok) throw new Error('Could not load paired Mac.');
      const listJson = (await listRes.json()) as {
        devices?: Array<{ id: string; revoked_at: string | null }>;
      };
      const activeDevice = (listJson.devices ?? []).find((d) => d.revoked_at == null);
      if (!activeDevice) throw new Error('No active paired Mac found.');

      const nextPaused = !trackingPaused;
      const patchRes = await fetch('/api/desktop/devices', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: activeDevice.id, tracking_paused: nextPaused }),
      });
      if (!patchRes.ok) throw new Error('Could not update tracking status.');
      showToast({
        message: nextPaused ? 'Passive tracking paused (Lock-In still tracks)' : '24/7 passive tracking resumed',
      });
      await refresh();
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : 'Could not toggle tracking.' });
    } finally {
      setTogglingPause(false);
    }
  }

  return (
    <div className="flex flex-col gap-6 pt-1">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-outline-subtle pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">
              24/7 Live Activity
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-outline-subtle bg-surface px-2.5 py-0.5 font-mono text-[11px] text-on-surface-muted">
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
              {!desktopConnected ? 'Not paired' : trackingPaused ? 'Passive paused' : 'Tracking live'}
            </span>
          </div>
          <p className="mt-1 font-body text-[13px] text-on-surface-muted">
            Every app, peak biological hour, and attention leak turned into clear daily leverage
            {lastSeen ? ` · Mac seen ${lastSeen}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {intel.unloggedDeepWorkMin >= 25 ? (
            <button
              type="button"
              disabled={harvesting}
              onClick={() => void handleHarvest()}
              className={PRIMARY_PILL_CLASS}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {harvesting ? 'Claiming…' : `Claim +${intel.unloggedDeepWorkMin}m Deep Work`}
            </button>
          ) : null}
          {desktopConnected ? (
            <button
              type="button"
              disabled={togglingPause}
              onClick={() => void handleTogglePassiveTracking()}
              className={SECONDARY_PILL_CLASS}
            >
              {trackingPaused ? (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {togglingPause
                  ? 'Updating…'
                  : trackingPaused
                    ? 'Resume 24/7 Tracking'
                    : 'Pause Passive Tracking'}
              </span>
            </button>
          ) : (
            <Link href="/settings#malexos-desktop" className={SECONDARY_PILL_CLASS}>
              <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
              Pair Mac Companion
            </Link>
          )}
        </div>
      </header>

      {/* Top KPI Intelligence Strip */}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className={`${METRIC_TILE_CLASS} rounded-2xl border border-outline-subtle bg-surface p-4`}>
          <dt className="font-body text-[11px] text-on-surface-muted">Peak Focus Window</dt>
          <dd className="mt-1 font-mono text-[18px] tabular-nums text-recovery-green">
            {intel.peakFocusWindowLabel ?? 'Learning…'}
          </dd>
        </div>
        <div className={`${METRIC_TILE_CLASS} rounded-2xl border border-outline-subtle bg-surface p-4`}>
          <dt className="font-body text-[11px] text-on-surface-muted">7-Day Deep Avg</dt>
          <dd className="mt-1 font-mono text-[18px] tabular-nums text-on-surface">
            {intel.weeklyDeepAvgMin != null ? formatMinutes(intel.weeklyDeepAvgMin) : '—'}
          </dd>
        </div>
        <div className={`${METRIC_TILE_CLASS} rounded-2xl border border-outline-subtle bg-surface p-4`}>
          <dt className="font-body text-[11px] text-on-surface-muted">Drift Risk Hour</dt>
          <dd className="mt-1 font-mono text-[18px] tabular-nums text-recovery-amber">
            {intel.driftRiskWindowLabel ?? 'Clean'}
          </dd>
        </div>
        <div className={`${METRIC_TILE_CLASS} rounded-2xl border border-outline-subtle bg-surface p-4`}>
          <dt className="font-body text-[11px] text-on-surface-muted">Late-Night Screen</dt>
          <dd className="mt-1 font-mono text-[18px] tabular-nums text-sleep-indigo">
            {intel.todayLateNightMin > 0 ? formatMinutes(intel.todayLateNightMin) : '0m'}
          </dd>
        </div>
      </dl>

      {/* Precision Sensor Intelligence (v3.1: Focus Quality, Engagement Mode & Auto-Projects) */}
      {intel.todayFocusQuality != null ||
      intel.todayCreationMin > 0 ||
      intel.todayReadingMin > 0 ||
      intel.todayPassiveMediaMin > 0 ||
      intel.topProjects.length > 0 ? (
        <section aria-label="Precision sensor telemetry" className={CARD_CLASS}>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className={TITLE_CLASS}>Precision Signal Today</h2>
              <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">
                Event-driven spans · zero-keylog HID cadence · 3-tier glance filtering
              </p>
            </div>
            {intel.todayFocusQuality != null ? (
              <div className="flex items-center gap-2.5">
                <span className="font-body text-[11px] text-on-surface-muted">Focus quality</span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-[12px] tabular-nums ${
                    intel.todayFocusQuality >= 75
                      ? 'border-recovery-green/40 bg-recovery-green/10 text-recovery-green'
                      : intel.todayFocusQuality >= 50
                        ? 'border-outline-subtle bg-surface-container-low text-on-surface'
                        : 'border-recovery-amber/40 bg-recovery-amber/10 text-recovery-amber'
                  }`}
                >
                  {intel.todayFocusQuality}/100
                </span>
              </div>
            ) : null}
          </header>

          {(() => {
            const totalEng =
              intel.todayCreationMin + intel.todayReadingMin + intel.todayPassiveMediaMin;
            const createPct = totalEng > 0 ? Math.round((intel.todayCreationMin / totalEng) * 100) : 0;
            const readPct = totalEng > 0 ? Math.round((intel.todayReadingMin / totalEng) * 100) : 0;
            const mediaPct = totalEng > 0 ? Math.max(0, 100 - createPct - readPct) : 0;
            return (
              <div className="flex flex-col gap-3">
                {totalEng > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-on-surface-muted">
                      <span className="text-recovery-green">
                        Creating {formatMinutes(intel.todayCreationMin)} ({createPct}%)
                      </span>
                      <span className="text-on-surface">
                        Reading {formatMinutes(intel.todayReadingMin)} ({readPct}%)
                      </span>
                      {intel.todayPassiveMediaMin > 0 ? (
                        <span className="text-sleep-indigo">
                          Media {formatMinutes(intel.todayPassiveMediaMin)} ({mediaPct}%)
                        </span>
                      ) : null}
                    </div>
                    <div
                      role="img"
                      aria-label={`Engagement split: ${createPct}% creating, ${readPct}% reading, ${mediaPct}% media`}
                      className="flex h-2 w-full overflow-hidden rounded-full bg-surface-container-high"
                    >
                      {createPct > 0 ? (
                        <div className="h-full bg-recovery-green/85" style={{ width: `${createPct}%` }} />
                      ) : null}
                      {readPct > 0 ? (
                        <div className="h-full bg-on-surface/65" style={{ width: `${readPct}%` }} />
                      ) : null}
                      {mediaPct > 0 ? (
                        <div className="h-full bg-sleep-indigo/80" style={{ width: `${mediaPct}%` }} />
                      ) : null}
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] tabular-nums text-on-surface-muted">
                  <span>
                    True switches:{' '}
                    <span className="text-on-surface">
                      {intel.todayContextSwitchesPerHr != null
                        ? `${intel.todayContextSwitchesPerHr.toFixed(1)}/hr`
                        : '—'}
                    </span>
                    {intel.todayMicroGlances > 0 ? (
                      <span> · {intel.todayMicroGlances} brief glances absorbed</span>
                    ) : null}
                  </span>

                  {intel.topProjects.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {intel.topProjects.map((proj) => (
                        <span
                          key={proj.project}
                          className="rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-0.5 text-[11px] text-on-surface"
                        >
                          {proj.project} · {formatMinutes(proj.minutes)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })()}
        </section>
      ) : null}

      {/* 14-Day 24-Hour Biological Focus Rhythm */}
      <section aria-label="Hourly focus rhythm" className={CARD_CLASS}>
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className={TITLE_CLASS}>When Your Brain Does Deep Work</h2>
            <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">
              14-day hourly pattern — green is deep work, amber is drift. Schedule MITs in your peak window.
            </p>
          </div>
          {intel.peakFocusWindowLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-recovery-green/35 bg-recovery-green/10 px-3 py-1 font-mono text-[11px] text-recovery-green">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Peak {intel.peakFocusWindowLabel}
            </span>
          ) : null}
        </header>

        <div className="grid grid-cols-12 gap-1.5 pt-2 sm:grid-cols-[repeat(24,minmax(0,1fr))]">
          {intel.hourlyProfile.map((slot) => {
            const deepH = Math.min(100, Math.round((slot.deepWorkMin / maxHourlyMin) * 100));
            const driftH = Math.min(100, Math.round((slot.distractionMin / maxHourlyMin) * 100));
            const isPeak =
              intel.peakFocusHour != null &&
              (slot.hour === intel.peakFocusHour || slot.hour === intel.peakFocusHour + 1);
            return (
              <div
                key={slot.hour}
                title={`${slot.label}: ${slot.deepWorkMin}m deep · ${slot.distractionMin}m drift · ${slot.activeMin}m active`}
                className="flex flex-col items-center gap-1"
              >
                <div
                  className={`flex h-24 w-full flex-col justify-end overflow-hidden rounded-md border ${
                    isPeak
                      ? 'border-recovery-green/45 bg-recovery-green/5'
                      : 'border-outline-subtle/60 bg-surface-container-lowest'
                  }`}
                >
                  {driftH > 0 ? (
                    <div
                      className="w-full bg-recovery-amber/75"
                      style={{ height: `${Math.max(4, driftH)}%` }}
                    />
                  ) : null}
                  {deepH > 0 ? (
                    <div
                      className="w-full bg-recovery-green/85"
                      style={{ height: `${Math.max(4, deepH)}%` }}
                    />
                  ) : null}
                </div>
                <span className="font-mono text-[9px] tabular-nums text-on-surface-muted">
                  {slot.hour % 3 === 0 ? slot.label : ''}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Energy Audit: Deep Work Engines vs Drift Leaks */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <article className={CARD_CLASS}>
          <header className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <Flame className="h-4 w-4 text-recovery-green" aria-hidden="true" />
              <h2 className={TITLE_CLASS}>Deep Work Engines</h2>
            </span>
            <span className="font-mono text-[11px] text-on-surface-muted">Today</span>
          </header>

          {intel.topDeepApps.length === 0 ? (
            <p className="font-body text-[13px] text-on-surface-muted">
              No deep-work app blocks logged yet today.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {intel.topDeepApps.map((app) => (
                <li key={app.name} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="truncate font-body text-on-surface">{app.name}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-on-surface-muted">
                      {formatMinutes(app.minutes)} · {app.sharePct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high">
                    <div
                      className="h-full rounded-full bg-recovery-green/85"
                      style={{ width: `${Math.max(4, app.sharePct)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className={CARD_CLASS}>
          <header className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-recovery-amber" aria-hidden="true" />
              <h2 className={TITLE_CLASS}>Attention Leaks</h2>
            </span>
            <Link
              href="/settings#malexos-desktop"
              className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Rules →
            </Link>
          </header>

          {intel.topDriftApps.length === 0 ? (
            <div className={`${INSET_CLASS} px-3.5 py-3`}>
              <p className="font-body text-[13px] text-recovery-green">
                Zero distraction leaks recorded today. Keep the shield up.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {intel.topDriftApps.map((app) => (
                <li key={app.name} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="truncate font-body text-on-surface">{app.name}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-recovery-amber">
                      {formatMinutes(app.minutes)} · {app.sharePct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high">
                    <div
                      className="h-full rounded-full bg-recovery-amber/80"
                      style={{ width: `${Math.max(4, app.sharePct)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>

      {/* 24-Hour Swimlane Gantt + Detailed Block Timeline + WHOOP Physiology Link */}
      <ActivitySwimlaneGantt
        blocks={data.desktopActivity?.blocks ?? []}
        dayDate={data.todayDate}
        timezone={data.timezone}
      />
      <AttentionPulseCard />
      <MacFocusPhysiologyCard
        todayDate={data.todayDate}
        timezone={data.timezone}
        range={30}
        blocks={data.desktopActivity?.blocks ?? []}
        days={data.desktopActivity?.days ?? []}
        metrics={data.allHistoryMetrics}
        desktopConnected={desktopConnected}
      />
    </div>
  );
}
