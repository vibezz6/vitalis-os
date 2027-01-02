'use client';

import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CARD_CLASS, TITLE_CLASS } from '@/components/ui/tokens';
import { toNum } from '@/lib/math';
import type { OSPayload } from '@/types/os';

interface DayPoint {
  day: string;
  label: string;
  recovery: number | null;
  deepMin: number;
  hrv: number | null;
}

function pearsonR(pairs: Array<[number, number]>): number | null {
  if (pairs.length < 5) return null;
  const n = pairs.length;
  const meanX = pairs.reduce((s, [x]) => s + x, 0) / n;
  const meanY = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (const [x, y] of pairs) {
    num += (x - meanX) * (y - meanY);
    dx += (x - meanX) ** 2;
    dy += (y - meanY) ** 2;
  }
  if (dx === 0 || dy === 0) return null;
  return Math.round((num / Math.sqrt(dx * dy)) * 100) / 100;
}

export default function WhoopDeepWorkRecharts({ data }: { data: OSPayload }) {
  const { series, scatter, correlation } = useMemo(() => {
    const deepByDay = new Map<string, number>();
    for (const day of data.desktopActivity?.days ?? []) {
      deepByDay.set(day.dayDate, Math.round(day.deepWorkMin));
    }
    for (const session of data.studySessions) {
      const prev = deepByDay.get(session.day_date) ?? 0;
      deepByDay.set(session.day_date, Math.max(prev, prev + session.duration_min));
    }

    const metrics = [...data.allHistoryMetrics]
      .sort((a, b) => a.day_date.localeCompare(b.day_date))
      .slice(-30);

    const points: DayPoint[] = metrics.map((m) => ({
      day: m.day_date,
      label: m.day_date.slice(5),
      recovery: toNum(m.recovery_score),
      hrv: toNum(m.hrv_rmssd_milli),
      deepMin: deepByDay.get(m.day_date) ?? 0,
    }));

    const scatterPts = points
      .filter((p): p is DayPoint & { recovery: number } => p.recovery != null && p.deepMin > 0)
      .map((p) => ({ recovery: p.recovery, deepMin: p.deepMin, label: p.label }));

    const r = pearsonR(scatterPts.map((p) => [p.recovery, p.deepMin]));
    return { series: points, scatter: scatterPts, correlation: r };
  }, [data.allHistoryMetrics, data.desktopActivity?.days, data.studySessions]);

  if (series.length < 3) return null;

  return (
    <section className={`${CARD_CLASS} flex flex-col gap-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={TITLE_CLASS}>WHOOP Recovery × Deep Work (30D Synced)</h2>
        <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
          {correlation != null ? `Pearson r = ${correlation > 0 ? '+' : ''}${correlation}` : `${scatter.length} paired days`}
        </span>
      </div>

      {/* Vertically stacked panels linked via syncId="whoop-day" */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="flex flex-col gap-3 lg:col-span-8">
          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} syncId="whoop-day" margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid stroke="#2A292D" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#919095', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fill: '#919095', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ background: '#141313', border: '1px solid #2A292D', borderRadius: 10, fontSize: 12 }}
                />
                <Area
                  type="monotone"
                  dataKey="recovery"
                  name="Recovery %"
                  stroke="#1FD66C"
                  fill="#1FD66C"
                  fillOpacity={0.14}
                  strokeWidth={1.75}
                  connectNulls
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series} syncId="whoop-day" margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid stroke="#2A292D" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#919095', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#919095', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ background: '#141313', border: '1px solid #2A292D', borderRadius: 10, fontSize: 12 }}
                />
                <Bar dataKey="deepMin" name="Deep Work (m)" fill="#E5E2E1" fillOpacity={0.75} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-outline-subtle bg-surface-container-low p-3 lg:col-span-4">
          <p className="font-mono text-[11px] text-on-surface-muted">Recovery % vs Deep Work (m)</p>
          <div className="h-56 w-full">
            {scatter.length >= 3 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 10, right: 10, left: -20, bottom: 4 }}>
                  <CartesianGrid stroke="#2A292D" strokeDasharray="3 3" />
                  <XAxis type="number" dataKey="recovery" name="Recovery" domain={[0, 100]} unit="%" tick={{ fill: '#919095', fontSize: 10 }} />
                  <YAxis type="number" dataKey="deepMin" name="Deep" unit="m" tick={{ fill: '#919095', fontSize: 10 }} />
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    contentStyle={{ background: '#141313', border: '1px solid #2A292D', borderRadius: 10, fontSize: 12 }}
                  />
                  <Scatter data={scatter} fill="#1FD66C" fillOpacity={0.85} />
                </ScatterChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center font-body text-[12px] text-on-surface-muted">
                Log 3+ paired days to reveal correlation
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
