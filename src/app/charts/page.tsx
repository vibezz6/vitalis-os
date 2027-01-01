'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Suspense,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ConsistencyHeatmap } from '@/components/charts/ConsistencyHeatmap';
import { DayTelemetryDrawer } from '@/components/charts/DayTelemetryDrawer';
import { MacFocusPhysiologyCard } from '@/components/charts/MacFocusPhysiologyCard';
import { LockInRecoveryCorrelationCard } from '@/features/charts/LockInRecoveryCorrelationCard';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import {
  computeHorizonExecution,
  getWorkoutLocalDayDate,
  isSubstantiveWhoopDay,
  shiftDayDate,
} from '@/lib/analytics/insights';
import {
  computeBedtimeGuidance,
  computeHrvTrendBand,
  computeSleepNeedDecomposition,
  computeStrainAcwr,
  type HrvTrendBandLabel,
  type HrvTrendBandSummary,
  type SleepNeedDecompositionSummary,
  type SleepNeedParts,
  type SleepNeedWindowMeans,
  type StrainAcwrBand,
  type StrainAcwrSummary,
} from '@/lib/analytics/physiology';
import {
  formatBottleCount,
  formatBottlesLabel,
  formatDateInTimeZone,
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatMinutes,
  formatTimeShort,
  getLoadTypeUnitLabel,
  getRecoveryColorClass,
} from '@/lib/format';
import type {
  BaselineMetric,
  BodyMetric,
  CalibrationProgress,
  DeepWorkStats,
  CircadianFocusWindow,
  ConsistencyExecutionCoupling,
  ExecutionConsistency,
  Exercise1RMTrajectory,
  ExerciseGhost,
  HabitRecoveryImpact,
  HydrationCorrelation,
  InsightReadiness,
  LagDiscovery,
  OSPayload,
  OSRange,
  PersonalInsights,
  PersonalRecord,
  RecoveryZoneExecution,
  SleepStudyCorrelation,
  StrainExecutionCoupling,
  StrainLoadSummary,
  StrengthAnalytics,
  SubjectMasteryRow,
  WhoopDailyMetric,
  WhoopWorkout,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';

const ExperimentsPanel = dynamic(
  () => import('@/components/charts/ExperimentsPanel').then((m) => m.ExperimentsPanel),
  {
    loading: () => (
      <div className="h-48 animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
    ),
  },
);

const RANGES: OSRange[] = [14, 30, 90];
const EARLY_HISTORY_DAYS = 15;
const EARLY_RANGE_HINT = 'Unlocks full window as more days sync';

const CHART_W = 560;
const PLOT_L = 36;
const PLOT_R = 552;
const PLOT_W = PLOT_R - PLOT_L;
const PLOT_T = 18;
const PLOT_B = 164;

const PANEL = 'min-w-0 rounded-2xl border border-outline-subtle bg-surface-container-low';
const CARD = `${PANEL} flex h-full flex-col justify-between gap-4 p-5 sm:p-6`;
const CARD_TITLE = 'font-headline text-[20px] leading-[26px] text-on-surface';
const METRIC_LG = 'font-mono text-[20px] leading-[26px] tabular-nums';
const METRIC_SM = 'font-mono text-[12px] leading-4 tabular-nums';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const FOOTER =
  'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[12px] leading-4 text-on-surface-variant tabular-nums';
const INNER = 'rounded-lg border border-outline-subtle bg-surface-container';
const CHIP =
  'inline-flex items-center gap-1.5 rounded-lg border border-outline-subtle bg-surface px-2 py-1 font-mono text-[11px] leading-4 tabular-nums';
const BADGE =
  'inline-flex items-center rounded-full border border-outline px-2 py-0.5 font-body text-[11px] leading-4 text-on-surface-variant';
const TEXT_LINK =
  'inline-flex items-center whitespace-nowrap rounded-lg font-body text-[13px] text-on-surface transition-opacity duration-100 hover:opacity-75';
const TH = 'px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted';
const TD = 'px-3 py-2.5 font-mono text-[12px] tabular-nums';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const VIEW_TOGGLE_WRAP =
  'inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5';
const SLEEP_STAGES = {
  deep: { label: 'Deep', text: 'text-sleep-indigo', bg: 'bg-sleep-indigo' },
  rem: { label: 'REM', text: 'text-sleep-indigo/70', bg: 'bg-sleep-indigo/70' },
  light: { label: 'Light', text: 'text-sleep-indigo/45', bg: 'bg-sleep-indigo/45' },
  awake: { label: 'Awake', text: 'text-sleep-indigo/20', bg: 'bg-sleep-indigo/20' },
} as const;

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

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function fmt(value: number | null | undefined, digits = 0, unit = ''): string {
  const v = num(value);
  if (v == null) return '—';
  return `${v.toFixed(digits)}${unit}`;
}

function signed(value: number, digits = 1, unit = ''): string {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return `${(0).toFixed(digits)}${unit}`;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(digits)}${unit}`;
}

function baselineDelta(metric: BaselineMetric, unit: string): string | null {
  if (metric.state === 'locked' || metric.delta == null) return null;
  const rounded = Number(metric.delta.toFixed(1));
  if (rounded === 0) return 'At 30d baseline';
  return `${signed(rounded, 1, unit)} vs 30d`;
}

function rating(value: number | null | undefined): string {
  return fmt(value, 1, '/5');
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function weekdayShort(dayDate: string): string {
  const dt = new Date(`${dayDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dayDate;
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(dt);
}

function isComposingKey(event: KeyboardEvent<Element>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function formatCv(value: number | null | undefined): string {
  const v = num(value);
  if (v == null) return '—';
  return `${v.toFixed(1)}%`;
}

function formatClockFromMinutes(min: number | null | undefined): string {
  const v = num(min);
  if (v == null) return '—';
  const wrapped = ((Math.round(v) % 1440) + 1440) % 1440;
  const hours = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatBedClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hours24 >= 12 ? 'p' : 'a';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')}${suffix}`;
}

/* ------------------------------------------------------------------ */
/* Calendar & shared selection                                         */
/* ------------------------------------------------------------------ */

interface CalendarDay {
  date: string;
  metric: WhoopDailyMetric | null;
}

interface DaySelection {
  date: string;
  index: number;
  select: (date: string) => void;
}

interface ChartProps {
  days: CalendarDay[];
  selection: DaySelection;
}

function buildCalendar(metrics: WhoopDailyMetric[], todayDate: string, range: OSRange): CalendarDay[] {
  const byDate = new Map<string, WhoopDailyMetric>();
  for (const m of metrics) {
    if (!isSubstantiveWhoopDay(m)) continue;
    if (!byDate.has(m.day_date)) byDate.set(m.day_date, m);
  }
  return Array.from({ length: range }, (_, slot) => {
    const i = range - 1 - slot;
    const date = shiftDayDate(todayDate, -i);
    return { date, metric: byDate.get(date) ?? null };
  });
}

function series(days: CalendarDay[], pick: (m: WhoopDailyMetric) => number | null): Array<number | null> {
  return days.map((d) => (d.metric ? num(pick(d.metric)) : null));
}

function latestOf(values: Array<number | null>): number | null {
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const v = values[i];
    if (v != null) return v;
  }
  return null;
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
  return Math.max(1.5, Math.min(18, slotWidth(count) * 0.6));
}

function dotRadius(count: number): number {
  if (count > 45) return 1.8;
  if (count > 20) return 2.6;
  return 3.4;
}

function scaleY(value: number, min: number, max: number, top = PLOT_T, bottom = PLOT_B): number {
  const span = max - min || 1;
  const t = Math.min(1, Math.max(0, (value - min) / span));
  return bottom - t * (bottom - top);
}

function niceDomain(values: number[], minSpan: number, step: number, fallback: [number, number]): [number, number] {
  if (values.length === 0) return fallback;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(minSpan, hi - lo);
  const mid = (lo + hi) / 2;
  const pad = span * 0.15;
  const min = Math.max(0, Math.floor((mid - span / 2 - pad) / step) * step);
  const max = Math.ceil((mid + span / 2 + pad) / step) * step;
  return [min, max > min ? max : min + step];
}

function isIsolated(values: Array<number | null>, i: number): boolean {
  return values[i] != null && values[i - 1] == null && values[i + 1] == null;
}

function SeriesLine({
  values,
  toY,
  className,
  width = 2,
  dashed = false,
}: {
  values: Array<number | null>;
  toY: (v: number) => number;
  className: string;
  width?: number;
  dashed?: boolean;
}) {
  const segments: string[][] = [];
  let current: string[] = [];
  values.forEach((v, i) => {
    if (v == null) {
      if (current.length > 1) segments.push(current);
      current = [];
      return;
    }
    current.push(`${xAt(i, values.length).toFixed(1)},${toY(v).toFixed(1)}`);
  });
  if (current.length > 1) segments.push(current);

  return (
    <g className={className}>
      {segments.map((segment) => (
        <polyline
          key={segment[0]}
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={dashed ? '4 4' : undefined}
          points={segment.join(' ')}
        />
      ))}
    </g>
  );
}

function AxisTick({ y, label, className = 'text-on-surface-muted' }: { y: number; label: string; className?: string }) {
  return (
    <g>
      <line
        x1={PLOT_L}
        x2={PLOT_R}
        y1={y}
        y2={y}
        stroke="currentColor"
        strokeWidth={0.75}
        className="text-outline-subtle"
      />
      <text
        x={PLOT_L - 6}
        y={y}
        textAnchor="end"
        dominantBaseline="middle"
        fontSize={11}
        fill="currentColor"
        className={`font-mono tabular-nums ${className}`}
      >
        {label}
      </text>
    </g>
  );
}

function AnchorDot({
  x,
  y,
  r,
  className,
  label,
  selected = false,
}: {
  x: number;
  y: number;
  r: number;
  className: string;
  label?: string;
  selected?: boolean;
}) {
  const flip = x > PLOT_R - 56;
  const labelY = y < PLOT_T + 14 ? y + 14 : y - 9;
  return (
    <g className={className}>
      {selected ? (
        <circle cx={x} cy={y} r={r + 3} fill="none" stroke="currentColor" strokeWidth={1} opacity={0.5} />
      ) : null}
      <circle cx={x} cy={y} r={r} fill="currentColor" />
      {label ? (
        <text
          x={flip ? x - r - 6 : x + r + 6}
          y={labelY}
          textAnchor={flip ? 'end' : 'start'}
          fontSize={11}
          fill="currentColor"
          className="font-mono tabular-nums"
        >
          {label}
        </text>
      ) : null}
    </g>
  );
}

function indexFromPointer(
  event: { currentTarget: SVGSVGElement; clientX: number },
  count: number,
): number {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0) return count - 1;
  const x = ((event.clientX - rect.left) / rect.width) * CHART_W;
  const i = Math.floor((x - PLOT_L) / slotWidth(count));
  return Math.min(count - 1, Math.max(0, i));
}

function parseDayDateParam(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T12:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}

function SelectedDayReadout({ day }: { day: CalendarDay | undefined }) {
  if (!day) {
    return (
      <p aria-live="polite" className="font-mono text-[12px] tabular-nums text-on-surface-variant">
        No day selected
      </p>
    );
  }
  const metric = day.metric;
  const recovery = metric ? num(metric.recovery_score) : null;
  const hrv = metric ? num(metric.hrv_rmssd_milli) : null;
  const sleep = metric ? num(metric.sleep_duration_min) : null;
  const strain = metric ? num(metric.strain) : null;
  return (
    <p
      aria-live="polite"
      className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[12px] tabular-nums text-on-surface-variant"
    >
      <span className="text-on-surface">{formatDateShort(day.date)}</span>
      {recovery != null ? (
        <span className={getRecoveryColorClass(recovery)}>Recovery {fmt(recovery, 0, '%')}</span>
      ) : null}
      {hrv != null ? <span>HRV {fmt(hrv, 0, ' ms')}</span> : null}
      {sleep != null ? <span className="text-sleep-indigo">Sleep {formatMinutes(sleep)}</span> : null}
      {strain != null ? <span>Strain {fmt(strain, 1)}</span> : null}
      {!metric ? <span>No WHOOP score</span> : null}
    </p>
  );
}

function CalendarChart({
  days,
  selection,
  label,
  children,
}: ChartProps & { label: string; children: ReactNode }) {
  const count = days.length;
  const slot = slotWidth(count);
  const cursorIndex = selection.index >= 0 ? selection.index : count - 1;
  const cursorX = xAt(cursorIndex, count);
  const mid = Math.floor((count - 1) / 2);
  const ticks = [0, mid, count - 1];
  const selectedDay = days.find((day) => day.date === selection.date) ?? days[cursorIndex];

  const selectAt = (event: { currentTarget: SVGSVGElement; clientX: number }) => {
    const day = days[indexFromPointer(event, count)];
    if (day && day.date !== selection.date) selection.select(day.date);
  };

  const moveSelection = (nextIndex: number) => {
    const day = days[Math.min(count - 1, Math.max(0, nextIndex))];
    if (day && day.date !== selection.date) selection.select(day.date);
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (isComposingKey(event) || count === 0) return;
    const current = selection.index >= 0 ? selection.index : count - 1;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveSelection(current - (event.shiftKey ? 7 : 1));
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveSelection(current + (event.shiftKey ? 7 : 1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      moveSelection(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      moveSelection(count - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const day = days[current];
      if (day && day.date !== selection.date) selection.select(day.date);
      const focusHeading = () => {
        document.getElementById('charts-day-telemetry-heading')?.focus();
      };
      if (day && day.date !== selection.date) {
        requestAnimationFrame(focusHeading);
      } else {
        focusHeading();
      }
    }
  };

  return (
    <>
    <svg
      viewBox="0 0 560 190"
      className={`block h-auto w-full cursor-crosshair touch-pan-y select-none ${FOCUS}`}
      tabIndex={0}
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') selectAt(event);
      }}
      onClick={selectAt}
    >
      {selection.index >= 0 ? (
        <>
          <rect
            x={cursorX - slot / 2}
            y={PLOT_T - 8}
            width={slot}
            height={PLOT_B - PLOT_T + 8}
            rx={2}
            fill="currentColor"
            className="text-on-surface/5"
          />
          <line
            x1={cursorX}
            x2={cursorX}
            y1={PLOT_T - 8}
            y2={PLOT_B}
            stroke="currentColor"
            strokeWidth={1}
            className="text-outline-subtle"
          />
        </>
      ) : null}
      {children}
      <g className="font-mono text-on-surface-muted tabular-nums">
        {ticks.map((i, pos) => (
          <text
            key={days[i].date}
            x={pos === 0 ? PLOT_L : pos === 2 ? PLOT_R : xAt(i, count)}
            y={184}
            textAnchor={pos === 0 ? 'start' : pos === 2 ? 'end' : 'middle'}
            fontSize={11}
            fill="currentColor"
          >
            {formatDateShort(days[i].date)}
          </text>
        ))}
      </g>
    </svg>
      <SelectedDayReadout day={selectedDay} />
    </>
  );
}

function Legend({ children }: { children: ReactNode }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 font-body text-[11px] leading-4 text-on-surface-muted">
      {children}
    </ul>
  );
}

function LegendItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      {swatch}
      {children}
    </li>
  );
}

function Swatch({ className }: { className: string }) {
  return <span className={`h-2 w-2 rounded-[2px] ${className}`} aria-hidden="true" />;
}

function ChartNote({ children }: { children: ReactNode }) {
  return <p className="font-body text-[12px] leading-4 text-on-surface-muted">{children}</p>;
}

function windowLabel(days: CalendarDay[]): string {
  return `${formatDateShort(days[0].date)} to ${formatDateShort(days[days.length - 1].date)}`;
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function ChartsFallback() {
  return (
    <div role="status" className="mt-6">
      <span className="sr-only">Loading charts</span>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${PANEL} h-[340px] animate-pulse`} />
        ))}
      </div>
    </div>
  );
}

function viewToggleClass(active: boolean): string {
  return `inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS} ${
    active ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

function ChartsRoute() {
  const { data, insights } = useOSData();
  const { loading, error, range, setRange } = useOSMeta();
  const { refresh } = useOSActions();
  const searchParams = useSearchParams();
  const router = useRouter();
  const view = searchParams.get('view') === 'lab' ? 'lab' : 'overview';
  const dateParam = parseDayDateParam(searchParams.get('date'));
  const early =
    data != null && data.allHistoryMetrics.filter(isSubstantiveWhoopDay).length < EARLY_HISTORY_DAYS;
  const activeExperimentCount =
    data?.experiments.filter((experiment) => experiment.status === 'active').length ?? 0;

  function setView(next: 'overview' | 'lab') {
    if (next === view) return;
    const params = new URLSearchParams();
    if (next === 'lab') params.set('view', 'lab');
    if (dateParam) params.set('date', dateParam);
    const query = params.toString();
    router.replace(query ? `/charts?${query}` : '/charts', { scroll: false });
  }

  return (
    <>
      <header className="flex flex-wrap items-baseline justify-between gap-4 border-b border-outline-subtle pb-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Charts</h1>
          <p className={`${METRIC_SM} text-on-surface-variant`} aria-live="polite">
            {view === 'lab'
              ? 'N-of-1 Lab'
              : `${range}-Day Window${
                  insights
                    ? ` · ${insights.syncedDaysInRange} scored ${plural(insights.syncedDaysInRange, 'day', 'days')}`
                    : ''
                }`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-center">
          <div role="group" aria-label="Charts view" className={VIEW_TOGGLE_WRAP}>
            <button
              type="button"
              aria-pressed={view === 'overview'}
              onClick={() => setView('overview')}
              className={viewToggleClass(view === 'overview')}
            >
              Overview
            </button>
            <button
              type="button"
              aria-pressed={view === 'lab'}
              onClick={() => setView('lab')}
              className={viewToggleClass(view === 'lab')}
            >
              Lab
              {activeExperimentCount > 0 ? (
                <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-on-surface px-1 font-mono text-[10px] leading-4 text-surface tabular-nums">
                  {activeExperimentCount}
                </span>
              ) : null}
            </button>
          </div>

          {view === 'overview' ? (
            <div
              role="group"
              aria-label="Analysis window"
              className="inline-flex items-center gap-1 rounded-full border border-outline bg-surface p-1"
            >
              {RANGES.map((r) => {
                const active = r === range;
                const dimmed = early && r !== 14;
                return (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={active}
                    title={dimmed ? EARLY_RANGE_HINT : undefined}
                    onClick={() => setRange(r)}
                    className={`min-h-11 rounded-full px-3 py-1 font-mono text-[12px] leading-4 tabular-nums transition-colors duration-100 ${FOCUS} ${
                      active
                        ? dimmed
                          ? 'bg-surface-container-highest text-on-surface'
                          : 'bg-primary text-on-primary'
                        : dimmed
                          ? 'text-on-surface-muted opacity-50 hover:opacity-90'
                          : 'text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {r}D
                  </button>
                );
              })}
            </div>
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
            onClick={() => void refresh()}
            className={`min-h-11 rounded-lg border border-outline px-3 py-1.5 text-[13px] text-on-surface transition-colors duration-100 hover:bg-surface-container-low ${FOCUS}`}
          >
            Retry
          </button>
        </div>
      ) : null}

      {data && insights ? (
        view === 'lab' ? (
          <div className="mt-6">
            <ExperimentsPanel />
          </div>
        ) : (
          <ChartsContent
            key={dateParam ?? 'charts-overview'}
            data={data}
            insights={insights}
            range={range}
            initialDate={dateParam}
          />
        )
      ) : loading ? (
        <ChartsFallback />
      ) : null}
    </>
  );
}

export default function ChartsPage() {
  return (
    <AppShell>
      <Suspense fallback={<ChartsFallback />}>
        <ChartsRoute />
      </Suspense>
    </AppShell>
  );
}

function ChartsContent({
  data,
  insights,
  range,
  initialDate,
}: {
  data: OSPayload;
  insights: PersonalInsights;
  range: OSRange;
  initialDate: string | null;
}) {
  const { allHistoryMetrics, todayDate } = data;
  const days = useMemo(
    () => buildCalendar(allHistoryMetrics, todayDate, range),
    [allHistoryMetrics, todayDate, range],
  );
  const syncedDates = useMemo(() => days.filter((d) => d.metric != null).map((d) => d.date), [days]);
  const navigableDates = useMemo(() => {
    const entryDates = new Set(data.dailyEntries.map((e) => e.day_date));
    const taskDates = new Set(
      data.tasks
        .map((task) => task.completed_day_date)
        .filter((day): day is string => Boolean(day)),
    );
    const habitDates = new Set(data.habitLogs.map((log) => log.day_date));
    const studyDates = new Set(data.studySessions.map((session) => session.day_date));
    const archiveDates = data.dayArchive.map((day) => day.dayDate);
    const windowDates = new Set([
      ...days.map((d) => d.date),
      ...archiveDates,
      ...(initialDate ? [initialDate] : []),
    ]);
    return Array.from(windowDates)
      .filter(
        (date) =>
          days.some((d) => d.date === date && d.metric != null) ||
          (data.hydration.byDay[date] ?? 0) > 0 ||
          entryDates.has(date) ||
          taskDates.has(date) ||
          habitDates.has(date) ||
          studyDates.has(date) ||
          archiveDates.includes(date) ||
          date === initialDate,
      )
      .sort();
  }, [
    days,
    data.dailyEntries,
    data.hydration.byDay,
    data.tasks,
    data.habitLogs,
    data.studySessions,
    data.dayArchive,
    initialDate,
  ]);

  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [section, setSection] = useState<'overview' | 'deep'>('overview');
  const defaultDate =
    syncedDates[syncedDates.length - 1] ?? navigableDates[navigableDates.length - 1] ?? todayDate;
  const selectedDate = chosenDate ?? initialDate ?? defaultDate;
  const selectedIndex = days.findIndex((d) => d.date === selectedDate);
  const selection: DaySelection = { date: selectedDate, index: selectedIndex, select: setChosenDate };
  const hrvBand = useMemo(
    () => computeHrvTrendBand(data.allHistoryMetrics, data.todayDate),
    [data.allHistoryMetrics, data.todayDate],
  );

  return (
    <div className="mt-6 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Insights depth" className={VIEW_TOGGLE_WRAP}>
          <button
            type="button"
            aria-pressed={section === 'overview'}
            onClick={() => setSection('overview')}
            className={`min-h-10 rounded-full px-4 font-body text-[12px] font-medium transition-colors ${FOCUS} ${
              section === 'overview'
                ? 'bg-surface-container-high text-on-surface'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            Overview
          </button>
          <button
            type="button"
            aria-pressed={section === 'deep'}
            onClick={() => setSection('deep')}
            className={`min-h-10 rounded-full px-4 font-body text-[12px] font-medium transition-colors ${FOCUS} ${
              section === 'deep'
                ? 'bg-surface-container-high text-on-surface'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            Deep Lab
          </button>
        </div>
        <span className="font-body text-[12px] text-on-surface-muted">
          {section === 'overview'
            ? 'Core readiness, sleep, Lock-In correlation, and consistency'
            : 'Full physiology, HRV trends, body metrics, and N-of-1 experiments'}
        </span>
      </div>

      <VitalsStrip data={data} />

      {section === 'overview' ? (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            <RecoveryCard days={days} selection={selection} strainLoad={insights.strainLoad} />
            <SleepCard
              days={days}
              selection={selection}
              insights={insights}
              timezone={data.timezone}
              metrics={data.allHistoryMetrics}
              primary={data.currentVitals.primary}
              todayDate={data.todayDate}
            />
          </div>
          <LockInRecoveryCorrelationCard
            todayDate={todayDate}
            range={range}
            studySessions={data.studySessions}
            metrics={data.allHistoryMetrics}
          />
          <ConsistencyHeatmap
            dayArchive={data.dayArchive}
            todayDate={todayDate}
            selectedDate={selectedDate}
            onSelectDate={setChosenDate}
          />
        </>
      ) : (
        <>
          {insights.calibration.isBaselineReady ? null : <CalibrationBar calibration={insights.calibration} />}
          <SportsScienceBandStrip data={data} />
          <HrvCard days={days} selection={selection} insights={insights} hrvBand={hrvBand} />
          <HydrationRecordsCard data={data} selection={selection} />
          <DayTelemetryDrawer
            data={data}
            selectedDate={selectedDate}
            syncedDates={navigableDates}
            onSelect={setChosenDate}
          />
          <MacFocusPhysiologyCard
            todayDate={todayDate}
            timezone={data.timezone}
            range={range}
            blocks={data.desktopActivity?.blocks ?? []}
            metrics={data.allHistoryMetrics}
            desktopConnected={Boolean(data.desktopStatus?.connected)}
          />
          <WeeklySnapshotCard data={data} insights={insights} />
          <BodyMetricsPanel data={data} />
          <PersonalIntelligence insights={insights} />
          <Link
            href="/charts?view=lab"
            className={`inline-flex min-h-11 items-center self-start font-body text-[13px] text-on-surface-variant hover:text-on-surface ${FOCUS}`}
          >
            Open N-of-1 Lab →
          </Link>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Physiological snapshot                                              */
/* ------------------------------------------------------------------ */

function VitalsStrip({ data }: { data: OSPayload }) {
  const primary = data.currentVitals.primary;
  if (!primary) return null;

  const recovery = num(primary.recovery_score);
  const candidates: Array<{ label: string; value: number | null; text: (v: number) => string; tone: string }> = [
    { label: 'Recovery', value: recovery, text: (v) => fmt(v, 0, '%'), tone: getRecoveryColorClass(recovery) },
    { label: 'HRV', value: num(primary.hrv_rmssd_milli), text: (v) => fmt(v, 0, ' ms'), tone: 'text-on-surface' },
    {
      label: 'Resting HR',
      value: num(primary.resting_heart_rate),
      text: (v) => fmt(v, 0, ' bpm'),
      tone: 'text-on-surface-variant',
    },
    { label: 'SpO₂', value: num(primary.spo2_percentage), text: (v) => fmt(v, 1, '%'), tone: 'text-on-surface' },
    { label: 'Skin Temp', value: num(primary.skin_temp_celsius), text: (v) => fmt(v, 1, '°C'), tone: 'text-on-surface' },
    {
      label: 'Resp. Rate',
      value: num(primary.respiratory_rate),
      text: (v) => fmt(v, 1, ' rpm'),
      tone: 'text-on-surface',
    },
  ];
  const metrics = candidates.filter(
    (m): m is (typeof candidates)[number] & { value: number } => m.value != null,
  );
  if (metrics.length === 0) return null;

  return (
    <section
      aria-label="Latest physiological snapshot"
      className={`${PANEL} flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-5`}
    >
      <dl className="flex flex-1 flex-wrap items-start gap-x-8 gap-y-3">
        {metrics.map((m) => (
          <div key={m.label} className="flex flex-col gap-1">
            <dt className={LABEL}>{m.label}</dt>
            <dd className="flex items-center gap-2">
              <span
                className={`${
                  m.label === 'Recovery'
                    ? 'font-mono text-[28px] leading-8 tabular-nums'
                    : METRIC_LG
                } ${m.tone}`}
              >
                {m.text(m.value)}
              </span>
              {m.label === 'Recovery' && primary.user_calibrating === true ? (
                <span className={BADGE}>Calibrating</span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {primary.day_date !== data.todayDate ? (
        <span className={`${METRIC_SM} text-on-surface-muted`}>
          Cycle · {formatDateRelative(primary.day_date, data.todayDate)}
        </span>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Calibration progress                                                */
/* ------------------------------------------------------------------ */

function CalibrationBar({ calibration }: { calibration: CalibrationProgress }) {
  const { priorBaselineDays, baselineTargetDays, provisionalTargetDays } = calibration;
  const filled = Math.min(priorBaselineDays, baselineTargetDays);

  return (
    <section aria-label="Baseline calibration" className={`${PANEL} flex flex-col gap-3 px-5 py-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-body text-[13px] font-medium text-on-surface">Baseline calibration</h2>
        <span className={`${METRIC_SM} text-on-surface-variant`}>
          {priorBaselineDays} / {baselineTargetDays} prior days
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Prior days collected toward full baselines"
        aria-valuemin={0}
        aria-valuemax={baselineTargetDays}
        aria-valuenow={filled}
        className="flex gap-1"
      >
        {Array.from({ length: baselineTargetDays }, (_, i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-full ${i < filled ? 'bg-on-surface' : 'bg-surface-container-highest'} ${
              i === provisionalTargetDays - 1 ? 'mr-1.5' : ''
            }`}
          />
        ))}
      </div>
      <p className="flex flex-wrap gap-x-2 gap-y-1 font-body text-[12px] leading-4 text-on-surface-muted">
        <span className={priorBaselineDays >= provisionalTargetDays ? 'text-on-surface' : undefined}>
          7 prior days → Provisional baselines
        </span>
        <span aria-hidden="true">·</span>
        <span>14 prior days → Full 30-day rolling baselines &amp; Strain Load</span>
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Sports-science band strip                                           */
/* ------------------------------------------------------------------ */

function hrvBandWord(band: HrvTrendBandLabel): string {
  if (band === 'adapting') return 'Adapting';
  if (band === 'fatiguing') return 'Fatiguing';
  return 'Stable';
}

function acwrBandWord(band: StrainAcwrBand): string {
  if (band === 'building') return 'Building';
  if (band === 'overreaching') return 'Overreaching';
  if (band === 'detraining') return 'Detraining';
  return 'Watch';
}

function formatHrvBandChip(summary: HrvTrendBandSummary): string {
  if (summary.state === 'locked' || summary.band == null) {
    return summary.label;
  }
  if (
    summary.rolling7dMs == null ||
    summary.baseline30dMs == null ||
    summary.swcMs == null
  ) {
    return summary.state === 'provisional' ? `${summary.label} · Early` : summary.label;
  }
  const chip = `HRV 7d ${fmt(summary.rolling7dMs, 0)} · 30d ${fmt(summary.baseline30dMs, 1)} · SWC ±${fmt(summary.swcMs, 1)} · ${hrvBandWord(summary.band)} · n=${summary.sampleDays7d}/${summary.sampleDays30d}`;
  return summary.state === 'provisional' ? `${chip} · Early` : chip;
}

function formatAcwrChip(summary: StrainAcwrSummary): string {
  if (summary.state === 'locked' || summary.band == null || summary.ratio == null) {
    return summary.label;
  }
  const chip = `ACWR ${summary.ratio.toFixed(2)} · ${acwrBandWord(summary.band)} · 7d ${fmt(summary.avg7d, 1)} / 28d ${fmt(summary.avg28d, 1)}`;
  return summary.state === 'provisional' ? `${chip} · Early` : chip;
}

function SportsScienceBandStrip({ data }: { data: OSPayload }) {
  const hrvBand = useMemo(
    () => computeHrvTrendBand(data.allHistoryMetrics, data.todayDate),
    [data.allHistoryMetrics, data.todayDate],
  );
  const acwr = useMemo(
    () => computeStrainAcwr(data.allHistoryMetrics, data.todayDate),
    [data.allHistoryMetrics, data.todayDate],
  );

  return (
    <section
      aria-label="Sports-science bands"
      className={`${PANEL} flex flex-wrap items-center gap-2 px-4 py-3`}
    >
      <span
        className={`${CHIP} ${hrvBand.state === 'locked' ? 'text-on-surface-muted' : 'text-on-surface-variant'}`}
        title={hrvBand.label}
      >
        {formatHrvBandChip(hrvBand)}
      </span>
      <span
        className={`${CHIP} ${acwr.state === 'locked' ? 'text-on-surface-muted' : 'text-on-surface-variant'}`}
        title={acwr.label}
      >
        {formatAcwrChip(acwr)}
      </span>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card 1 — Recovery & Strain                                          */
/* ------------------------------------------------------------------ */

function StrainLoadChip({ strainLoad }: { strainLoad: StrainLoadSummary }) {
  if (strainLoad.state === 'locked') {
    return (
      <span className={`${CHIP} text-on-surface-muted`} title={strainLoad.label}>
        <span className="font-body">Strain Load</span>
        Calibrating ({strainLoad.days28d}/14d)
      </span>
    );
  }
  const recent = strainLoad.avg7d != null ? fmt(strainLoad.avg7d, 1) : `${strainLoad.days7d}/3d`;
  return (
    <span className={`${CHIP} text-on-surface-variant`} title={strainLoad.label}>
      <span className="font-body text-on-surface-muted">Strain Load</span>
      7d {recent} · 28d {fmt(strainLoad.avg28d, 1)}
    </span>
  );
}

function RecoveryCard({ days, selection, strainLoad }: ChartProps & { strainLoad: StrainLoadSummary }) {
  const count = days.length;
  const recoveries = series(days, (m) => m.recovery_score);
  const strains = series(days, (m) => m.strain);
  const scored = present(recoveries);
  const avgRecovery = average(scored);
  const width = barWidth(count);
  const r = dotRadius(count);
  const recoveryY = (v: number) => scaleY(v, 0, 100);
  const strainY = (v: number) => scaleY(v, 0, 21);
  const sparse = scored.length <= 3;

  return (
    <section aria-labelledby="matrix-recovery" className={CARD}>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="matrix-recovery" className={CARD_TITLE}>
            Recovery &amp; Strain
          </h2>
          {avgRecovery != null ? (
            <span className="inline-flex items-baseline gap-2">
              <span className={LABEL}>Avg</span>
              <span className={`${METRIC_LG} ${getRecoveryColorClass(avgRecovery)}`}>
                {fmt(avgRecovery, 0, '%')}
              </span>
            </span>
          ) : null}
        </div>
        <div>
          <StrainLoadChip strainLoad={strainLoad} />
        </div>
      </header>

      <div className="flex flex-col gap-2">
        <CalendarChart
          days={days}
          selection={selection}
          label={`Recovery and Strain from ${windowLabel(days)}. ${scored.length} scored ${plural(scored.length, 'day', 'days')}${
            avgRecovery != null ? `, average recovery ${fmt(avgRecovery, 0, '%')}` : ''
          }.`}
        >
          {[100, 50, 0].map((tick) => (
            <AxisTick key={tick} y={recoveryY(tick)} label={`${tick}%`} />
          ))}
          <g className="text-surface-container-high">
            {strains.map((s, i) => {
              if (s == null) return null;
              const y = strainY(s);
              return (
                <rect
                  key={days[i].date}
                  x={xAt(i, count) - width / 2}
                  y={y}
                  width={width}
                  height={Math.max(0, PLOT_B - y)}
                  rx={Math.min(2, width / 2)}
                  fill="currentColor"
                />
              );
            })}
          </g>
          <SeriesLine values={recoveries} toY={recoveryY} className="text-on-surface-muted/60" width={1.5} />
          {recoveries.map((v, i) => {
            if (v == null) return null;
            const selected = i === selection.index;
            const isolated = isIsolated(recoveries, i);
            const labeled = selected || (sparse && isolated);
            return (
              <AnchorDot
                key={days[i].date}
                x={xAt(i, count)}
                y={recoveryY(v)}
                r={selected || isolated ? Math.max(r, 4) : r}
                className={getRecoveryColorClass(v)}
                selected={selected}
                label={labeled ? fmt(v, 0, '%') : undefined}
              />
            );
          })}
        </CalendarChart>
        {scored.length === 0 ? <ChartNote>Recovery readings appear here once a WHOOP cycle is scored.</ChartNote> : null}
      </div>

      <footer>
        <Legend>
          <LegendItem
            swatch={
              <span className="inline-flex gap-0.5" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-recovery-green" />
                <span className="h-2 w-2 rounded-full bg-recovery-amber" />
                <span className="h-2 w-2 rounded-full bg-recovery-red" />
              </span>
            }
          >
            Recovery
          </LegendItem>
          <LegendItem swatch={<Swatch className="bg-surface-container-high ring-1 ring-outline-subtle" />}>
            Strain (0–21)
          </LegendItem>
        </Legend>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card 2 — HRV & Resting HR                                           */
/* ------------------------------------------------------------------ */

const HRV_TOP = PLOT_T;
const HRV_BOTTOM = 92;
const RHR_TOP = 116;
const RHR_BOTTOM = PLOT_B;

function HeaderMetric({
  label,
  value,
  tone,
  delta,
}: {
  label: string;
  value: string;
  tone: string;
  delta: string | null;
}) {
  return (
    <div className="flex flex-col items-end gap-0.5">
      <span className={`${METRIC_LG} ${tone}`}>
        <span className="sr-only">{label} </span>
        {value}
      </span>
      {delta ? <span className={`${METRIC_SM} text-on-surface-muted`}>{delta}</span> : null}
    </div>
  );
}

function HrvCard({
  days,
  selection,
  insights,
  hrvBand,
}: ChartProps & { insights: PersonalInsights; hrvBand: HrvTrendBandSummary }) {
  const count = days.length;
  const { hrv: hrvBase, rhr: rhrBase } = insights.baselines;
  const hrvs = series(days, (m) => m.hrv_rmssd_milli);
  const rhrs = series(days, (m) => m.resting_heart_rate);
  const hrvValues = present(hrvs);
  const rhrValues = present(rhrs);
  const latestHrv = hrvBase.latest ?? latestOf(hrvs);
  const latestRhr = rhrBase.latest ?? latestOf(rhrs);
  const baseline = hrvBase.baseline30d;
  const lowerMs = hrvBand.state !== 'locked' ? hrvBand.lowerMs : null;
  const upperMs = hrvBand.state !== 'locked' ? hrvBand.upperMs : null;
  const domainValues = [
    ...hrvValues,
    ...(baseline != null ? [baseline] : []),
    ...(lowerMs != null ? [lowerMs] : []),
    ...(upperMs != null ? [upperMs] : []),
  ];

  const [hrvLo, hrvHi] = niceDomain(domainValues, 12, 5, [40, 120]);
  const [rhrLo, rhrHi] = niceDomain(rhrValues, 6, 2, [40, 70]);
  const hrvY = (v: number) => scaleY(v, hrvLo, hrvHi, HRV_TOP, HRV_BOTTOM);
  const rhrY = (v: number) => scaleY(v, rhrLo, rhrHi, RHR_TOP, RHR_BOTTOM);
  const r = dotRadius(count);

  const dots = (
    values: Array<number | null>,
    toY: (v: number) => number,
    tone: string,
    unit: string,
    total: number,
  ) =>
    values.map((v, i) => {
      if (v == null) return null;
      const selected = i === selection.index;
      const isolated = isIsolated(values, i);
      if (!selected && !isolated && count > 30) return null;
      return (
        <AnchorDot
          key={days[i].date}
          x={xAt(i, count)}
          y={toY(v)}
          r={selected || isolated ? Math.max(r, 3.5) : Math.max(1.5, r - 1)}
          className={tone}
          selected={selected}
          label={selected || (total <= 3 && isolated) ? fmt(v, 0, unit) : undefined}
        />
      );
    });

  return (
    <section aria-labelledby="matrix-hrv" className={CARD}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <h2 id="matrix-hrv" className={CARD_TITLE}>
          HRV &amp; Resting HR
        </h2>
        <div className="flex items-start gap-5">
          {latestHrv != null ? (
            <HeaderMetric
              label="Latest HRV"
              value={fmt(latestHrv, 0, ' ms')}
              tone="text-on-surface"
              delta={baselineDelta(hrvBase, ' ms')}
            />
          ) : null}
          {latestRhr != null ? (
            <HeaderMetric
              label="Latest resting heart rate"
              value={fmt(latestRhr, 0, ' bpm')}
              tone="text-on-surface-variant"
              delta={baselineDelta(rhrBase, ' bpm')}
            />
          ) : null}
        </div>
      </header>

      <div className="flex flex-col gap-2">
        <CalendarChart
          days={days}
          selection={selection}
          label={`HRV and resting heart rate from ${windowLabel(days)}. ${hrvValues.length} HRV ${plural(hrvValues.length, 'reading', 'readings')}${
            latestHrv != null ? `, latest ${fmt(latestHrv, 0, ' ms')}` : ''
          }${latestRhr != null ? `. Latest resting heart rate ${fmt(latestRhr, 0, ' bpm')}` : ''}.`}
        >
          <AxisTick y={HRV_TOP} label={String(hrvHi)} className="text-on-surface" />
          <AxisTick y={HRV_BOTTOM} label={String(hrvLo)} className="text-on-surface" />
          <AxisTick y={RHR_TOP} label={String(rhrHi)} className="text-on-surface-variant" />
          <AxisTick y={RHR_BOTTOM} label={String(rhrLo)} className="text-on-surface-variant" />
          {lowerMs != null && upperMs != null ? (
            <rect
              x={PLOT_L}
              width={PLOT_R - PLOT_L}
              y={hrvY(upperMs)}
              height={Math.max(0, hrvY(lowerMs) - hrvY(upperMs))}
              className="text-on-surface/8"
              fill="currentColor"
            />
          ) : null}
          {baseline != null ? (
            <line
              x1={PLOT_L}
              x2={PLOT_R}
              y1={hrvY(baseline)}
              y2={hrvY(baseline)}
              stroke="currentColor"
              strokeWidth={1.25}
              strokeDasharray="1 4"
              strokeLinecap="round"
              className="text-on-surface-muted"
            />
          ) : null}
          <SeriesLine values={rhrs} toY={rhrY} className="text-on-surface-variant" width={1.75} dashed />
          <SeriesLine values={hrvs} toY={hrvY} className="text-on-surface" />
          {dots(rhrs, rhrY, 'text-on-surface-variant', ' bpm', rhrValues.length)}
          {dots(hrvs, hrvY, 'text-on-surface', ' ms', hrvValues.length)}
        </CalendarChart>
        <Legend>
          <LegendItem swatch={<span className="h-0.5 w-3 bg-on-surface" aria-hidden="true" />}>
            HRV (ms)
          </LegendItem>
          <LegendItem
            swatch={<span className="w-3 border-t-2 border-dashed border-on-surface-variant" aria-hidden="true" />}
          >
            Resting HR (bpm)
          </LegendItem>
          {baseline != null ? (
            <LegendItem
              swatch={<span className="w-3 border-t border-dotted border-on-surface-muted" aria-hidden="true" />}
            >
              30d HRV baseline
            </LegendItem>
          ) : null}
          {hrvBand.swcMs != null && hrvBand.state !== 'locked' ? (
            <LegendItem swatch={<span className="h-2 w-3 bg-on-surface/8" aria-hidden="true" />}>
              SWC ±{fmt(hrvBand.swcMs, 1)} ms
            </LegendItem>
          ) : null}
        </Legend>
      </div>

      <footer className={FOOTER}>
        {hrvBase.state !== 'locked' && baseline != null ? (
          <span>
            30d Base {fmt(baseline, 1, ' ms')}
            {rhrBase.state !== 'locked' && rhrBase.baseline30d != null
              ? ` · ${fmt(rhrBase.baseline30d, 1, ' bpm')}`
              : ''}
          </span>
        ) : (
          <span>Baseline unlocks after 7 prior days ({hrvBase.sampleDays}/7)</span>
        )}
        {hrvValues.length > 1 && insights.hrvPeak != null ? (
          <span className="text-on-surface-muted">Peak {fmt(insights.hrvPeak, 0, ' ms')}</span>
        ) : null}
      </footer>
      {insights.hrvCv && insights.hrvCv.state !== 'locked' ? (
        <div className="flex flex-col gap-1">
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            HRV CV (14d / 30d) {formatCv(insights.hrvCv.cv14d)} / {formatCv(insights.hrvCv.cv30d)}
            <span className="text-on-surface-muted">
              {' '}
              · n={insights.hrvCv.sampleDays14d}/{insights.hrvCv.sampleDays30d}
            </span>
          </p>
          <p className={LABEL}>Variability, not a diagnosis</p>
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card 3 — Sleep Architecture                                         */
/* ------------------------------------------------------------------ */

function sleepStages(m: WhoopDailyMetric) {
  const deep = Math.max(0, num(m.deep_min) ?? 0);
  const rem = Math.max(0, num(m.rem_min) ?? 0);
  const light = Math.max(0, num(m.light_min) ?? 0);
  const awake = Math.max(0, num(m.awake_min) ?? 0);
  const asleep = deep + rem + light;
  return { deep, rem, light, awake, asleep, total: asleep + awake };
}

function isNight(m: WhoopDailyMetric | null): m is WhoopDailyMetric {
  return m != null && ((num(m.sleep_duration_min) ?? 0) > 0 || sleepStages(m).asleep > 0);
}

function signedNeedMinutes(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return '0m';
  return `${rounded > 0 ? '+' : '−'}${formatMinutes(Math.abs(rounded))}`;
}

function sleepNeedLatestCopy(parts: SleepNeedParts): string {
  const nap = Math.round(parts.napMin) !== 0 ? ` + Nap ${signedNeedMinutes(parts.napMin)}` : '';
  const met = parts.metNeedPct != null ? ` · Met ${Math.round(parts.metNeedPct)}%` : '';
  return `Need breakdown · Base ${formatMinutes(parts.baselineMin)} + Debt ${signedNeedMinutes(parts.debtMin)} + Strain ${signedNeedMinutes(parts.strainMin)}${nap} = ${formatMinutes(parts.totalNeedMin)}${met}`;
}

function sleepNeedWindowCopy(window: SleepNeedWindowMeans, label: '7d' | '30d'): string {
  const debt = window.debtMin != null ? `${signedNeedMinutes(window.debtMin)} nightly` : '—';
  const nap =
    window.napMin != null && Math.round(window.napMin) !== 0
      ? ` · Nap ${signedNeedMinutes(window.napMin)}`
      : '';
  const met = window.avgMetNeedPct != null ? `${Math.round(window.avgMetNeedPct)}%` : '—';
  const early = window.state === 'provisional' ? ' · early' : '';
  return `${label} avg · Base ${window.baselineMin != null ? formatMinutes(window.baselineMin) : '—'} · Debt ${debt} · Strain ${
    window.strainMin != null ? signedNeedMinutes(window.strainMin) : '—'
  }${nap} · Met ${met}${early}`;
}

function pickSleepNeedWindow(
  summary: SleepNeedDecompositionSummary,
): { label: '7d' | '30d'; window: SleepNeedWindowMeans } | null {
  if (summary.window30d.state === 'ready') {
    return { label: '30d', window: summary.window30d };
  }
  if (summary.window7d.state !== 'locked') {
    return { label: '7d', window: summary.window7d };
  }
  if (summary.window30d.state !== 'locked') {
    return { label: '30d', window: summary.window30d };
  }
  return null;
}

function SleepNeedStrip({ summary }: { summary: SleepNeedDecompositionSummary }) {
  const latest = summary.latest;
  const windowPick = pickSleepNeedWindow(summary);
  if (latest == null && windowPick == null) return null;

  const segments =
    latest == null
      ? []
      : (
          [
            { key: 'baseline', label: 'Base', minutes: Math.max(0, latest.baselineMin), className: 'bg-sleep-indigo' },
            { key: 'debt', label: 'Debt', minutes: Math.max(0, latest.debtMin), className: 'bg-sleep-indigo/70' },
            { key: 'strain', label: 'Strain', minutes: Math.max(0, latest.strainMin), className: 'bg-sleep-indigo/50' },
            ...(latest.napMin > 0
              ? [{ key: 'nap', label: 'Nap', minutes: latest.napMin, className: 'bg-sleep-indigo/30' }]
              : []),
          ] as const
        ).filter((segment) => segment.minutes > 0);

  return (
    <div className="flex flex-col gap-2">
      {latest != null ? (
        <>
          <p className={`${METRIC_SM} text-sleep-indigo`}>{sleepNeedLatestCopy(latest)}</p>
          {segments.length > 0 ? (
            <>
              <div
                role="img"
                aria-label={`Sleep need parts: ${segments
                  .map((segment) => `${segment.label} ${formatMinutes(segment.minutes)}`)
                  .join(', ')}`}
                className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface"
              >
                {segments.map((segment) => (
                  <span
                    key={segment.key}
                    className={`h-full ${segment.className}`}
                    style={{ flexGrow: segment.minutes, flexBasis: 0 }}
                  />
                ))}
              </div>
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums">
                {segments.map((segment) => (
                  <li key={segment.key} className="inline-flex items-center gap-1.5">
                    <Swatch className={segment.className} />
                    {segment.label}{' '}
                    {segment.key === 'baseline'
                      ? formatMinutes(segment.minutes)
                      : signedNeedMinutes(segment.minutes)}
                  </li>
                ))}
                {latest.napMin < 0 && Math.round(latest.napMin) !== 0 ? (
                  <li className="text-sleep-indigo">Nap {signedNeedMinutes(latest.napMin)}</li>
                ) : null}
              </ul>
            </>
          ) : null}
        </>
      ) : null}
      {windowPick != null ? (
        <p className={`${METRIC_SM} text-on-surface-muted`}>
          {sleepNeedWindowCopy(windowPick.window, windowPick.label)}
        </p>
      ) : null}
    </div>
  );
}

function SleepCard({
  days,
  selection,
  insights,
  timezone,
  metrics,
  primary,
  todayDate,
}: ChartProps & {
  insights: PersonalInsights;
  timezone: string;
  metrics: WhoopDailyMetric[];
  primary: WhoopDailyMetric | null;
  todayDate: string;
}) {
  const nights = useMemo(() => days.map((d) => d.metric).filter(isNight), [days]);
  const { sleep } = insights;
  const latest = nights[nights.length - 1] ?? null;
  const selectedNight = nights.find((n) => n.day_date === selection.date) ?? latest;
  const duration = num(selectedNight?.sleep_duration_min) ?? sleep.avgDurationMin;
  const efficiency = num(selectedNight?.sleep_efficiency) ?? sleep.avgEfficiency;
  const debt = num(selectedNight?.sleep_debt_min) ?? sleep.latestDebtMin;
  const bedtime = useMemo(
    () => computeBedtimeGuidance(metrics, primary, todayDate),
    [metrics, primary, todayDate],
  );
  const sleepNeed = useMemo(
    () => computeSleepNeedDecomposition(metrics, todayDate),
    [metrics, todayDate],
  );
  const bedtimeClock =
    bedtime.state !== 'locked' && bedtime.bedMin != null && bedtime.windDownMin != null
      ? `Target bed ${formatBedClock(bedtime.bedMin)} · Wind-down ${formatBedClock(bedtime.windDownMin)}${
          bedtime.state === 'provisional' ? ' · early' : ''
        }`
      : null;
  const payoffCopy =
    bedtime.payoff != null && bedtime.payoff.nights > 0
      ? `${bedtime.payoff.copy}${
          bedtime.state !== 'locked' && bedtime.payoff.payoffBedMin != null
            ? ` · Payoff bed ${formatBedClock(bedtime.payoff.payoffBedMin)}`
            : ''
        }`
      : null;

  return (
    <section aria-labelledby="matrix-sleep" className={CARD}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <h2 id="matrix-sleep" className={CARD_TITLE}>
          Sleep Architecture
        </h2>
        <div className="flex flex-col items-end gap-1">
          {duration != null ? (
            <span className="inline-flex items-baseline gap-2">
              <span className={LABEL}>
                {selectedNight ? formatDateShort(selectedNight.day_date) : 'Asleep'}
              </span>
              <span className={`${METRIC_LG} text-sleep-indigo`}>{formatMinutes(duration)}</span>
            </span>
          ) : null}
          <span className={`${METRIC_SM} flex flex-wrap justify-end gap-x-3 text-on-surface-variant`}>
            {efficiency != null ? <span>{fmt(efficiency, 0, '%')} Efficiency</span> : null}
            {debt != null ? <span>Sleep Debt {formatMinutes(debt)}</span> : null}
          </span>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-0.5">
          <dt className={LABEL}>Consistency</dt>
          <dd className={`${METRIC_SM} text-on-surface`}>
            {sleep.avgConsistency != null ? `${Math.round(sleep.avgConsistency)}%` : '—'}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className={LABEL}>Avg need</dt>
          <dd className={`${METRIC_SM} text-sleep-indigo`}>
            {sleep.avgNeedMin != null ? formatMinutes(sleep.avgNeedMin) : '—'}
          </dd>
        </div>
        {insights.sleepTiming && insights.sleepTiming.state !== 'locked' ? (
          <>
            <div className="flex flex-col gap-0.5">
              <dt className={LABEL}>Sleep Midpoint</dt>
              <dd className={`${METRIC_SM} text-sleep-indigo`}>
                {formatClockFromMinutes(insights.sleepTiming.avgMidpointMin)}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className={LABEL}>Social Jetlag</dt>
              <dd className={`${METRIC_SM} text-on-surface`}>
                {insights.sleepTiming.socialJetlagHours != null
                  ? `${insights.sleepTiming.socialJetlagHours.toFixed(1)}h`
                  : '—'}
              </dd>
              <p className={`${METRIC_SM} text-on-surface-muted`}>Weekday vs weekend</p>
            </div>
          </>
        ) : null}
      </dl>

      {bedtimeClock || payoffCopy ? (
        <div className="flex flex-col gap-1">
          {bedtimeClock ? (
            <p className={`${METRIC_SM} text-sleep-indigo`}>{bedtimeClock}</p>
          ) : null}
          {payoffCopy ? (
            <p className={`${METRIC_SM} text-on-surface-variant`}>{payoffCopy}</p>
          ) : null}
        </div>
      ) : null}

      <SleepNeedStrip summary={sleepNeed} />

      {nights.length >= 1 && nights.length <= 3 ? (
        <SleepBreakdown nights={nights} selection={selection} timezone={timezone} />
      ) : (
        <div className="flex flex-1 flex-col justify-between gap-4">
          <SleepStackChart days={days} selection={selection} insights={insights} nightCount={nights.length} />
          {selectedNight ? (
            <div className="border-t border-outline-subtle pt-4">
              <SleepBreakdown nights={[selectedNight]} selection={selection} timezone={timezone} compact />
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SleepBreakdown({
  nights,
  selection,
  timezone,
  compact = false,
}: {
  nights: WhoopDailyMetric[];
  selection: DaySelection;
  timezone: string;
  compact?: boolean;
}) {
  const night = nights.find((n) => n.day_date === selection.date) ?? nights[nights.length - 1];
  const stages = sleepStages(night);
  const rows = (['deep', 'rem', 'light', 'awake'] as const).map((key) => ({
    key,
    ...SLEEP_STAGES[key],
    minutes: stages[key],
    pct: stages.total > 0 ? (stages[key] / stages.total) * 100 : 0,
  }));

  const stats = [
    { label: 'Performance', value: num(night.sleep_performance), unit: '%' },
    { label: 'Efficiency', value: num(night.sleep_efficiency), unit: '%' },
    { label: 'Cycles', value: num(night.sleep_cycles), unit: '' },
    { label: 'Disturbances', value: num(night.sleep_disturbances), unit: '' },
  ].filter((s): s is { label: string; value: number; unit: string } => s.value != null);

  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {nights.length > 1 ? (
          <div role="group" aria-label="Sleep night" className="flex flex-wrap gap-1">
            {nights.map((n) => {
              const active = n.day_date === night.day_date;
              return (
                <button
                  key={n.day_date}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selection.select(n.day_date)}
                    className={`min-h-11 rounded-lg border px-3 py-1 font-mono text-[11px] leading-4 tabular-nums transition-colors duration-100 ${FOCUS} ${
                    active
                      ? 'border-outline bg-surface-container-high text-on-surface'
                      : 'border-outline-subtle text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {formatDateShort(n.day_date)}
                </button>
              );
            })}
          </div>
        ) : (
          <span className={`${METRIC_SM} text-on-surface-variant`}>{formatDateShort(night.day_date)}</span>
        )}
        {night.sleep_start && night.sleep_end ? (
          <span className={`${METRIC_SM} text-on-surface-variant`}>
            <span className="sr-only">Bedtime to wake </span>
            {formatTimeShort(night.sleep_start, timezone)} – {formatTimeShort(night.sleep_end, timezone)}
          </span>
        ) : null}
      </div>

      {stages.total > 0 ? (
        <div className="flex flex-col gap-4">
          <div
            role="img"
            aria-label={`Sleep stages for ${formatDateShort(night.day_date)}: ${rows
              .map((s) => `${s.label} ${Math.round(s.minutes)} minutes`)
              .join(', ')}`}
            className={`flex ${compact ? 'h-4' : 'h-7'} w-full gap-0.5 overflow-hidden rounded-lg bg-surface`}
          >
            {rows.map((s) =>
              s.minutes > 0 ? (
                <span key={s.key} className={`h-full ${s.bg}`} style={{ flexGrow: s.minutes, flexBasis: 0 }} />
              ) : null,
            )}
          </div>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {rows.map((s) => (
              <div key={s.key} className="flex flex-col gap-1">
                <dt className={`${LABEL} inline-flex items-center gap-1.5`}>
                  <Swatch className={s.bg} />
                  {s.label}
                </dt>
                <dd className="font-mono text-[15px] leading-5 text-on-surface tabular-nums">
                  {Math.round(s.minutes)}m
                  <span className="ml-1.5 text-[12px] text-on-surface-muted">{Math.round(s.pct)}%</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <ChartNote>Stage detail is not available for this night.</ChartNote>
      )}

      {stats.length > 0 ? (
        <dl className="grid grid-cols-2 gap-3 border-t border-outline-subtle pt-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-0.5">
              <dt className={LABEL}>{s.label}</dt>
              <dd className={`${METRIC_SM} text-on-surface`}>{fmt(s.value, 0, s.unit)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function SleepStackChart({
  days,
  selection,
  insights,
  nightCount,
}: ChartProps & { insights: PersonalInsights; nightCount: number }) {
  const count = days.length;
  const width = barWidth(count);
  const { sleep } = insights;
  const stacks = days.map((d) => {
    if (!isNight(d.metric)) return null;
    const s = sleepStages(d.metric);
    if (s.asleep > 0) return s;
    const fallback = Math.max(0, num(d.metric.sleep_duration_min) ?? 0);
    return { ...s, light: fallback, asleep: fallback };
  });
  const peak = Math.max(480, ...stacks.map((s) => s?.asleep ?? 0));
  const maxHours = Math.ceil(peak / 120) * 2;
  const maxMin = maxHours * 60;
  const toY = (min: number) => scaleY(min, 0, maxMin);

  return (
    <>
      <div className="flex flex-col gap-2">
        <CalendarChart
          days={days}
          selection={selection}
          label={`Stacked sleep stages from ${windowLabel(days)} across ${nightCount} ${plural(nightCount, 'night', 'nights')}.`}
        >
          {[maxHours, maxHours / 2, 0].map((h) => (
            <AxisTick key={h} y={toY(h * 60)} label={`${h}h`} />
          ))}
          {stacks.map((s, i) => {
            if (!s) return null;
            const x = xAt(i, count) - width / 2;
            const deepTop = toY(s.deep);
            const remTop = toY(s.deep + s.rem);
            const lightTop = toY(s.asleep);
            return (
              <g key={days[i].date} opacity={i === selection.index ? 1 : 0.8}>
                <rect x={x} y={lightTop} width={width} height={remTop - lightTop} fill="currentColor" className={SLEEP_STAGES.light.text} />
                <rect x={x} y={remTop} width={width} height={deepTop - remTop} fill="currentColor" className={SLEEP_STAGES.rem.text} />
                <rect x={x} y={deepTop} width={width} height={PLOT_B - deepTop} fill="currentColor" className={SLEEP_STAGES.deep.text} />
              </g>
            );
          })}
        </CalendarChart>
        {nightCount === 0 ? <ChartNote>Sleep stages appear here once a WHOOP sleep cycle syncs.</ChartNote> : null}
      </div>

      <footer>
        <Legend>
          {(
            [
              ['deep', sleep.avgDeepMin],
              ['rem', sleep.avgRemMin],
              ['light', sleep.avgLightMin],
            ] as const
          ).map(([key, avg]) => (
            <LegendItem key={key} swatch={<Swatch className={SLEEP_STAGES[key].bg} />}>
              {SLEEP_STAGES[key].label}
              {avg != null ? <span className="font-mono text-on-surface-variant tabular-nums">{formatMinutes(avg)}</span> : null}
            </LegendItem>
          ))}
        </Legend>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Card 4 — Hydration & Records                                        */
/* ------------------------------------------------------------------ */

function formatWeight(lb: number): string {
  return Number.isInteger(lb) ? String(lb) : lb.toFixed(1);
}

function isWeighted(pr: PersonalRecord): boolean {
  return (num(pr.max_weight_lb) ?? 0) > 0;
}

function pickRecords(records: PersonalRecord[]): PersonalRecord[] {
  const logged = records.filter((pr) => isWeighted(pr) || (num(pr.max_reps) ?? 0) > 0);
  const weighted = logged
    .filter(isWeighted)
    .sort(
      (a, b) =>
        (num(b.best_est_1rm) ?? 0) - (num(a.best_est_1rm) ?? 0) ||
        (num(b.max_weight_lb) ?? 0) - (num(a.max_weight_lb) ?? 0),
    );
  const bodyweight = logged
    .filter((pr) => !isWeighted(pr))
    .sort((a, b) => (num(b.max_reps) ?? 0) - (num(a.max_reps) ?? 0));

  const topWeighted = weighted.slice(0, 2);
  const allAround = [...bodyweight, ...weighted.slice(2)].slice(0, 2);
  return [...topWeighted, ...allAround];
}

function recordValue(
  pr: PersonalRecord,
  ghost: ExerciseGhost | undefined,
  timezone: string,
): { value: string; detail: string } {
  const weight = num(pr.max_weight_lb) ?? 0;
  const reps = num(pr.max_reps) ?? 0;
  const est = num(pr.best_est_1rm) ?? 0;
  const unit = ghost?.unit ?? (/\(sec\)/i.test(pr.exercise_name) ? 'sec' : 'reps');
  const achieved = formatDateShort(formatDateInTimeZone(pr.achieved_at, timezone));

  if (weight > 0) {
    const loadType = ghost?.loadType && ghost.loadType !== 'bodyweight' ? ghost.loadType : 'total';
    const value =
      loadType === 'added'
        ? `+${formatWeight(weight)} lb`
        : `${formatWeight(weight)} ${getLoadTypeUnitLabel(loadType)}`;
    const detail = est > 0 ? `Est. 1RM ${formatWeight(Math.round(est))} lb` : `${reps} ${unit}`;
    return { value, detail };
  }
  return { value: `${reps} ${unit}`, detail: `Bodyweight · ${achieved}` };
}

function HydrationRecordsCard({ data, selection }: { data: OSPayload; selection: DaySelection }) {
  const { syncing } = useOSMeta();
  const { syncWhoop } = useOSActions();
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const { hydration, whoop, todayDate } = data;
  const { bottleSizeMl, goalBottles, goalMl, byDay } = hydration;
  const week = Array.from({ length: 7 }, (_, i) => shiftDayDate(todayDate, i - 6));
  const records = pickRecords(data.personalRecords);

  async function handleSync() {
    setFeedback(null);
    const result = await syncWhoop('incremental');
    setFeedback(
      result.ok
        ? { ok: true, text: `${result.syncedDays ?? 0} days, ${result.syncedWorkouts ?? 0} workouts synced` }
        : { ok: false, text: result.error || 'WHOOP sync failed' },
    );
  }

  return (
    <section aria-labelledby="matrix-records" className={CARD}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="matrix-records" className={CARD_TITLE}>
          Hydration &amp; Records
        </h2>
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={syncing || !whoop.connected}
          title={whoop.connected ? 'Sync latest WHOOP data' : 'Connect WHOOP in Settings'}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border border-outline bg-surface-container-high px-3.5 py-1.5 text-[12px] font-medium text-on-surface transition-colors duration-100 hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
          {syncing ? 'Syncing…' : 'Sync WHOOP'}
        </button>
      </header>

      {feedback ? (
        <p role={feedback.ok ? 'status' : 'alert'} className={`${METRIC_SM} text-on-surface-variant`}>
          {feedback.text}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className={LABEL}>7-day bottle history</h3>
          <span className={`${METRIC_SM} text-on-surface-muted`}>Goal {goalBottles}</span>
        </div>
        <ol className="grid grid-cols-7 gap-1.5">
          {week.map((date) => {
            const ml = byDay[date] ?? 0;
            const pct = goalMl > 0 ? Math.min(100, (ml / goalMl) * 100) : 0;
            const active = date === selection.date;
            const isToday = date === todayDate;
            return (
              <li key={date} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={`${formatDateLong(date)}: ${formatBottlesLabel(ml, goalBottles, bottleSizeMl)}`}
                  onClick={() => selection.select(date)}
                  onPointerEnter={(event) => {
                    if (event.pointerType === 'mouse') selection.select(date);
                  }}
                  className={`flex min-h-11 w-full flex-col items-center gap-1.5 rounded-lg border px-0.5 py-2 transition-colors duration-100 ${FOCUS} ${
                    active ? 'border-outline bg-surface-container' : 'border-transparent hover:bg-surface-container'
                  }`}
                >
                  <span
                    className="relative h-16 w-3 overflow-hidden rounded-full bg-surface-container-high"
                    aria-hidden="true"
                  >
                    <span className="absolute inset-x-0 bottom-0 rounded-full bg-water-cyan" style={{ height: `${pct}%` }} />
                  </span>
                  <span
                    className={`font-mono text-[11px] leading-4 tabular-nums ${ml > 0 ? 'text-water-cyan' : 'text-on-surface-muted'}`}
                  >
                    {formatBottleCount(ml, bottleSizeMl)}/{goalBottles}
                  </span>
                  <span className={`font-body text-[11px] leading-4 ${isToday ? 'text-on-surface' : 'text-on-surface-muted'}`}>
                    {isToday ? 'Today' : weekdayShort(date)}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="flex flex-1 flex-col gap-2 border-t border-outline-subtle pt-3">
        <h3 className={LABEL}>Personal records</h3>
        {records.length === 0 ? (
          <Link
            href="/workout"
            className={`${INNER} flex flex-1 items-center justify-center px-4 py-5 text-center font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface`}
          >
            Log your first workout to track personal records →
          </Link>
        ) : (
          <ul className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
            {records.map((pr) => {
              const { value, detail } = recordValue(pr, data.exerciseGhosts[pr.exercise_slug], data.timezone);
              return (
                <li key={pr.id} className={`${INNER} flex min-w-0 flex-col justify-center gap-1 px-3 py-2.5`}>
                  <span className="truncate font-body text-[12px] text-on-surface-variant" title={pr.exercise_name}>
                    {pr.exercise_name}
                  </span>
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-mono text-[15px] leading-5 text-on-surface tabular-nums">{value}</span>
                    <span className="font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums">{detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Body metrics                                                        */
/* ------------------------------------------------------------------ */

function chronologicalBodyMetrics(rows: BodyMetric[]): BodyMetric[] {
  return [...rows].sort((a, b) => (a.day_date < b.day_date ? -1 : a.day_date > b.day_date ? 1 : 0));
}

function priorWeightLog(
  logs: Array<{ date: string; weight: number }>,
  latestDate: string,
  days: number,
): { date: string; weight: number } | null {
  const cutoff = shiftDayDate(latestDate, -days);
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    if (logs[i].date <= cutoff) return logs[i];
  }
  return logs.length >= 2 ? logs[0] : null;
}

function BodyMetricSparkline({ values }: { values: number[] }) {
  if (values.length === 0) return null;
  const width = 220;
  const height = 44;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
    const y = height - ((value - min) / span) * (height - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-11 w-full max-w-[220px] text-on-surface"
      role="img"
      aria-label="Body weight trend"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}

function BodyMetricsPanel({ data }: { data: OSPayload }) {
  const logs = chronologicalBodyMetrics(data.bodyMetrics ?? []);
  const weightLogs = logs
    .map((row) => ({ date: row.day_date, weight: num(row.weight_lb) }))
    .filter((row): row is { date: string; weight: number } => row.weight != null);
  const latestWeightLog = weightLogs[weightLogs.length - 1] ?? null;
  const latestWeight = latestWeightLog?.weight ?? num(data.profile.weight_lb);
  const sparkValues = weightLogs.map((row) => row.weight);

  const delta30 =
    weightLogs.length >= 2 && latestWeightLog
      ? (() => {
          const prior = priorWeightLog(weightLogs, latestWeightLog.date, 30);
          return prior && prior.date !== latestWeightLog.date ? latestWeightLog.weight - prior.weight : null;
        })()
      : null;
  const delta90 =
    weightLogs.length >= 2 && latestWeightLog
      ? (() => {
          const prior = priorWeightLog(weightLogs, latestWeightLog.date, 90);
          return prior && prior.date !== latestWeightLog.date ? latestWeightLog.weight - prior.weight : null;
        })()
      : null;

  return (
    <section aria-labelledby="body-metrics" className={`${PANEL} flex flex-col gap-5 p-5 sm:p-6`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="body-metrics" className={CARD_TITLE}>
            Body metrics
          </h2>
          <p className={LABEL}>Logged weigh-ins</p>
        </div>
        <Link href="/settings#profile-body" className={`${TEXT_LINK} min-h-11`}>
          Log weigh-in in Settings →
        </Link>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <dl className="grid min-w-0 flex-1 grid-cols-3 gap-4">
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>Latest weight</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {latestWeight != null ? `${formatWeight(latestWeight)} lb` : '—'}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>30d</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {delta30 != null ? signed(delta30, 1, ' lb') : '—'}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>90d</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {delta90 != null ? signed(delta90, 1, ' lb') : '—'}
            </dd>
          </div>
        </dl>
        {sparkValues.length > 0 ? <BodyMetricSparkline values={sparkValues} /> : null}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Weekly snapshot                                                     */
/* ------------------------------------------------------------------ */

type SessionWithSets = WorkoutSession & { sets: WorkoutSet[] };

const SNAPSHOT_PAIR_WINDOW_MS = 5_400_000;

function daysInclusive(start: string, end: string): string[] {
  const days: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    days.push(cursor);
    cursor = shiftDayDate(cursor, 1);
  }
  return days;
}

function inWindow(dayDate: string, start: string, end: string): boolean {
  return dayDate >= start && dayDate <= end;
}

function uniqueMetricsByDay(metrics: WhoopDailyMetric[]): WhoopDailyMetric[] {
  const byDate = new Map<string, WhoopDailyMetric>();
  for (const metric of metrics) {
    if (!byDate.has(metric.day_date)) byDate.set(metric.day_date, metric);
  }
  return Array.from(byDate.values());
}

function countUniqueWorkouts(data: OSPayload, start: string, end: string): number {
  const whoops = data.whoopWorkouts.filter((workout) =>
    inWindow(getWorkoutLocalDayDate(workout), start, end),
  );
  const sessions = data.workoutSessions.filter((session) => inWindow(session.day_date, start, end));

  type Candidate = { session: SessionWithSets; workout: WhoopWorkout; delta: number };
  const candidates: Candidate[] = [];
  for (const session of sessions) {
    const sessionMs = Date.parse(session.started_at);
    if (!Number.isFinite(sessionMs)) continue;
    for (const workout of whoops) {
      if (getWorkoutLocalDayDate(workout) !== session.day_date) continue;
      const whoopMs = Date.parse(workout.start_time);
      if (!Number.isFinite(whoopMs)) continue;
      const delta = Math.abs(sessionMs - whoopMs);
      if (delta > SNAPSHOT_PAIR_WINDOW_MS) continue;
      candidates.push({ session, workout, delta });
    }
  }
  candidates.sort(
    (a, b) =>
      a.delta - b.delta ||
      a.session.id.localeCompare(b.session.id) ||
      a.workout.id.localeCompare(b.workout.id),
  );

  const usedSessions = new Set<string>();
  const usedWhoops = new Set<string>();
  let paired = 0;
  for (const candidate of candidates) {
    if (usedSessions.has(candidate.session.id) || usedWhoops.has(candidate.workout.id)) continue;
    usedSessions.add(candidate.session.id);
    usedWhoops.add(candidate.workout.id);
    paired += 1;
  }
  return whoops.length + sessions.length - paired;
}

function hydrationWindow(data: OSPayload, days: string[]) {
  let totalMl = 0;
  let goalDays = 0;
  let loggedDays = 0;
  for (const day of days) {
    const ml = data.hydration.byDay[day] ?? 0;
    totalMl += ml;
    if (ml > 0) loggedDays += 1;
    if (ml >= data.hydration.goalMl) goalDays += 1;
  }
  return { totalMl, goalDays, loggedDays };
}

function notesWindow(data: OSPayload, start: string, end: string) {
  let bullets = 0;
  let journalDays = 0;
  for (const entry of data.dailyEntries) {
    if (!inWindow(entry.day_date, start, end)) continue;
    bullets += entry.quick_notes.filter((note) => note.text.trim().length > 0).length;
    if (entry.journal_markdown.trim().length > 0) journalDays += 1;
  }
  return { bullets, journalDays, total: bullets + journalDays };
}

function SnapshotMetric({
  label,
  value,
  tone = 'text-on-surface',
  detail,
  delta,
}: {
  label: string;
  value: string;
  tone?: string;
  detail?: string;
  delta?: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className={LABEL}>{label}</dt>
      <dd className={`${METRIC_LG} ${tone}`}>{value}</dd>
      {detail ? <p className={`${METRIC_SM} text-on-surface-variant`}>{detail}</p> : null}
      {delta ? <p className={`${METRIC_SM} text-on-surface-muted`}>{delta} vs prior 7d</p> : null}
    </div>
  );
}

function countCompletedTasks(data: OSPayload, start: string, end: string): number {
  return data.tasks.filter(
    (task) =>
      task.status === 'done' &&
      task.completed_day_date != null &&
      inWindow(task.completed_day_date, start, end),
  ).length;
}

function WeeklySnapshotCard({ data, insights }: { data: OSPayload; insights: PersonalInsights }) {
  const todayDate = data.todayDate;
  const thisStart = shiftDayDate(todayDate, -6);
  const priorStart = shiftDayDate(todayDate, -13);
  const priorEnd = shiftDayDate(todayDate, -7);
  const thisDays = daysInclusive(thisStart, todayDate);
  const priorDays = daysInclusive(priorStart, priorEnd);
  const metrics = uniqueMetricsByDay(data.allHistoryMetrics);
  const execution = insights.executionConsistency;
  const habitAdherence7d = execution.habitAdherence7d;
  const priorTasksCompleted = countCompletedTasks(data, priorStart, priorEnd);

  const thisRecovery = present(
    metrics
      .filter((m) => isSubstantiveWhoopDay(m) && inWindow(m.day_date, thisStart, todayDate))
      .map((m) => num(m.recovery_score)),
  );
  const priorRecovery = present(
    metrics
      .filter((m) => isSubstantiveWhoopDay(m) && inWindow(m.day_date, priorStart, priorEnd))
      .map((m) => num(m.recovery_score)),
  );
  const thisSleep = present(
    metrics
      .filter((m) => inWindow(m.day_date, thisStart, todayDate))
      .map((m) => num(m.sleep_duration_min)),
  );
  const priorSleep = present(
    metrics
      .filter((m) => inWindow(m.day_date, priorStart, priorEnd))
      .map((m) => num(m.sleep_duration_min)),
  );

  const thisHydration = hydrationWindow(data, thisDays);
  const priorHydration = hydrationWindow(data, priorDays);
  const thisWorkouts = countUniqueWorkouts(data, thisStart, todayDate);
  const priorWorkouts = countUniqueWorkouts(data, priorStart, priorEnd);

  const thisStudy = data.studySessions.filter((s) => inWindow(s.day_date, thisStart, todayDate));
  const priorStudy = data.studySessions.filter((s) => inWindow(s.day_date, priorStart, priorEnd));
  const thisStudyMin = thisStudy.reduce((acc, s) => acc + s.duration_min, 0);
  const priorStudyMin = priorStudy.reduce((acc, s) => acc + s.duration_min, 0);

  const thisNotes = notesWindow(data, thisStart, todayDate);
  const priorNotes = notesWindow(data, priorStart, priorEnd);

  const avgRecovery = average(thisRecovery);
  const avgPriorRecovery = average(priorRecovery);
  const avgSleep = average(thisSleep);
  const avgPriorSleep = average(priorSleep);
  const bottles = formatBottleCount(thisHydration.totalMl, data.hydration.bottleSizeMl);
  const horizonExecution = computeHorizonExecution({
    goals: data.goals,
    tasks: data.tasks,
    studySessions: data.studySessions,
    startDate: thisStart,
    endDate: todayDate,
  });
  const topHorizons = data.goals
    .map((goal) => ({
      title: goal.title,
      minutes: horizonExecution[goal.id]?.focusMinutes ?? 0,
    }))
    .filter((horizon) => horizon.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 3);

  return (
    <section aria-labelledby="weekly-snapshot" className={`${PANEL} flex flex-col gap-5 p-5 sm:p-6`}>
      <header className="flex flex-col gap-1">
        <h2 id="weekly-snapshot" className={CARD_TITLE}>
          Weekly Snapshot
        </h2>
        <p className={LABEL}>
          Last 7 days · {formatDateShort(thisStart)} – {formatDateShort(todayDate)}
        </p>
      </header>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        <SnapshotMetric
          label="Avg Recovery"
          value={avgRecovery != null ? fmt(avgRecovery, 0, '%') : '—'}
          tone={getRecoveryColorClass(avgRecovery)}
          delta={
            priorRecovery.length > 0 && avgRecovery != null && avgPriorRecovery != null
              ? signed(avgRecovery - avgPriorRecovery, 0, '%')
              : null
          }
        />
        <SnapshotMetric
          label="Avg Sleep"
          value={avgSleep != null ? formatMinutes(avgSleep) : '—'}
          tone={avgSleep != null ? 'text-sleep-indigo' : 'text-on-surface-muted'}
          delta={
            priorSleep.length > 0 && avgSleep != null && avgPriorSleep != null
              ? signed(avgSleep - avgPriorSleep, 0, 'm')
              : null
          }
        />
        <SnapshotMetric
          label="Hydration Goal"
          value={`${thisHydration.goalDays}/7`}
          tone={thisHydration.totalMl > 0 ? 'text-water-cyan' : 'text-on-surface'}
          detail={`${bottles} ${bottles === '1' ? 'bottle' : 'bottles'}`}
          delta={
            priorHydration.loggedDays > 0
              ? signed(thisHydration.goalDays - priorHydration.goalDays, 0)
              : null
          }
        />
        <SnapshotMetric
          label="Workouts"
          value={thisWorkouts === 0 ? '0' : `${thisWorkouts} ${plural(thisWorkouts, 'session', 'sessions')}`}
          delta={priorWorkouts > 0 ? signed(thisWorkouts - priorWorkouts, 0) : null}
        />
        <SnapshotMetric
          label="Focus"
          value={thisStudyMin > 0 ? formatMinutes(thisStudyMin) : '0'}
          detail={`${thisStudy.length} ${plural(thisStudy.length, 'block', 'blocks')}`}
          delta={priorStudy.length > 0 ? signed(thisStudyMin - priorStudyMin, 0, 'm') : null}
        />
        <SnapshotMetric
          label="Quick Notes"
          value={String(thisNotes.bullets)}
          detail={
            thisNotes.journalDays > 0
              ? `${thisNotes.journalDays} ${plural(thisNotes.journalDays, 'journal day', 'journal days')}`
              : thisNotes.bullets > 0
                ? 'captured'
                : undefined
          }
          delta={priorNotes.bullets > 0 ? signed(thisNotes.bullets - priorNotes.bullets, 0) : null}
        />
        <SnapshotMetric
          label="Tasks Done"
          value={String(execution.tasksCompleted7d)}
          detail={
            execution.mitPlanned7d > 0
              ? `${execution.mitCompleted7d}/${execution.mitPlanned7d} MITs`
              : undefined
          }
          delta={
            priorTasksCompleted > 0
              ? signed(execution.tasksCompleted7d - priorTasksCompleted, 0)
              : null
          }
        />
        <SnapshotMetric
          label="Protocol (7d)"
          value={
            habitAdherence7d.eligible > 0 && habitAdherence7d.rate != null
              ? `${Math.round(habitAdherence7d.rate * 100)}%`
              : '—'
          }
          detail={
            habitAdherence7d.eligible > 0 && habitAdherence7d.rate != null
              ? `${habitAdherence7d.completed}/${habitAdherence7d.eligible} incl. today`
              : 'No habits yet'
          }
        />
      </dl>

      <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {topHorizons.length > 0 ? (
          <p className="min-w-0 font-body text-[12px] leading-4 text-on-surface-variant">
            Top horizons ·{' '}
            {topHorizons
              .map((horizon) => `${horizon.title} ${formatMinutes(horizon.minutes)}`)
              .join(' · ')}
          </p>
        ) : (
          <span />
        )}
        <Link href="/journal?view=review" className={`${TEXT_LINK} ml-auto`}>
          Open weekly review →
        </Link>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Personal Intelligence                                               */
/* ------------------------------------------------------------------ */

function ReadinessBadge({ state }: { state: InsightReadiness }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-body text-[11px] leading-4 ${
        state === 'ready'
          ? 'border-outline bg-surface-container-high text-on-surface'
          : 'border-outline-subtle text-on-surface-variant'
      }`}
    >
      {state === 'ready' ? 'Ready' : state === 'provisional' ? 'Provisional' : 'Locked'}
    </span>
  );
}

function focusSplitCopy(study: SleepStudyCorrelation): string | null {
  if (study.studyOnlySessions === study.totalStudySessions) return null;
  return `All focus (${study.totalStudySessions}) · Study (${study.studyOnlySessions})`;
}

function CircadianFocusLine({ window }: { window: CircadianFocusWindow }) {
  if (window.bestBucket == null || window.label == null || window.avgFocus == null) return null;
  return (
    <p className={`${METRIC_SM} text-on-surface-variant`}>
      {`Peak focus window · ${window.label} (${window.avgFocus.toFixed(1)}/5 · ${formatMinutes(window.totalMinutes)} · n=${window.ratedSessions})`}
    </p>
  );
}

function lockedInsightRows(insights: PersonalInsights): Array<{ key: string; label: string; remaining: string }> {
  const rows: Array<{ key: string; label: string; remaining: string }> = [];
  const { workoutTiming, sleepToStudy, hydrationImpact, habitRecoveryImpact, lagDiscovery } = insights;
  const { consistencyExecution, strainExecution, strengthAnalytics, recoveryZoneExecution } = insights;

  if (workoutTiming.state === 'locked') {
    rows.push({
      key: 'timing',
      label: 'Workout Timing',
      remaining: `${workoutTiming.qualifyingBuckets}/2 time windows ready (need ${workoutTiming.minBucketSamples}+ paired days per window)`,
    });
  }
  if (sleepToStudy.state === 'locked') {
    const n = sleepToStudy.minGroupSamples;
    rows.push({
      key: 'study',
      label: 'Sleep → Study Focus',
      remaining: `${sleepToStudy.highSleepStudyDays}/${n} after 7.5h+ sleep · ${sleepToStudy.lowSleepStudyDays}/${n} after <7h sleep`,
    });
  }
  if (hydrationImpact.state === 'locked') {
    const n = hydrationImpact.minGroupSamples;
    rows.push({
      key: 'water',
      label: 'Hydration → Recovery',
      remaining: `${hydrationImpact.highHydrationDays}/${n} goal-met days · ${hydrationImpact.lowHydrationDays}/${n} lower-intake days`,
    });
  }
  if (habitRecoveryImpact.state === 'locked') {
    const best = [...habitRecoveryImpact.habits].sort(
      (a, b) => Math.min(b.nCompleted, b.nSkipped) - Math.min(a.nCompleted, a.nSkipped),
    )[0];
    rows.push({
      key: 'habit-recovery',
      label: 'Habit → Next-Day Recovery',
      remaining:
        habitRecoveryImpact.habits.length === 0
          ? 'Add habits on Today to correlate with WHOOP recovery'
          : `${best?.nCompleted ?? 0}/3 completed · ${best?.nSkipped ?? 0}/3 skipped paired days`,
    });
  }
  if (lagDiscovery.state === 'locked') {
    const lagNeed = lagDiscovery.rows
      .map((row) => `${row.label}: n=${row.lag1Samples}/${row.lag2Samples}`)
      .join(' · ');
    rows.push({
      key: 'lag',
      label: 'Lag discovery',
      remaining: lagNeed || 'Need 5+ paired lag-1 and lag-2 recovery days',
    });
  }
  if (consistencyExecution.state === 'locked') {
    rows.push({
      key: 'consistency',
      label: 'Sleep Consistency × Execution',
      remaining: `Need 5+ high-consistency and 5+ lower-consistency nights (have n=${consistencyExecution.highConsistencyDays}/${consistencyExecution.lowConsistencyDays})`,
    });
  }
  if (strainExecution.state === 'locked') {
    rows.push({
      key: 'strain',
      label: 'Strain × Execution',
      remaining: `Need 5+ high-strain and 5+ baseline-strain days (have n=${strainExecution.highStrainDays}/${strainExecution.baselineStrainDays})`,
    });
  }
  if (strengthAnalytics.strainBridge.state === 'locked') {
    rows.push({
      key: 'bridge',
      label: 'WHOOP Strain ↔ Lifting Volume',
      remaining: `Paired sessions ${strengthAnalytics.strainBridge.pairedSessions}`,
    });
  }
  if (recoveryZoneExecution.state === 'locked') {
    const green = recoveryZoneExecution.zones.find((row) => row.zone === 'green')?.days ?? 0;
    const amber = recoveryZoneExecution.zones.find((row) => row.zone === 'amber')?.days ?? 0;
    const red = recoveryZoneExecution.zones.find((row) => row.zone === 'red')?.days ?? 0;
    rows.push({
      key: 'recovery-zone',
      label: 'Recovery → Execution',
      remaining: `${green} green / ${amber} amber / ${red} red days`,
    });
  }
  return rows;
}

function DeepWorkPanel({ stats }: { stats: DeepWorkStats }) {
  return (
    <section aria-labelledby="intel-deep-work" className={`${PANEL} flex flex-col gap-4 p-5 sm:p-6`}>
      <h3 id="intel-deep-work" className={CARD_TITLE}>
        Deep work
      </h3>
      <dl className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Deep Work Ratio</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>
            {stats.ratioPct != null ? `${Math.round(stats.ratioPct)}%` : '—'}
          </dd>
          <p className={`${METRIC_SM} text-on-surface-muted`}>
            {formatMinutes(stats.deepWorkMin)} of {formatMinutes(stats.totalFocusMin)} · n={stats.sampleSessions}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Longest Block</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>
            {stats.longestBlockMin != null ? formatMinutes(stats.longestBlockMin) : '—'}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function PersonalIntelligence({ insights }: { insights: PersonalInsights }) {
  const {
    workoutTiming,
    sleepToStudy,
    hydrationImpact,
    executionConsistency,
    recoveryZoneExecution,
    habitRecoveryImpact,
    circadianFocusWindow,
    lagDiscovery,
    consistencyExecution,
    strainExecution,
    strengthAnalytics,
  } = insights;
  const showTiming = workoutTiming.state !== 'locked';
  const showStudy = sleepToStudy.state !== 'locked';
  const showHydration = hydrationImpact.state !== 'locked';
  const showHabit = habitRecoveryImpact.state !== 'locked';
  const showLag = lagDiscovery.state !== 'locked';
  const showConsistency = consistencyExecution.state !== 'locked';
  const showStrain = strainExecution.state !== 'locked';
  const showBridge = strengthAnalytics.strainBridge.state !== 'locked';
  const showExecution = executionConsistency.state !== 'locked';
  const showRecoveryZone = recoveryZoneExecution.state !== 'locked';
  const showStudyBreakdown = sleepToStudy.state === 'locked' && sleepToStudy.totalStudySessions > 0;
  const lockedRows = lockedInsightRows(insights);
  const lockedCount = lockedRows.length;
  const deepWork = insights.deepWorkStats;
  const showDeepWork = deepWork != null && deepWork.sampleSessions > 0;

  const paired: ReactNode[] = [];
  if (showStudy) {
    paired.push(
      <SleepStudyPanel key="study" study={sleepToStudy} circadian={circadianFocusWindow} />,
    );
  }
  if (showHydration) paired.push(<HydrationPanel key="hydration" hydration={hydrationImpact} />);
  if (showStudyBreakdown) {
    paired.push(
      <StudyBreakdownPanel key="breakdown" study={sleepToStudy} circadian={circadianFocusWindow} />,
    );
  }
  if (showRecoveryZone) {
    paired.push(<RecoveryZoneExecutionPanel key="recovery-zone" execution={recoveryZoneExecution} />);
  }
  if (showHabit) {
    paired.push(<HabitRecoveryPanel key="habit-recovery" impact={habitRecoveryImpact} />);
  }

  const couplings: ReactNode[] = [];
  if (showConsistency) {
    couplings.push(<ConsistencyExecutionPanel key="consistency" coupling={consistencyExecution} />);
  }
  if (showStrain) {
    couplings.push(<StrainExecutionPanel key="strain" coupling={strainExecution} />);
  }

  return (
    <section aria-labelledby="personal-intelligence" className="mt-2 flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 id="personal-intelligence" className="font-headline text-[24px] leading-[30px] text-on-surface">
          Personal Intelligence
        </h2>
        <p className="font-body text-[14px] leading-5 text-on-surface-muted">
          Computed from synced WHOOP history, workouts, hydration, study logs, journal entries, tasks, and habits
        </p>
      </div>

      {showTiming ? <WorkoutTimingPanel timing={workoutTiming} /> : null}
      {showExecution ? <ExecutionConsistencyPanel execution={executionConsistency} /> : null}
      {showDeepWork && deepWork ? <DeepWorkPanel stats={deepWork} /> : null}

      {paired.length > 0 ? (
        <div className={`grid grid-cols-1 items-stretch gap-6 ${paired.length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {paired}
        </div>
      ) : null}

      {showLag ? <LagDiscoveryPanel lag={lagDiscovery} /> : null}

      {couplings.length > 0 ? (
        <div
          className={`grid grid-cols-1 items-stretch gap-6 ${couplings.length > 1 ? 'lg:grid-cols-2' : ''}`}
        >
          {couplings}
        </div>
      ) : null}

      <StrengthAnalyticsPanel analytics={strengthAnalytics} showBridge={showBridge} />

      {insights.subjectMastery.length > 0 ? (
        <SubjectMasteryPanel rows={insights.subjectMastery} />
      ) : null}

      {lockedCount > 0 ? (
        <footer className="flex flex-col gap-2 px-1">
          <p className="font-body text-[12px] leading-4 text-on-surface-muted">
            {lockedCount} {lockedCount === 1 ? 'insight unlocks' : 'insights unlock'} as more paired days
            accumulate
          </p>
          <details className="group">
            <summary
              className={`inline-flex min-h-11 cursor-pointer list-none items-center font-body text-[12px] text-on-surface-muted marker:hidden ${FOCUS}`}
            >
              Remaining days
            </summary>
            <ul className="mt-2 flex flex-col gap-2">
              {lockedRows.map((row) => (
                <li key={row.key} className={`${METRIC_SM} text-on-surface-variant`}>
                  {row.label} · {row.remaining}
                </li>
              ))}
            </ul>
          </details>
        </footer>
      ) : null}
    </section>
  );
}

function PanelHeader({
  id,
  title,
  summary,
  state,
  meta,
}: {
  id: string;
  title: string;
  summary?: string;
  state?: InsightReadiness;
  meta?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 id={id} className={CARD_TITLE}>
            {title}
          </h3>
          {state ? <ReadinessBadge state={state} /> : null}
        </div>
        {meta}
      </div>
      {summary ? <p className="font-body text-[14px] leading-5 text-on-surface-variant">{summary}</p> : null}
    </header>
  );
}

const INTEL_PANEL = `${PANEL} flex flex-col gap-5 p-5 sm:p-6`;

function WorkoutTimingPanel({ timing }: { timing: PersonalInsights['workoutTiming'] }) {
  const buckets = timing.buckets.filter((b) => b.workoutCount > 0);
  const hasHrvDelta = buckets.some((b) => b.avgNextDayHrvDelta != null);
  const columns = [
    'Window',
    'Workouts',
    'Avg Strain',
    'Next-Day Recovery',
    ...(hasHrvDelta ? ['HRV Δ vs 30d'] : []),
    'Night Deep+REM',
    'Sleep Eff.',
    'Next-Day Rating',
  ];

  return (
    <section aria-labelledby="intel-timing" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-timing"
        title="Workout Timing"
        summary={timing.summary}
        state={timing.state}
        meta={
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            {timing.totalWorkouts} {plural(timing.totalWorkouts, 'workout', 'workouts')}
          </span>
        }
      />

      <ul className="flex flex-col gap-3 md:hidden">
        {buckets.map((b) => {
          const best = timing.bestBucket === b.bucket;
          return (
            <li
              key={b.bucket}
              className={`${INNER} flex flex-col gap-3 p-4 ${best ? 'bg-surface-container-high' : ''}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-body text-[14px] text-on-surface">
                  {b.label}
                  {best ? (
                    <span className="rounded-full border border-outline px-1.5 py-px font-mono text-[10px] leading-3 text-on-surface-variant">
                      Best
                    </span>
                  ) : null}
                </span>
                <span className={`${METRIC_SM} text-on-surface-muted`}>n={b.pairedDays}</span>
              </div>
              <dl className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-0.5">
                  <dt className={LABEL}>Workouts</dt>
                  <dd className={`${METRIC_SM} text-on-surface`}>{b.workoutCount}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className={LABEL}>Avg Strain</dt>
                  <dd className={`${METRIC_SM} text-on-surface-variant`}>{fmt(b.avgStrain, 1)}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className={LABEL}>Next-Day Recovery</dt>
                  <dd className={`${METRIC_SM} ${getRecoveryColorClass(b.avgNextDayRecovery)}`}>
                    {fmt(b.avgNextDayRecovery, 0, '%')}
                  </dd>
                </div>
                {hasHrvDelta ? (
                  <div className="flex flex-col gap-0.5">
                    <dt className={LABEL}>HRV Δ vs 30d</dt>
                    <dd className={`${METRIC_SM} text-on-surface-variant`}>
                      {b.avgNextDayHrvDelta != null ? signed(b.avgNextDayHrvDelta, 1, ' ms') : '—'}
                    </dd>
                  </div>
                ) : null}
                <div className="flex flex-col gap-0.5">
                  <dt className={LABEL}>Night Deep+REM</dt>
                  <dd className={`${METRIC_SM} text-on-surface-variant`}>
                    {formatMinutes(b.avgNightDeepRemMin)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className={LABEL}>Sleep Eff.</dt>
                  <dd className={`${METRIC_SM} text-on-surface-variant`}>
                    {fmt(b.avgNightEfficiency, 0, '%')}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className={LABEL}>Next-Day Rating</dt>
                  <dd className={`${METRIC_SM} text-on-surface-variant`}>{rating(b.avgNextDayRating)}</dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>

      <div
        className="hidden overflow-x-auto rounded-lg border border-outline-subtle md:block"
        role="region"
        aria-labelledby="intel-timing-caption"
        tabIndex={0}
      >
        <table className="w-full border-collapse text-left">
          <caption id="intel-timing-caption" className="sr-only">
            Workout timing compared with next-day recovery and sleep
          </caption>
          <thead className="bg-surface">
            <tr className="border-b border-outline-subtle">
              {columns.map((col) => (
                <th key={col} scope="col" className={`${TH} whitespace-nowrap`}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => {
              const best = timing.bestBucket === b.bucket;
              return (
                <tr
                  key={b.bucket}
                  className={`border-b border-outline-subtle last:border-b-0 ${best ? 'bg-surface-container-high' : ''}`}
                >
                  <th scope="row" className="px-3 py-3 text-left font-normal">
                    <div className="flex flex-col gap-0.5">
                      <span className="inline-flex items-center gap-2 font-body text-[14px] text-on-surface">
                        {b.label}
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
                  <td className={`${TD} ${getRecoveryColorClass(b.avgNextDayRecovery)}`}>
                    {fmt(b.avgNextDayRecovery, 0, '%')}
                  </td>
                  {hasHrvDelta ? (
                    <td className={`${TD} text-on-surface-variant`}>
                      {b.avgNextDayHrvDelta != null ? signed(b.avgNextDayHrvDelta, 1, ' ms') : '—'}
                    </td>
                  ) : null}
                  <td className={`${TD} text-on-surface-variant`}>{formatMinutes(b.avgNightDeepRemMin)}</td>
                  <td className={`${TD} text-on-surface-variant`}>{fmt(b.avgNightEfficiency, 0, '%')}</td>
                  <td className={`${TD} text-on-surface-variant`}>{rating(b.avgNextDayRating)}</td>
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
  rows,
}: {
  caption: string;
  leftTitle: string;
  rightTitle: string;
  rows: ComparisonRow[];
}) {
  return (
    <div className={`${INNER} overflow-hidden`}>
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-outline-subtle">
            <th
              scope="col"
              className="w-1/2 border-r border-outline-subtle px-4 py-3 align-top font-body text-[13px] font-medium text-on-surface"
            >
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

function SubjectList({ study }: { study: SleepStudyCorrelation }) {
  const peak = Math.max(1, ...study.bySubject.map((s) => s.totalMinutes));
  return (
    <div className="flex flex-col gap-3">
      <h4 className="font-body text-[13px] font-medium text-on-surface">Top subjects</h4>
      <ol className="flex flex-col gap-3">
        {study.bySubject.map((s) => (
          <li key={s.subject} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-body text-[13px] text-on-surface" title={s.subject}>
                {s.subject}
              </span>
              <span className={`${METRIC_SM} shrink-0 text-on-surface-variant`}>
                {formatMinutes(s.totalMinutes)}
                <span className="text-on-surface-muted">
                  {s.avgFocus != null ? ` · ${rating(s.avgFocus)}` : ''} · n={s.sessionCount}
                </span>
              </span>
            </div>
            <span className="h-1 overflow-hidden rounded-full bg-surface-container-high" aria-hidden="true">
              <span
                className="block h-full rounded-full bg-on-surface-variant"
                style={{ width: `${(s.totalMinutes / peak) * 100}%` }}
              />
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function studyHours(minutes: number): string {
  return `${(minutes / 60).toFixed(1)}h`;
}

function SleepStudyPanel({
  study,
  circadian,
}: {
  study: SleepStudyCorrelation;
  circadian: CircadianFocusWindow;
}) {
  const rows: ComparisonRow[] = [
    {
      label: 'Avg Study Time',
      left: formatMinutes(study.highSleepAvgStudyMin),
      right: formatMinutes(study.lowSleepAvgStudyMin),
    },
  ];
  if (study.highSleepAvgFocus != null || study.lowSleepAvgFocus != null) {
    rows.push({ label: 'Avg Focus', left: rating(study.highSleepAvgFocus), right: rating(study.lowSleepAvgFocus) });
  }
  if (study.highSleepAvgDayRating != null || study.lowSleepAvgDayRating != null) {
    rows.push({
      label: 'Avg Day Rating',
      left: rating(study.highSleepAvgDayRating),
      right: rating(study.lowSleepAvgDayRating),
    });
  }

  return (
    <section aria-labelledby="intel-study" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-study"
        title="Sleep → Study Focus"
        summary={study.summary}
        state={study.state}
        meta={
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            {focusSplitCopy(study) ??
              `${studyHours(study.totalStudyMinutes)} · ${study.totalStudySessions} ${plural(study.totalStudySessions, 'session', 'sessions')}`}
          </span>
        }
      />
      <CircadianFocusLine window={circadian} />
      <ComparisonBox
        caption="Study output after 7.5 or more hours of sleep compared with under 7 hours"
        leftTitle={`7.5h+ sleep (n=${study.highSleepStudyDays})`}
        rightTitle={`<7h sleep (n=${study.lowSleepStudyDays})`}
        rows={rows}
      />
      <SubjectList study={study} />
    </section>
  );
}

function StudyBreakdownPanel({
  study,
  circadian,
}: {
  study: SleepStudyCorrelation;
  circadian: CircadianFocusWindow;
}) {
  const best = study.byTimeOfDay.find((w) => w.bucket === study.bestStudyWindow);
  const splitCopy = focusSplitCopy(study);
  return (
    <section aria-labelledby="intel-study-breakdown" className={INTEL_PANEL}>
      <PanelHeader id="intel-study-breakdown" title="Study Breakdown" />
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Total hours</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{studyHours(study.totalStudyMinutes)}</dd>
        </div>
        {study.avgStudyFocus != null ? (
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>Average focus</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>{rating(study.avgStudyFocus)}</dd>
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <dt className={LABEL}>Sessions</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{study.totalStudySessions}</dd>
          {splitCopy ? <p className={`${METRIC_SM} text-on-surface-muted`}>{splitCopy}</p> : null}
        </div>
        {best ? (
          <div className="flex flex-col gap-1">
            <dt className={LABEL}>Best focus window</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>{best.label}</dd>
          </div>
        ) : null}
      </dl>
      <CircadianFocusLine window={circadian} />
      <SubjectList study={study} />
    </section>
  );
}

function adherenceCopy(window: { completed: number; eligible: number; rate: number | null }): string {
  if (window.eligible <= 0) return '—';
  return `${window.completed}/${window.eligible}`;
}

function ExecutionConsistencyPanel({ execution }: { execution: ExecutionConsistency }) {
  const mitRate =
    execution.mitPlanned7d > 0 ? `${execution.mitCompleted7d}/${execution.mitPlanned7d}` : '—';

  return (
    <section aria-labelledby="intel-execution" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-execution"
        title="Protocol & Execution Consistency"
        summary={execution.summary}
        state={execution.state}
      />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-1">
          <dt className={LABEL}>Protocol 7d</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{adherenceCopy(execution.habitAdherence7d)}</dd>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {execution.habitAdherence7d.eligible > 0 && execution.habitAdherence7d.rate != null
              ? `${Math.round(execution.habitAdherence7d.rate * 100)}% · incl. today`
              : 'No habits yet'}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className={LABEL}>Protocol 30d</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{adherenceCopy(execution.habitAdherence30d)}</dd>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {execution.habitAdherence30d.eligible > 0 && execution.habitAdherence30d.rate != null
              ? `${Math.round(execution.habitAdherence30d.rate * 100)}%`
              : 'No habits yet'}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className={LABEL}>Tasks Done</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{execution.tasksCompleted7d}</dd>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {execution.tasksCompleted7d} in 7d · {execution.tasksCompleted30d} in 30d
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className={LABEL}>MIT hit rate</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{mitRate}</dd>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {execution.mitPlanned7d > 0
              ? `${execution.mitCompleted7d}/${execution.mitPlanned7d} planned MITs`
              : 'No MITs planned'}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className={LABEL}>Focus 7d</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{formatMinutes(execution.focusMinutes7d)}</dd>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            {execution.focusDays7d} {plural(execution.focusDays7d, 'day', 'days')} ≥25m
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className={LABEL}>Focus 30d</dt>
          <dd className={`${METRIC_LG} text-on-surface`}>{formatMinutes(execution.focusMinutes30d)}</dd>
        </div>
        {execution.openRolloverCount > 0 ? (
          <div className="flex min-w-0 flex-col gap-1">
            <dt className={LABEL}>Open rollover</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>{execution.openRolloverCount}</dd>
            <p className={`${METRIC_SM} text-on-surface-variant`}>
              {plural(execution.openRolloverCount, 'task', 'tasks')} still scheduled before today
            </p>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

const ZONE_LABEL: Record<RecoveryZoneExecution['zones'][number]['zone'], { label: string; tone: string }> = {
  green: { label: 'Green ≥67%', tone: 'text-recovery-green' },
  amber: { label: 'Amber 34–66%', tone: 'text-recovery-amber' },
  red: { label: 'Red <34%', tone: 'text-recovery-red' },
};

function RecoveryZoneExecutionPanel({ execution }: { execution: RecoveryZoneExecution }) {
  return (
    <section aria-labelledby="intel-recovery-zone" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-recovery-zone"
        title="Recovery Zone → Execution Output"
        summary={execution.summary}
        state={execution.state}
      />
      <div
        className="overflow-x-auto rounded-lg border border-outline-subtle"
        role="region"
        aria-labelledby="intel-recovery-zone-caption"
        tabIndex={0}
      >
        <table className="w-full min-w-[420px] border-collapse text-left">
          <caption id="intel-recovery-zone-caption" className="sr-only">
            Same-day focus, tasks, and protocol completion by WHOOP recovery zone
          </caption>
          <thead className="bg-surface">
            <tr className="border-b border-outline-subtle">
              {['Zone', 'Days', 'Avg Focus', 'Avg Tasks', 'Protocol %'].map((col) => (
                <th key={col} scope="col" className={`${TH} whitespace-nowrap`}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {execution.zones.map((row) => {
              const zone = ZONE_LABEL[row.zone];
              return (
                <tr key={row.zone} className="border-b border-outline-subtle last:border-b-0">
                  <th scope="row" className={`px-3 py-3 text-left font-body text-[14px] font-normal ${zone.tone}`}>
                    {zone.label}
                  </th>
                  <td className={`${TD} text-on-surface`}>{row.days}</td>
                  <td className={`${TD} text-on-surface-variant`}>{formatMinutes(row.avgFocusMin)}</td>
                  <td className={`${TD} text-on-surface-variant`}>{fmt(row.avgTasksCompleted, 1)}</td>
                  <td className={`${TD} text-on-surface-variant`}>
                    {row.avgHabitCompletionPct != null ? `${row.avgHabitCompletionPct}%` : '—'}
                    <span className="ml-1.5 text-on-surface-muted">n={row.habitLoggedDays}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function HabitRecoveryPanel({ impact }: { impact: HabitRecoveryImpact }) {
  return (
    <section aria-labelledby="intel-habit-recovery" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-habit-recovery"
        title="Habit → Next-Day Recovery & Sleep"
        state={impact.state}
      />
      <ul className="flex flex-col divide-y divide-outline-subtle">
        {impact.habits.map((habit) => (
          <li key={habit.habitId} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h4 className="font-body text-[14px] font-medium text-on-surface">{habit.name}</h4>
              <ReadinessBadge state={habit.state} />
            </div>
            <p className={`${METRIC_SM} text-on-surface-variant`}>
              n={habit.nCompleted} completed · n={habit.nSkipped} skipped
            </p>
            <dl className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Next-day Recovery</dt>
                <dd className={`${METRIC_SM} flex flex-wrap items-baseline gap-x-2`}>
                  <span className={getRecoveryColorClass(habit.avgNextRecoveryCompleted)}>
                    {fmt(habit.avgNextRecoveryCompleted, 0, '%')}
                  </span>
                  <span className="text-on-surface">
                    {habit.deltaRecovery != null ? signed(habit.deltaRecovery, 0, '%') : '—'}
                  </span>
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Next-day Sleep</dt>
                <dd className={`${METRIC_SM} flex flex-wrap items-baseline gap-x-2`}>
                  <span
                    className={
                      habit.avgNextSleepMinCompleted != null ? 'text-sleep-indigo' : 'text-on-surface-muted'
                    }
                  >
                    {habit.avgNextSleepMinCompleted != null
                      ? formatMinutes(habit.avgNextSleepMinCompleted)
                      : '—'}
                  </span>
                  <span className="text-on-surface">
                    {habit.deltaSleepMin != null ? signed(habit.deltaSleepMin, 0, 'm') : '—'}
                  </span>
                </dd>
              </div>
            </dl>
            <p className="font-body text-[13px] leading-5 text-on-surface-variant">{habit.summary}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HydrationPanel({ hydration }: { hydration: HydrationCorrelation }) {
  const recoveryCell = (v: number | null) => <span className={getRecoveryColorClass(v)}>{fmt(v, 0, '%')}</span>;
  const rhrCell = (v: number | null) => <span className="text-on-surface-variant">{fmt(v, 1, ' bpm')}</span>;

  return (
    <section aria-labelledby="intel-hydration" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-hydration"
        title="Hydration → Recovery"
        summary={hydration.summary}
        state={hydration.state}
      />
      <ComparisonBox
        caption="Next-day recovery and resting heart rate after goal-met hydration days compared with lower-intake days"
        leftTitle={`Goal-met days (n=${hydration.highHydrationDays})`}
        rightTitle={`Lower-intake days (n=${hydration.lowHydrationDays})`}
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
    </section>
  );
}

function lagRecoveryCell(value: number | null, delta: number | null): ReactNode {
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className={getRecoveryColorClass(value)}>{fmt(value, 0, '%')}</span>
      {delta != null ? (
        <span className="text-on-surface-muted">{signed(delta, 0, '%')} vs non</span>
      ) : null}
    </span>
  );
}

function confounderCopy(row: LagDiscovery['rows'][number]): string {
  const sleep =
    row.confounders.avgSleepMin != null ? formatMinutes(row.confounders.avgSleepMin) : '—';
  const strain = row.confounders.avgStrain != null ? fmt(row.confounders.avgStrain, 1) : '—';
  const water =
    row.confounders.avgHydrationMl != null
      ? `${Math.round(row.confounders.avgHydrationMl)} ml`
      : '—';
  return `Avg sleep ${sleep} · strain ${strain} · water ${water}`;
}

function LagDiscoveryPanel({ lag }: { lag: LagDiscovery }) {
  return (
    <section aria-labelledby="intel-lag" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-lag"
        title="0 / 1 / 2-Day Lag & Confounders"
        summary={lag.summary}
        state={lag.state}
      />
      {lag.state === 'locked' ? (
        <p className={`${METRIC_SM} text-on-surface-variant`}>
          {lag.rows.length > 0
            ? lag.rows
                .map(
                  (row) =>
                    `${row.label}: n=${row.lag1Samples} lag-1 · n=${row.lag2Samples} lag-2 (need 5+ paired lag-1 and lag-2 recovery days)`,
                )
                .join(' · ')
            : 'Need 5+ paired lag-1 and lag-2 recovery days after a repeated exposure.'}
        </p>
      ) : null}
      {lag.rows.length > 0 ? (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {lag.rows.map((row) => (
              <li key={row.id} className={`${INNER} flex flex-col gap-3 p-4`}>
                <div className="flex flex-col gap-1">
                  <span className="font-body text-[14px] text-on-surface">{row.label}</span>
                  <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                    {confounderCopy(row)}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-0.5">
                    <dt className={LABEL}>+0d</dt>
                    <dd className={`${METRIC_SM} ${getRecoveryColorClass(row.lag0Recovery)}`}>
                      {fmt(row.lag0Recovery, 0, '%')}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className={LABEL}>+1d</dt>
                    <dd className={METRIC_SM}>{lagRecoveryCell(row.lag1Recovery, row.lag1DeltaVsNon)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className={LABEL}>+2d</dt>
                    <dd className={METRIC_SM}>{lagRecoveryCell(row.lag2Recovery, row.lag2DeltaVsNon)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className={LABEL}>+1d Focus</dt>
                    <dd className={`${METRIC_SM} text-on-surface-variant`}>
                      {row.lag1FocusMin != null ? formatMinutes(row.lag1FocusMin) : '—'}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className={LABEL}>n</dt>
                    <dd className={`${METRIC_SM} text-on-surface-muted`}>
                      n={row.lag1Samples}/{row.lag2Samples}
                      <span className="ml-1.5">exp {row.exposureDays}</span>
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <div
            className="hidden overflow-x-auto rounded-lg border border-outline-subtle md:block"
            role="region"
            aria-labelledby="intel-lag-caption"
            tabIndex={0}
          >
            <table className="w-full border-collapse text-left">
              <caption id="intel-lag-caption" className="sr-only">
                Recovery and focus after hydration, workout, and habit exposures at 0, 1, and 2 day lags
              </caption>
              <thead className="bg-surface">
                <tr className="border-b border-outline-subtle">
                  {['Exposure', '+0d', '+1d', '+2d', '+1d Focus', 'n'].map((col) => (
                    <th key={col} scope="col" className={`${TH} whitespace-nowrap`}>
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lag.rows.map((row) => (
                  <tr key={row.id} className="border-b border-outline-subtle last:border-b-0">
                    <th scope="row" className="px-3 py-3 text-left font-normal">
                      <div className="flex flex-col gap-1">
                        <span className="font-body text-[14px] text-on-surface">{row.label}</span>
                        <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                          {confounderCopy(row)}
                        </span>
                      </div>
                    </th>
                    <td className={`${TD} ${getRecoveryColorClass(row.lag0Recovery)}`}>
                      {fmt(row.lag0Recovery, 0, '%')}
                    </td>
                    <td className={TD}>{lagRecoveryCell(row.lag1Recovery, row.lag1DeltaVsNon)}</td>
                    <td className={TD}>{lagRecoveryCell(row.lag2Recovery, row.lag2DeltaVsNon)}</td>
                    <td className={`${TD} text-on-surface-variant`}>
                      {row.lag1FocusMin != null ? formatMinutes(row.lag1FocusMin) : '—'}
                    </td>
                    <td className={`${TD} text-on-surface-muted`}>
                      n={row.lag1Samples}/{row.lag2Samples}
                      <span className="ml-1.5">exp {row.exposureDays}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="font-body text-[13px] leading-5 text-on-surface-muted">
          Need 5+ paired lag-1 and lag-2 recovery days after a repeated exposure.
        </p>
      )}
    </section>
  );
}

function ConsistencyExecutionPanel({ coupling }: { coupling: ConsistencyExecutionCoupling }) {
  return (
    <section aria-labelledby="intel-consistency-exec" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-consistency-exec"
        title="Sleep Consistency × Execution"
        summary={coupling.summary}
        state={coupling.state}
        meta={
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            n={coupling.highConsistencyDays}/{coupling.lowConsistencyDays}
          </span>
        }
      />
      {coupling.state === 'locked' ? (
        <p className={`${METRIC_SM} text-on-surface-variant`}>
          Need 5+ high-consistency and 5+ lower-consistency nights (have n=
          {coupling.highConsistencyDays}/{coupling.lowConsistencyDays}).
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-3">
          <div className={`${INNER} flex flex-col gap-1 px-3 py-3`}>
            <dt className={LABEL}>Higher consistency</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {coupling.highAvgFocusMin != null ? formatMinutes(coupling.highAvgFocusMin) : '—'}
            </dd>
            <p className={`${METRIC_SM} text-on-surface-muted`}>
              focus · MIT {coupling.highMitRate != null ? `${Math.round(coupling.highMitRate * 100)}%` : '—'} · n=
              {coupling.highConsistencyDays}
            </p>
          </div>
          <div className={`${INNER} flex flex-col gap-1 px-3 py-3`}>
            <dt className={LABEL}>Lower consistency</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {coupling.lowAvgFocusMin != null ? formatMinutes(coupling.lowAvgFocusMin) : '—'}
            </dd>
            <p className={`${METRIC_SM} text-on-surface-muted`}>
              focus · MIT {coupling.lowMitRate != null ? `${Math.round(coupling.lowMitRate * 100)}%` : '—'} · n=
              {coupling.lowConsistencyDays}
            </p>
          </div>
        </dl>
      )}
    </section>
  );
}

function StrainExecutionPanel({ coupling }: { coupling: StrainExecutionCoupling }) {
  return (
    <section aria-labelledby="intel-strain-exec" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-strain-exec"
        title="Strain × Execution"
        summary={coupling.summary}
        state={coupling.state}
        meta={
          <span className={`${METRIC_SM} text-on-surface-muted`}>
            n={coupling.highStrainDays}/{coupling.baselineStrainDays}
          </span>
        }
      />
      {coupling.state === 'locked' ? (
        <p className={`${METRIC_SM} text-on-surface-variant`}>
          Need 5+ high-strain and 5+ baseline-strain days (have n={coupling.highStrainDays}/
          {coupling.baselineStrainDays}).
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-3">
          <div className={`${INNER} flex flex-col gap-1 px-3 py-3`}>
            <dt className={LABEL}>High strain</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {coupling.highStrainAvgFocusMin != null
                ? formatMinutes(coupling.highStrainAvgFocusMin)
                : '—'}
            </dd>
            <p className={`${METRIC_SM} text-on-surface-muted`}>
              focus · next rec{' '}
              <span className={getRecoveryColorClass(coupling.highStrainNextRecovery)}>
                {fmt(coupling.highStrainNextRecovery, 0, '%')}
              </span>{' '}
              · n={coupling.highStrainDays}
            </p>
          </div>
          <div className={`${INNER} flex flex-col gap-1 px-3 py-3`}>
            <dt className={LABEL}>Baseline strain</dt>
            <dd className={`${METRIC_LG} text-on-surface`}>
              {coupling.baselineStrainAvgFocusMin != null
                ? formatMinutes(coupling.baselineStrainAvgFocusMin)
                : '—'}
            </dd>
            <p className={`${METRIC_SM} text-on-surface-muted`}>
              focus · next rec{' '}
              <span className={getRecoveryColorClass(coupling.baselineStrainNextRecovery)}>
                {fmt(coupling.baselineStrainNextRecovery, 0, '%')}
              </span>{' '}
              · n={coupling.baselineStrainDays}
            </p>
          </div>
        </dl>
      )}
    </section>
  );
}

function sparklinePoint(
  index: number,
  count: number,
  value: number,
  min: number,
  span: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const x = count === 1 ? width / 2 : (index / (count - 1)) * width;
  const y = height - ((value - min) / span) * (height - 10) - 5;
  return { x, y };
}

function Est1rmSparkline({
  points,
  activeIndex,
  peakIndex,
  onActiveIndex,
  label,
}: {
  points: Exercise1RMTrajectory['points'];
  activeIndex: number;
  peakIndex: number;
  onActiveIndex: (index: number) => void;
  label: string;
}) {
  const values = points.map((point) => point.est1rm);
  if (values.length === 0) return null;
  const width = 148;
  const height = 36;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((value, index) => {
    const { x, y } = sparklinePoint(index, values.length, value, min, span, width, height);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-9 w-36 text-on-surface"
      role="group"
      aria-label={label}
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
      {points.map((point, index) => {
        const { x, y } = sparklinePoint(index, points.length, point.est1rm, min, span, width, height);
        const active = index === activeIndex;
        const peak = index === peakIndex;
        return (
          <circle
            key={`${point.dayDate}-${index}`}
            cx={x}
            cy={y}
            r={active || peak ? 3.4 : 2.4}
            fill="currentColor"
            tabIndex={0}
            role="button"
            aria-label={`${formatDateShort(point.dayDate)} ${formatWeight(point.topWeightLb)} lb × ${point.topReps}, estimated 1RM ${formatWeight(Math.round(point.est1rm))} lb${
              peak ? ', peak' : ''
            }`}
            aria-pressed={active}
            className={FOCUS}
            onMouseEnter={() => onActiveIndex(index)}
            onFocus={() => onActiveIndex(index)}
            onClick={() => onActiveIndex(index)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onActiveIndex(index);
              }
            }}
          >
            {peak ? (
              <title>
                Peak {formatDateShort(point.dayDate)} · {formatWeight(Math.round(point.est1rm))} lb
              </title>
            ) : null}
          </circle>
        );
      })}
    </svg>
  );
}

function formatEst1rmDelta(delta: number | null): string {
  if (delta == null) return '—';
  const rounded = Math.round(delta);
  if (rounded === 0) return '0 lb';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)} lb`;
}

function TrajectoryRow({ trajectory }: { trajectory: Exercise1RMTrajectory }) {
  const points = trajectory.points;
  const lastIndex = Math.max(0, points.length - 1);
  const [activeIndex, setActiveIndex] = useState(lastIndex);
  const peakIndex = points.reduce(
    (best, point, index) => (point.est1rm > (points[best]?.est1rm ?? Number.NEGATIVE_INFINITY) ? index : best),
    0,
  );
  const point = points[activeIndex] ?? points[lastIndex] ?? null;
  const first = points[0] ?? null;
  const delta = point && first ? point.est1rm - first.est1rm : trajectory.deltaVsFirst;
  const peak = points[peakIndex] ?? null;

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex flex-col gap-0.5">
        <span className="truncate font-body text-[14px] text-on-surface" title={trajectory.exerciseName}>
          {trajectory.exerciseName}
        </span>
        <span className={`${METRIC_SM} text-on-surface-muted`}>
          {point
            ? `${formatDateShort(point.dayDate)} · ${formatWeight(point.topWeightLb)} lb × ${point.topReps} · Est. 1RM ${formatWeight(Math.round(point.est1rm))} lb`
            : `Latest ${formatWeight(Math.round(trajectory.latestEst1rm))} lb`}
          {peak ? ` · Peak ${formatWeight(Math.round(peak.est1rm))} lb` : ''}
          {` · ${formatEst1rmDelta(delta)} vs first`}
        </span>
      </div>
      <Est1rmSparkline
        points={points}
        activeIndex={Math.min(activeIndex, lastIndex)}
        peakIndex={peakIndex}
        onActiveIndex={setActiveIndex}
        label={`${trajectory.exerciseName} estimated 1RM sparkline`}
      />
    </li>
  );
}

function StrengthAnalyticsPanel({
  analytics,
  showBridge = true,
}: {
  analytics: StrengthAnalytics;
  showBridge?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? analytics.trajectories : analytics.trajectories.slice(0, 6);
  const bridge = analytics.strainBridge;

  return (
    <section aria-labelledby="intel-strength" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-strength"
        title="Estimated 1RM Trajectories"
        summary="WHOOP strain paired with lifting volume, plus estimated 1RM from working sets."
        state={showBridge ? bridge.state : undefined}
      />

      {analytics.trajectories.length === 0 ? (
        <p className="font-body text-[13px] leading-5 text-on-surface-muted">
          Log weighted working sets to estimate 1RM trajectories.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-outline-subtle">
          {visible.map((trajectory) => (
            <TrajectoryRow key={trajectory.exerciseSlug} trajectory={trajectory} />
          ))}
        </ul>
      )}

      {analytics.trajectories.length > 6 ? (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className={`inline-flex min-h-11 items-center self-start font-body text-[13px] text-on-surface-variant hover:text-on-surface ${FOCUS}`}
        >
          {expanded ? 'Show top 6' : `Show all ${analytics.trajectories.length}`}
        </button>
      ) : null}

      {showBridge ? (
        <div className={`${INNER} flex flex-col gap-2 px-4 py-3`}>
          <p className="font-body text-[13px] font-medium text-on-surface">WHOOP Strain ↔ Lifting Volume</p>
          <p className={`${METRIC_SM} text-on-surface-variant`}>
            Paired sessions {bridge.pairedSessions} · avg volume{' '}
            {bridge.avgSessionVolumeLb != null
              ? `${Math.round(bridge.avgSessionVolumeLb).toLocaleString()} lb`
              : '—'}{' '}
            · avg strain {fmt(bridge.avgWhoopStrain, 1)} · high vs low volume next-day recovery{' '}
            <span className={getRecoveryColorClass(bridge.highVolNextRecovery)}>
              {fmt(bridge.highVolNextRecovery, 0, '%')}
            </span>
            {' vs '}
            <span className={getRecoveryColorClass(bridge.lowVolNextRecovery)}>
              {fmt(bridge.lowVolNextRecovery, 0, '%')}
            </span>
          </p>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted">{bridge.summary}</p>
        </div>
      ) : null}
    </section>
  );
}

function SubjectMasteryPanel({ rows }: { rows: SubjectMasteryRow[] }) {
  return (
    <section aria-labelledby="intel-mastery" className={INTEL_PANEL}>
      <PanelHeader
        id="intel-mastery"
        title="Subject Mastery Hours"
        summary="Focus time by subject over the last 30 and 90 days."
      />
      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <li key={row.subject} className={`${INNER} flex flex-col gap-3 p-4`}>
            <span className="font-body text-[14px] text-on-surface">{row.subject}</span>
            <dl className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>30D</dt>
                <dd className={`${METRIC_SM} text-on-surface`}>{formatMinutes(row.minutes30d)}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>90D</dt>
                <dd className={`${METRIC_SM} text-on-surface-variant`}>{formatMinutes(row.minutes90d)}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Avg focus</dt>
                <dd className={`${METRIC_SM} text-on-surface-variant`}>{rating(row.avgFocus)}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Last session</dt>
                <dd className={`${METRIC_SM} text-on-surface-muted`}>{formatDateShort(row.lastDate)}</dd>
              </div>
              <div className="col-span-2 flex flex-col gap-0.5">
                <dt className={LABEL}>Horizon</dt>
                <dd>
                  {row.linkedGoalTitle ? (
                    <span className={CHIP}>{row.linkedGoalTitle}</span>
                  ) : (
                    <span className={`${METRIC_SM} text-on-surface-muted`}>—</span>
                  )}
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <div
        className="hidden overflow-x-auto rounded-lg border border-outline-subtle md:block"
        role="region"
        aria-labelledby="intel-mastery-caption"
        tabIndex={0}
      >
        <table className="w-full border-collapse text-left">
          <caption id="intel-mastery-caption" className="sr-only">
            Subject mastery hours, focus rating, linked horizon, and last session
          </caption>
          <thead className="bg-surface">
            <tr className="border-b border-outline-subtle">
              {['Subject', '30D', '90D', 'Avg focus', 'Horizon', 'Last session'].map((col) => (
                <th key={col} scope="col" className={`${TH} whitespace-nowrap`}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.subject} className="border-b border-outline-subtle last:border-b-0">
                <th scope="row" className="px-3 py-3 text-left font-body text-[14px] font-normal text-on-surface">
                  {row.subject}
                </th>
                <td className={`${TD} text-on-surface`}>{formatMinutes(row.minutes30d)}</td>
                <td className={`${TD} text-on-surface-variant`}>{formatMinutes(row.minutes90d)}</td>
                <td className={`${TD} text-on-surface-variant`}>{rating(row.avgFocus)}</td>
                <td className="px-3 py-2.5">
                  {row.linkedGoalTitle ? (
                    <span className={CHIP}>{row.linkedGoalTitle}</span>
                  ) : (
                    <span className={`${METRIC_SM} text-on-surface-muted`}>—</span>
                  )}
                </td>
                <td className={`${TD} text-on-surface-muted`}>{formatDateShort(row.lastDate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
