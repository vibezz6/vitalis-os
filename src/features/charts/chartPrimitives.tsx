'use client';

import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { isSubstantiveWhoopDay, shiftDayDate } from '@/lib/analytics/insights';
import { formatDateShort, formatMinutes, getRecoveryColorClass } from '@/lib/format';
import type { BaselineMetric, OSRange, WhoopDailyMetric } from '@/types/os';

export const RANGES: OSRange[] = [14, 30, 90];
export const EARLY_HISTORY_DAYS = 15;
export const EARLY_RANGE_HINT = 'Unlocks full window as more days sync';

export const CHART_W = 560;
export const PLOT_L = 36;
export const PLOT_R = 552;
export const PLOT_W = PLOT_R - PLOT_L;
export const PLOT_T = 18;
export const PLOT_B = 164;

export const PANEL =
  'min-w-0 rounded-2xl border border-outline-subtle bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]';
export const CARD = `${PANEL} flex h-full flex-col justify-between gap-4 p-5 sm:p-6`;
export const CARD_TITLE = 'font-headline text-[20px] leading-[26px] text-on-surface text-balance';
export const METRIC_LG = 'font-mono text-[20px] leading-[26px] tabular-nums';
export const METRIC_SM = 'font-mono text-[12px] leading-4 tabular-nums';
export const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
export const FOOTER =
  'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[12px] leading-4 text-on-surface-variant tabular-nums';
export const INNER = 'rounded-xl border border-outline-subtle bg-surface-container-low';
export const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-1 font-mono text-[11px] leading-4 tabular-nums';
export const BADGE =
  'inline-flex items-center rounded-full border border-outline px-2 py-0.5 font-body text-[11px] leading-4 text-on-surface-variant';
export const TEXT_LINK =
  'inline-flex items-center whitespace-nowrap rounded-lg font-body text-[13px] text-on-surface transition-opacity duration-100 hover:opacity-75';
export const TH = 'px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted';
export const TD = 'px-3 py-2.5 font-mono text-[12px] tabular-nums';
export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
export const VIEW_TOGGLE_WRAP =
  'inline-flex items-center gap-0.5 rounded-full border border-outline-subtle bg-surface p-1';
export const SLEEP_STAGES = {
  deep: { label: 'Deep', text: 'text-sleep-indigo', bg: 'bg-sleep-indigo' },
  rem: { label: 'REM', text: 'text-sleep-indigo/70', bg: 'bg-sleep-indigo/70' },
  light: { label: 'Light', text: 'text-sleep-indigo/45', bg: 'bg-sleep-indigo/45' },
  awake: { label: 'Awake', text: 'text-sleep-indigo/20', bg: 'bg-sleep-indigo/20' },
} as const;

/* ------------------------------------------------------------------ */
/* Numeric helpers                                                     */
/* ------------------------------------------------------------------ */

export function num(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function present(values: Array<number | null>): number[] {
  return values.filter((v): v is number => v != null);
}

export function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function fmt(value: number | null | undefined, digits = 0, unit = ''): string {
  const v = num(value);
  if (v == null) return '—';
  return `${v.toFixed(digits)}${unit}`;
}

export function signed(value: number, digits = 1, unit = ''): string {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return `${(0).toFixed(digits)}${unit}`;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(digits)}${unit}`;
}

export function baselineDelta(metric: BaselineMetric, unit: string): string | null {
  if (metric.state === 'locked' || metric.delta == null) return null;
  const rounded = Number(metric.delta.toFixed(1));
  if (rounded === 0) return 'At 30d baseline';
  return `${signed(rounded, 1, unit)} vs 30d`;
}

export function rating(value: number | null | undefined): string {
  return fmt(value, 1, '/5');
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export function weekdayShort(dayDate: string): string {
  const dt = new Date(`${dayDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dayDate;
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(dt);
}

export function isComposingKey(event: KeyboardEvent<Element>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

export function formatCv(value: number | null | undefined): string {
  const v = num(value);
  if (v == null) return '—';
  return `${v.toFixed(1)}%`;
}

export function formatClockFromMinutes(min: number | null | undefined): string {
  const v = num(min);
  if (v == null) return '—';
  const wrapped = ((Math.round(v) % 1440) + 1440) % 1440;
  const hours = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatBedClock(minutes: number): string {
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

export interface CalendarDay {
  date: string;
  metric: WhoopDailyMetric | null;
}

export interface DaySelection {
  date: string;
  index: number;
  select: (date: string) => void;
}

export interface ChartProps {
  days: CalendarDay[];
  selection: DaySelection;
}

export function buildCalendar(metrics: WhoopDailyMetric[], todayDate: string, range: OSRange): CalendarDay[] {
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

export function series(days: CalendarDay[], pick: (m: WhoopDailyMetric) => number | null): Array<number | null> {
  return days.map((d) => (d.metric ? num(pick(d.metric)) : null));
}

export function latestOf(values: Array<number | null>): number | null {
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const v = values[i];
    if (v != null) return v;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Chart geometry                                                      */
/* ------------------------------------------------------------------ */

export function slotWidth(count: number): number {
  return PLOT_W / Math.max(1, count);
}

export function xAt(index: number, count: number): number {
  const slot = slotWidth(count);
  return PLOT_L + slot * index + slot / 2;
}

export function barWidth(count: number): number {
  return Math.max(1.5, Math.min(18, slotWidth(count) * 0.6));
}

export function dotRadius(count: number): number {
  if (count > 45) return 1.8;
  if (count > 20) return 2.6;
  return 3.4;
}

export function scaleY(value: number, min: number, max: number, top = PLOT_T, bottom = PLOT_B): number {
  const span = max - min || 1;
  const t = Math.min(1, Math.max(0, (value - min) / span));
  return bottom - t * (bottom - top);
}

export function niceDomain(values: number[], minSpan: number, step: number, fallback: [number, number]): [number, number] {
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

export function isIsolated(values: Array<number | null>, i: number): boolean {
  return values[i] != null && values[i - 1] == null && values[i + 1] == null;
}

export function SeriesArea({
  values,
  toY,
  className = 'text-on-surface',
  topOpacity = 0.09,
}: {
  values: Array<number | null>;
  toY: (v: number) => number;
  className?: string;
  topOpacity?: number;
}) {
  const gradId = useId();
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];

  values.forEach((v, i) => {
    if (v == null) {
      if (current.length > 1) segments.push(current);
      current = [];
      return;
    }
    current.push({ x: xAt(i, values.length), y: toY(v) });
  });
  if (current.length > 1) segments.push(current);

  if (segments.length === 0) return null;

  return (
    <g className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={topOpacity} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
        </linearGradient>
      </defs>
      {segments.map((segment) => {
        const first = segment[0]!;
        const last = segment[segment.length - 1]!;
        const d = [
          `M ${first.x.toFixed(1)} ${PLOT_B}`,
          ...segment.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
          `L ${last.x.toFixed(1)} ${PLOT_B}`,
          'Z',
        ].join(' ');
        return <path key={`${first.x}-${last.x}`} d={d} fill={`url(#${gradId})`} />;
      })}
    </g>
  );
}

export function SeriesLine({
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

export function AxisTick({ y, label, className = 'text-on-surface-muted' }: { y: number; label: string; className?: string }) {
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

export function AnchorDot({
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
        <circle cx={x} cy={y} r={r + 3.5} fill="none" stroke="currentColor" strokeWidth={1.25} opacity={0.55} />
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

export function indexFromPointer(
  event: { currentTarget: SVGSVGElement; clientX: number },
  count: number,
): number {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0) return count - 1;
  const x = ((event.clientX - rect.left) / rect.width) * CHART_W;
  const i = Math.floor((x - PLOT_L) / slotWidth(count));
  return Math.min(count - 1, Math.max(0, i));
}

export function parseDayDateParam(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T12:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}

export function SelectedDayReadout({ day }: { day: CalendarDay | undefined }) {
  if (!day) {
    return (
      <div
        aria-live="polite"
        className="rounded-xl border border-outline-subtle/70 bg-surface-container-low/75 px-3 py-2 font-mono text-[11px] tabular-nums text-on-surface-muted"
      >
        Hover or tap a day to inspect
      </div>
    );
  }
  const metric = day.metric;
  const recovery = metric ? num(metric.recovery_score) : null;
  const hrv = metric ? num(metric.hrv_rmssd_milli) : null;
  const sleep = metric ? num(metric.sleep_duration_min) : null;
  const strain = metric ? num(metric.strain) : null;
  return (
    <div
      aria-live="polite"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-outline-subtle/70 bg-surface-container-low/75 px-3 py-2 font-mono text-[11px] tabular-nums text-on-surface-variant"
    >
      <span className="font-medium text-on-surface">{formatDateShort(day.date)}</span>
      {recovery != null ? (
        <span className={getRecoveryColorClass(recovery)}>Recovery {fmt(recovery, 0, '%')}</span>
      ) : null}
      {hrv != null ? <span>HRV {fmt(hrv, 0, ' ms')}</span> : null}
      {sleep != null ? <span className="text-sleep-indigo">Sleep {formatMinutes(sleep)}</span> : null}
      {strain != null ? <span>Strain {fmt(strain, 1)}</span> : null}
      {!metric ? <span className="text-on-surface-muted">No WHOOP data</span> : null}
    </div>
  );
}

export function CalendarChart({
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
    <div className="flex flex-col gap-2.5">
      <svg
        viewBox="0 0 560 190"
        className={`block h-auto w-full cursor-crosshair touch-pan-y select-none rounded-lg ${FOCUS}`}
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
              rx={3}
              fill="currentColor"
              className="text-on-surface/[0.06]"
            />
            <line
              x1={cursorX}
              x2={cursorX}
              y1={PLOT_T - 8}
              y2={PLOT_B}
              stroke="currentColor"
              strokeWidth={1}
              strokeDasharray="2 2"
              className="text-outline"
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
    </div>
  );
}

export function Legend({ children }: { children: ReactNode }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 font-body text-[11px] leading-4 text-on-surface-muted">
      {children}
    </ul>
  );
}

export function LegendItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      {swatch}
      {children}
    </li>
  );
}

export function Swatch({ className }: { className: string }) {
  return <span className={`h-2 w-2 rounded-[2px] ${className}`} aria-hidden="true" />;
}

export function ChartNote({ children }: { children: ReactNode }) {
  return <p className="font-body text-[12px] leading-5 text-on-surface-muted text-pretty">{children}</p>;
}

export function windowLabel(days: CalendarDay[]): string {
  return `${formatDateShort(days[0].date)} to ${formatDateShort(days[days.length - 1].date)}`;
}
