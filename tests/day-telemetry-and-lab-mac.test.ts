import { describe, expect, it } from 'vitest';
import { buildDayTelemetryModel } from '@/components/charts/DayTelemetryDrawer';
import { computeExperimentMacComparison } from '@/components/charts/ExperimentsPanel';
import { shiftDayDate } from '@/lib/analytics/insights';
import type { DaySummary, DesktopDayRollup, Experiment, ExperimentDay } from '@/types/os';
import {
  FIXTURE_TODAY,
  FIXTURE_USER_ID,
  makeDailyEntry,
  makeOsPayload,
  makeWhoopDay,
} from './fixtures/os-payload';

function makeDesktopDay(
  overrides: Partial<DesktopDayRollup> & Pick<DesktopDayRollup, 'dayDate'>,
): DesktopDayRollup {
  return {
    deepWorkMin: 40,
    shallowMin: 20,
    commsMin: 10,
    callMin: 0,
    distractionMin: 5,
    idleMin: 15,
    privateMin: 0,
    activeMin: 75,
    contextSwitches: 12,
    contextSwitchesPerHour: 9.6,
    lateNightScreenMin: 8,
    topApps: [{ appName: 'Cursor', minutes: 40 }],
    blockCount: 4,
    ...overrides,
  };
}

function makeArchiveDay(overrides: Partial<DaySummary> & Pick<DaySummary, 'dayDate'>): DaySummary {
  return {
    whoop: null,
    whoopWorkouts: [],
    workoutSessions: [],
    hydrationMl: 0,
    studySessions: [],
    studyMinutes: 0,
    focusMinutes: 0,
    tasksCompleted: [],
    tasksCompletedCount: 0,
    mitCompletedCount: 0,
    habitLogs: [],
    habitCompletedCount: 0,
    habitLoggedCount: 0,
    habitCompletionRate: null,
    entry: null,
    ...overrides,
  };
}

function makeExperiment(overrides: Partial<Experiment> = {}): Experiment {
  return {
    id: 'exp-1',
    user_id: FIXTURE_USER_ID,
    title: 'Evening caffeine cutoff',
    protocol: 'No caffeine after 14:00',
    hypothesis: null,
    start_date: '2026-12-20',
    duration_days: 14,
    baseline_days: 7,
    washout_days: 7,
    status: 'active',
    conclusion: null,
    created_at: '2026-12-20T12:00:00.000Z',
    updated_at: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

function makeExperimentDay(
  overrides: Partial<ExperimentDay> & Pick<ExperimentDay, 'id' | 'day_date'>,
): ExperimentDay {
  return {
    user_id: FIXTURE_USER_ID,
    experiment_id: 'exp-1',
    adhered: true,
    notes: null,
    created_at: `${overrides.day_date}T12:00:00.000Z`,
    updated_at: `${overrides.day_date}T12:00:00.000Z`,
    ...overrides,
  };
}

describe('buildDayTelemetryModel', () => {
  it('returns calm nulls when the archive day is missing', () => {
    const model = buildDayTelemetryModel(makeOsPayload(), '2026-12-18');
    expect(model.whoop).toEqual({
      recovery: null,
      hrv: null,
      rhr: null,
      sleepMin: null,
      strain: null,
      sleepNeedMin: null,
      sleepDebtMin: null,
      sleepPerformance: null,
      sleepEfficiency: null,
      deepMin: null,
      remMin: null,
      lightMin: null,
      respiratoryRate: null,
      spo2: null,
      skinTemp: null,
      napTotalMin: null,
      stepCount: null,
      avgHr: null,
      maxHr: null,
      maxHrPct: null,
      dayZones: null,
    });
    expect(model.hydrationMl).toBeNull();
    expect(model.workouts).toEqual([]);
    expect(model.habitsCompleted).toBeNull();
    expect(model.habitsLogged).toBeNull();
    expect(model.journalPreview).toBeNull();
    expect(model.mac).toBeNull();
  });

  it('prefers journal markdown over the latest quick note and caps at 140 chars', () => {
    const markdown = `First line\n\nSecond line ${'x'.repeat(160)}`;
    const collapsed = markdown.replace(/\n+/g, ' ').replace(/[ \t]+/g, ' ').trim();
    const entry = makeDailyEntry({
      id: 'entry-1',
      day_date: FIXTURE_TODAY,
      journal_markdown: markdown,
      quick_notes: [
        {
          id: 'note-old',
          text: 'Older quick note',
          created_at: `${FIXTURE_TODAY}T08:00:00.000Z`,
        },
        {
          id: 'note-new',
          text: 'Latest quick note should lose to markdown',
          created_at: `${FIXTURE_TODAY}T18:00:00.000Z`,
        },
      ],
    });
    const data = makeOsPayload({
      dayArchive: [makeArchiveDay({ dayDate: FIXTURE_TODAY, entry })],
      dailyEntries: [entry],
    });
    const model = buildDayTelemetryModel(data, FIXTURE_TODAY);
    expect(model.journalPreview).toBe(collapsed.slice(0, 140));
    expect(model.journalPreview).toHaveLength(140);
    expect(model.journalPreview).not.toContain('Latest quick note');
  });

  it('returns mac: null for a missing Mac day and never invents a zero rollup', () => {
    const data = makeOsPayload({
      allHistoryMetrics: [makeWhoopDay({ day_date: FIXTURE_TODAY })],
      desktopActivity: {
        windowDays: 90,
        truncated: false,
        blocks: [],
        days: [makeDesktopDay({ dayDate: '2026-12-28', deepWorkMin: 90, lateNightScreenMin: 22 })],
      },
    });
    const model = buildDayTelemetryModel(data, FIXTURE_TODAY);
    expect(model.mac).toBeNull();
    expect(model.mac).not.toEqual(
      expect.objectContaining({
        deepWorkMin: 0,
        lateNightScreenMin: 0,
        blockCount: 0,
      }),
    );
  });
});

describe('computeExperimentMacComparison', () => {
  const experiment = makeExperiment();
  const todayDate = FIXTURE_TODAY;

  it('returns exact numeric deltas when both phases have 3+ Mac days', () => {
    const desktopDays = [
      makeDesktopDay({ dayDate: '2026-12-13', deepWorkMin: 40, lateNightScreenMin: 10 }),
      makeDesktopDay({ dayDate: '2026-12-14', deepWorkMin: 50, lateNightScreenMin: 20 }),
      makeDesktopDay({ dayDate: '2026-12-15', deepWorkMin: 60, lateNightScreenMin: 30 }),
      makeDesktopDay({ dayDate: '2026-12-20', deepWorkMin: 70, lateNightScreenMin: 6 }),
      makeDesktopDay({ dayDate: '2026-12-21', deepWorkMin: 80, lateNightScreenMin: 8 }),
      makeDesktopDay({ dayDate: '2026-12-22', deepWorkMin: 90, lateNightScreenMin: 10 }),
    ];
    const comparison = computeExperimentMacComparison(experiment, [], desktopDays, todayDate);
    expect(comparison.hasMacTelemetry).toBe(true);
    expect(comparison.baseline.days).toBe(3);
    expect(comparison.intervention.days).toBe(3);
    expect(comparison.baseline.avgDeepWorkMin).toBe(50);
    expect(comparison.intervention.avgDeepWorkMin).toBe(80);
    expect(comparison.deltaDeepWorkMin).toBe(30);
    expect(comparison.baseline.avgLateNightMin).toBe(20);
    expect(comparison.intervention.avgLateNightMin).toBe(8);
    expect(comparison.deltaLateNightMin).toBe(-12);
  });

  it('returns null deltas when Mac days exist in only one phase', () => {
    const desktopDays = [
      makeDesktopDay({ dayDate: '2026-12-13', deepWorkMin: 40, lateNightScreenMin: 10 }),
      makeDesktopDay({ dayDate: '2026-12-14', deepWorkMin: 50, lateNightScreenMin: 20 }),
      makeDesktopDay({ dayDate: '2026-12-15', deepWorkMin: 60, lateNightScreenMin: 30 }),
    ];
    const comparison = computeExperimentMacComparison(experiment, [], desktopDays, todayDate);
    expect(comparison.hasMacTelemetry).toBe(true);
    expect(comparison.baseline.days).toBe(3);
    expect(comparison.intervention.days).toBe(0);
    expect(comparison.deltaDeepWorkMin).toBeNull();
    expect(comparison.deltaLateNightMin).toBeNull();
  });

  it('sets hasMacTelemetry false when no Mac days overlap the experiment window', () => {
    const desktopDays = [
      makeDesktopDay({ dayDate: shiftDayDate(experiment.start_date, -20) }),
      makeDesktopDay({ dayDate: '2026-12-18', blockCount: 0, deepWorkMin: 0, lateNightScreenMin: 0 }),
    ];
    const comparison = computeExperimentMacComparison(
      experiment,
      [makeExperimentDay({ id: 'log-1', day_date: '2026-12-20' })],
      desktopDays,
      todayDate,
    );
    expect(comparison.hasMacTelemetry).toBe(false);
    expect(comparison.baseline.days).toBe(0);
    expect(comparison.intervention.days).toBe(0);
    expect(comparison.deltaDeepWorkMin).toBeNull();
    expect(comparison.deltaLateNightMin).toBeNull();
  });
});
