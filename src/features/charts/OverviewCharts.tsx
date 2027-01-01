'use client';

import { useMemo } from 'react';
import {
  computeBedtimeGuidance,
  computeSleepNeedDecomposition,
  type SleepNeedDecompositionSummary,
  type SleepNeedParts,
  type SleepNeedWindowMeans,
} from '@/lib/analytics/physiology';
import {
  formatDateRelative,
  formatDateShort,
  formatMinutes,
  formatTimeShort,
  getRecoveryColorClass,
} from '@/lib/format';
import type {
  OSPayload,
  PersonalInsights,
  StrainLoadSummary,
  WhoopDailyMetric,
} from '@/types/os';
import {
  AnchorDot,
  AxisTick,
  BADGE,
  CARD,
  CARD_TITLE,
  CHIP,
  CalendarChart,
  ChartNote,
  FOCUS,
  LABEL,
  Legend,
  LegendItem,
  METRIC_LG,
  METRIC_SM,
  PANEL,
  PLOT_B,
  SLEEP_STAGES,
  SeriesLine,
  Swatch,
  average,
  barWidth,
  dotRadius,
  fmt,
  formatBedClock,
  formatClockFromMinutes,
  isIsolated,
  num,
  plural,
  present,
  scaleY,
  series,
  windowLabel,
  xAt,
  type ChartProps,
  type DaySelection,
} from '@/features/charts/chartPrimitives';

export function VitalsStrip({ data }: { data: OSPayload }) {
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

export function RecoveryCard({ days, selection, strainLoad }: ChartProps & { strainLoad: StrainLoadSummary }) {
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

export function SleepCard({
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
