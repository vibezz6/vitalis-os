'use client';

import { useMemo } from 'react';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatMinutes } from '@/lib/format';
import { CARD_CLASS, HAIRLINE_TABLE_HEAD_CLASS, HAIRLINE_TABLE_ROW_CLASS, INSET_CLASS, TITLE_CLASS } from '@/components/ui/tokens';
import type { OSRange, StudySession, WhoopDailyMetric } from '@/types/os';

interface LockInRecoveryCorrelationCardProps {
  todayDate: string;
  range: OSRange;
  studySessions: StudySession[];
  metrics: WhoopDailyMetric[];
}

interface ZoneBucket {
  key: 'green' | 'amber' | 'red';
  label: string;
  rangeLabel: string;
  barClass: string;
  textClass: string;
  days: number;
  avgMinutes: number;
  avgFocus: number | null;
}

function computeZoneTakeaway(buckets: ZoneBucket[]): string | null {
  const green = buckets.find((b) => b.key === 'green');
  const amber = buckets.find((b) => b.key === 'amber');
  const red = buckets.find((b) => b.key === 'red');

  if (green && red && green.days > 0 && red.days > 0) {
    const diff = green.avgMinutes - red.avgMinutes;
    if (Math.abs(diff) < 10) {
      return 'Your daily focus stays steady across green and red recovery days.';
    }
    return diff > 0
      ? `You average ${formatMinutes(diff)} more focus on green recovery days than red days.`
      : `You average ${formatMinutes(Math.abs(diff))} more focus on red recovery days than green days.`;
  }

  if (green && amber && green.days > 0 && amber.days > 0) {
    const diff = green.avgMinutes - amber.avgMinutes;
    if (Math.abs(diff) < 10) {
      return 'Your daily focus stays steady across green and amber recovery days.';
    }
    return diff > 0
      ? `You average ${formatMinutes(diff)} more focus on green recovery days than amber days.`
      : `You average ${formatMinutes(Math.abs(diff))} more focus on amber recovery days than green days.`;
  }

  return null;
}

export function LockInRecoveryCorrelationCard({
  todayDate,
  range,
  studySessions,
  metrics,
}: LockInRecoveryCorrelationCardProps) {
  const { buckets, pairedDays, maxAvgMin, verifiedSessionsCount, takeaway } = useMemo(() => {
    const startDate = shiftDayDate(todayDate, -(range - 1));
    const recoveryByDay = new Map<string, number>();
    for (const m of metrics) {
      if (m.day_date < startDate || m.day_date > todayDate) continue;
      if (m.recovery_score == null) continue;
      const score = Number(m.recovery_score);
      if (Number.isFinite(score)) recoveryByDay.set(m.day_date, score);
    }

    const studyByDay = new Map<string, { minutes: number; focusSum: number; focusCount: number }>();
    let count = 0;
    for (const s of studySessions) {
      if (s.day_date < startDate || s.day_date > todayDate) continue;
      const mins =
        s.verified_sec != null && s.verified_sec > 0
          ? Math.round(s.verified_sec / 60)
          : Math.max(0, Number(s.duration_min ?? 0));
      if (mins <= 0) continue;
      count += 1;
      const cur = studyByDay.get(s.day_date) ?? { minutes: 0, focusSum: 0, focusCount: 0 };
      cur.minutes += mins;
      if (s.focus_rating != null) {
        const r = Number(s.focus_rating);
        if (Number.isFinite(r)) {
          cur.focusSum += r;
          cur.focusCount += 1;
        }
      }
      studyByDay.set(s.day_date, cur);
    }

    const acc: Record<
      'green' | 'amber' | 'red',
      { days: number; totalMin: number; focusSum: number; focusCount: number }
    > = {
      green: { days: 0, totalMin: 0, focusSum: 0, focusCount: 0 },
      amber: { days: 0, totalMin: 0, focusSum: 0, focusCount: 0 },
      red: { days: 0, totalMin: 0, focusSum: 0, focusCount: 0 },
    };

    let matched = 0;
    for (const [day, study] of studyByDay.entries()) {
      const score = recoveryByDay.get(day);
      if (score == null) continue;
      matched += 1;
      const zone = score >= 67 ? 'green' : score >= 34 ? 'amber' : 'red';
      acc[zone].days += 1;
      acc[zone].totalMin += study.minutes;
      acc[zone].focusSum += study.focusSum;
      acc[zone].focusCount += study.focusCount;
    }

    const list: ZoneBucket[] = [
      {
        key: 'green',
        label: 'Green',
        rangeLabel: '67–100%',
        barClass: 'bg-recovery-green',
        textClass: 'text-recovery-green',
        days: acc.green.days,
        avgMinutes: acc.green.days > 0 ? Math.round(acc.green.totalMin / acc.green.days) : 0,
        avgFocus:
          acc.green.focusCount > 0 ? acc.green.focusSum / acc.green.focusCount : null,
      },
      {
        key: 'amber',
        label: 'Amber',
        rangeLabel: '34–66%',
        barClass: 'bg-recovery-amber',
        textClass: 'text-recovery-amber',
        days: acc.amber.days,
        avgMinutes: acc.amber.days > 0 ? Math.round(acc.amber.totalMin / acc.amber.days) : 0,
        avgFocus:
          acc.amber.focusCount > 0 ? acc.amber.focusSum / acc.amber.focusCount : null,
      },
      {
        key: 'red',
        label: 'Red',
        rangeLabel: '0–33%',
        barClass: 'bg-recovery-red',
        textClass: 'text-recovery-red',
        days: acc.red.days,
        avgMinutes: acc.red.days > 0 ? Math.round(acc.red.totalMin / acc.red.days) : 0,
        avgFocus: acc.red.focusCount > 0 ? acc.red.focusSum / acc.red.focusCount : null,
      },
    ];

    const peak = Math.max(60, ...list.map((b) => b.avgMinutes));
    return {
      buckets: list,
      pairedDays: matched,
      maxAvgMin: peak,
      verifiedSessionsCount: count,
      takeaway: computeZoneTakeaway(list),
    };
  }, [metrics, range, studySessions, todayDate]);

  return (
    <section aria-labelledby="lockin-recovery-title" className={CARD_CLASS}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-outline-subtle pb-3">
        <div>
          <h2 id="lockin-recovery-title" className={`${TITLE_CLASS} text-balance`}>
            Focus by Recovery
          </h2>
          <p className="mt-0.5 font-body text-[13px] text-on-surface-muted text-pretty">
            Average daily focus time across green, amber, and red recovery days ({range}D).
          </p>
        </div>
        <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
          {pairedDays} synced {pairedDays === 1 ? 'day' : 'days'} · {verifiedSessionsCount}{' '}
          {verifiedSessionsCount === 1 ? 'session' : 'sessions'}
        </span>
      </header>

      {pairedDays === 0 ? (
        <p className="font-body text-[13px] leading-5 text-on-surface-muted text-pretty">
          Complete a few Lock-In sessions on WHOOP-synced days to see how your focus shifts with
          recovery.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className={`grid grid-cols-[1fr_auto_auto] gap-3 pb-2 ${HAIRLINE_TABLE_HEAD_CLASS}`}>
            <span>Recovery zone</span>
            <span className="text-right">Avg / day</span>
            <span className="w-12 text-right">Quality</span>
          </div>

          {buckets.map((bucket) => {
            const pct = bucket.days > 0 ? Math.max(6, Math.round((bucket.avgMinutes / maxAvgMin) * 100)) : 0;
            return (
              <div key={bucket.key} className={`flex flex-col gap-2 pb-3 last:border-b-0 ${HAIRLINE_TABLE_ROW_CLASS}`}>
                <div className="grid grid-cols-[1fr_auto_auto] items-baseline gap-3">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${bucket.barClass} ${
                        bucket.days > 0 ? 'opacity-100' : 'opacity-35'
                      }`}
                    />
                    <span className={`font-body text-[13px] font-medium ${bucket.days > 0 ? 'text-on-surface' : 'text-on-surface-muted'}`}>
                      {bucket.label}
                    </span>
                    <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                      {bucket.rangeLabel} · {bucket.days}d
                    </span>
                  </div>
                  <span className={`font-mono text-[13px] tabular-nums ${bucket.days > 0 ? bucket.textClass : 'text-on-surface-muted'}`}>
                    {bucket.days > 0 ? formatMinutes(bucket.avgMinutes) : '—'}
                  </span>
                  <span className="w-12 text-right font-mono text-[12px] text-on-surface-variant tabular-nums">
                    {bucket.avgFocus != null ? `${bucket.avgFocus.toFixed(1)}/5` : '—'}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high">
                  <div
                    className={`h-full rounded-full ${bucket.barClass}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}

          {takeaway ? (
            <p className={`${INSET_CLASS} px-3.5 py-2.5 font-body text-[12px] leading-5 text-on-surface-variant text-pretty`}>
              {takeaway}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
