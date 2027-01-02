'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { CARD_CLASS, FOCUS_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';
import { isValidDay, shiftDay } from '@/features/journal/journalSync';
import { DayHistorySnapsPanel } from '@/features/snaps/DayHistorySnapsPanel';
import { formatDateRelative, formatDateShort } from '@/lib/format';

type SnapsTab = 'day' | 'gallery';

function SnapsRoute() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();

  const requestedDate = searchParams.get('date');
  const requestedView = searchParams.get('view');
  const requestedSnap = searchParams.get('snap');
  const [overrideDate, setOverrideDate] = useState<{ from: string | null; date: string } | null>(null);
  if (overrideDate && overrideDate.from !== requestedDate) setOverrideDate(null);

  const tab: SnapsTab = requestedView === 'gallery' ? 'gallery' : 'day';
  const todayDate = data?.todayDate ?? '';
  const urlDate =
    todayDate && isValidDay(requestedDate) && requestedDate <= todayDate
      ? requestedDate
      : todayDate;
  const selectedDate =
    overrideDate && overrideDate.from === requestedDate && overrideDate.date <= todayDate
      ? overrideDate.date
      : urlDate;

  const dayContext = useMemo(() => {
    if (!data || !selectedDate) {
      return { studySessions: [], tasksCompleted: [], quickNotes: [] };
    }
    const archived = data.dayArchive.find((d) => d.dayDate === selectedDate);
    const entry =
      archived?.entry ?? data.dailyEntries.find((e) => e.day_date === selectedDate) ?? null;
    return {
      studySessions:
        archived?.studySessions ?? data.studySessions.filter((s) => s.day_date === selectedDate),
      tasksCompleted:
        archived?.tasksCompleted ??
        data.tasks.filter((t) => t.status === 'done' && t.completed_day_date === selectedDate),
      quickNotes: entry?.quick_notes ?? [],
    };
  }, [data, selectedDate]);

  if (!data) {
    if (loading) {
      return (
        <div role="status" className="mt-4 h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface">
          <span className="sr-only">Loading Day Feed…</span>
        </div>
      );
    }
    return (
      <div className={`${CARD_CLASS} mx-auto mt-10 max-w-md items-center text-center`}>
        <p role="alert" className="font-body text-[14px] text-on-surface-variant">
          {error ?? 'Day Feed is temporarily unavailable.'}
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
    router.replace(next === todayDate ? '/snaps' : `/snaps?date=${next}`, { scroll: false });
  }

  function setTab(next: SnapsTab) {
    if (next === tab) return;
    if (next === 'gallery') {
      router.replace('/snaps?view=gallery', { scroll: false });
    } else {
      router.replace(selectedDate === todayDate ? '/snaps' : `/snaps?date=${selectedDate}`, {
        scroll: false,
      });
    }
  }

  const relDate = formatDateRelative(selectedDate, todayDate);
  const dateLabel =
    relDate === 'Today' || relDate === 'Yesterday'
      ? `${relDate} · ${formatDateShort(selectedDate)}`
      : formatDateShort(selectedDate);

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 pt-1">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-subtle pb-4">
        <div>
          <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">
            Day Feed &amp; Snaps
          </h1>
          <p className="mt-1 font-body text-[13px] text-on-surface-muted">
            Visual proof of your day — screenshots, Lock-In blocks, completed tasks, and quick notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === 'day' ? (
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
              <span className="px-2 font-mono text-[12px] tabular-nums text-on-surface">
                {dateLabel}
              </span>
              <button
                type="button"
                aria-label="Next day"
                disabled={selectedDate >= todayDate}
                onClick={() => selectDate(shiftDay(selectedDate, 1))}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-container-high hover:text-on-surface disabled:opacity-30 ${FOCUS_CLASS}`}
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>
          ) : null}

          <div
            role="group"
            aria-label="Day Feed view"
            className="inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5"
          >
            <button
              type="button"
              aria-pressed={tab === 'day'}
              onClick={() => setTab('day')}
              className={`min-h-9 rounded-full px-3.5 font-body text-[12px] font-medium transition-colors ${FOCUS_CLASS} ${
                tab === 'day'
                  ? 'bg-surface-container-high text-on-surface'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              Day Feed
            </button>
            <button
              type="button"
              aria-pressed={tab === 'gallery'}
              onClick={() => setTab('gallery')}
              className={`min-h-9 rounded-full px-3.5 font-body text-[12px] font-medium transition-colors ${FOCUS_CLASS} ${
                tab === 'gallery'
                  ? 'bg-surface-container-high text-on-surface'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              30-Day Gallery
            </button>
          </div>
        </div>
      </header>

      <section className={CARD_CLASS}>
        {tab === 'gallery' ? (
          <DayHistorySnapsPanel
            mode="gallery"
            selectedDate={todayDate}
            timezone={data.timezone}
            onOpenDay={(dayDate) => selectDate(dayDate)}
          />
        ) : (
          <DayHistorySnapsPanel
            mode="day"
            selectedDate={selectedDate}
            timezone={data.timezone}
            initialSnapId={requestedSnap}
            studySessions={dayContext.studySessions}
            tasksCompleted={dayContext.tasksCompleted}
            quickNotes={dayContext.quickNotes}
          />
        )}
      </section>
    </div>
  );
}

export default function SnapsPage() {
  return (
    <AppShell>
      <Suspense
        fallback={
          <div className="mt-4 h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
        }
      >
        <SnapsRoute />
      </Suspense>
    </AppShell>
  );
}
