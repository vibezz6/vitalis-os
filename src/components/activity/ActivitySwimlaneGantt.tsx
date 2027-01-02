'use client';

import { useMemo, useState } from 'react';
import { CARD_CLASS, TITLE_CLASS } from '@/components/ui/tokens';
import { formatMinutes } from '@/lib/format';
import type { DesktopActivityBlock, DesktopActivityCategory } from '@/types/os';

interface SwimlaneSegment {
  id: string;
  startMin: number;
  endMin: number;
  category: DesktopActivityCategory;
  appName: string;
  domain: string | null;
  durationMin: number;
}

const LANE_COLORS: Record<DesktopActivityCategory, string> = {
  deep_work: 'bg-recovery-green/85',
  shallow: 'bg-on-surface/55',
  comms: 'bg-water-cyan/70',
  call: 'bg-sleep-indigo/80',
  distraction: 'bg-recovery-red/80',
  idle: 'bg-surface-container-high',
  private: 'bg-surface-container-highest',
};

const LANE_LABELS: Record<DesktopActivityCategory, string> = {
  deep_work: 'Deep Work',
  shallow: 'Shallow',
  comms: 'Comms',
  call: 'Call',
  distraction: 'Distraction',
  idle: 'Idle',
  private: 'Private',
};

function minuteOfDayInTz(iso: string, timeZone: string): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return h * 60 + m;
  } catch {
    return null;
  }
}

export function ActivitySwimlaneGantt({
  blocks,
  dayDate,
  timezone,
}: {
  blocks: readonly DesktopActivityBlock[];
  dayDate: string;
  timezone: string;
}) {
  const [hovered, setHovered] = useState<SwimlaneSegment | null>(null);

  const segments = useMemo<SwimlaneSegment[]>(() => {
    const out: SwimlaneSegment[] = [];
    for (const block of blocks) {
      if (block.day_date !== dayDate) continue;
      const startMin = minuteOfDayInTz(block.started_at, timezone);
      if (startMin == null) continue;
      const durationMin = Math.max(1, Math.round(block.duration_sec / 60));
      const endMin = Math.min(1440, startMin + durationMin);
      out.push({
        id: block.id,
        startMin,
        endMin,
        category: block.category as DesktopActivityCategory,
        appName: block.app_name,
        domain: block.domain,
        durationMin,
      });
    }
    return out.sort((a, b) => a.startMin - b.startMin);
  }, [blocks, dayDate, timezone]);

  return (
    <section className={CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>24-Hour Activity Swimlane</h2>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-on-surface-muted">
          {(['deep_work', 'comms', 'call', 'distraction'] as const).map((cat) => (
            <span key={cat} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${LANE_COLORS[cat]}`} aria-hidden="true" />
              {LANE_LABELS[cat]}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-3 flex justify-between font-mono text-[10px] tabular-nums text-on-surface-muted">
        {[0, 4, 8, 12, 16, 20, 24].map((h) => (
          <span key={h}>{String(h).padStart(2, '0')}:00</span>
        ))}
      </div>

      <div
        className="relative mt-1.5 h-8 w-full overflow-hidden rounded-lg border border-outline-subtle bg-surface-container-low"
        role="img"
        aria-label={`24-hour activity swimlane with ${segments.length} segments`}
      >
        {segments.length === 0 ? (
          <div className="flex h-full items-center justify-center font-mono text-[11px] text-on-surface-muted">
            No desktop activity spans recorded yet for {dayDate}
          </div>
        ) : (
          segments.map((seg) => {
            const leftPct = (seg.startMin / 1440) * 100;
            const widthPct = Math.max(0.35, ((seg.endMin - seg.startMin) / 1440) * 100);
            return (
              <button
                key={seg.id}
                type="button"
                onMouseEnter={() => setHovered(seg)}
                onFocus={() => setHovered(seg)}
                onMouseLeave={() => setHovered((cur) => (cur?.id === seg.id ? null : cur))}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                className={`absolute inset-y-0 ${LANE_COLORS[seg.category]} transition-opacity hover:opacity-100 focus:outline-none`}
                aria-label={`${LANE_LABELS[seg.category]} · ${seg.appName} (${formatMinutes(seg.durationMin)})`}
              />
            );
          })
        )}
      </div>

      <p className="mt-2 min-h-4 font-mono text-[11px] text-on-surface-muted tabular-nums">
        {hovered
          ? `${String(Math.floor(hovered.startMin / 60)).padStart(2, '0')}:${String(hovered.startMin % 60).padStart(2, '0')} · ${LANE_LABELS[hovered.category]} · ${hovered.appName}${hovered.domain ? ` (${hovered.domain})` : ''} · ${formatMinutes(hovered.durationMin)}`
          : `${segments.length} tracked spans across ${dayDate} · hover any segment to inspect`}
      </p>
    </section>
  );
}
