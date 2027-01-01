'use client';

import { useMemo, useState } from 'react';
import { formatMinutes, formatTime24 } from '@/lib/format';
import type { DesktopActivityBlock, DesktopActivityCategory } from '@/types/os';

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const METRIC_SM = 'font-mono text-[12px] leading-4 tabular-nums';

const CATEGORY_LABEL: Record<DesktopActivityCategory, string> = {
  deep_work: 'Deep work',
  shallow: 'Shallow',
  comms: 'Comms',
  call: 'Calls',
  distraction: 'Distraction',
  idle: 'Idle',
  private: 'Private',
};

const CATEGORY_FILL: Record<DesktopActivityCategory, string> = {
  deep_work: 'bg-on-surface',
  shallow: 'bg-on-surface/70',
  comms: 'bg-on-surface-variant',
  call: 'bg-outline',
  distraction: 'bg-outline-subtle',
  idle: 'bg-surface-container-high',
  private: 'bg-surface-container',
};

const BREAKDOWN_ORDER: DesktopActivityCategory[] = [
  'deep_work',
  'shallow',
  'comms',
  'call',
  'distraction',
  'idle',
  'private',
];

function isCategory(value: string): value is DesktopActivityCategory {
  return Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, value);
}

function categoryLabel(value: string): string {
  return isCategory(value) ? CATEGORY_LABEL[value] : value;
}

function minutesOf(block: DesktopActivityBlock): number {
  const seconds = Number(block.duration_sec);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds / 60;
}

function minutesFromMidnight(iso: string, timezone: string): number {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 0;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const hourRaw = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
    const hour = hourRaw === 24 ? 0 : hourRaw;
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return 0;
    return hour * 60 + minute;
  } catch {
    return dt.getUTCHours() * 60 + dt.getUTCMinutes();
  }
}

export function MacWorkdayTimeline({
  selectedDate,
  timezone,
  blocks,
  desktopConnected = false,
}: {
  selectedDate: string;
  timezone: string;
  blocks: DesktopActivityBlock[];
  desktopConnected?: boolean;
}) {
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  const dayBlocks = useMemo(() => {
    return (blocks ?? [])
      .filter((block) => block?.day_date === selectedDate)
      .slice()
      .sort((a, b) => (a.started_at < b.started_at ? -1 : a.started_at > b.started_at ? 1 : 0));
  }, [blocks, selectedDate]);

  const summary = useMemo(() => {
    const minutesByCategory = new Map<DesktopActivityCategory, number>();
    const minutesByApp = new Map<string, number>();
    let deepWorkMin = 0;
    let switches = 0;

    for (const block of dayBlocks) {
      const minutes = minutesOf(block);
      const category = isCategory(block.category) ? block.category : null;
      if (category) {
        minutesByCategory.set(category, (minutesByCategory.get(category) ?? 0) + minutes);
        if (category === 'deep_work') deepWorkMin += minutes;
      }
      const switchesValue = Number(block.context_switches);
      if (Number.isFinite(switchesValue) && switchesValue > 0) switches += switchesValue;
      const appName = block.app_name?.trim();
      if (appName && category !== 'idle' && category !== 'private') {
        minutesByApp.set(appName, (minutesByApp.get(appName) ?? 0) + minutes);
      }
    }

    const topApps = Array.from(minutesByApp.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([appName, minutes]) => ({ appName, minutes }));

    return { deepWorkMin, switches, topApps, minutesByCategory };
  }, [dayBlocks]);

  if (dayBlocks.length === 0) {
    if (!desktopConnected) return null;
    return (
      <p
        aria-label="No Mac activity logged this day"
        className="flex min-h-11 items-center border-t border-outline-subtle pt-6 font-body text-[13px] text-on-surface-muted"
      >
        No Mac activity logged this day
      </p>
    );
  }

  const topAppsLabel =
    summary.topApps.length > 0
      ? summary.topApps.map((app) => app.appName).join(', ')
      : 'No named apps';
  const selectedBlock = dayBlocks.find((block) => block.id === selectedBlockId) ?? null;
  const selectedBlockLabel = selectedBlock
    ? `${formatTime24(selectedBlock.started_at, timezone)} · ${categoryLabel(selectedBlock.category)} · ${selectedBlock.app_name?.trim() || 'App'} · ${formatMinutes(Math.max(1, minutesOf(selectedBlock)))}`
    : null;

  return (
    <section className="flex flex-col gap-4 border-t border-outline-subtle pt-6" aria-label="Mac workday">
      <p className="font-body text-[13px] text-on-surface-variant">
        <span className="font-mono tabular-nums text-on-surface">
          {formatMinutes(summary.deepWorkMin)}
        </span>{' '}
        deep work ·{' '}
        <span className="font-mono tabular-nums text-on-surface">{summary.switches}</span> switches ·{' '}
        {topAppsLabel}
      </p>

      <div className="flex flex-col gap-1.5">
        <div
          className="relative h-8 w-full overflow-hidden rounded-lg border border-outline-subtle bg-surface-container-lowest"
          role="group"
          aria-label="Mac activity across 24 hours"
        >
          {dayBlocks.map((block) => {
            const startMin = minutesFromMidnight(block.started_at, timezone);
            const durMin = Math.max(1, minutesOf(block));
            const left = (startMin / 1440) * 100;
            const width = (durMin / 1440) * 100;
            const category = isCategory(block.category) ? block.category : null;
            const label = `${formatTime24(block.started_at, timezone)} · ${categoryLabel(block.category)} · ${block.app_name?.trim() || 'App'} · ${formatMinutes(durMin)}`;
            const selected = selectedBlockId === block.id;
            return (
              <button
                key={block.id}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={selected}
                onClick={() => setSelectedBlockId(block.id)}
                onFocus={() => setSelectedBlockId(block.id)}
                className={`absolute top-0 h-full min-w-[2px] ${category ? CATEGORY_FILL[category] : 'bg-outline'} hover:opacity-90 ${FOCUS} focus-visible:outline-offset-[-2px] ${
                  selected ? 'z-10 outline outline-1 outline-on-surface' : ''
                }`}
                style={{ left: `${left}%`, width: `${width}%` }}
              />
            );
          })}
        </div>
        <div className="flex justify-between font-mono text-[10px] tabular-nums text-on-surface-muted">
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <span>18</span>
          <span>24</span>
        </div>
        {selectedBlockLabel ? (
          <p className="font-mono text-[12px] leading-4 tabular-nums text-on-surface">{selectedBlockLabel}</p>
        ) : null}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {BREAKDOWN_ORDER.map((category) => {
          const minutes = summary.minutesByCategory.get(category) ?? 0;
          if (minutes <= 0) return null;
          return (
            <li key={category} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-[2px] ${CATEGORY_FILL[category]}`} aria-hidden="true" />
              <span className={LABEL}>{CATEGORY_LABEL[category]}</span>
              <span className={`${METRIC_SM} text-on-surface`}>{formatMinutes(minutes)}</span>
            </li>
          );
        })}
      </ul>

      <details className="obsidian-disclosure">
        <summary
          className={`flex min-h-11 cursor-pointer items-center font-body text-[13px] text-on-surface-muted ${FOCUS}`}
        >
          View {dayBlocks.length} blocks
        </summary>
        <ol className="flex max-h-64 flex-col gap-1 overflow-y-auto pb-1">
          {dayBlocks.map((block) => {
            const durMin = Math.max(1, minutesOf(block));
            return (
              <li key={block.id} className={`${METRIC_SM} text-on-surface-variant`}>
                {formatTime24(block.started_at, timezone)} · {categoryLabel(block.category)} ·{' '}
                {block.app_name?.trim() || 'App'} · {formatMinutes(durMin)}
              </li>
            );
          })}
        </ol>
      </details>

      {summary.topApps.length > 0 ? (
        <div>
          <p className={LABEL}>Top apps</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {summary.topApps.map((app) => (
              <li key={app.appName} className="inline-flex items-baseline gap-1.5">
                <span className="font-body text-[13px] text-on-surface-variant">{app.appName}</span>
                <span className={`${METRIC_SM} text-on-surface`}>{formatMinutes(app.minutes)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
