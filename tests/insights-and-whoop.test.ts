import { describe, expect, it } from 'vitest';
import {
  buildDayArchive,
  compileWeeklyReviewMetrics,
  computeHabitAdherenceWindow,
  computePersonalInsights,
  getWorkoutLocalDayDate,
  getWorkoutTimeOfDay,
  isSubstantiveWhoopDay,
  localDateAndTimeFromOffset,
  resolveCurrentVitals,
  shiftDayDate,
} from '@/lib/analytics/insights';
import {
  FIXTURE_TODAY,
  FIXTURE_TZ,
  makeDailyEntry,
  makeHabit,
  makeHabitLog,
  makeOsPayload,
  makeTask,
  makeWhoopDay,
} from './fixtures/os-payload';
import {
  mappedTodayPending,
  mappedUnscorableDay,
  mappedYesterdayScored,
  mapRecordedWorkout,
  recordedMidnightSleep,
  recordedWorkouts,
} from './fixtures/whoop-v2';

function newestFirst(metrics: ReturnType<typeof makeWhoopDay>[]) {
  return [...metrics].sort((a, b) => b.day_date.localeCompare(a.day_date));
}

function scoredHistory(dayCount: number, latestDate: string) {
  const rows = [];
  for (let i = 0; i < dayCount; i += 1) {
    const dayDate = shiftDayDate(latestDate, -i);
    rows.push(
      makeWhoopDay({
        day_date: dayDate,
        recovery_score: 60 + (i % 8),
        hrv_rmssd_milli: 50 + (i % 6),
        resting_heart_rate: 50 + (i % 4),
        sleep_duration_min: 430 + (i % 20),
        respiratory_rate: 14 + (i % 3) * 0.2,
        strain: 10 + (i % 5) * 0.4,
        cycle_end: `${dayDate}T22:00:00.000Z`,
      }),
    );
  }
  return newestFirst(rows);
}

describe('resolveCurrentVitals with recorded WHOOP days', () => {
  it('keeps yesterday as primary while today is an open pending cycle', () => {
    const vitals = resolveCurrentVitals(
      newestFirst([mappedTodayPending, mappedYesterdayScored]),
      FIXTURE_TODAY,
    );

    expect(mappedTodayPending.cycle_end).toBeNull();
    expect(mappedTodayPending.recovery_score).toBeNull();
    expect(mappedYesterdayScored.recovery_score).toBe(67);
    expect(vitals.primary?.day_date).toBe('2026-12-29');
    expect(vitals.pendingCycle?.day_date).toBe('2026-12-30');
    expect(vitals.isHistorical).toBe(false);
    expect(vitals.isOpenCycle).toBe(false);
  });

  it('marks a same-day open cycle as open and a two-day-old primary as historical', () => {
    const openToday = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      cycle_end: null,
      recovery_score: 71,
    });
    const openVitals = resolveCurrentVitals([openToday], FIXTURE_TODAY);
    expect(openVitals.primary?.id).toBe(openToday.id);
    expect(openVitals.pendingCycle).toBeNull();
    expect(openVitals.isOpenCycle).toBe(true);
    expect(openVitals.isHistorical).toBe(false);

    const historical = resolveCurrentVitals(
      [makeWhoopDay({ day_date: '2026-12-27', recovery_score: 64 })],
      FIXTURE_TODAY,
    );
    expect(historical.primary?.day_date).toBe('2026-12-27');
    expect(historical.isHistorical).toBe(true);
    expect(historical.isOpenCycle).toBe(false);
  });
});

describe('UNSCORABLE WHOOP records', () => {
  it('never lets unscorable mapped rows corrupt baselines or scored-day counts', () => {
    expect(isSubstantiveWhoopDay(mappedUnscorableDay)).toBe(false);
    expect(mappedUnscorableDay.cycle_score_state).toBe('UNSCORABLE');
    expect(mappedUnscorableDay.recovery_score).toBeNull();
    expect(mappedUnscorableDay.sleep_duration_min).toBeNull();
    expect(mappedUnscorableDay.strain).toBeNull();

    const scored = scoredHistory(15, FIXTURE_TODAY);
    const withUnscorable = newestFirst([...scored, mappedUnscorableDay]);
    const clean = computePersonalInsights({
      range: 30,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: scored,
      whoopWorkouts: [],
      dailyEntries: [],
      studySessions: [],
      hydrationLogs: [],
      goalMl: 3500,
    });
    const dirty = computePersonalInsights({
      range: 30,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: withUnscorable,
      whoopWorkouts: [],
      dailyEntries: [],
      studySessions: [],
      hydrationLogs: [],
      goalMl: 3500,
    });

    expect(dirty.calibration.scoredRecoveryDays).toBe(clean.calibration.scoredRecoveryDays);
    expect(dirty.calibration.scoredSleepDays).toBe(clean.calibration.scoredSleepDays);
    expect(dirty.calibration.scoredStrainDays).toBe(clean.calibration.scoredStrainDays);
    expect(dirty.baselines.hrv.sampleDays).toBe(clean.baselines.hrv.sampleDays);
    expect(dirty.baselines.recovery.baseline30d).toBe(clean.baselines.recovery.baseline30d);
    expect(dirty.syncedDaysInRange).toBe(clean.syncedDaysInRange);
  });
});

describe('timezone offset attribution', () => {
  it('attributes sleep and workouts that cross midnight under negative offsets', () => {
    expect(recordedMidnightSleep.end).toBe('2026-12-30T11:48:00.000Z');
    expect(localDateAndTimeFromOffset(recordedMidnightSleep.start, '-05:00')).toEqual({
      dayDate: '2026-12-29',
      hour: 22,
      timeOfDay: 'night',
    });
    expect(localDateAndTimeFromOffset(recordedMidnightSleep.end ?? '', '-05:00')).toEqual({
      dayDate: '2026-12-30',
      hour: 6,
      timeOfDay: 'morning',
    });

    const [estWorkout, edtWorkout, utcWorkout] = recordedWorkouts.map(mapRecordedWorkout);
    expect(estWorkout).toBeDefined();
    expect(edtWorkout).toBeDefined();
    expect(utcWorkout).toBeDefined();
    if (!estWorkout || !edtWorkout || !utcWorkout) return;

    expect(localDateAndTimeFromOffset(estWorkout.start_time, '-05:00')).toEqual({
      dayDate: '2026-12-29',
      hour: 21,
      timeOfDay: 'night',
    });
    expect(getWorkoutLocalDayDate(estWorkout)).toBe('2026-12-29');
    expect(getWorkoutTimeOfDay(estWorkout)).toBe('night');

    expect(localDateAndTimeFromOffset(edtWorkout.start_time, '-04:00')).toEqual({
      dayDate: '2026-12-29',
      hour: 23,
      timeOfDay: 'night',
    });
    expect(getWorkoutLocalDayDate(edtWorkout)).toBe('2026-12-29');

    expect(localDateAndTimeFromOffset(utcWorkout.start_time, '+00:00')).toEqual({
      dayDate: '2026-12-30',
      hour: 0,
      timeOfDay: 'night',
    });
    expect(getWorkoutLocalDayDate(utcWorkout)).toBe('2026-12-30');
  });
});

describe('30-day rolling personal baselines', () => {
  it('gates locked, provisional, and ready states from prior scored days', () => {
    const locked = computePersonalInsights({
      range: 30,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: scoredHistory(7, FIXTURE_TODAY),
      whoopWorkouts: [],
      dailyEntries: [],
      studySessions: [],
      hydrationLogs: [],
      goalMl: 3500,
    });
    expect(locked.baselines.hrv.sampleDays).toBe(6);
    expect(locked.baselines.hrv.state).toBe('locked');
    expect(locked.baselines.hrv.baseline30d).toBeNull();

    const provisional = computePersonalInsights({
      range: 30,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: scoredHistory(8, FIXTURE_TODAY),
      whoopWorkouts: [],
      dailyEntries: [],
      studySessions: [],
      hydrationLogs: [],
      goalMl: 3500,
    });
    expect(provisional.baselines.hrv.sampleDays).toBe(7);
    expect(provisional.baselines.hrv.state).toBe('provisional');
    expect(provisional.baselines.hrv.baseline30d).not.toBeNull();

    const stillProvisional = computePersonalInsights({
      range: 30,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: scoredHistory(14, FIXTURE_TODAY),
      whoopWorkouts: [],
      dailyEntries: [],
      studySessions: [],
      hydrationLogs: [],
      goalMl: 3500,
    });
    expect(stillProvisional.baselines.hrv.sampleDays).toBe(13);
    expect(stillProvisional.baselines.hrv.state).toBe('provisional');

    const ready = computePersonalInsights({
      range: 30,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: scoredHistory(15, FIXTURE_TODAY),
      whoopWorkouts: [],
      dailyEntries: [],
      studySessions: [],
      hydrationLogs: [],
      goalMl: 3500,
    });
    expect(ready.baselines.hrv.sampleDays).toBe(14);
    expect(ready.baselines.hrv.state).toBe('ready');
    expect(ready.calibration.isBaselineReady).toBe(true);
  });
});

describe('habit adherence, day archive, and weekly review', () => {
  it('computes habit adherence windows with created-day and weekly-target edges', () => {
    const daily = makeHabit({
      id: 'habit-daily',
      name: 'Morning sunlight',
      created_at: '2026-12-29T03:30:00.000Z',
    });
    const weekly = makeHabit({
      id: 'habit-weekly',
      name: 'Long ride',
      cadence: 'weekly',
      target_days_per_week: 3,
      created_at: '2026-12-01T12:00:00.000Z',
    });
    const archived = makeHabit({
      id: 'habit-archived',
      name: 'Old habit',
      archived: true,
    });

    const shortWindow = computeHabitAdherenceWindow({
      habits: [daily, weekly, archived],
      habitLogs: [
        makeHabitLog({ id: 'log-1', habit_id: daily.id, day_date: '2026-12-29' }),
        makeHabitLog({ id: 'log-2', habit_id: daily.id, day_date: '2026-12-30' }),
      ],
      startDate: '2026-12-28',
      endDate: '2026-12-30',
      timezone: FIXTURE_TZ,
    });
    // 2026-12-29T03:30:00.000Z is still 2026-12-28 in America/New_York.
    expect(shortWindow.eligible).toBe(3);
    expect(shortWindow.completed).toBe(2);
    expect(shortWindow.rate).toBe(0.67);

    const utcCreatedWindow = computeHabitAdherenceWindow({
      habits: [daily],
      habitLogs: [
        makeHabitLog({ id: 'log-1', habit_id: daily.id, day_date: '2026-12-29' }),
        makeHabitLog({ id: 'log-2', habit_id: daily.id, day_date: '2026-12-30' }),
      ],
      startDate: '2026-12-28',
      endDate: '2026-12-30',
    });
    expect(utcCreatedWindow.eligible).toBe(2);
    expect(utcCreatedWindow.completed).toBe(2);

    const weekWindow = computeHabitAdherenceWindow({
      habits: [weekly],
      habitLogs: [
        makeHabitLog({ id: 'w1', habit_id: weekly.id, day_date: '2026-12-28' }),
        makeHabitLog({ id: 'w2', habit_id: weekly.id, day_date: '2026-12-29' }),
        makeHabitLog({ id: 'w3', habit_id: weekly.id, day_date: '2026-12-30' }),
        makeHabitLog({ id: 'w4', habit_id: weekly.id, day_date: '2026-12-31' }),
      ],
      startDate: '2026-12-28',
      endDate: '2027-01-03',
      timezone: FIXTURE_TZ,
    });
    expect(weekWindow.eligible).toBe(3);
    expect(weekWindow.completed).toBe(3);
    expect(weekWindow.rate).toBe(1);

    const empty = computeHabitAdherenceWindow({
      habits: [],
      habitLogs: [],
      startDate: '2026-12-28',
      endDate: '2026-12-30',
    });
    expect(empty).toEqual({ completed: 0, eligible: 0, rate: null });
  });

  it('builds a day archive that skips unscorable WHOOP rows and attributes offset workouts', () => {
    const workout = mapRecordedWorkout(recordedWorkouts[0]!);
    const archive = buildDayArchive({
      todayDate: FIXTURE_TODAY,
      historyMetrics: [mappedYesterdayScored, mappedUnscorableDay, mappedTodayPending],
      whoopWorkouts: [workout],
      workoutSessions: [],
      hydrationByDay: { '2026-12-29': 1500 },
      dailyEntries: [
        makeDailyEntry({
          id: 'entry-29',
          day_date: '2026-12-29',
          journal_markdown: 'Closed the scored day.',
        }),
      ],
      studySessions: [],
      tasks: [
        makeTask({
          id: 'task-done',
          title: 'Ship notes',
          status: 'done',
          is_priority: true,
          completed_day_date: '2026-12-29',
        }),
        makeTask({
          id: 'task-open',
          title: 'Still open',
          status: 'todo',
        }),
      ],
      habitLogs: [
        makeHabitLog({ id: 'hlog-1', habit_id: 'habit-daily', day_date: '2026-12-29' }),
        makeHabitLog({
          id: 'hlog-2',
          habit_id: 'habit-weekly',
          day_date: '2026-12-29',
          completed: false,
        }),
      ],
    });

    expect(archive[0]?.dayDate).toBe(FIXTURE_TODAY);
    const yesterday = archive.find((day) => day.dayDate === '2026-12-29');
    const unscorable = archive.find((day) => day.dayDate === '2026-12-20');
    expect(yesterday?.whoop?.recovery_score).toBe(67);
    expect(yesterday?.whoopWorkouts.map((row) => row.id)).toEqual([workout.id]);
    expect(yesterday?.hydrationMl).toBe(1500);
    expect(yesterday?.tasksCompletedCount).toBe(1);
    expect(yesterday?.mitCompletedCount).toBe(1);
    expect(yesterday?.habitCompletedCount).toBe(1);
    expect(yesterday?.habitLoggedCount).toBe(2);
    expect(yesterday?.habitCompletionRate).toBe(0.5);
    expect(unscorable).toBeUndefined();
    expect(archive.find((day) => day.dayDate === FIXTURE_TODAY)?.whoop?.id).toBe(
      mappedTodayPending.id,
    );
  });

  it('compiles weekly review metrics without counting open-cycle strain or duplicate workouts', () => {
    const weekStart = '2026-12-28';
    const closed = makeWhoopDay({
      day_date: '2026-12-28',
      recovery_score: 70,
      sleep_duration_min: 440,
      strain: 12,
      cycle_end: '2026-12-29T03:00:00.000Z',
    });
    const openToday = makeWhoopDay({
      day_date: FIXTURE_TODAY,
      recovery_score: 66,
      sleep_duration_min: 450,
      strain: 8.2,
      cycle_end: null,
    });
    const whoopWorkout = mapRecordedWorkout(recordedWorkouts[2]!);
    const payload = makeOsPayload();

    const metrics = compileWeeklyReviewMetrics({
      weekStart,
      todayDate: FIXTURE_TODAY,
      timezone: FIXTURE_TZ,
      allMetrics: [closed, mappedUnscorableDay, openToday],
      whoopWorkouts: [whoopWorkout],
      workoutSessions: [
        {
          id: 'session-overlap',
          user_id: payload.user.id,
          title: 'Strength',
          day_date: '2026-12-30',
          started_at: '2026-12-30T00:25:00.000Z',
          ended_at: '2026-12-30T01:10:00.000Z',
          duration_min: 45,
          focus: 'upper',
          notes: null,
          muscles_worked: ['chest'],
          recovery_at_start: 66,
          avg_live_hr: null,
          max_live_hr: null,
          total_volume_lb: 4200,
          deleted_at: null,
          created_at: '2026-12-30T00:25:00.000Z',
          sets: [],
        },
      ],
      hydrationByDay: {
        '2026-12-28': 3500,
        '2026-12-29': 2000,
        '2026-12-30': 3500,
      },
      bottleSizeMl: 500,
      goalMl: 3500,
      tasks: [
        makeTask({
          id: 'mit-done',
          title: 'MIT done',
          is_priority: true,
          status: 'done',
          scheduled_date: '2026-12-29',
          completed_day_date: '2026-12-29',
        }),
        makeTask({
          id: 'mit-open',
          title: 'MIT open',
          is_priority: true,
          status: 'todo',
          scheduled_date: '2026-12-30',
        }),
      ],
      habits: [
        makeHabit({
          id: 'habit-daily',
          name: 'Sunlight',
          created_at: '2026-12-01T12:00:00.000Z',
        }),
      ],
      habitLogs: [
        makeHabitLog({ id: 'adh-1', habit_id: 'habit-daily', day_date: '2026-12-28' }),
        makeHabitLog({ id: 'adh-2', habit_id: 'habit-daily', day_date: '2026-12-29' }),
      ],
      studySessions: [
        {
          id: 'study-1',
          user_id: payload.user.id,
          day_date: '2026-12-29',
          duration_min: 50,
          subject: 'Systems',
          topic: 'Queues',
          notes: null,
          kind: 'study',
          mode: 'pomodoro',
          planned_min: 50,
          focus_rating: 4,
          started_at: '2026-12-29T15:00:00.000Z',
          time_of_day: 'afternoon',
          goal_id: null,
          task_id: null,
          is_lock_in: false,
          verified_sec: null,
          trimmed_idle_sec: 0,
          idle_pauses: 0,
          app_breakdown: null,
          preset_key: null,
          created_at: '2026-12-29T15:50:00.000Z',
        },
      ],
      goals: [],
      vaultItems: [],
    });

    expect(metrics.weekStart).toBe(weekStart);
    expect(metrics.weekEnd).toBe('2027-01-03');
    expect(metrics.recoveryDays).toBe(2);
    expect(metrics.sleepDays).toBe(2);
    expect(metrics.strainDays).toBe(1);
    expect(metrics.avgStrain).toBe(12);
    expect(metrics.waterGoalDays).toBe(2);
    expect(metrics.waterLoggedDays).toBe(3);
    expect(metrics.workoutsCount).toBe(1);
    expect(metrics.tasksCompleted).toBe(1);
    expect(metrics.mitCompleted).toBe(1);
    expect(metrics.mitPlanned).toBe(2);
    expect(metrics.protocolEligible).toBe(3);
    expect(metrics.protocolCompleted).toBe(2);
    expect(metrics.focusMinutes).toBe(50);
    expect(metrics.focusSessions).toBe(1);
  });
});
