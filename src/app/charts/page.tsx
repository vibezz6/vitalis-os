'use client';

import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Suspense,
  useMemo,
  useState,
} from 'react';
import { AppShell } from '@/components/AppShell';
import { ConsistencyHeatmap } from '@/components/charts/ConsistencyHeatmap';
import { LockInRecoveryCorrelationCard } from '@/features/charts/LockInRecoveryCorrelationCard';
import {
  RecoveryCard,
  SleepCard,
  VitalsStrip,
} from '@/features/charts/OverviewCharts';
import {
  EARLY_HISTORY_DAYS,
  EARLY_RANGE_HINT,
  FOCUS,
  PANEL,
  RANGES,
  VIEW_TOGGLE_WRAP,
  buildCalendar,
  parseDayDateParam,
  plural,
  type DaySelection,
} from '@/features/charts/chartPrimitives';
import {
  useOSActions,
  useOSData,
  useOSMeta,
} from '@/components/OSProvider';
import { isSubstantiveWhoopDay } from '@/lib/analytics/insights';
import { useSimpleMode } from '@/lib/ui/simple-mode';

import type {
  OSPayload,
  OSRange,
  PersonalInsights,
} from '@/types/os';

type ChartsView = 'overview' | 'deep' | 'lab';

const ExperimentsPanel = dynamic(
  () => import('@/components/charts/ExperimentsPanel').then((m) => m.ExperimentsPanel),
  {
    loading: () => (
      <div className="h-48 animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
    ),
  },
);

const WhoopDeepWorkRecharts = dynamic(
  () => import('@/components/charts/WhoopDeepWorkRecharts'),
  {
    ssr: false,
    loading: () => (
      <div className="h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
    ),
  },
);

const DeepLabSection = dynamic(
  () => import('@/features/charts/DeepLabCharts').then((m) => m.DeepLabSection),
  {
    loading: () => (
      <div role="status" className="grid grid-cols-1 gap-6">
        <span className="sr-only">Loading Deep Dive charts…</span>
        <div className={`${PANEL} h-64 animate-pulse`} />
        <div className={`${PANEL} h-64 animate-pulse`} />
      </div>
    ),
  },
);

function ChartsFallback() {
  return (
    <div role="status" className="mt-6">
      <span className="sr-only">Loading charts</span>
      <div className="grid grid-cols-1 gap-6 items-stretch lg:grid-cols-2" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${PANEL} h-[340px] animate-pulse`} />
        ))}
      </div>
    </div>
  );
}

function viewToggleClass(active: boolean): string {
  return `inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 font-body text-[13px] font-medium transition-colors duration-100 ${FOCUS} ${
    active
      ? 'bg-surface-container-high text-on-surface'
      : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

function parseChartsView(param: string | null): ChartsView {
  if (param === 'deep') return 'deep';
  if (param === 'lab') return 'lab';
  return 'overview';
}

function ChartsRoute() {
  const { data, insights } = useOSData();
  const { loading, error, range, setRange } = useOSMeta();
  const { refresh } = useOSActions();
  const { simpleMode } = useSimpleMode();
  const searchParams = useSearchParams();
  const router = useRouter();

  const rawView = parseChartsView(searchParams.get('view'));
  const view: ChartsView = simpleMode ? 'overview' : rawView;
  const dateParam = parseDayDateParam(searchParams.get('date'));
  const early =
    data != null && data.allHistoryMetrics.filter(isSubstantiveWhoopDay).length < EARLY_HISTORY_DAYS;
  const activeExperimentCount =
    data?.experiments.filter((experiment) => experiment.status === 'active').length ?? 0;

  function setView(next: ChartsView) {
    if (next === view) return;
    const params = new URLSearchParams();
    if (next === 'deep') params.set('view', 'deep');
    if (next === 'lab') params.set('view', 'lab');
    if (dateParam && next !== 'lab') params.set('date', dateParam);
    const query = params.toString();
    router.replace(query ? `/charts?${query}` : '/charts', { scroll: false });
  }

  const subtitle =
    view === 'lab'
      ? 'Test habits and routines against your own baseline'
      : view === 'deep'
        ? `Last ${range} days · HRV, body metrics & Mac patterns`
        : `Last ${range} days${
            insights
              ? ` · ${insights.syncedDaysInRange} synced ${plural(insights.syncedDaysInRange, 'day', 'days')}`
              : ''
          }`;

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-outline-subtle pb-4">
        <div>
          <h1 className="font-headline text-[26px] leading-[32px] text-on-surface text-balance">
            Charts
          </h1>
          <p className="mt-1 font-body text-[13px] text-on-surface-muted" aria-live="polite">
            {subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!simpleMode ? (
            <div role="group" aria-label="Charts view" className={VIEW_TOGGLE_WRAP}>
              <button
                type="button"
                aria-pressed={view === 'overview'}
                onClick={() => setView('overview')}
                className={viewToggleClass(view === 'overview')}
              >
                Overview
              </button>
              <button
                type="button"
                aria-pressed={view === 'deep'}
                onClick={() => setView('deep')}
                className={viewToggleClass(view === 'deep')}
              >
                Deep Dive
              </button>
              <button
                type="button"
                aria-pressed={view === 'lab'}
                onClick={() => setView('lab')}
                className={viewToggleClass(view === 'lab')}
              >
                Experiments
                {activeExperimentCount > 0 ? (
                  <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-on-surface px-1 font-mono text-[10px] leading-4 text-surface tabular-nums">
                    {activeExperimentCount}
                  </span>
                ) : null}
              </button>
            </div>
          ) : null}

          {view !== 'lab' ? (
            <div
              role="group"
              aria-label="Time range"
              className={VIEW_TOGGLE_WRAP}
            >
              {RANGES.map((r) => {
                const active = r === range;
                const dimmed = early && r !== 14;
                return (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={active}
                    title={dimmed ? EARLY_RANGE_HINT : undefined}
                    onClick={() => setRange(r)}
                    className={`min-h-9 rounded-full px-3 font-mono text-[12px] leading-4 tabular-nums transition-colors duration-100 ${FOCUS} ${
                      active
                        ? dimmed
                          ? 'bg-surface-container-highest text-on-surface'
                          : 'bg-primary text-on-primary'
                        : dimmed
                          ? 'text-on-surface-muted opacity-50 hover:opacity-90'
                          : 'text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {r}D
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline bg-surface px-5 py-4 text-[14px] text-on-surface-variant"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refresh()}
            className={`min-h-10 rounded-full border border-outline px-4 text-[13px] text-on-surface transition-colors duration-100 hover:bg-surface-container-low ${FOCUS}`}
          >
            Retry
          </button>
        </div>
      ) : null}

      {data && insights ? (
        view === 'lab' ? (
          <div className="mt-6">
            <ExperimentsPanel />
          </div>
        ) : (
          <ChartsContent
            key={dateParam ?? 'charts-overview'}
            data={data}
            insights={insights}
            range={range}
            view={view}
            initialDate={dateParam}
          />
        )
      ) : loading ? (
        <ChartsFallback />
      ) : null}
    </>
  );
}

export default function ChartsPage() {
  return (
    <AppShell>
      <Suspense fallback={<ChartsFallback />}>
        <ChartsRoute />
      </Suspense>
    </AppShell>
  );
}

function ChartsContent({
  data,
  insights,
  range,
  view,
  initialDate,
}: {
  data: OSPayload;
  insights: PersonalInsights;
  range: OSRange;
  view: 'overview' | 'deep';
  initialDate: string | null;
}) {
  const { allHistoryMetrics, todayDate } = data;
  const days = useMemo(
    () => buildCalendar(allHistoryMetrics, todayDate, range),
    [allHistoryMetrics, todayDate, range],
  );
  const syncedDates = useMemo(() => days.filter((d) => d.metric != null).map((d) => d.date), [days]);
  const navigableDates = useMemo(() => {
    const entryDates = new Set(data.dailyEntries.map((e) => e.day_date));
    const taskDates = new Set(
      data.tasks
        .map((task) => task.completed_day_date)
        .filter((day): day is string => Boolean(day)),
    );
    const habitDates = new Set(data.habitLogs.map((log) => log.day_date));
    const studyDates = new Set(data.studySessions.map((session) => session.day_date));
    const archiveDates = data.dayArchive.map((day) => day.dayDate);
    const windowDates = new Set([
      ...days.map((d) => d.date),
      ...archiveDates,
      ...(initialDate ? [initialDate] : []),
    ]);
    return Array.from(windowDates)
      .filter(
        (date) =>
          days.some((d) => d.date === date && d.metric != null) ||
          (data.hydration.byDay[date] ?? 0) > 0 ||
          entryDates.has(date) ||
          taskDates.has(date) ||
          habitDates.has(date) ||
          studyDates.has(date) ||
          archiveDates.includes(date) ||
          date === initialDate,
      )
      .sort();
  }, [
    days,
    data.dailyEntries,
    data.hydration.byDay,
    data.tasks,
    data.habitLogs,
    data.studySessions,
    data.dayArchive,
    initialDate,
  ]);

  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const defaultDate =
    syncedDates[syncedDates.length - 1] ?? navigableDates[navigableDates.length - 1] ?? todayDate;
  const selectedDate = chosenDate ?? initialDate ?? defaultDate;
  const selectedIndex = days.findIndex((d) => d.date === selectedDate);
  const selection: DaySelection = { date: selectedDate, index: selectedIndex, select: setChosenDate };

  return (
    <div className="mt-6 flex flex-col gap-6">
      <VitalsStrip data={data} />

      {view === 'overview' ? (
        <>
          <div className="grid grid-cols-1 gap-6 items-start lg:grid-cols-2">
            <RecoveryCard days={days} selection={selection} strainLoad={insights.strainLoad} />
            <SleepCard
              days={days}
              selection={selection}
              insights={insights}
              timezone={data.timezone}
              metrics={data.allHistoryMetrics}
              primary={data.currentVitals.primary}
              todayDate={data.todayDate}
            />
          </div>
          <LockInRecoveryCorrelationCard
            todayDate={todayDate}
            range={range}
            studySessions={data.studySessions}
            metrics={data.allHistoryMetrics}
          />
          <ConsistencyHeatmap
            dayArchive={data.dayArchive}
            todayDate={todayDate}
            selectedDate={selectedDate}
            onSelectDate={setChosenDate}
          />
        </>
      ) : (
        <>
          <WhoopDeepWorkRecharts data={data} />
          <DeepLabSection
          data={data}
          insights={insights}
          days={days}
          selection={selection}
          range={range}
          todayDate={todayDate}
          selectedDate={selectedDate}
          navigableDates={navigableDates}
          onSelectDate={setChosenDate}
        />
        </>
      )}
    </div>
  );
}
