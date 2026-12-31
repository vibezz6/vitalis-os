import { describe, expect, it } from 'vitest';
import { isoWeekStartMonday, shiftDayDate } from '@/lib/analytics/insights';
import {
  appendWeeklyDigestToNotes,
  compileWeeklyDigest,
  formatWeeklyDigestMarkdown,
  type WeeklyDigestInput,
} from '@/lib/analytics/weekly-digest';
import type {
  DesktopActivityBlock,
  DesktopDayRollup,
  PersonalRecord,
  WorkoutSession,
  WorkoutSet,
} from '@/types/os';
import {
  FIXTURE_TODAY,
  FIXTURE_TZ,
  FIXTURE_USER_ID,
  makeHabit,
  makeHabitLog,
  makeWhoopDay,
  makeWhoopWorkout,
} from './fixtures/os-payload';

const WEEK_START = isoWeekStartMonday(FIXTURE_TODAY);

function emptyInput(overrides: Partial<WeeklyDigestInput> = {}): WeeklyDigestInput {
  return {
    weekStart: WEEK_START,
    todayDate: FIXTURE_TODAY,
    timezone: FIXTURE_TZ,
    allMetrics: [],
    desktopDays: [],
    desktopBlocks: [],
    whoopWorkouts: [],
    workoutSessions: [],
    personalRecords: [],
    habits: [],
    habitLogs: [],
    ...overrides,
  };
}

function makeMacDay(
  dayDate: string,
  overrides: Partial<DesktopDayRollup> = {},
): DesktopDayRollup {
  return {
    dayDate,
    deepWorkMin: 60,
    shallowMin: 20,
    commsMin: 10,
    callMin: 0,
    distractionMin: 5,
    idleMin: 30,
    privateMin: 0,
    activeMin: 95,
    contextSwitches: 12,
    contextSwitchesPerHour: 4,
    lateNightScreenMin: 18,
    topApps: [],
    blockCount: 4,
    ...overrides,
  };
}

function makeBlock(
  overrides: Partial<DesktopActivityBlock> &
    Pick<DesktopActivityBlock, 'id' | 'day_date' | 'started_at'>,
): DesktopActivityBlock {
  const durationSec = overrides.duration_sec ?? 1200;
  const startedMs = Date.parse(overrides.started_at);
  return {
    user_id: FIXTURE_USER_ID,
    device_id: null,
    ended_at: new Date(startedMs + durationSec * 1000).toISOString(),
    duration_sec: durationSec,
    category: 'deep_work',
    app_name: 'Cursor',
    domain: null,
    context_switches: 1,
    is_late_night: false,
    created_at: overrides.started_at,
    updated_at: overrides.started_at,
    ...overrides,
  };
}

function makeSession(
  overrides: Partial<WorkoutSession> & Pick<WorkoutSession, 'id' | 'day_date' | 'started_at'>,
  sets: WorkoutSet[] = [],
): WorkoutSession & { sets: WorkoutSet[] } {
  return {
    user_id: FIXTURE_USER_ID,
    title: 'Strength',
    ended_at: null,
    duration_min: 45,
    focus: 'upper',
    notes: null,
    muscles_worked: ['chest'],
    recovery_at_start: 70,
    avg_live_hr: null,
    max_live_hr: null,
    total_volume_lb: 0,
    deleted_at: null,
    created_at: overrides.started_at,
    ...overrides,
    sets,
  };
}

function makeSet(
  overrides: Partial<WorkoutSet> & Pick<WorkoutSet, 'id' | 'session_id'>,
): WorkoutSet {
  return {
    user_id: FIXTURE_USER_ID,
    completed_at: `${FIXTURE_TODAY}T18:10:00.000Z`,
    equipment: 'dumbbells',
    exercise_name: 'Bench Press',
    exercise_slug: 'bench-press',
    is_pr: false,
    is_warmup: false,
    load_type: 'total',
    muscle_group: 'chest',
    peak_hr: null,
    recovery_hr: null,
    reps: 8,
    rest_seconds: 90,
    rpe: 8,
    set_number: 1,
    unit: 'reps',
    weight_lb: 135,
    ...overrides,
  };
}

function makePr(
  overrides: Partial<PersonalRecord> & Pick<PersonalRecord, 'id' | 'exercise_name' | 'achieved_at'>,
): PersonalRecord {
  return {
    user_id: FIXTURE_USER_ID,
    best_est_1rm: 185,
    best_set_volume: 1080,
    exercise_slug: overrides.exercise_name.toLowerCase().replace(/\s+/g, '-'),
    max_reps: 8,
    max_weight_lb: 155,
    updated_at: overrides.achieved_at,
    ...overrides,
  };
}

describe('compileWeeklyDigest', () => {
  it('averages WHOOP metrics with exact n counts inside the capped ISO week', () => {
    const digest = compileWeeklyDigest(
      emptyInput({
        allMetrics: [
          makeWhoopDay({
            day_date: WEEK_START,
            recovery_score: 70,
            hrv_rmssd_milli: 50,
            sleep_duration_min: 420,
            strain: 10,
          }),
          makeWhoopDay({
            day_date: shiftDayDate(WEEK_START, 1),
            recovery_score: 80,
            hrv_rmssd_milli: 0,
            sleep_duration_min: 480,
            strain: 12,
          }),
          makeWhoopDay({
            day_date: FIXTURE_TODAY,
            recovery_score: 60,
            hrv_rmssd_milli: 54,
            sleep_duration_min: 450,
            strain: 14,
            cycle_end: null,
          }),
          makeWhoopDay({
            day_date: shiftDayDate(FIXTURE_TODAY, 1),
            recovery_score: 99,
            hrv_rmssd_milli: 90,
            sleep_duration_min: 500,
            strain: 18,
          }),
        ],
      }),
    );

    expect(digest.weekStart).toBe(WEEK_START);
    expect(digest.windowEnd).toBe(FIXTURE_TODAY);
    expect(digest.avgRecovery).toBe(70);
    expect(digest.recoveryDays).toBe(3);
    expect(digest.avgHrvMs).toBe(52);
    expect(digest.hrvDays).toBe(2);
    expect(digest.avgSleepMin).toBe(450);
    expect(digest.sleepDays).toBe(3);
    expect(digest.avgStrain).toBe(11);
    expect(digest.strainDays).toBe(2);
  });

  it('divides Mac averages by macDays only and finds a peak hour from blocks', () => {
    const monday = WEEK_START;
    const tuesday = shiftDayDate(WEEK_START, 1);
    const digest = compileWeeklyDigest(
      emptyInput({
        desktopDays: [
          makeMacDay(monday, { deepWorkMin: 60, lateNightScreenMin: 10, blockCount: 3 }),
          makeMacDay(tuesday, { deepWorkMin: 120, lateNightScreenMin: 30, blockCount: 5 }),
          makeMacDay(shiftDayDate(WEEK_START, 2), {
            deepWorkMin: 90,
            lateNightScreenMin: 40,
            blockCount: 0,
          }),
        ],
        desktopBlocks: [
          makeBlock({
            id: 'peak-a',
            day_date: monday,
            started_at: '2026-12-28T15:00:00.000Z',
            duration_sec: 20 * 60,
          }),
          makeBlock({
            id: 'peak-b',
            day_date: tuesday,
            started_at: '2026-12-29T15:10:00.000Z',
            duration_sec: 10 * 60,
          }),
          makeBlock({
            id: 'other-hour',
            day_date: tuesday,
            started_at: '2026-12-29T18:00:00.000Z',
            duration_sec: 16 * 60,
          }),
        ],
      }),
    );

    expect(digest.macDays).toBe(2);
    expect(digest.avgDeepWorkMin).toBe(90);
    expect(digest.avgLateNightMin).toBe(20);
    expect(digest.peakHour).toBe(10);
  });

  it('returns null Mac averages when no telemetry days exist', () => {
    const digest = compileWeeklyDigest(emptyInput());
    expect(digest.macDays).toBe(0);
    expect(digest.avgDeepWorkMin).toBeNull();
    expect(digest.avgLateNightMin).toBeNull();
    expect(digest.peakHour).toBeNull();
  });

  it('sums working-set gym volume, caps PR names at 4, and dedupes workouts within 90 min', () => {
    const sessionStart = `${FIXTURE_TODAY}T18:00:00.000Z`;
    const digest = compileWeeklyDigest(
      emptyInput({
        workoutSessions: [
          makeSession(
            { id: 'gym-1', day_date: FIXTURE_TODAY, started_at: sessionStart },
            [
              makeSet({
                id: 'warmup',
                session_id: 'gym-1',
                is_warmup: true,
                reps: 10,
                weight_lb: 95,
              }),
              makeSet({
                id: 'work-1',
                session_id: 'gym-1',
                reps: 8,
                weight_lb: 135,
                load_type: 'total',
              }),
              makeSet({
                id: 'work-2',
                session_id: 'gym-1',
                reps: 8,
                weight_lb: 40,
                load_type: 'per_hand',
              }),
            ],
          ),
        ],
        whoopWorkouts: [
          makeWhoopWorkout({
            id: 'whoop-overlap',
            start_time: `${FIXTURE_TODAY}T18:20:00.000Z`,
            timezone_offset: '-05:00',
          }),
          makeWhoopWorkout({
            id: 'whoop-solo',
            start_time: `${shiftDayDate(FIXTURE_TODAY, -1)}T12:00:00.000Z`,
            timezone_offset: '-05:00',
          }),
        ],
        personalRecords: [
          makePr({
            id: 'pr-1',
            exercise_name: 'Bench Press',
            achieved_at: `${FIXTURE_TODAY}T19:00:00.000Z`,
          }),
          makePr({
            id: 'pr-2',
            exercise_name: 'Squat',
            achieved_at: `${shiftDayDate(FIXTURE_TODAY, -1)}T19:00:00.000Z`,
          }),
          makePr({
            id: 'pr-3',
            exercise_name: 'Deadlift',
            achieved_at: `${shiftDayDate(WEEK_START, 1)}T19:00:00.000Z`,
          }),
          makePr({
            id: 'pr-4',
            exercise_name: 'Row',
            achieved_at: `${WEEK_START}T19:00:00.000Z`,
          }),
          makePr({
            id: 'pr-5',
            exercise_name: 'Overhead Press',
            achieved_at: `${WEEK_START}T12:00:00.000Z`,
          }),
          makePr({
            id: 'pr-old',
            exercise_name: 'Curl',
            achieved_at: `${shiftDayDate(WEEK_START, -1)}T19:00:00.000Z`,
          }),
        ],
      }),
    );

    expect(digest.gymSessions).toBe(1);
    expect(digest.gymVolumeLb).toBe(8 * 135 + 8 * 80);
    expect(digest.prCount).toBe(5);
    expect(digest.prNames).toEqual(['Bench Press', 'Squat', 'Deadlift', 'Row']);
    expect(digest.workoutsCount).toBe(2);
  });

  it('honors planned_rest and travel windows in habit adherence', () => {
    const habit = makeHabit({ id: 'habit-walk', name: 'Walk' });
    const digest = compileWeeklyDigest(
      emptyInput({
        habits: [habit],
        habitLogs: [
          makeHabitLog({
            id: 'log-mon',
            habit_id: habit.id,
            day_date: WEEK_START,
            completed: true,
          }),
          makeHabitLog({
            id: 'log-tue',
            habit_id: habit.id,
            day_date: shiftDayDate(WEEK_START, 1),
            completed: false,
            exempt_reason: 'planned_rest',
          }),
        ],
        travelFrom: FIXTURE_TODAY,
        travelUntil: FIXTURE_TODAY,
      }),
    );

    // Week window Mon–Wed: Tuesday planned_rest and Wednesday travel drop out.
    expect(digest.habitEligible).toBe(1);
    expect(digest.habitCompleted).toBe(1);
    expect(digest.habitRate).toBe(1);
  });
});

describe('formatWeeklyDigestMarkdown', () => {
  it('writes factual lines and omits empty clauses', () => {
    const digest = compileWeeklyDigest(
      emptyInput({
        allMetrics: [
          makeWhoopDay({
            day_date: FIXTURE_TODAY,
            recovery_score: 72,
            hrv_rmssd_milli: 58.4,
            sleep_duration_min: 450,
            strain: 11.4,
          }),
        ],
        desktopDays: [makeMacDay(FIXTURE_TODAY, { deepWorkMin: 80, lateNightScreenMin: 12 })],
        habits: [makeHabit({ id: 'habit-walk', name: 'Walk' })],
        habitLogs: [
          makeHabitLog({
            id: 'log-today',
            habit_id: 'habit-walk',
            day_date: FIXTURE_TODAY,
            completed: true,
          }),
        ],
      }),
    );
    const markdown = formatWeeklyDigestMarkdown(digest);

    expect(markdown.startsWith(`7-day telemetry · ${WEEK_START} → ${FIXTURE_TODAY}`)).toBe(true);
    expect(markdown).toContain('WHOOP · Recovery 72% (n=1) · HRV 58.4 ms (n=1)');
    expect(markdown).toContain('Mac · Deep work 80.0 min · Late night 12.0 min · n=1');
    expect(markdown).toContain('Habits ·');
    expect(markdown).not.toContain('Gym ·');
  });

  it('omits Mac, WHOOP, Gym, and Habits lines when n is 0 or values are null', () => {
    const markdown = formatWeeklyDigestMarkdown(compileWeeklyDigest(emptyInput()));
    expect(markdown).toBe(`7-day telemetry · ${WEEK_START} → ${FIXTURE_TODAY}`);
    expect(markdown).not.toContain('WHOOP ·');
    expect(markdown).not.toContain('Mac ·');
    expect(markdown).not.toContain('Gym ·');
    expect(markdown).not.toContain('Habits ·');
  });
});

describe('appendWeeklyDigestToNotes', () => {
  const block = '7-day telemetry · 2026-12-28 → 2026-12-30\nWHOOP · Recovery 72% (n=1)';

  it('sets empty notes, appends with a blank line, and stays idempotent', () => {
    expect(appendWeeklyDigestToNotes('', block)).toBe(block);
    expect(appendWeeklyDigestToNotes('Closed the week.', block)).toBe(
      `Closed the week.\n\n${block}`,
    );
    const once = appendWeeklyDigestToNotes('Closed the week.', block);
    expect(appendWeeklyDigestToNotes(once, block)).toBe(once);
  });

  it('clamps inserted notes to 2000 characters', () => {
    const existing = 'x'.repeat(1990);
    const next = appendWeeklyDigestToNotes(existing, block);
    expect(next.length).toBe(2000);
    expect(next.startsWith(existing)).toBe(true);
  });
});
