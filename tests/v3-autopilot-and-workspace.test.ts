import { describe, expect, it } from 'vitest';
import {
  computeActivityIntelligence,
  computeAutopilotBriefing,
  computeCapacityBudget,
} from '@/lib/v3/autopilot';
import { isDesktopAuthBypass } from '@/proxy';
import type { OSPayload, Task } from '@/types/os';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    user_id: 'u1',
    title: 'Solve 20 calculus problems',
    notes: null,
    status: 'todo',
    is_priority: true,
    priority_slot: 1,
    category: 'work',
    goal_id: null,
    scheduled_date: '2027-01-01',
    due_date: null,
    completed_at: null,
    completed_day_date: null,
    estimate_min: 50,
    recur_parent_id: null,
    recur_rule: null,
    recur_weekday: null,
    tags: [],
    sort_order: 0,
    created_at: '2027-01-01T12:00:00.000Z',
    updated_at: '2027-01-01T12:00:00.000Z',
    ...overrides,
  };
}

function makePayload(overrides: Partial<OSPayload> = {}): OSPayload {
  return {
    user: { id: 'u1', email: 'alex@example.com' },
    todayDate: '2027-01-01',
    timezone: 'America/New_York',
    profile: {
      id: 'u1',
      display_name: 'Alex',
      water_bottle_ml: 500,
      daily_water_goal_bottles: 7,
      timezone: 'America/New_York',
      weight_lb: 175,
      height_in: 70,
      max_hr: 195,
      manifesto: '',
      travel_until: null,
      simple_mode: false,
      sleep_default_wake_hhmm: '07:00',
      sleep_keep_open_apps: [],
      lock_in_presets: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2027-01-01T00:00:00.000Z',
    } as unknown as OSPayload['profile'],
    whoop: {
      connected: true,
      lastSyncedAt: '2027-01-01T14:00:00.000Z',
      lastSyncAttemptAt: null,
      lastWebhookAt: null,
      whoopUserId: '1',
      isStale: false,
      lastSyncError: null,
      lastSyncErrorCode: null,
    },
    currentVitals: {
      primary: {
        id: 'm1',
        user_id: 'u1',
        day_date: '2027-01-01',
        recovery_score: 82,
        hrv_rmssd_milli: 74,
        resting_heart_rate: 52,
        sleep_duration_min: 460,
        sleep_efficiency: 92,
        sleep_consistency: 85,
        sleep_performance: 90,
        deep_min: 95,
        rem_min: 110,
        light_min: 255,
        awake_min: 20,
        sleep_need_baseline_min: 450,
        sleep_need_debt_min: 10,
        sleep_need_strain_min: 15,
        sleep_need_nap_min: 0,
        sleep_cycles: 5,
        sleep_disturbances: 2,
        sleep_start: '2027-01-01T04:00:00.000Z',
        sleep_end: '2027-01-01T12:00:00.000Z',
        strain: 8.4,
        respiratory_rate: 14.5,
        spo2_percentage: 98,
        skin_temp_celsius: 33.4,
        kilojoule: 5000,
        avg_heart_rate: 65,
        max_heart_rate: 150,
        user_calibrating: false,
        raw_json: null,
        created_at: '2027-01-01T12:00:00.000Z',
        updated_at: '2027-01-01T12:00:00.000Z',
      } as unknown as NonNullable<OSPayload['currentVitals']['primary']>,
      pendingCycle: null,
      isHistorical: false,
      isOpenCycle: false,
    },
    allHistoryMetrics: [],
    whoopWorkouts: [],
    workoutSessions: [],
    workoutTemplates: [],
    customExercises: [],
    personalRecords: [],
    exerciseGhosts: {},
    muscleRecency: {} as OSPayload['muscleRecency'],
    hydration: {
      bottleSizeMl: 500,
      goalBottles: 7,
      goalMl: 3500,
      todayMl: 1500,
      logs: [],
      byDay: { '2027-01-01': 1500 },
    },
    dailyEntries: [],
    studySessions: [],
    tasks: [makeTask()],
    habits: [],
    habitLogs: [],
    goals: [],
    goalMilestones: [],
    scratchpad: null,
    vaultItems: [],
    weeklyReviews: [],
    experiments: [],
    experimentDays: [],
    commitments: [],
    decisions: [],
    bodyMetrics: [],
    benchmarks: [],
    activeFocus: null,
    dayArchive: [],
    stats: {
      workoutStreakDays: 0,
      weeklyVolumeLb: 0,
      totalSessions: 0,
      totalPrs: 0,
      weeklyStudyMinutes: 0,
      weeklyFocusMinutes: 0,
      weeklyTasksCompleted: 0,
      habitAdherence7d: null,
    },
    desktopActivity: {
      windowDays: 90,
      truncated: false,
      blocks: [],
      days: [],
    },
    desktopStatus: {
      connected: true,
      lastSeenAt: '2027-01-01T15:00:00.000Z',
      activeDeviceCount: 1,
      trackingPaused: false,
      presence: 'active',
      today: null,
    },
    ...overrides,
  };
}

describe('MalexOS v3.0 Autopilot & Activity Intelligence', () => {
  it('prioritizes top open MIT focus during daytime on green recovery', () => {
    const payload = makePayload();
    const briefing = computeAutopilotBriefing(payload, new Date('2027-01-01T15:00:00.000Z'));
    expect(briefing.nextBestAction.kind).toBe('start_mit_focus');
    expect(briefing.nextBestAction.taskId).toBe('t1');
    expect(briefing.nextBestAction.durationMin).toBe(50);
    expect(briefing.executionScore.overall).toBeGreaterThanOrEqual(0);
    expect(briefing.executionScore.overall).toBeLessThanOrEqual(100);
  });

  it('surfaces unlogged Mac deep work harvest ahead of starting a new MIT block', () => {
    const payload = makePayload({
      desktopActivity: {
        windowDays: 90,
        truncated: false,
        blocks: [],
        days: [
          {
            dayDate: '2027-01-01',
            deepWorkMin: 55,
            shallowMin: 10,
            commsMin: 5,
            callMin: 0,
            distractionMin: 5,
            idleMin: 0,
            privateMin: 0,
            activeMin: 75,
            contextSwitches: 12,
            contextSwitchesPerHour: 9.6,
            lateNightScreenMin: 0,
            topApps: [{ appName: 'Cursor', minutes: 55 }],
            blockCount: 15,
          },
        ],
      },
    });
    const briefing = computeAutopilotBriefing(payload, new Date('2027-01-01T16:00:00.000Z'));
    expect(briefing.unloggedDeepWorkMin).toBe(55);
    expect(briefing.nextBestAction.kind).toBe('harvest_deep_work');
    expect(briefing.runnerUps.some((a) => a.kind === 'start_mit_focus')).toBe(true);
  });

  it('triggers circadian sleep sanctuary past late-night wind-down', () => {
    const payload = makePayload();
    const briefing = computeAutopilotBriefing(payload, new Date('2027-01-02T04:30:00.000Z'));
    expect(briefing.isPastWindDown).toBe(true);
    expect(briefing.nextBestAction.kind).toBe('sleep_sanctuary');
  });

  it('computes 2-hour peak focus window and separates deep-work engines from drift leaks', () => {
    const payload = makePayload({
      desktopActivity: {
        windowDays: 90,
        truncated: false,
        days: [
          {
            dayDate: '2027-01-01',
            deepWorkMin: 95,
            shallowMin: 10,
            commsMin: 0,
            callMin: 0,
            distractionMin: 25,
            idleMin: 0,
            privateMin: 0,
            activeMin: 130,
            contextSwitches: 18,
            contextSwitchesPerHour: 8.3,
            lateNightScreenMin: 10,
            topApps: [{ appName: 'Cursor', minutes: 95 }],
            blockCount: 24,
            hourlyBuckets: [
              { hour: 9, deepSec: 3000, activeSec: 3300 },
              { hour: 10, deepSec: 2700, activeSec: 3000 },
              { hour: 21, deepSec: 0, activeSec: 1500 },
            ],
          },
        ],
        blocks: [
          {
            id: 'b1',
            user_id: 'u1',
            device_id: 'd1',
            day_date: '2027-01-01',
            started_at: '2027-01-01T14:00:00.000Z',
            ended_at: '2027-01-01T14:50:00.000Z',
            duration_sec: 3000,
            category: 'deep_work',
            app_name: 'Cursor',
            domain: 'github.com',
            is_late_night: false,
            context_switches: 4,
            created_at: '2027-01-01T14:50:00.000Z',
            updated_at: '2027-01-01T14:50:00.000Z',
          },
          {
            id: 'b2',
            user_id: 'u1',
            device_id: 'd1',
            day_date: '2027-01-01',
            started_at: '2027-01-02T02:00:00.000Z',
            ended_at: '2027-01-02T02:25:00.000Z',
            duration_sec: 1500,
            category: 'distraction',
            app_name: 'Google Chrome',
            domain: 'youtube.com',
            is_late_night: false,
            context_switches: 6,
            created_at: '2027-01-02T02:25:00.000Z',
            updated_at: '2027-01-02T02:25:00.000Z',
          },
        ],
      },
    });

    const intel = computeActivityIntelligence(payload);
    expect(intel.peakFocusHour).toBe(9);
    expect(intel.peakFocusWindowLabel).toBe('9a–11a');
    expect(intel.driftRiskHour).toBe(21);
    expect(intel.topDeepApps[0]?.name).toContain('Cursor');
    expect(intel.topDriftApps[0]?.name).toContain('youtube.com');
  });

  it('classifies daily task capacity budget accurately and allows desktop bearer auth on /api/v3/autopilot', () => {
    const stretched = computeCapacityBudget(
      [
        makeTask({ id: 'a', estimate_min: 90 }),
        makeTask({ id: 'b', estimate_min: 90 }),
        makeTask({ id: 'c', estimate_min: 60 }),
      ],
      150,
    );
    expect(stretched.status).toBe('stretched');

    const balanced = computeCapacityBudget([makeTask({ id: 'a', estimate_min: 90 })], 150);
    expect(balanced.status).toBe('balanced');

    const jwt = 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2ln';
    expect(isDesktopAuthBypass('/api/v3/autopilot', 'GET', jwt)).toBe(true);
    expect(isDesktopAuthBypass('/api/v3/autopilot', 'GET', null)).toBe(false);
  });
});
