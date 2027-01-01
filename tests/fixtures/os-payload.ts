import type {
  DailyEntry,
  Habit,
  HabitLog,
  MuscleGroup,
  MuscleRecency,
  OSPayload,
  Profile,
  Task,
  WhoopDailyMetric,
  WhoopWorkout,
} from '@/types/os';

export const FIXTURE_USER_ID = '11111111-1111-4111-8111-111111111111';
export const FIXTURE_TODAY = '2026-12-30';
export const FIXTURE_TZ = 'America/New_York';

const MUSCLE_GROUPS: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];

function emptyMuscleRecency(): Record<MuscleGroup, MuscleRecency> {
  const recency = {} as Record<MuscleGroup, MuscleRecency>;
  for (const group of MUSCLE_GROUPS) {
    recency[group] = {
      group,
      label: group,
      daysSinceTrained: null,
      hoursSinceTrained: null,
      lastTrainedDate: null,
      recentSets7d: 0,
    };
  }
  return recency;
}

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: FIXTURE_USER_ID,
    display_name: 'Alex',
    daily_water_goal_ml: 3500,
    daily_water_goal_bottles: 7,
    water_bottle_ml: 500,
    weight_lb: null,
    height_in: null,
    max_hr: 195,
    rest_target_pct: 60,
    timezone: FIXTURE_TZ,
    manifesto: '',
    audio_chime_enabled: true,
    voice_coach_enabled: false,
    active_focus: null,
    travel_from: null,
    travel_until: null,
    simple_mode: false,
    sleep_default_wake_hhmm: '07:00',
    sleep_keep_open_apps: [],
    lock_in_presets: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-12-30T12:00:00.000Z',
    ...overrides,
  };
}

export function makeWhoopDay(
  overrides: Partial<WhoopDailyMetric> & Pick<WhoopDailyMetric, 'day_date'>,
): WhoopDailyMetric {
  return {
    id: `whoop-day-${overrides.day_date}`,
    user_id: FIXTURE_USER_ID,
    cycle_id: `cycle-${overrides.day_date}`,
    cycle_start: `${overrides.day_date}T04:00:00.000Z`,
    cycle_end: `${overrides.day_date}T22:00:00.000Z`,
    cycle_score_state: 'SCORED',
    recovery_score: 72,
    recovery_score_state: 'SCORED',
    hrv_rmssd_milli: 58,
    resting_heart_rate: 52,
    spo2_percentage: 96,
    skin_temp_celsius: 33.4,
    user_calibrating: false,
    sleep_id: `sleep-${overrides.day_date}`,
    sleep_start: `${overrides.day_date}T03:10:00.000Z`,
    sleep_end: `${overrides.day_date}T11:40:00.000Z`,
    sleep_score_state: 'SCORED',
    sleep_performance: 88,
    sleep_consistency: 81,
    sleep_efficiency: 92,
    sleep_duration_min: 450,
    light_min: 240,
    deep_min: 90,
    rem_min: 120,
    awake_min: 28,
    total_in_bed_min: 478,
    sleep_cycles: 5,
    sleep_disturbances: 8,
    respiratory_rate: 14.2,
    sleep_debt_min: 18,
    sleep_need_baseline_min: 460,
    sleep_need_strain_min: 12,
    sleep_need_nap_min: 0,
    nap_count: 0,
    nap_total_min: 0,
    strain: 11.4,
    kilojoule: 8200,
    avg_hr: 68,
    max_hr: 162,
    step_count: 8400,
    timezone_offset: '-05:00',
    updated_at: `${overrides.day_date}T12:00:00.000Z`,
    ...overrides,
  };
}

export function makeWhoopWorkout(
  overrides: Partial<WhoopWorkout> & Pick<WhoopWorkout, 'id' | 'start_time'>,
): WhoopWorkout {
  return {
    user_id: FIXTURE_USER_ID,
    whoop_workout_id: overrides.id,
    sport_id: 45,
    sport_name: 'Weightlifting',
    end_time: null,
    timezone_offset: '-05:00',
    time_of_day: 'evening',
    duration_min: 48,
    strain: 10.2,
    avg_hr: 128,
    max_hr: 164,
    kilojoule: 1450,
    distance_meter: null,
    percent_recorded: 100,
    zone_durations: {
      zone_zero_milli: 60_000,
      zone_one_milli: 240_000,
      zone_two_milli: 720_000,
      zone_three_milli: 900_000,
      zone_four_milli: 360_000,
      zone_five_milli: 120_000,
    },
    created_at: overrides.start_time,
    ...overrides,
  };
}

export function makeDailyEntry(
  overrides: Partial<DailyEntry> & Pick<DailyEntry, 'id' | 'day_date'>,
): DailyEntry {
  return {
    user_id: FIXTURE_USER_ID,
    journal_markdown: '',
    mood: null,
    pinned: false,
    quick_notes: [],
    revision: 1,
    tags: [],
    day_rating: null,
    energy_level: null,
    focus_level: null,
    ritual_morning_done_at: null,
    ritual_evening_done_at: null,
    evening_wins: null,
    evening_open_loops: null,
    tomorrow_mit_drafts: [],
    deleted_at: null,
    created_at: `${overrides.day_date}T12:00:00.000Z`,
    updated_at: `${overrides.day_date}T12:00:00.000Z`,
    ...overrides,
  };
}

export function makeTask(overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task {
  return {
    user_id: FIXTURE_USER_ID,
    category: null,
    completed_at: null,
    completed_day_date: null,
    created_at: '2026-12-28T12:00:00.000Z',
    due_date: null,
    estimate_min: null,
    goal_id: null,
    is_priority: false,
    notes: null,
    priority_slot: null,
    scheduled_date: FIXTURE_TODAY,
    sort_order: 0,
    status: 'todo',
    tags: [],
    recur_rule: null,
    recur_weekday: null,
    recur_parent_id: null,
    updated_at: '2026-12-30T12:00:00.000Z',
    ...overrides,
  };
}

export function makeHabit(overrides: Partial<Habit> & Pick<Habit, 'id' | 'name'>): Habit {
  return {
    user_id: FIXTURE_USER_ID,
    archived: false,
    cadence: 'daily',
    created_at: '2026-12-01T12:00:00.000Z',
    sort_order: 0,
    target_days_per_week: 7,
    time_of_day: 'morning',
    updated_at: '2026-12-30T12:00:00.000Z',
    ...overrides,
  };
}

export function makeHabitLog(
  overrides: Partial<HabitLog> & Pick<HabitLog, 'id' | 'habit_id' | 'day_date'>,
): HabitLog {
  return {
    user_id: FIXTURE_USER_ID,
    completed: true,
    exempt_reason: null,
    habit_key: overrides.habit_id,
    logged_at: `${overrides.day_date}T12:00:00.000Z`,
    note: null,
    updated_at: `${overrides.day_date}T12:00:00.000Z`,
    ...overrides,
  };
}

export function makeOsPayload(overrides: Partial<OSPayload> = {}): OSPayload {
  const profile = overrides.profile ?? makeProfile();
  return {
    user: { id: FIXTURE_USER_ID, email: 'alex@example.com' },
    todayDate: FIXTURE_TODAY,
    timezone: FIXTURE_TZ,
    profile,
    whoop: {
      connected: true,
      lastSyncedAt: '2026-12-30T12:00:00.000Z',
      lastSyncAttemptAt: '2026-12-30T12:00:00.000Z',
      lastWebhookAt: '2026-12-30T11:55:00.000Z',
      whoopUserId: 'whoop-user-1',
      isStale: false,
      lastSyncError: null,
      lastSyncErrorCode: null,
    },
    currentVitals: {
      primary: null,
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
    muscleRecency: emptyMuscleRecency(),
    hydration: {
      bottleSizeMl: 500,
      goalBottles: 7,
      goalMl: 3500,
      todayMl: 0,
      logs: [],
      byDay: {},
    },
    dailyEntries: [],
    studySessions: [],
    tasks: [],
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
      connected: false,
      lastSeenAt: null,
      activeDeviceCount: 0,
      trackingPaused: false,
      presence: 'unpaired',
      today: null,
    },
    ...overrides,
  };
}
