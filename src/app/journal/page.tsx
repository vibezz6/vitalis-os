'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { FOCUS_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';
import { JournalHistoryDrawer } from '@/features/journal/JournalHistoryDrawer';
import {
  JournalTimelineFeed,
  type TimelineFilter,
} from '@/features/journal/JournalTimelineFeed';
import { JournalWritePage } from '@/features/journal/JournalWritePage';
import {
  collectDistinctEntryTags,
  isValidDay,
  overlayHydratedMarkdown,
  shiftDay,
} from '@/features/journal/journalSync';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateInTimeZone, formatDateRelative, formatDateShort } from '@/lib/format';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import type { DailyEntry, DaySummary } from '@/types/os';

type JournalMode = 'write' | 'timeline';

function JournalFallback() {
  return (
    <div role="status" className="mx-auto mt-8 h-80 w-full max-w-[680px] animate-pulse rounded-2xl border border-outline-subtle bg-surface">
      <span className="sr-only">Loading journal…</span>
    </div>
  );
}

export default function JournalPage() {
  return (
    <AppShell>
      <Suspense fallback={<JournalFallback />}>
        <JournalRoute />
      </Suspense>
    </AppShell>
  );
}

function JournalRoute() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh, applyEntryUpdate } = useOSActions();
  const { simpleMode } = useSimpleMode();

  const requestedDate = searchParams.get('date');
  const requestedView = searchParams.get('view');
  const requestedTab = searchParams.get('tab');
  const requestedSnapId = searchParams.get('snap');

  const [overrideDate, setOverrideDate] = useState<{ from: string | null; date: string } | null>(null);
  if (overrideDate && overrideDate.from !== requestedDate) setOverrideDate(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadedDays, setLoadedDays] = useState<Record<string, true>>({});
  const [hydratedDays, setHydratedDays] = useState<Record<string, DailyEntry | null>>({});

  const initialTimelineFilter: TimelineFilter =
    requestedTab === 'snaps' || requestedView === 'snaps'
      ? 'snaps'
      : requestedTab === 'saved' || requestedView === 'vault'
        ? 'saved'
        : requestedView === 'review' || requestedTab === 'review'
          ? 'review'
          : requestedView === 'decisions' || requestedTab === 'decisions'
            ? 'decisions'
            : 'all';

  // Always opens cleanly to Write by default — never hijacks Sunday/Monday into Weekly Review.
  const mode: JournalMode =
    requestedView === 'timeline' ||
    requestedView === 'review' ||
    requestedView === 'decisions' ||
    requestedView === 'vault' ||
    requestedView === 'snaps' ||
    requestedTab === 'snaps' ||
    requestedTab === 'saved' ||
    requestedTab === 'review' ||
    requestedTab === 'decisions'
      ? 'timeline'
      : 'write';

  const todayDate = data?.todayDate ?? '';
  const urlDate =
    todayDate && isValidDay(requestedDate) && requestedDate <= todayDate
      ? requestedDate
      : todayDate;
  const selectedDate =
    overrideDate && overrideDate.from === requestedDate && overrideDate.date <= todayDate
      ? overrideDate.date
      : urlDate;

  const archivedDay = useMemo(
    () => data?.dayArchive.find((d) => d.dayDate === selectedDate) ?? null,
    [data?.dayArchive, selectedDate],
  );
  const cachedEntry = useMemo(
    () => data?.dailyEntries.find((e) => e.day_date === selectedDate) ?? null,
    [data?.dailyEntries, selectedDate],
  );
  const oldestEntry = data?.dailyEntries[data.dailyEntries.length - 1]?.day_date;
  const hydratedEntry = hydratedDays[selectedDate];
  const bulkMarkdown = (hydratedEntry?.journal_markdown ?? cachedEntry?.journal_markdown ?? '').trim();
  const olderThan90Days = Boolean(todayDate && selectedDate && selectedDate < shiftDayDate(todayDate, -90));
  const needsMissingEntry = Boolean(
    data &&
      selectedDate &&
      (!cachedEntry || cachedEntry.id.startsWith('pending-')) &&
      data.dailyEntries.length >= 100 &&
      oldestEntry != null &&
      selectedDate < oldestEntry &&
      !loadedDays[selectedDate],
  );
  const needsMarkdownHydration = Boolean(
    data && selectedDate && olderThan90Days && bulkMarkdown === '' && hydratedDays[selectedDate] === undefined,
  );
  const needsRemote = needsMissingEntry || needsMarkdownHydration;

  useEffect(() => {
    if (!needsRemote || !selectedDate) return;
    const controller = new AbortController();
    fetch(
      `/api/journal?date=${encodeURIComponent(selectedDate)}&day_date=${encodeURIComponent(selectedDate)}`,
      { cache: 'no-store', signal: controller.signal },
    )
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json()) as { entry?: DailyEntry | null; entries?: DailyEntry[] };
        if (controller.signal.aborted) return;
        const entry =
          json.entry ?? json.entries?.find((item) => item.day_date === selectedDate) ?? null;
        if (entry) applyEntryUpdate(entry);
        setLoadedDays((prev) => ({ ...prev, [selectedDate]: true }));
        setHydratedDays((prev) => ({ ...prev, [selectedDate]: entry }));
      })
      .catch(() => {
        // Ignore transient network errors
      });
    return () => controller.abort();
  }, [applyEntryUpdate, needsRemote, selectedDate]);

  const tagSuggestions = useMemo(
    () => collectDistinctEntryTags(data?.dailyEntries ?? []),
    [data?.dailyEntries],
  );

  if (!data) {
    if (loading) return <JournalFallback />;
    return (
      <div className="mx-auto mt-10 flex max-w-md flex-col items-center gap-4 rounded-2xl border border-outline-subtle bg-surface p-8 text-center">
        <p role="alert" className="font-body text-[14px] text-on-surface-variant">
          {error ?? 'Journal is temporarily unavailable.'}
        </p>
        <button type="button" onClick={() => void refresh()} className={SECONDARY_PILL_CLASS}>
          Try again
        </button>
      </div>
    );
  }

  function selectDate(next: string) {
    if (!isValidDay(next) || next > todayDate) return;
    setOverrideDate({ from: requestedDate, date: next });
    router.replace(next === todayDate ? '/journal' : `/journal?date=${next}`, { scroll: false });
  }

  function setMode(next: JournalMode) {
    if (next === mode) return;
    if (next === 'timeline') {
      router.replace('/journal?view=timeline', { scroll: false });
    } else {
      router.replace(selectedDate === todayDate ? '/journal' : `/journal?date=${selectedDate}`, {
        scroll: false,
      });
    }
  }

  const fallbackStudy = archivedDay
    ? archivedDay.studySessions
    : data.studySessions.filter((s) => s.day_date === selectedDate);
  const fallbackFocusMinutes = fallbackStudy.reduce((acc, s) => acc + s.duration_min, 0);
  const fallbackTasksCompleted = archivedDay
    ? archivedDay.tasksCompleted
    : data.tasks.filter(
        (task) => task.status === 'done' && task.completed_day_date === selectedDate,
      );
  const fallbackHabitLogs = archivedDay
    ? archivedDay.habitLogs
    : data.habitLogs.filter((log) => log.day_date === selectedDate);
  const fallbackHabitCompletedCount = fallbackHabitLogs.filter((log) => log.completed === true).length;
  const fallbackHabitLoggedCount = fallbackHabitLogs.length;
  const resolvedEntry = overlayHydratedMarkdown(archivedDay?.entry ?? cachedEntry, hydratedEntry);

  const activeDay: DaySummary = archivedDay
    ? { ...archivedDay, entry: resolvedEntry }
    : {
        dayDate: selectedDate,
        whoop: data.allHistoryMetrics.find((m) => m.day_date === selectedDate) ?? null,
        whoopWorkouts: data.whoopWorkouts.filter(
          (w) => formatDateInTimeZone(new Date(w.start_time), data.timezone) === selectedDate,
        ),
        workoutSessions: data.workoutSessions.filter((s) => s.day_date === selectedDate),
        hydrationMl: data.hydration.byDay[selectedDate] ?? 0,
        studySessions: fallbackStudy,
        studyMinutes: fallbackFocusMinutes,
        focusMinutes: fallbackFocusMinutes,
        tasksCompleted: fallbackTasksCompleted,
        tasksCompletedCount: fallbackTasksCompleted.length,
        mitCompletedCount: fallbackTasksCompleted.filter((task) => task.is_priority === true).length,
        habitLogs: fallbackHabitLogs,
        habitCompletedCount: fallbackHabitCompletedCount,
        habitLoggedCount: fallbackHabitLoggedCount,
        habitCompletionRate:
          fallbackHabitLoggedCount > 0
            ? Math.round((fallbackHabitCompletedCount / fallbackHabitLoggedCount) * 100) / 100
            : null,
        entry: resolvedEntry,
      };

  const relDate = formatDateRelative(selectedDate, todayDate);
  const datePillLabel =
    relDate === 'Today' || relDate === 'Yesterday'
      ? `${relDate} · ${formatDateShort(selectedDate)}`
      : formatDateShort(selectedDate);

  return (
    <div className="flex flex-col gap-5 pt-2">
      {/* Compact Single-Row Top Bar */}
      <header className="mx-auto flex w-full max-w-[740px] flex-wrap items-center justify-between gap-3">
        <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">Journal</h1>

        {mode === 'write' ? (
          <nav
            aria-label="Choose day"
            className="flex items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low p-0.5"
          >
            <button
              type="button"
              aria-label="Previous day"
              onClick={() => selectDate(shiftDay(selectedDate, -1))}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <label className="relative inline-flex min-h-8 cursor-pointer items-center px-2.5 font-mono text-[12px] tabular-nums text-on-surface">
              <span>{datePillLabel}</span>
              <input
                type="date"
                aria-label="Pick journal date"
                value={selectedDate}
                max={todayDate}
                onChange={(e) => selectDate(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <button
              type="button"
              aria-label="Next day"
              disabled={selectedDate >= todayDate}
              onClick={() => selectDate(shiftDay(selectedDate, 1))}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-container-high hover:text-on-surface disabled:opacity-30 ${FOCUS_CLASS}`}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
            {selectedDate < todayDate ? (
              <button
                type="button"
                onClick={() => selectDate(todayDate)}
                className={`mr-1 rounded-full px-2.5 py-1 font-body text-[11px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Today
              </button>
            ) : null}
          </nav>
        ) : null}

        <div
          role="group"
          aria-label="Journal view"
          className="inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5"
        >
          <button
            type="button"
            aria-pressed={mode === 'write'}
            onClick={() => setMode('write')}
            className={`min-h-9 rounded-full px-4 font-body text-[12px] font-medium transition-colors ${FOCUS_CLASS} ${
              mode === 'write'
                ? 'bg-surface-container-high text-on-surface'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            Write
          </button>
          <button
            type="button"
            aria-pressed={mode === 'timeline'}
            onClick={() => setMode('timeline')}
            className={`min-h-9 rounded-full px-4 font-body text-[12px] font-medium transition-colors ${FOCUS_CLASS} ${
              mode === 'timeline'
                ? 'bg-surface-container-high text-on-surface'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            {simpleMode ? 'Entries' : 'Timeline'}
          </button>
        </div>
      </header>

      {mode === 'timeline' ? (
        <JournalTimelineFeed
          key={initialTimelineFilter}
          data={data}
          initialFilter={initialTimelineFilter}
          simpleMode={simpleMode}
          onOpenDay={(dayDate) => {
            selectDate(dayDate);
          }}
        />
      ) : (
        <JournalWritePage
          key={selectedDate}
          data={data}
          day={activeDay}
          selectedDate={selectedDate}
          initialSnapId={requestedSnapId}
          simpleMode={simpleMode}
          tagSuggestions={tagSuggestions}
          onOpenHistory={() => setHistoryOpen(true)}
          onSelectTag={() => router.replace('/journal?view=timeline', { scroll: false })}
        />
      )}

      <JournalHistoryDrawer
        open={historyOpen}
        days={data.dayArchive}
        selectedDate={selectedDate}
        todayDate={todayDate}
        onSelectDate={(dayDate) => selectDate(dayDate)}
        onClose={() => setHistoryOpen(false)}
      />
    </div>
  );
}
