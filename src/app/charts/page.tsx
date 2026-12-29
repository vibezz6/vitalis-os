'use client';

import { useMemo, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import {
  formatDateShort,
  formatLastSynced,
  formatLiters,
  formatMinutes,
  getRecoveryColorClass,
} from '@/lib/format';
import type {
  ACWRMetrics,
  BaselineMetric,
  HydrationCorrelation,
  OSPayload,
  OSRange,
  PersonalBaselines,
  PersonalInsights,
  PersonalRecord,
  SleepStudyCorrelation,
  TimeOfDay,
  WhoopDailyMetric,
  WorkoutTimingBucket,
} from '@/types/os';

const RANGES: OSRange[] = [14, 30, 90];
const TIME_ORDER: TimeOfDay[] = ['morning', 'afternoon', 'evening', 'night'];
const TIME_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

const CHART_W = 560;
const CHART_H = 190;
const PLOT_L = 8;
const PLOT_R = 552;
const PLOT_W = PLOT_R - PLOT_L;
const PLOT_T = 16;
const PLOT_B = 172;

const CARD =
  'flex h-full min-w-0 flex-col justify-between gap-4 rounded-2xl border border-outline-subtle bg-surface-container-low p-5 sm:p-6';
const CARD_TITLE = 'font-headline text-[20px] leading-[26px] text-on-surface';
const METRIC_LG = 'font-mono text-[20px] leading-[26px] tabular-nums';
const METRIC_SM = 'font-mono text-[12px] leading-4 tabular-nums';
const FOOTER =
  'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[12px] leading-4 text-on-surface-variant tabular-nums';
const INNER = 'rounded-lg border border-outline-subtle bg-surface-container';
const TH = 'px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted';
const TD = 'px-3 py-2.5 font-mono text-[12px] tabular-nums';

/* ------------------------------------------------------------------ */
/* Numeric helpers                                                     */
/* ------------------------------------------------------------------ */

function num(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function present(values: Array<number | null>): number[] {
  return values.filter((v): v is number => v != null);
}

function average(values: Array<number | null>): { value: number | null; n: number } {
  const list = present(values);
  if (list.length === 0) return { value: null, n: 0 };
  return { value: list.reduce((a, b) => a + b, 0) / list.length, n: list.length };
}

function fmt(value: number | null | undefined, digits = 0, unit = ''): string {
  const v = num(value);
  if (v == null) return '—';
  return `${v.toFixed(digits)}${unit}`;
}

function signed(value: number | null | undefined, digits = 1, unit = ''): string {
  const v = num(value);
  if (v == null) return '—';
  const rounded = Number(v.toFixed(digits));
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '±';
  return `${sign}${Math.abs(rounded).toFixed(digits)}${unit}`;
}

function signedMinutes(value: number | null | undefined): string {
  const v = num(value);
  if (v == null) return '—';
  const rounded = Math.round(v);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '±';
  return `${sign}${formatMinutes(Math.abs(rounded))}`;
}

function rating(value: number | null | undefined): string {
  return fmt(value, 1, '/5');
}

function sampleLabel(n: number): string {
  return `n = ${n} ${n === 1 ? 'day' : 'days'}`;
}

function latestOf(
  days: WhoopDailyMetric[],
  pick: (d: WhoopDailyMetric) => number | null,
): number | null {
  for (let i = days.length - 1; i >= 0; i -= 1) {
    const v = pick(days[i]);
    if (v != null) return v;
  }
  return null;
}

function resolveLatest(
  baseline: BaselineMetric,
  days: WhoopDailyMetric[],
  pick: (d: WhoopDailyMetric) => number | null,
): { latest: number | null; delta: number | null } {
  if (baseline.latest != null) return { latest: baseline.latest, delta: baseline.delta };
  const latest = latestOf(days, pick);
  const delta =
    latest != null && baseline.baseline30d != null ? latest - baseline.baseline30d : null;
  return { latest, delta };
}

/* ------------------------------------------------------------------ */
/* Chart geometry                                                      */
/* ------------------------------------------------------------------ */

function slotWidth(count: number): number {
  return PLOT_W / Math.max(1, count);
}

function xAt(index: number, count: number): number {
  const slot = slotWidth(count);
  return PLOT_L + slot * index + slot / 2;
}

function barWidth(count: number): number {
  const slot = slotWidth(count);
  return Math.max(1.5, Math.min(18, slot * 0.58));
}

function scaleY(value: number, min: number, max: number, top = PLOT_T, bottom = PLOT_B): number {
  const span = max - min || 1;
  const t = Math.min(1, Math.max(0, (value - min) / span));
  return bottom - t * (bottom - top);
}

function domain(values: number[], minSpan: number): [number, number] {
  if (values.length === 0) return [0, minSpan];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(minSpan, hi - lo);
  const mid = (lo + hi) / 2;
  const pad = span * 0.12;
  return [mid - span / 2 - pad, mid + span / 2 + pad];
}

function lineSegments(
  values: Array<number | null>,
  toY: (v: number) => number,
): Array<Array<{ x: number; y: number }>> {
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  values.forEach((v, i) => {
    if (v == null) {
      if (current.length > 0) segments.push(current);
      current = [];
      return;
    }
    current.push({ x: xAt(i, values.length), y: toY(v) });
  });
  if (current.length > 0) segments.push(current);
  return segments;
}

function SeriesLine({
  values,
  toY,
  className,
  width = 2.5,
  dashed = false,
}: {
  values: Array<number | null>;
  toY: (v: number) => number;
  className: string;
  width?: number;
  dashed?: boolean;
}) {
  return (
    <g className={className}>
      {lineSegments(values, toY).map((segment) =>
        segment.length === 1 ? (
          <circle
            key={segment[0].x}
            cx={segment[0].x}
            cy={segment[0].y}
            r={width}
            fill="currentColor"
          />
        ) : (
          <polyline
            key={segment[0].x}
            fill="none"
            stroke="currentColor"
            strokeWidth={width}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashed ? '4 4' : undefined}
            points={segment.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
          />
        ),
      )}
    </g>
  );
}

function GridLines() {
  const rows = [PLOT_T + 24, (PLOT_T + PLOT_B) / 2, PLOT_B];
  return (
    <g className="text-outline-subtle">
      {rows.map((y) => (
        <line key={y} x1={0} x2={CHART_W} y1={y} y2={y} stroke="currentColor" strokeWidth={1} />
      ))}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Day selection                                                       */
/* ------------------------------------------------------------------ */

interface DaySelection {
  index: number;
  day: WhoopDailyMetric | null;
  pinned: boolean;
  hover: (index: number | null) => void;
  pin: (index: number) => void;
  step: (delta: number) => void;
  clear: () => void;
}

function useDaySelection(days: WhoopDailyMetric[]): DaySelection {
  const [pinnedDate, setPinnedDate] = useState<string | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);

  const pinnedIndex = pinnedDate ? days.findIndex((d) => d.day_date === pinnedDate) : -1;
  const hoverIndex = hoverDate ? days.findIndex((d) => d.day_date === hoverDate) : -1;
  const restIndex = pinnedIndex >= 0 ? pinnedIndex : days.length - 1;
  const index = hoverIndex >= 0 ? hoverIndex : restIndex;

  return {
    index,
    day: index >= 0 ? days[index] : null,
    pinned: pinnedIndex >= 0,
    hover: (i) => setHoverDate(i == null ? null : (days[i]?.day_date ?? null)),
    pin: (i) => {
      const date = days[i]?.day_date;
      if (!date) return;
      setPinnedDate((prev) => (prev === date ? null : date));
    },
    step: (delta) => {
      if (days.length === 0) return;
      const next = Math.min(days.length - 1, Math.max(0, restIndex + delta));
      setHoverDate(null);
      setPinnedDate(days[next].day_date);
    },
    clear: () => setPinnedDate(null),
  };
}

function indexFromPointer(
  event: MouseEvent<SVGSVGElement> | PointerEvent<SVGSVGElement>,
  count: number,
): number {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  const x = ((event.clientX - rect.left) / rect.width) * CHART_W;
  const i = Math.floor((x - PLOT_L) / slotWidth(count));
  return Math.min(count - 1, Math.max(0, i));
}

function InteractiveChart({
  label,
  count,
  selection,
  children,
}: {
  label: string;
  count: number;
  selection: DaySelection;
  children: ReactNode;
}) {
  const slot = slotWidth(count);
  const cursorX = selection.index >= 0 ? xAt(selection.index, count) : null;

  return (
    <svg
      viewBox={`0 0 ${CHART_W} ${CHART_H}`}
      className="block h-auto w-full cursor-crosshair touch-pan-y select-none"
      role="img"
      aria-label={label}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') selection.hover(indexFromPointer(event, count));
      }}
      onPointerLeave={() => selection.hover(null)}
      onClick={(event) => selection.pin(indexFromPointer(event, count))}
    >
      <GridLines />
      {cursorX != null ? (
        <rect
          x={cursorX - slot / 2}
          y={PLOT_T - 8}
          width={slot}
          height={PLOT_B - PLOT_T + 8}
          rx={2}
          fill="currentColor"
          className="text-on-surface/5"
        />
      ) : null}
      {children}
      {cursorX != null ? (
        <line
          x1={cursorX}
          x2={cursorX}
          y1={PLOT_B + 4}
          y2={PLOT_B + 10}
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          className="text-on-surface"
        />
      ) : null}
    </svg>
  );
}

function DayReadout({
  selection,
  count,
  chartName,
  children,
}: {
  selection: DaySelection;
  count: number;
  chartName: string;
  children: ReactNode;
}) {
  const { day } = selection;
  if (!day) return null;
  const stepClass =
    'inline-flex h-7 w-7 items-center justify-center rounded-lg border border-outline-subtle text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-40';

  return (
    <div className="flex min-h-[44px] items-center justify-between gap-3 rounded-lg border border-outline-subtle bg-surface px-3 py-2">
      <div
        className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-[12px] leading-4 tabular-nums"
        aria-live={selection.pinned ? 'polite' : 'off'}
      >
        <span className="text-on-surface">{formatDateShort(day.day_date)}</span>
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {selection.pinned ? (
          <button
            type="button"
            onClick={selection.clear}
            className="rounded-lg px-2 py-1 text-[11px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
          >
            Latest
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => selection.step(-1)}
          disabled={selection.index <= 0}
          aria-label={`Previous day in ${chartName}`}
          className={stepClass}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => selection.step(1)}
          disabled={selection.index >= count - 1}
          aria-label={`Next day in ${chartName}`}
          className={stepClass}
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function EmptyChart({ message, n }: { message: string; n: number }) {
  return (
    <div className="flex min-h-[190px] flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-outline-subtle bg-surface px-6 py-8 text-center">
      <p className="max-w-xs font-body text-[14px] leading-5 text-on-surface-variant">{message}</p>
      <p className={`${METRIC_SM} text-on-surface-muted`}>{sampleLabel(n)}</p>
    </div>
  );
}

function SampleCount({ n }: { n: number }) {
  return <span className={`${METRIC_SM} text-on-surface-muted`}>{sampleLabel(n)}</span>;
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function ChartsPage() {
  const { data, loading, error, range, setRange, refresh } = useOS();

  const todayMetric = data
    ? (data.historyMetrics.find((m) => m.day_date === data.todayDate) ??
      (data.latestMetrics?.day_date === data.todayDate ? data.latestMetrics : null))
    : null;
  const todayRecovery = num(todayMetric?.recovery_score);
  const windowRange = data?.insights.range ?? range;
  const switching = data != null && data.range !== range;

  return (
    <AppShell>
      <header className="flex flex-wrap items-baseline justify-between gap-4 border-b border-outline-subtle pb-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">
            Analytics Matrix
          </h1>
          <p className={`${METRIC_SM} text-on-surface-variant`} aria-live="polite">
            {data
              ? `${windowRange}-Day Window · ${data.insights.syncedDaysInRange} synced ${
                  data.insights.syncedDaysInRange === 1 ? 'day' : 'days'
                }`
              : `${range}-Day Window`}
            {switching ? ` · Loading ${range}D…` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-center">
          <div
            role="group"
            aria-label="Analysis window"
            className="inline-flex items-center gap-1 rounded-full border border-outline bg-surface p-1"
          >
            {RANGES.map((r) => {
              const active = r === range;
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRange(r)}
                  className={`rounded-full px-3 py-1 font-mono text-[12px] leading-4 tabular-nums transition-colors duration-100 ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {r}D
                </button>
              );
            })}
          </div>
          {data ? (
            <span
              className={`inline-flex items-center rounded-full border border-outline-subtle bg-surface px-3 py-1.5 font-mono text-[12px] leading-4 tabular-nums ${getRecoveryColorClass(todayRecovery)}`}
              title="Today's WHOOP recovery"
            >
              {todayRecovery != null ? `${Math.round(todayRecovery)}% Today` : 'Today —'}
            </span>
          ) : null}
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline bg-surface px-5 py-4 text-[14px] text-on-surface-variant"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refresh({ autoSync: false })}
            className="rounded-lg border border-outline px-3 py-1.5 text-[13px] text-on-surface transition-colors duration-100 hover:bg-surface-container-low"
          >
            Retry
          </button>
        </div>
      ) : null}

      {data ? (
        <ChartsContent data={data} />
      ) : loading ? (
        <div role="status" className="mt-6">
          <span className="sr-only">Loading analytics</span>
          <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-[340px] animate-pulse rounded-2xl border border-outline-subtle bg-surface-container-low"
              />
            ))}
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}

function ChartsContent({ data }: { data: OSPayload }) {
  const days = useMemo(
    () => [...data.historyMetrics].sort((a, b) => a.day_date.localeCompare(b.day_date)),
    [data.historyMetrics],
  );
  const { insights } = data;

  return (
    <>
      <div className="mt-6 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        <RecoveryCard days={days} acwr={insights.acwr} />
        <HrvCard days={days} insights={insights} />
        <SleepCard days={days} insights={insights} />
        <RecordsCard data={data} />
      </div>

      <section aria-labelledby="personal-intelligence" className="mt-8 flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h2
            id="personal-intelligence"
            className="font-headline text-[24px] leading-[30px] text-on-surface"
          >
            Personal Intelligence
          </h2>
          <p className="font-body text-[14px] leading-5 text-on-surface-muted">
            Computed strictly from synced WHOOP history, journal entries, hydration, and study logs
          </p>
        </div>

        <WorkoutTimingPanel timing={insights.workoutTiming} />

        <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
          <SleepStudyPanel study={insights.sleepToStudy} />
          <HydrationPanel hydration={insights.hydrationImpact} baselines={insights.baselines} />
        </div>
      </section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Card 1 — Recovery & Strain                                          */
/* ------------------------------------------------------------------ */

const ACWR_TONE: Record<ACWRMetrics['status'], string> = {
  undertraining: 'text-on-surface-variant',
  optimal: 'text-recovery-green',
  caution: 'text-recovery-amber',
  overreaching: 'text-recovery-red',
  insufficient: 'text-on-surface-muted',
};

function RecoveryCard({ days, acwr }: { days: WhoopDailyMetric[]; acwr: ACWRMetrics }) {
  const selection = useDaySelection(days);
  const recoveries = days.map((d) => num(d.recovery_score));
  const strains = days.map((d) => num(d.strain));
  const avgRecovery = average(recoveries);
  const avgStrain = average(strains);
  const count = days.length;
  const width = barWidth(count);
  const recoveryY = (v: number) => scaleY(v, 0, 100);
  const strainY = (v: number) => scaleY(v, 0, 21);

  const active = selection.day;
  const activeRecovery = num(active?.recovery_score);
  const activeStrain = num(active?.strain);
  const mid = days[Math.floor((count - 1) / 2)];

  return (
    <section aria-labelledby="matrix-recovery" className={CARD}>
      <div className="flex flex-col gap-3">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="flex flex-col gap-0.5">
            <h2 id="matrix-recovery" className={CARD_TITLE}>
              Recovery &amp; Strain
            </h2>
            <SampleCount n={avgRecovery.n} />
          </div>
          <div className="flex items-baseline gap-4">
            <span className={`${METRIC_LG} ${getRecoveryColorClass(avgRecovery.value)}`}>
              <span className="sr-only">Average recovery </span>
              {fmt(avgRecovery.value, 0, '%')}
            </span>
            <span className={`${METRIC_SM} text-on-surface-variant`}>
              <span className="sr-only">Average </span>
              {fmt(avgStrain.value, 1)} Strain
            </span>
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-outline-subtle bg-surface px-3 py-2">
          <span className="font-body text-[12px] text-on-surface-muted">Acute:Chronic Load</span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] leading-4 tabular-nums">
            <span className="text-on-surface-variant">
              7d {fmt(acwr.acute7d, 1)} / 28d {fmt(acwr.chronic28d, 1)}
            </span>
            <span className={ACWR_TONE[acwr.status]}>
              {acwr.ratio != null ? `${acwr.ratio.toFixed(2)} · ${acwr.label}` : acwr.label}
            </span>
          </div>
        </div>
      </div>

      {count < 2 ? (
        <EmptyChart
          message="Sync at least 2 days of WHOOP cycles to chart Recovery & Strain"
          n={count}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <DayReadout selection={selection} count={count} chartName="Recovery and Strain chart">
            <span className={getRecoveryColorClass(activeRecovery)}>
              Recovery {fmt(activeRecovery, 0, '%')}
            </span>
            <span className="text-on-surface-variant">Strain {fmt(activeStrain, 1)}</span>
          </DayReadout>
          <InteractiveChart
            count={count}
            selection={selection}
            label={`Recovery and Strain from ${formatDateShort(days[0].day_date)} to ${formatDateShort(days[count - 1].day_date)} across ${count} synced days. Average recovery ${fmt(avgRecovery.value, 0, '%')}, average strain ${fmt(avgStrain.value, 1)}.`}
          >
            <g className="text-surface-container-high">
              {strains.map((s, i) => {
                if (s == null) return null;
                const y = strainY(s);
                return (
                  <rect
                    key={days[i].day_date}
                    x={xAt(i, count) - width / 2}
                    y={y}
                    width={width}
                    height={Math.max(0, PLOT_B - y)}
                    rx={Math.min(2, width / 2)}
                    fill="currentColor"
                    className={i === selection.index ? 'text-surface-container-highest' : undefined}
                  />
                );
              })}
            </g>
            <SeriesLine values={recoveries} toY={recoveryY} className="text-recovery-green" />
            {activeRecovery != null ? (
              <circle
                cx={xAt(selection.index, count)}
                cy={recoveryY(activeRecovery)}
                r={4.5}
                fill="currentColor"
                className="text-recovery-green"
              />
            ) : null}
          </InteractiveChart>
        </div>
      )}

      <footer className={FOOTER}>
        <span>{count > 0 ? formatDateShort(days[0].day_date) : '—'}</span>
        {count > 2 ? <span>{formatDateShort(mid.day_date)}</span> : null}
        <span>{count > 1 ? formatDateShort(days[count - 1].day_date) : '—'}</span>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card 2 — HRV & Resting HR                                           */
/* ------------------------------------------------------------------ */

function HrvCard({ days, insights }: { days: WhoopDailyMetric[]; insights: PersonalInsights }) {
  const selection = useDaySelection(days);
  const { hrv: hrvBase, rhr: rhrBase } = insights.baselines;
  const hrvs = days.map((d) => num(d.hrv_rmssd_milli));
  const rhrs = days.map((d) => num(d.resting_heart_rate));
  const hrvValues = present(hrvs);
  const rhrValues = present(rhrs);
  const hrvLatest = resolveLatest(hrvBase, days, (d) => num(d.hrv_rmssd_milli));
  const rhrLatest = resolveLatest(rhrBase, days, (d) => num(d.resting_heart_rate));
  const count = days.length;
  const charted = Math.max(hrvValues.length, rhrValues.length);

  const [hrvLo, hrvHi] = domain(
    hrvBase.baseline30d != null ? [...hrvValues, hrvBase.baseline30d] : hrvValues,
    12,
  );
  const [rhrLo, rhrHi] = domain(rhrValues, 6);
  const hrvY = (v: number) => scaleY(v, hrvLo, hrvHi, PLOT_T, 104);
  const rhrY = (v: number) => scaleY(v, rhrLo, rhrHi, 118, PLOT_B - 4);

  const activeHrv = num(selection.day?.hrv_rmssd_milli);
  const activeRhr = num(selection.day?.resting_heart_rate);
  const activeDelta =
    activeHrv != null && hrvBase.baseline30d != null ? activeHrv - hrvBase.baseline30d : null;

  return (
    <section aria-labelledby="matrix-hrv" className={CARD}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <h2 id="matrix-hrv" className={CARD_TITLE}>
            HRV &amp; Resting HR
          </h2>
          <SampleCount n={hrvValues.length} />
        </div>
        <div className="flex items-start gap-5">
          <div className="flex flex-col items-end gap-0.5">
            <span className={`${METRIC_LG} text-on-surface`}>
              <span className="sr-only">Latest HRV </span>
              {fmt(hrvLatest.latest, 0, ' ms')}
            </span>
            <span className={`${METRIC_SM} text-on-surface-muted`}>
              {hrvLatest.delta != null ? `${signed(hrvLatest.delta, 1, ' ms')} vs 30d` : 'No 30d baseline'}
            </span>
          </div>
          <div className="flex flex-col items-end gap-0.5">
            <span className={`${METRIC_LG} text-recovery-amber`}>
              <span className="sr-only">Latest resting heart rate </span>
              {fmt(rhrLatest.latest, 0, ' bpm')}
            </span>
            <span className={`${METRIC_SM} text-on-surface-muted`}>
              {rhrLatest.delta != null ? `${signed(rhrLatest.delta, 1, ' bpm')} vs 30d` : 'No 30d baseline'}
            </span>
          </div>
        </div>
      </header>

      {charted < 2 ? (
        <EmptyChart
          message="Sync at least 2 days of WHOOP recovery data to chart HRV & Resting HR"
          n={charted}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <DayReadout selection={selection} count={count} chartName="HRV and Resting HR chart">
            <span className="text-on-surface">HRV {fmt(activeHrv, 1, ' ms')}</span>
            {activeDelta != null ? (
              <span className="text-on-surface-muted">{signed(activeDelta, 1)} vs 30d</span>
            ) : null}
            <span className="text-recovery-amber">RHR {fmt(activeRhr, 0, ' bpm')}</span>
          </DayReadout>
          <InteractiveChart
            count={count}
            selection={selection}
            label={`HRV and resting heart rate across ${charted} synced days. Latest HRV ${fmt(hrvLatest.latest, 0, ' ms')} against a 30-day baseline of ${fmt(hrvBase.baseline30d, 1, ' ms')}. Latest resting heart rate ${fmt(rhrLatest.latest, 0, ' bpm')}.`}
          >
            {hrvBase.baseline30d != null ? (
              <line
                x1={PLOT_L}
                x2={PLOT_R}
                y1={hrvY(hrvBase.baseline30d)}
                y2={hrvY(hrvBase.baseline30d)}
                stroke="currentColor"
                strokeWidth={1}
                strokeDasharray="2 5"
                className="text-on-surface-muted/60"
              />
            ) : null}
            <SeriesLine values={rhrs} toY={rhrY} className="text-recovery-amber" width={2} dashed />
            <SeriesLine values={hrvs} toY={hrvY} className="text-on-surface" />
            {activeHrv != null ? (
              <circle
                cx={xAt(selection.index, count)}
                cy={hrvY(activeHrv)}
                r={4.5}
                fill="currentColor"
                className="text-on-surface"
              />
            ) : null}
            {activeRhr != null ? (
              <circle
                cx={xAt(selection.index, count)}
                cy={rhrY(activeRhr)}
                r={3.5}
                fill="currentColor"
                className="text-recovery-amber"
              />
            ) : null}
          </InteractiveChart>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 font-body text-[11px] text-on-surface-muted">
            <li className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 bg-on-surface" aria-hidden="true" />
              HRV
            </li>
            <li className="inline-flex items-center gap-1.5">
              <span className="w-3 border-t border-dotted border-on-surface-muted" aria-hidden="true" />
              30d HRV baseline
            </li>
            <li className="inline-flex items-center gap-1.5">
              <span className="w-3 border-t-2 border-dashed border-recovery-amber" aria-hidden="true" />
              Resting HR
            </li>
          </ul>
        </div>
      )}

      <footer className={FOOTER}>
        <span>Peak {fmt(insights.hrvPeak, 0, ' ms')}</span>
        <span>
          30d Base {fmt(hrvBase.baseline30d, 1, ' ms')} (n={hrvBase.sampleDays})
        </span>
        <span>Floor {fmt(insights.rhrFloor, 0, ' bpm')}</span>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card 3 — Sleep Architecture                                         */
/* ------------------------------------------------------------------ */

function sleepStages(d: WhoopDailyMetric) {
  const deep = num(d.deep_min);
  const rem = num(d.rem_min);
  const light = num(d.light_min);
  const total = Math.max(0, deep ?? 0) + Math.max(0, rem ?? 0) + Math.max(0, light ?? 0);
  return { deep, rem, light, total };
}

function SleepCard({ days, insights }: { days: WhoopDailyMetric[]; insights: PersonalInsights }) {
  const nights = useMemo(() => days.filter((d) => sleepStages(d).total > 0), [days]);
  const selection = useDaySelection(nights);
  const { sleep } = insights;
  const count = nights.length;
  const width = barWidth(count);
  const stages = nights.map(sleepStages);
  const maxTotal = Math.max(480, ...stages.map((s) => s.total));
  const toHeight = (min: number | null) => (Math.max(0, min ?? 0) / maxTotal) * (PLOT_B - PLOT_T);

  const active = selection.day;
  const activeStages = active ? sleepStages(active) : null;
  const activeTotal = num(active?.sleep_duration_min) ?? activeStages?.total ?? null;

  return (
    <section aria-labelledby="matrix-sleep" className={CARD}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-col gap-0.5">
          <h2 id="matrix-sleep" className={CARD_TITLE}>
            Sleep Architecture
          </h2>
          <SampleCount n={sleep.sampleDays} />
        </div>
        <div className="flex items-baseline gap-4">
          <span className={`${METRIC_LG} text-sleep-indigo`}>
            <span className="sr-only">Average sleep </span>
            {formatMinutes(sleep.avgDurationMin)}
          </span>
          <span className={`${METRIC_SM} text-on-surface-variant`}>
            <span className="sr-only">Average </span>
            {fmt(sleep.avgEfficiency, 0, '%')} Efficiency
          </span>
        </div>
      </header>

      {count === 0 ? (
        <EmptyChart
          message="Sync a WHOOP sleep cycle to chart Deep, REM, and Light stages"
          n={count}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <DayReadout selection={selection} count={count} chartName="Sleep Architecture chart">
            <span className="text-on-surface">Sleep {formatMinutes(activeTotal)}</span>
            <span className="text-sleep-indigo">Deep {formatMinutes(activeStages?.deep)}</span>
            <span className="text-water-cyan">REM {formatMinutes(activeStages?.rem)}</span>
            <span className="text-on-surface-variant">Light {formatMinutes(activeStages?.light)}</span>
            <span className="text-on-surface-muted">
              Debt {formatMinutes(num(active?.sleep_debt_min))}
            </span>
          </DayReadout>
          <InteractiveChart
            count={count}
            selection={selection}
            label={`Stacked sleep stages across ${count} synced ${count === 1 ? 'night' : 'nights'}. Average deep ${formatMinutes(sleep.avgDeepMin)}, REM ${formatMinutes(sleep.avgRemMin)}, light ${formatMinutes(sleep.avgLightMin)}. Seven-day cumulative sleep debt ${formatMinutes(sleep.cumulativeDebt7dMin)}.`}
          >
            {stages.map((s, i) => {
              const x = xAt(i, count) - width / 2;
              const deepH = toHeight(s.deep);
              const remH = toHeight(s.rem);
              const lightH = toHeight(s.light);
              const deepY = PLOT_B - deepH;
              const remY = deepY - remH;
              const lightY = remY - lightH;
              return (
                <g key={nights[i].day_date} opacity={i === selection.index ? 1 : 0.82}>
                  <rect x={x} y={lightY} width={width} height={lightH} fill="currentColor" className="text-on-surface-muted/35" />
                  <rect x={x} y={remY} width={width} height={remH} fill="currentColor" className="text-water-cyan" />
                  <rect x={x} y={deepY} width={width} height={deepH} fill="currentColor" className="text-sleep-indigo" />
                </g>
              );
            })}
          </InteractiveChart>
        </div>
      )}

      <footer className={FOOTER}>
        <span className="text-sleep-indigo">Deep {formatMinutes(sleep.avgDeepMin)}</span>
        <span className="text-water-cyan">REM {formatMinutes(sleep.avgRemMin)}</span>
        <span>Light {formatMinutes(sleep.avgLightMin)}</span>
        <span>7d Debt {formatMinutes(sleep.cumulativeDebt7dMin)}</span>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card 4 — Personal Records & Baselines                               */
/* ------------------------------------------------------------------ */

interface RecordTile {
  key: string;
  label: string;
  value: string;
  detail: string;
  tone: string;
}

function formatWeight(lb: number): string {
  return `${Number.isInteger(lb) ? lb : lb.toFixed(1)} lb`;
}

function prTile(pr: PersonalRecord): RecordTile {
  const weight = num(pr.max_weight_lb) ?? 0;
  const reps = num(pr.max_reps) ?? 0;
  const est = num(pr.best_est_1rm) ?? 0;
  const repUnit = /\(sec\)/i.test(pr.exercise_name) ? 'sec' : 'reps';
  const achieved = pr.achieved_at.slice(0, 10);

  if (weight > 0) {
    const parts = [
      est > 0 ? `Est. 1RM ${formatWeight(Math.round(est * 10) / 10)}` : null,
      reps > 0 ? `${reps} max ${repUnit}` : null,
    ].filter(Boolean);
    return {
      key: pr.id,
      label: pr.exercise_name,
      value: formatWeight(weight),
      detail: parts.join(' · ') || formatDateShort(achieved),
      tone: 'text-on-surface',
    };
  }

  return {
    key: pr.id,
    label: pr.exercise_name,
    value: `${reps} ${repUnit}`,
    detail: `Logged ${formatDateShort(achieved)}`,
    tone: 'text-on-surface',
  };
}

function RecordsCard({ data }: { data: OSPayload }) {
  const { syncing, syncWhoop } = useOS();
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const { insights, hydration, whoop } = data;
  const { baselines, sleep } = insights;

  const prs = data.personalRecords
    .filter((pr) => (num(pr.max_weight_lb) ?? 0) > 0 || (num(pr.max_reps) ?? 0) > 0)
    .slice(0, 3)
    .map(prTile);

  const bio: RecordTile[] = [];
  if (insights.hrvPeak != null) {
    bio.push({
      key: 'hrv-peak',
      label: 'HRV Peak',
      value: fmt(insights.hrvPeak, 0, ' ms'),
      detail: `30d base ${fmt(baselines.hrv.baseline30d, 1, ' ms')} · n=${baselines.hrv.sampleDays}`,
      tone: 'text-recovery-green',
    });
  }
  if (insights.rhrFloor != null) {
    bio.push({
      key: 'rhr-floor',
      label: 'RHR Floor',
      value: fmt(insights.rhrFloor, 0, ' bpm'),
      detail: `30d base ${fmt(baselines.rhr.baseline30d, 1, ' bpm')} · n=${baselines.rhr.sampleDays}`,
      tone: 'text-recovery-amber',
    });
  }
  if (sleep.avgDurationMin != null) {
    bio.push({
      key: 'avg-sleep',
      label: 'Avg Sleep',
      value: formatMinutes(sleep.avgDurationMin),
      detail: `30d base ${formatMinutes(baselines.sleepMin.baseline30d)} · n=${baselines.sleepMin.sampleDays}`,
      tone: 'text-sleep-indigo',
    });
  }
  if (baselines.recovery.baseline30d != null) {
    bio.push({
      key: 'recovery-base',
      label: '30d Recovery Baseline',
      value: fmt(baselines.recovery.baseline30d, 0, '%'),
      detail: sampleLabel(baselines.recovery.sampleDays),
      tone: getRecoveryColorClass(baselines.recovery.baseline30d),
    });
  }

  const tiles = [...prs, ...bio].slice(0, 4);

  async function handleSync() {
    setFeedback(null);
    const result = await syncWhoop('incremental');
    setFeedback(
      result.ok
        ? {
            ok: true,
            text: `${result.syncedDays ?? 0} days, ${result.syncedWorkouts ?? 0} workouts synced`,
          }
        : { ok: false, text: result.error || 'WHOOP sync failed' },
    );
  }

  return (
    <section aria-labelledby="matrix-records" className={CARD}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="matrix-records" className={CARD_TITLE}>
            Personal Records &amp; Baselines
          </h2>
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            {data.stats.totalPrs} logged {data.stats.totalPrs === 1 ? 'PR' : 'PRs'} ·{' '}
            {sampleLabel(insights.syncedDaysInRange)}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={syncing || !whoop.connected}
          title={whoop.connected ? 'Sync latest WHOOP data' : 'Connect WHOOP in Settings'}
          className="inline-flex items-center gap-1.5 rounded-full border border-outline bg-surface-container-high px-3.5 py-1.5 text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
          {syncing ? 'Syncing…' : 'Sync WHOOP'}
        </button>
      </header>

      <div className="flex flex-1 flex-col gap-3">
        {tiles.length === 0 ? (
          <EmptyChart
            message="Log a workout or sync WHOOP to see personal records and baselines"
            n={insights.syncedDaysInRange}
          />
        ) : (
          <ul className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
            {tiles.map((tile) => (
              <li key={tile.key} className={`${INNER} flex min-w-0 flex-col justify-between gap-2 p-4`}>
                <span className="truncate font-body text-[12px] text-on-surface-variant" title={tile.label}>
                  {tile.label}
                </span>
                <span className={`font-mono text-[18px] leading-6 tabular-nums ${tile.tone}`}>
                  {tile.value}
                </span>
                <span className="font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums">
                  {tile.detail}
                </span>
              </li>
            ))}
          </ul>
        )}
        {tiles.length > 0 && prs.length === 0 ? (
          <p className="font-body text-[12px] text-on-surface-muted">
            No strength PRs logged yet. Records appear here after your first logged workout.
          </p>
        ) : null}
        <p role="status" className={feedback?.ok ? `${METRIC_SM} text-on-surface-variant` : 'sr-only'}>
          {feedback?.ok ? feedback.text : ''}
        </p>
        {feedback && !feedback.ok ? (
          <p role="alert" className={`${METRIC_SM} text-on-surface`}>
            {feedback.text}
          </p>
        ) : null}
      </div>

      <footer className={`${FOOTER} border-t border-outline-subtle pt-3`}>
        <span>Water goal {formatLiters(hydration.baseGoalMl)}</span>
        <span>
          {whoop.lastSyncedAt ? `Synced ${formatLastSynced(whoop.lastSyncedAt)}` : 'Not synced yet'}
        </span>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Personal Intelligence                                               */
/* ------------------------------------------------------------------ */

function PanelHeader({
  id,
  title,
  summary,
  meta,
}: {
  id: string;
  title: string;
  summary: string;
  meta?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={id} className={CARD_TITLE}>
          {title}
        </h3>
        {meta}
      </div>
      <p className="font-body text-[14px] leading-5 text-on-surface-variant">{summary}</p>
    </header>
  );
}

const TIMING_COLUMNS = [
  'Window',
  'Workouts',
  'Avg Strain',
  'Next-Day Recovery',
  'HRV Δ vs 30d',
  'Night Deep+REM',
  'Sleep Eff.',
  'Next-Day Rating',
];

function emptyBucket(bucket: TimeOfDay): WorkoutTimingBucket {
  return {
    bucket,
    label: TIME_LABELS[bucket],
    workoutCount: 0,
    pairedDays: 0,
    avgStrain: null,
    avgNextDayRecovery: null,
    avgNextDayHrvDelta: null,
    avgNextDayRhrDelta: null,
    avgNightDeepRemMin: null,
    avgNightEfficiency: null,
    avgNextDayRating: null,
  };
}

function WorkoutTimingPanel({ timing }: { timing: PersonalInsights['workoutTiming'] }) {
  const buckets = TIME_ORDER.map(
    (b) => timing.buckets.find((item) => item.bucket === b) ?? emptyBucket(b),
  );
  const pairedTotal = buckets.reduce((acc, b) => acc + b.pairedDays, 0);

  return (
    <section
      aria-labelledby="intel-timing"
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface-container-low p-5 sm:p-6"
    >
      <PanelHeader
        id="intel-timing"
        title="Workout Timing → Next-Day Recovery & Sleep"
        summary={timing.summary}
        meta={
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            {timing.totalWorkouts} {timing.totalWorkouts === 1 ? 'workout' : 'workouts'} ·{' '}
            {sampleLabel(pairedTotal)} paired
          </span>
        }
      />

      <div
        className="overflow-x-auto rounded-lg border border-outline-subtle"
        role="region"
        aria-labelledby="intel-timing-caption"
        tabIndex={0}
      >
        <table className="w-full min-w-[860px] border-collapse text-left">
          <caption id="intel-timing-caption" className="sr-only">
            Workout timing compared with next-day recovery and sleep
          </caption>
          <thead className="bg-surface">
            <tr className="border-b border-outline-subtle">
              {TIMING_COLUMNS.map((col) => (
                <th key={col} scope="col" className={`${TH} whitespace-nowrap`}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => {
              const best = timing.bestBucket === b.bucket;
              const paired = b.pairedDays > 0;
              const cell = (text: string) => (paired ? text : '—');
              return (
                <tr
                  key={b.bucket}
                  className={`border-b border-outline-subtle last:border-b-0 ${
                    best ? 'bg-surface-container-high' : ''
                  }`}
                >
                  <th scope="row" className="px-3 py-3 text-left font-normal">
                    <div className="flex flex-col gap-0.5">
                      <span className="inline-flex items-center gap-2 font-body text-[14px] text-on-surface">
                        {TIME_LABELS[b.bucket]}
                        {best ? (
                          <span className="rounded-full border border-outline px-1.5 py-px font-mono text-[10px] leading-3 text-on-surface-variant">
                            Best
                          </span>
                        ) : null}
                      </span>
                      <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                        n={b.pairedDays}
                      </span>
                    </div>
                  </th>
                  <td className={`${TD} text-on-surface`}>{b.workoutCount}</td>
                  <td className={`${TD} text-on-surface-variant`}>{fmt(b.avgStrain, 1)}</td>
                  <td
                    className={`${TD} ${paired ? getRecoveryColorClass(b.avgNextDayRecovery) : 'text-on-surface-muted'}`}
                  >
                    {cell(fmt(b.avgNextDayRecovery, 0, '%'))}
                  </td>
                  <td className={`${TD} text-on-surface-variant`}>
                    {cell(signed(b.avgNextDayHrvDelta, 1, ' ms'))}
                  </td>
                  <td
                    className={`${TD} ${paired && b.avgNightDeepRemMin != null ? 'text-sleep-indigo' : 'text-on-surface-muted'}`}
                  >
                    {cell(formatMinutes(b.avgNightDeepRemMin))}
                  </td>
                  <td className={`${TD} text-on-surface-variant`}>
                    {cell(fmt(b.avgNightEfficiency, 0, '%'))}
                  </td>
                  <td className={`${TD} text-on-surface-variant`}>{cell(rating(b.avgNextDayRating))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface ComparisonRow {
  label: string;
  left: ReactNode;
  right: ReactNode;
}

function ComparisonBox({
  caption,
  leftTitle,
  rightTitle,
  leftTone = 'text-on-surface',
  rows,
}: {
  caption: string;
  leftTitle: string;
  rightTitle: string;
  leftTone?: string;
  rows: ComparisonRow[];
}) {
  return (
    <div className={`${INNER} overflow-hidden`}>
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-outline-subtle">
            <th scope="col" className={`w-1/2 border-r border-outline-subtle px-4 py-3 align-top font-body text-[13px] font-medium ${leftTone}`}>
              {leftTitle}
            </th>
            <th scope="col" className="w-1/2 px-4 py-3 align-top font-body text-[13px] font-medium text-on-surface-variant">
              {rightTitle}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-outline-subtle last:border-b-0">
              <td className="border-r border-outline-subtle px-4 py-2.5 align-top">
                <span className="block font-body text-[11px] text-on-surface-muted">{row.label}</span>
                <span className="mt-0.5 block font-mono text-[16px] leading-6 text-on-surface tabular-nums">
                  {row.left}
                </span>
              </td>
              <td className="px-4 py-2.5 align-top">
                <span className="block font-body text-[11px] text-on-surface-muted">{row.label}</span>
                <span className="mt-0.5 block font-mono text-[16px] leading-6 text-on-surface tabular-nums">
                  {row.right}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SubHeading({ children }: { children: ReactNode }) {
  return <h4 className="font-body text-[13px] font-medium text-on-surface">{children}</h4>;
}

function SleepStudyPanel({ study }: { study: SleepStudyCorrelation }) {
  const windows = TIME_ORDER.map(
    (b) =>
      study.byTimeOfDay.find((w) => w.bucket === b) ?? {
        bucket: b,
        label: TIME_LABELS[b],
        sessionCount: 0,
        totalMinutes: 0,
        avgFocus: null,
      },
  );
  const hours = (study.totalStudyMinutes / 60).toFixed(1);

  return (
    <section
      aria-labelledby="intel-study"
      className="flex min-w-0 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface-container-low p-5 sm:p-6"
    >
      <PanelHeader
        id="intel-study"
        title="Sleep → Study & Cognitive Output"
        summary={study.summary}
        meta={
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            {hours}h studied · n={study.totalStudySessions}{' '}
            {study.totalStudySessions === 1 ? 'session' : 'sessions'}
          </span>
        }
      />

      <ComparisonBox
        caption="Study output on nights with at least 7 hours 30 minutes of sleep compared with nights under 7 hours"
        leftTitle={`≥ 7h 30m Sleep (n=${study.highSleepDays})`}
        rightTitle={`< 7h 00m Sleep (n=${study.lowSleepDays})`}
        leftTone="text-sleep-indigo"
        rows={[
          {
            label: 'Avg Study Mins',
            left: fmt(study.highSleepAvgStudyMin, 0, ' min'),
            right: fmt(study.lowSleepAvgStudyMin, 0, ' min'),
          },
          {
            label: 'Avg Focus',
            left: rating(study.highSleepAvgFocus),
            right: rating(study.lowSleepAvgFocus),
          },
          {
            label: 'Avg Day Rating',
            left: rating(study.highSleepAvgDayRating),
            right: rating(study.lowSleepAvgDayRating),
          },
        ]}
      />

      <div className="flex flex-col gap-3">
        <SubHeading>Study Focus by Time of Day</SubHeading>
        <ul className="flex flex-col gap-2.5">
          {windows.map((w) => {
            const focus = num(w.avgFocus);
            const pct = focus != null ? Math.min(100, Math.max(0, (focus / 5) * 100)) : 0;
            const best = study.bestStudyWindow === w.bucket;
            return (
              <li
                key={w.bucket}
                className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3"
              >
                <span className={`font-body text-[12px] ${best ? 'text-on-surface' : 'text-on-surface-variant'}`}>
                  {TIME_LABELS[w.bucket]}
                </span>
                <span
                  className="h-1.5 overflow-hidden rounded-full bg-surface-container-high"
                  aria-hidden="true"
                >
                  <span
                    className={`block h-full rounded-full ${best ? 'bg-on-surface' : 'bg-on-surface-muted'}`}
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span className={`${METRIC_SM} text-right text-on-surface-variant`}>
                  {rating(focus)}
                  <span className="text-on-surface-muted"> · n={w.sessionCount}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-col gap-3 border-t border-outline-subtle pt-4">
        <SubHeading>Top Subjects</SubHeading>
        {study.bySubject.length === 0 ? (
          <p className="font-body text-[13px] text-on-surface-muted">
            No study sessions logged in this window.
          </p>
        ) : (
          <ol className="flex flex-col divide-y divide-outline-subtle">
            {study.bySubject.map((s) => (
              <li key={s.subject} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
                <span className="min-w-0 truncate font-body text-[13px] text-on-surface" title={s.subject}>
                  {s.subject}
                </span>
                <span className={`${METRIC_SM} shrink-0 text-on-surface-variant`}>
                  {formatMinutes(s.totalMinutes)}
                  <span className="text-on-surface-muted">
                    {' '}
                    · {rating(s.avgFocus)} · n={s.sessionCount}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function HydrationPanel({
  hydration,
  baselines,
}: {
  hydration: HydrationCorrelation;
  baselines: PersonalBaselines;
}) {
  const recoveryCell = (v: number | null) => (
    <span className={getRecoveryColorClass(v)}>{fmt(v, 0, '%')}</span>
  );
  const rhrCell = (v: number | null) => (
    <span className={v != null ? 'text-recovery-amber' : 'text-on-surface-muted'}>
      {fmt(v, 1, ' bpm')}
    </span>
  );

  const baselineRows = [
    {
      label: 'HRV',
      metric: baselines.hrv,
      base: fmt(baselines.hrv.baseline30d, 1, ' ms'),
      latest: fmt(baselines.hrv.latest, 1, ' ms'),
      delta: signed(baselines.hrv.delta, 1),
      tone: 'text-on-surface',
    },
    {
      label: 'RHR',
      metric: baselines.rhr,
      base: fmt(baselines.rhr.baseline30d, 1, ' bpm'),
      latest: fmt(baselines.rhr.latest, 1, ' bpm'),
      delta: signed(baselines.rhr.delta, 1),
      tone: 'text-recovery-amber',
    },
    {
      label: 'Sleep',
      metric: baselines.sleepMin,
      base: formatMinutes(baselines.sleepMin.baseline30d),
      latest: formatMinutes(baselines.sleepMin.latest),
      delta: signedMinutes(baselines.sleepMin.delta),
      tone: 'text-sleep-indigo',
    },
    {
      label: 'Respiratory Rate',
      metric: baselines.respiratoryRate,
      base: fmt(baselines.respiratoryRate.baseline30d, 1, ' rpm'),
      latest: fmt(baselines.respiratoryRate.latest, 1, ' rpm'),
      delta: signed(baselines.respiratoryRate.delta, 1),
      tone: 'text-on-surface',
    },
  ];

  return (
    <section
      aria-labelledby="intel-hydration"
      className="flex min-w-0 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface-container-low p-5 sm:p-6"
    >
      <PanelHeader
        id="intel-hydration"
        title="Hydration → Next-Day Recovery & RHR"
        summary={hydration.summary}
        meta={<SampleCount n={hydration.highHydrationDays + hydration.lowHydrationDays} />}
      />

      <ComparisonBox
        caption="Next-day recovery and resting heart rate after days at or above 90 percent of the water goal compared with lower-intake days"
        leftTitle={`≥ 90% Water Goal (n=${hydration.highHydrationDays})`}
        rightTitle={`< 90% Logged (n=${hydration.lowHydrationDays})`}
        leftTone="text-water-cyan"
        rows={[
          {
            label: 'Next-Day Recovery',
            left: recoveryCell(hydration.highHydrationNextRecovery),
            right: recoveryCell(hydration.lowHydrationNextRecovery),
          },
          {
            label: 'Next-Day RHR',
            left: rhrCell(hydration.highHydrationNextRhr),
            right: rhrCell(hydration.lowHydrationNextRhr),
          },
        ]}
      />

      <div className="flex flex-col gap-3">
        <h4 id="intel-baselines" className="font-body text-[13px] font-medium text-on-surface">
          30-Day Rolling Baselines
        </h4>
        <div className="overflow-x-auto rounded-lg border border-outline-subtle">
          <table aria-labelledby="intel-baselines" className="w-full min-w-[420px] border-collapse text-left">
            <thead className="bg-surface">
              <tr className="border-b border-outline-subtle">
                {['Metric', '30d Baseline', 'Latest', 'Δ', 'Sample'].map((col) => (
                  <th key={col} scope="col" className={`${TH} whitespace-nowrap`}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {baselineRows.map((row) => (
                <tr key={row.label} className="border-b border-outline-subtle last:border-b-0">
                  <th scope="row" className="px-3 py-2.5 text-left font-body text-[13px] font-normal text-on-surface">
                    {row.label}
                  </th>
                  <td className={`${TD} whitespace-nowrap ${row.metric.baseline30d != null ? row.tone : 'text-on-surface-muted'}`}>
                    {row.base}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-on-surface-variant`}>{row.latest}</td>
                  <td className={`${TD} whitespace-nowrap text-on-surface-variant`}>{row.delta}</td>
                  <td className={`${TD} whitespace-nowrap text-on-surface-muted`}>
                    {sampleLabel(row.metric.sampleDays)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
