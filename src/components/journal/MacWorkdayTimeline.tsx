'use client';

import { useMemo } from 'react';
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

  return (
    <details className="group border-t border-outline-subtle pt-6">
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-body text-[13px] text-on-surface-variant marker:content-none [&::-webkit-details-marker]:hidden ${FOCUS}`}
      >
        <span>
          <span className="font-mono tabular-nums text-on-surface">
            {formatMinutes(summary.deepWorkMin)}
          </span>{' '}
          deep work ·{' '}
          <span className="font-mono tabular-nums text-on-surface">{summary.switches}</span> switches ·{' '}
          {topAppsLabel}
        </span>
        <span className="font-body text-[12px] text-on-surface-muted group-open:hidden">Show</span>
        <span className="hidden font-body text-[12px] text-on-surface-muted group-open:inline">Hide</span>
      </summary>

      <div className="mt-3 flex flex-col gap-4">
        <div>
          <p className={LABEL}>Categories</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {BREAKDOWN_ORDER.map((category) => {
              const minutes = summary.minutesByCategory.get(category) ?? 0;
              if (minutes <= 0) return null;
              return (
                <li key={category} className="inline-flex items-baseline gap-1.5">
                  <span className={LABEL}>{CATEGORY_LABEL[category]}</span>
                  <span className={`${METRIC_SM} text-on-surface`}>{formatMinutes(minutes)}</span>
                </li>
              );
            })}
          </ul>
        </div>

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

        <ol className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {dayBlocks.map((block) => (
            <li key={block.id} className={`${METRIC_SM} text-on-surface-variant`}>
              {formatTime24(block.started_at, timezone)} · {categoryLabel(block.category)} ·{' '}
              {block.app_name?.trim() || 'App'}
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
