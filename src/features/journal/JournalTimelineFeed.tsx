'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { Search, Star } from 'lucide-react';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import {
  formatDateLong,
  formatDateRelative,
  formatMinutes,
  getRecoveryColorClass,
} from '@/lib/format';
import { toNum } from '@/lib/math';
import type { DaySummary, OSPayload } from '@/types/os';
import { DayHistorySnapsPanel } from '@/features/snaps/DayHistorySnapsPanel';
import { SavedLinksPanel } from './SavedLinksPanel';
import {
  dayPreview,
  hasSubstantiveJournalDay,
  matchesJournalQuery,
} from './journalSync';

const WeeklyReviewPanel = dynamic(
  () => import('@/components/journal/WeeklyReviewPanel').then((mod) => mod.WeeklyReviewPanel),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto h-40 w-full max-w-[680px] animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
    ),
  },
);

const DecisionsPanel = dynamic(
  () => import('@/components/journal/DecisionsPanel').then((mod) => mod.DecisionsPanel),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto h-40 w-full max-w-[680px] animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
    ),
  },
);

export type TimelineFilter = 'all' | 'snaps' | 'pinned' | 'saved' | 'review' | 'decisions';

export function JournalTimelineFeed({
  data,
  initialFilter = 'all',
  simpleMode,
  onOpenDay,
  onChangeFilter,
}: {
  data: OSPayload;
  initialFilter?: TimelineFilter;
  simpleMode: boolean;
  onOpenDay: (dayDate: string) => void;
  onChangeFilter?: (next: TimelineFilter) => void;
}) {
  const [filter, setFilter] = useState<TimelineFilter>(initialFilter);
  const [query, setQuery] = useState('');

  const effectiveFilter: TimelineFilter =
    simpleMode && (filter === 'saved' || filter === 'review' || filter === 'decisions')
      ? 'all'
      : filter;

  const openSavedCount = useMemo(
    () => (data.vaultItems ?? []).filter((item) => item.status !== 'done').length,
    [data.vaultItems],
  );
  const pinnedCount = useMemo(
    () => data.dayArchive.filter((d) => d.entry?.pinned === true).length,
    [data.dayArchive],
  );

  const visibleDays = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.dayArchive.filter((day) => {
      if (effectiveFilter === 'pinned' && day.entry?.pinned !== true) return false;
      if (q && !matchesJournalQuery(day, q, data.todayDate)) return false;
      if (!q && effectiveFilter === 'all' && !hasSubstantiveJournalDay(day)) return false;
      return true;
    });
  }, [data.dayArchive, data.todayDate, effectiveFilter, query]);

  function selectFilter(next: TimelineFilter) {
    setFilter(next);
    onChangeFilter?.(next);
  }

  const pillClass = (active: boolean) =>
    `inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 font-body text-[12px] transition-colors ${FOCUS_CLASS} ${
      active
        ? 'border-outline bg-surface-container-high text-on-surface'
        : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:border-outline hover:text-on-surface'
    }`;

  return (
    <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5">
      <div className="flex flex-col gap-3">
        {effectiveFilter === 'all' || effectiveFilter === 'pinned' ? (
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-on-surface-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search journal entries, thoughts, or subjects…"
              className={`min-h-11 w-full rounded-xl border border-outline-subtle bg-surface-container-low py-2 pr-4 pl-10 font-body text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline ${FOCUS_CLASS}`}
            />
          </div>
        ) : null}

        <div role="group" aria-label="Timeline filter" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={effectiveFilter === 'all'}
            onClick={() => selectFilter('all')}
            className={pillClass(effectiveFilter === 'all')}
          >
            All Entries
          </button>
          <button
            type="button"
            aria-pressed={effectiveFilter === 'snaps'}
            onClick={() => selectFilter('snaps')}
            className={pillClass(effectiveFilter === 'snaps')}
          >
            Snaps
          </button>
          <button
            type="button"
            aria-pressed={effectiveFilter === 'pinned'}
            onClick={() => selectFilter('pinned')}
            className={pillClass(effectiveFilter === 'pinned')}
          >
            Pinned{pinnedCount > 0 ? ` (${pinnedCount})` : ''}
          </button>
          {!simpleMode ? (
            <>
              <button
                type="button"
                aria-pressed={effectiveFilter === 'saved'}
                onClick={() => selectFilter('saved')}
                className={pillClass(effectiveFilter === 'saved')}
              >
                Saved Links{openSavedCount > 0 ? ` (${openSavedCount})` : ''}
              </button>
              <button
                type="button"
                aria-pressed={effectiveFilter === 'review'}
                onClick={() => selectFilter('review')}
                className={pillClass(effectiveFilter === 'review')}
              >
                Weekly Reviews
              </button>
              <button
                type="button"
                aria-pressed={effectiveFilter === 'decisions'}
                onClick={() => selectFilter('decisions')}
                className={pillClass(effectiveFilter === 'decisions')}
              >
                Decisions
              </button>
            </>
          ) : null}
        </div>
      </div>

      {effectiveFilter === 'snaps' ? (
        <DayHistorySnapsPanel
          mode="gallery"
          selectedDate={data.todayDate}
          timezone={data.timezone}
          onOpenDay={onOpenDay}
        />
      ) : effectiveFilter === 'saved' ? (
        <SavedLinksPanel />
      ) : effectiveFilter === 'review' ? (
        <WeeklyReviewPanel />
      ) : effectiveFilter === 'decisions' ? (
        <DecisionsPanel />
      ) : visibleDays.length === 0 ? (
        <div className="rounded-2xl border border-outline-subtle bg-surface/70 px-6 py-10 text-center">
          <p className="font-body text-[14px] text-on-surface-muted">
            {query.trim()
              ? 'No journal entries match your search.'
              : effectiveFilter === 'pinned'
                ? 'Star any entry to pin it here.'
                : 'Your past days will appear here as a clean reading feed.'}
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {visibleDays.map((day) => (
            <TimelineEntryCard
              key={day.dayDate}
              day={day}
              todayDate={data.todayDate}
              onOpen={() => onOpenDay(day.dayDate)}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function TimelineEntryCard({
  day,
  todayDate,
  onOpen,
}: {
  day: DaySummary;
  todayDate: string;
  onOpen: () => void;
}) {
  const rel = formatDateRelative(day.dayDate, todayDate);
  const recovery = toNum(day.whoop?.recovery_score);
  const sleep = toNum(day.whoop?.sleep_duration_min);
  const preview = dayPreview(day.entry);
  const noteCount = day.entry?.quick_notes.length ?? 0;

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`flex w-full flex-col gap-2.5 rounded-2xl border border-outline-subtle bg-surface p-5 text-left transition-colors hover:border-outline hover:bg-surface-container-low/70 ${FOCUS_CLASS}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-headline text-[17px] leading-6 text-on-surface">
              {formatDateLong(day.dayDate)}
            </span>
            {rel === 'Today' || rel === 'Yesterday' ? (
              <span className="font-mono text-[11px] text-on-surface-muted">{rel}</span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-on-surface-muted">
            {recovery != null ? (
              <span className={getRecoveryColorClass(recovery)}>{Math.round(recovery)}%</span>
            ) : null}
            {sleep != null ? <span>{formatMinutes(sleep)}</span> : null}
            {day.focusMinutes > 0 ? <span>{formatMinutes(day.focusMinutes)} Lock-In</span> : null}
            {day.entry?.mood ? (
              <span className="rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-body text-[11px] text-on-surface-variant">
                {day.entry.mood}
              </span>
            ) : null}
            {day.entry?.pinned ? (
              <Star className="h-3.5 w-3.5 fill-current text-on-surface-variant" aria-hidden="true" />
            ) : null}
          </div>
        </div>

        <p
          className={`line-clamp-3 font-body text-[14px] leading-6 text-pretty ${
            preview ? 'text-on-surface-variant' : 'text-on-surface-muted'
          }`}
        >
          {preview || 'No written entry — tap to write'}
        </p>

        {noteCount > 0 || day.entry?.day_rating != null ? (
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-on-surface-muted">
            {noteCount > 0 ? (
              <span>
                {noteCount} quick {noteCount === 1 ? 'thought' : 'thoughts'}
              </span>
            ) : null}
            {day.entry?.day_rating != null ? <span>Day {day.entry.day_rating}/5</span> : null}
          </div>
        ) : null}
      </button>
    </li>
  );
}
