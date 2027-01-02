'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { computeDesktopPhysiology } from '@/lib/analytics/desktop-physiology';
import { formatMinutes } from '@/lib/format';
import type {
  DesktopActivityBlock,
  DesktopDayRollup,
  DesktopHourlyFocusBucket,
  DesktopPhysiology,
  DesktopTrendSummary,
  InsightReadiness,
  OSRange,
  WhoopDailyMetric,
} from '@/types/os';

const PANEL = 'min-w-0 rounded-2xl border border-outline-subtle bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const METRIC_SM = 'font-mono text-[12px] leading-4 tabular-nums';
const TEXT_LINK =
  'inline-flex items-center whitespace-nowrap rounded-lg font-body text-[13px] text-on-surface transition-opacity duration-100 hover:opacity-75';
const VIEW_TOGGLE_WRAP =
  'inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5';

const PEAK_HOUR_START = 6;
const PEAK_HOUR_END = 23;
const PEAK_TICKS = new Set([6, 9, 12, 15, 18, 21, 23]);

type SplitWindow = 'today' | '7d' | '14d';

const SPLIT_WINDOWS: Array<{ id: SplitWindow; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7d' },
  { id: '14d', label: '14d' },
];

const CATEGORIES: Array<{
  key: 'deepWorkMin' | 'shallowMin' | 'commsMin' | 'callMin' | 'distractionMin';
  label: string;
  bar: string;
}> = [
  { key: 'deepWorkMin', label: 'Deep work', bar: 'bg-on-surface' },
  { key: 'shallowMin', label: 'Shallow', bar: 'bg-on-surface/70' },
  { key: 'commsMin', label: 'Comms', bar: 'bg-on-surface-variant' },
  { key: 'callMin', label: 'Calls', bar: 'bg-outline' },
  { key: 'distractionMin', label: 'Distraction', bar: 'bg-outline-subtle' },
];

const ZONE_META: Record<
  'green' | 'amber' | 'red',
  { label: string; dot: string; tone: string }
> = {
  green: { label: 'Green', dot: 'bg-recovery-green', tone: 'text-recovery-green' },
  amber: { label: 'Amber', dot: 'bg-recovery-amber', tone: 'text-recovery-amber' },
  red: { label: 'Red', dot: 'bg-recovery-red', tone: 'text-recovery-red' },
};

interface SplitTotals {
  deepWorkMin: number;
  shallowMin: number;
  commsMin: number;
  callMin: number;
  distractionMin: number;
  contextSwitchesPerHour: number | null;
}

function readinessLabel(state: InsightReadiness): string {
  if (state === 'ready') return 'Ready';
  if (state === 'provisional') return 'Provisional';
  return 'Locked';
}

function ReadinessBadge({ state }: { state: InsightReadiness }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-body text-[11px] leading-4 ${
        state === 'ready'
          ? 'border-outline bg-surface-container-high text-on-surface'
          : 'border-outline-subtle text-on-surface-variant'
      }`}
    >
      {readinessLabel(state)}
    </span>
  );
}

function signed(value: number, digits = 1, unit = ''): string {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return `${(0).toFixed(digits)}${unit}`;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(digits)}${unit}`;
}

function formatHoursFromMin(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '—';
  return `${(min / 60).toFixed(1)}h`;
}

function formatRate(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(1);
}

function formatPearson(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value.toFixed(2);
}

function signedMinutes(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return '0m';
  return `${rounded > 0 ? '+' : '−'}${formatMinutes(Math.abs(rounded))}`;
}

function aggregateRollups(days: DesktopDayRollup[]): SplitTotals | null {
  if (days.length === 0) return null;
  let deepWorkMin = 0;
  let shallowMin = 0;
  let commsMin = 0;
  let callMin = 0;
  let distractionMin = 0;
  let contextSwitches = 0;
  let activeMin = 0;
  for (const day of days) {
    deepWorkMin += day.deepWorkMin;
    shallowMin += day.shallowMin;
    commsMin += day.commsMin;
    callMin += day.callMin;
    distractionMin += day.distractionMin;
    contextSwitches += day.contextSwitches;
    activeMin += day.activeMin;
  }
  return {
    deepWorkMin,
    shallowMin,
    commsMin,
    callMin,
    distractionMin,
    contextSwitchesPerHour: activeMin > 0 ? contextSwitches / (activeMin / 60) : null,
  };
}

function splitForWindow(physiology: DesktopPhysiology, window: SplitWindow): SplitTotals | null {
  if (window === 'today') {
    const today = physiology.today;
    if (!today) return null;
    return {
      deepWorkMin: today.deepWorkMin,
      shallowMin: today.shallowMin,
      commsMin: today.commsMin,
      callMin: today.callMin,
      distractionMin: today.distractionMin,
      contextSwitchesPerHour: today.contextSwitchesPerHour,
    };
  }
  return aggregateRollups(window === '7d' ? physiology.last7 : physiology.last14);
}

function viewToggleClass(active: boolean): string {
  return `inline-flex min-h-11 items-center rounded-full px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS} ${
    active ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

function EmptyStrip({ desktopConnected }: { desktopConnected: boolean }) {
  if (desktopConnected) {
    return (
      <section
        aria-label="Mac focus physiology"
        className={`${PANEL} flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4`}
      >
        <p className="font-body text-[13px] leading-5 text-on-surface-variant">
          Mac paired — waiting for first 5-minute activity block
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Mac focus physiology"
      className={`${PANEL} flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4`}
    >
      <p className="font-body text-[13px] leading-5 text-on-surface-variant">
        Connect MalexOS Desktop in Settings to unlock Mac × WHOOP correlations
      </p>
      <Link href="/settings#malexos-desktop" className={`${TEXT_LINK} ${FOCUS} min-h-11`}>
        Settings
      </Link>
    </section>
  );
}

function CategorySplit({ physiology }: { physiology: DesktopPhysiology }) {
  const [window, setWindow] = useState<SplitWindow>('today');
  const split = splitForWindow(physiology, window);
  const total =
    split == null
      ? 0
      : split.deepWorkMin + split.shallowMin + split.commsMin + split.callMin + split.distractionMin;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-body text-[14px] font-medium text-on-surface">Category split</h3>
        <div role="group" aria-label="Mac category window" className={VIEW_TOGGLE_WRAP}>
          {SPLIT_WINDOWS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={window === item.id}
              onClick={() => setWindow(item.id)}
              className={viewToggleClass(window === item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {split == null || total <= 0 ? (
        <p className={LABEL}>
          {window === 'today' ? 'No Mac activity today.' : `No Mac activity in the last ${window}.`}
        </p>
      ) : (
        <>
          <div
            className="flex h-2 overflow-hidden rounded-full bg-surface-container"
            role="img"
            aria-label="Mac category split"
          >
            {CATEGORIES.map((category) => {
              const minutes = split[category.key];
              if (minutes <= 0) return null;
              return (
                <span
                  key={category.key}
                  className={category.bar}
                  style={{ width: `${(minutes / total) * 100}%` }}
                />
              );
            })}
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {CATEGORIES.map((category) => (
              <li key={category.key} className="inline-flex items-baseline gap-1.5">
                <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-[2px] ${category.bar}`} aria-hidden="true" />
                <span className={LABEL}>{category.label}</span>
                <span className={`${METRIC_SM} text-on-surface`}>
                  {formatMinutes(split[category.key])}
                </span>
              </li>
            ))}
          </ul>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {formatRate(split.contextSwitchesPerHour)} context switches / hr
          </p>
        </>
      )}
    </div>
  );
}

function RecoveryFocusBlock({ physiology }: { physiology: DesktopPhysiology }) {
  const { recoveryFocus } = physiology;
  return (
    <div className="flex flex-col gap-3 border-t border-outline-subtle pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-body text-[14px] font-medium text-on-surface">
          WHOOP Recovery × Mac Deep Work
        </h3>
        <ReadinessBadge state={recoveryFocus.state} />
      </div>
      <ul className="flex flex-col divide-y divide-outline-subtle rounded-lg border border-outline-subtle">
        {recoveryFocus.zones.map((row) => {
          const zone = ZONE_META[row.zone];
          return (
            <li
              key={row.zone}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5"
            >
              <span className={`inline-flex items-center gap-2 font-body text-[13px] ${zone.tone}`}>
                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${zone.dot}`} />
                {zone.label}
              </span>
              <span className={`${METRIC_SM} text-on-surface`}>
                {formatHoursFromMin(row.avgDeepWorkMin)}
                <span className="text-on-surface-muted"> · </span>
                {formatRate(row.avgContextSwitchesPerHour)} / hr
                <span className="text-on-surface-muted"> · n={row.days}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="font-body text-[13px] leading-5 text-on-surface-variant">{recoveryFocus.summary}</p>
    </div>
  );
}

function formatHourClock(hour: number | null | undefined): string {
  if (hour == null || !Number.isFinite(hour)) return '—';
  return `${String(hour).padStart(2, '0')}:00`;
}

function formatSharePct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${Math.round(value)}%`;
}

function RhythmPill({
  label,
  value,
  delta,
}: {
  label: string;
  value: string;
  delta?: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-outline-subtle bg-surface px-3 py-2.5">
      <dt className="font-body text-[12px] leading-4 text-on-surface-muted">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-mono text-[12px] leading-4 tabular-nums text-on-surface">{value}</span>
        {delta ? (
          <span className="font-mono text-[11px] leading-4 tabular-nums text-on-surface-muted">{delta}</span>
        ) : null}
      </dd>
    </div>
  );
}

function RhythmStrip({ trends }: { trends: DesktopTrendSummary | undefined }) {
  const deepDelta =
    trends?.deepWorkDeltaMin != null ? `${signedMinutes(trends.deepWorkDeltaMin)} vs prior 7d` : null;
  const lateDelta =
    trends?.lateNightDeltaMin != null ? `${signedMinutes(trends.lateNightDeltaMin)} vs prior 7d` : null;

  return (
    <div className="flex flex-col gap-3 border-t border-outline-subtle pt-4">
      <h3 className="font-body text-[14px] font-medium text-on-surface">7-Day Rhythm Strip</h3>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <RhythmPill
          label="7d avg deep work"
          value={trends?.deepWork7dAvgMin != null ? formatMinutes(trends.deepWork7dAvgMin) : '—'}
          delta={deepDelta}
        />
        <RhythmPill label="Peak focus hour" value={formatHourClock(trends?.peakHour)} />
        <RhythmPill label="Distraction share" value={formatSharePct(trends?.distractionShare7dPct)} />
        <RhythmPill
          label="7d late-night avg"
          value={trends?.lateNight7dAvgMin != null ? formatMinutes(trends.lateNight7dAvgMin) : '—'}
          delta={lateDelta}
        />
      </dl>
    </div>
  );
}

function hourBarFill(deepWorkMin: number, isPeak: boolean): string {
  if (isPeak) return 'bg-on-surface';
  if (deepWorkMin <= 0) return 'bg-outline-subtle';
  return 'bg-on-surface-muted';
}

function PeakDeepWorkHours({
  hourlyDeepWork,
  peakHour,
}: {
  hourlyDeepWork: DesktopHourlyFocusBucket[] | undefined;
  peakHour: number | null | undefined;
}) {
  const [previewHour, setPreviewHour] = useState<number | null>(null);
  const buckets = (hourlyDeepWork ?? []).filter(
    (bucket) => bucket.hour >= PEAK_HOUR_START && bucket.hour <= PEAK_HOUR_END,
  );
  const maxDeepWorkMin = buckets.reduce((max, bucket) => Math.max(max, bucket.deepWorkMin), 0);
  const preview = buckets.find((bucket) => bucket.hour === previewHour) ?? null;

  return (
    <div className="relative flex flex-col gap-3 border-t border-outline-subtle pt-4">
      <h3 className="font-body text-[14px] font-medium text-on-surface">
        Peak Deep Work Hours (06:00–23:00)
      </h3>
      {buckets.length === 0 ? (
        <p className="font-body text-[12px] leading-4 text-on-surface-muted">
          No hourly Mac deep work in this range.
        </p>
      ) : (
        <div
          className="grid grid-cols-[repeat(18,minmax(0,1fr))] items-end gap-1"
          role="group"
          aria-label="Mac deep work density from 06:00 to 23:00"
          onMouseLeave={() => setPreviewHour(null)}
        >
          {buckets.map((bucket) => {
            const isPeak = peakHour != null && bucket.hour === peakHour;
            const heightPct =
              maxDeepWorkMin > 0 ? Math.max(8, Math.round((bucket.deepWorkMin / maxDeepWorkMin) * 100)) : 8;
            const label = `${formatHourClock(bucket.hour)} · ${formatMinutes(bucket.deepWorkMin)} deep work · ${bucket.sharePct}% of active`;
            return (
              <div key={bucket.hour} className="flex min-w-0 flex-col items-center gap-1">
                <button
                  type="button"
                  aria-label={label}
                  onMouseEnter={() => setPreviewHour(bucket.hour)}
                  onFocus={() => setPreviewHour(bucket.hour)}
                  onBlur={() => setPreviewHour((current) => (current === bucket.hour ? null : current))}
                  className={`flex h-20 w-full items-end rounded-sm bg-surface-container-low ${FOCUS}`}
                >
                  <span
                    className={`block w-full rounded-sm ${hourBarFill(bucket.deepWorkMin, isPeak)}`}
                    style={{ height: `${bucket.deepWorkMin > 0 ? heightPct : 4}%` }}
                  />
                </button>
                <span
                  className={`font-mono text-[10px] leading-3 tabular-nums ${
                    isPeak ? 'text-on-surface' : 'text-on-surface-muted'
                  }`}
                >
                  {PEAK_TICKS.has(bucket.hour) ? String(bucket.hour).padStart(2, '0') : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {preview ? (
        <div
          role="status"
          className="pointer-events-none absolute bottom-0 left-0 z-20 min-w-[12rem] rounded-xl border border-outline bg-surface-container px-3 py-2 shadow-none"
        >
          <p className="font-mono text-[12px] tabular-nums text-on-surface">
            {formatHourClock(preview.hour)}
          </p>
          <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            {formatMinutes(preview.deepWorkMin)} deep work · {preview.sharePct}% of active
          </p>
        </div>
      ) : null}
    </div>
  );
}

function LateNightSleepBlock({ physiology }: { physiology: DesktopPhysiology }) {
  const { lateNightSleep } = physiology;
  const pearsonHrv = formatPearson(lateNightSleep.pearsonLateNightVsNextHrv);
  const pearsonDeep = formatPearson(lateNightSleep.pearsonLateNightVsNextDeepMin);

  return (
    <div className="flex flex-col gap-3 border-t border-outline-subtle pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-body text-[14px] font-medium text-on-surface">
          Late-Night Screen → Next-Day HRV & Deep Sleep
        </h3>
        <ReadinessBadge state={lateNightSleep.state} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Paired days</dt>
          <dd className={`${METRIC_SM} text-on-surface`}>n={lateNightSleep.pairedDays}</dd>
        </div>
        {pearsonHrv != null ? (
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>Pearson r · HRV</dt>
            <dd className={`${METRIC_SM} text-on-surface`}>{pearsonHrv}</dd>
          </div>
        ) : null}
        {pearsonDeep != null ? (
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>Pearson r · Deep sleep</dt>
            <dd className={`${METRIC_SM} text-on-surface`}>{pearsonDeep}</dd>
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Δ HRV</dt>
          <dd className={`${METRIC_SM} text-on-surface`}>
            {lateNightSleep.deltaNextHrv != null ? signed(lateNightSleep.deltaNextHrv, 1, ' ms') : '—'}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Δ Deep sleep</dt>
          <dd className={`${METRIC_SM} text-sleep-indigo`}>
            {lateNightSleep.deltaNextDeepMin != null
              ? signedMinutes(lateNightSleep.deltaNextDeepMin)
              : '—'}
          </dd>
        </div>
      </dl>
      <p className="font-body text-[13px] leading-5 text-on-surface-variant">{lateNightSleep.summary}</p>
    </div>
  );
}

export function MacFocusPhysiologyCard({
  todayDate,
  timezone,
  range,
  blocks,
  days,
  metrics,
  desktopConnected = false,
}: {
  todayDate: string;
  timezone: string;
  range: OSRange;
  blocks: DesktopActivityBlock[];
  days?: DesktopDayRollup[];
  metrics: WhoopDailyMetric[];
  desktopConnected?: boolean;
}) {
  const physiology = useMemo(
    () =>
      computeDesktopPhysiology({
        todayDate,
        timezone,
        range,
        blocks: blocks ?? [],
        days,
        metrics: metrics ?? [],
      }),
    [todayDate, timezone, range, blocks, days, metrics],
  );

  if (!physiology.hasTelemetry) return <EmptyStrip desktopConnected={desktopConnected} />;

  return (
    <section aria-labelledby="mac-focus-physiology" className={`${PANEL} flex flex-col gap-5 p-5 sm:p-6`}>
      <header className="flex flex-col gap-1">
        <h2 id="mac-focus-physiology" className="font-headline text-[20px] leading-[26px] text-on-surface">
          Mac × WHOOP
        </h2>
        <p className={LABEL}>Focus categories and recovery correlations from MalexOS Desktop</p>
      </header>
      <CategorySplit physiology={physiology} />
      <RhythmStrip trends={physiology.trends} />
      <PeakDeepWorkHours
        hourlyDeepWork={physiology.hourlyDeepWork}
        peakHour={physiology.trends?.peakHour}
      />
      <RecoveryFocusBlock physiology={physiology} />
      <LateNightSleepBlock physiology={physiology} />
    </section>
  );
}
