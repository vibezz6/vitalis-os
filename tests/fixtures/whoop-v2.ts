import { makeWhoopDay, makeWhoopWorkout } from './os-payload';
import type { WhoopDailyMetric, WhoopWorkout } from '@/types/os';

/** Recorded WHOOP Developer API v2 cycle payload shapes used for attribution tests. */
export interface RecordedWhoopCycle {
  id: number;
  start: string;
  end: string | null;
  timezone_offset: string;
  score_state: 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE';
  score?: {
    strain: number;
    kilojoule: number;
    average_heart_rate: number;
    max_heart_rate: number;
  };
}

export interface RecordedWhoopRecovery {
  cycle_id: number;
  sleep_id: string;
  created_at: string;
  updated_at: string;
  score_state: 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE';
  score?: {
    user_calibrating: boolean;
    recovery_score: number;
    resting_heart_rate: number;
    hrv_rmssd_milli: number;
    spo2_percentage: number;
    skin_temp_celsius: number;
  };
}

export interface RecordedWhoopSleep {
  id: string;
  cycle_id: number;
  start: string;
  end: string | null;
  timezone_offset: string;
  nap: boolean;
  score_state: 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE';
  score?: {
    sleep_performance_percentage: number;
    sleep_consistency_percentage: number;
    sleep_efficiency_percentage: number;
    respiratory_rate: number;
    stage_summary: {
      total_in_bed_time_milli: number;
      total_awake_time_milli: number;
      total_light_sleep_time_milli: number;
      total_slow_wave_sleep_time_milli: number;
      total_rem_sleep_time_milli: number;
      sleep_cycle_count: number;
      disturbance_count: number;
    };
    sleep_needed: {
      baseline_milli: number;
      need_from_sleep_debt_milli: number;
      need_from_recent_strain_milli: number;
      need_from_recent_nap_milli: number;
    };
  };
}

export interface RecordedWhoopWorkout {
  id: string;
  start: string;
  end: string;
  timezone_offset: string;
  sport_name: string;
  sport_id: number;
  score_state: 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE';
  score?: {
    strain: number;
    average_heart_rate: number;
    max_heart_rate: number;
    kilojoule: number;
    percent_recorded: number;
    zone_durations: Record<string, number>;
  };
}

export const recordedYesterdayScoredCycle: RecordedWhoopCycle = {
  id: 18422001,
  start: '2026-12-29T04:18:00.000Z',
  end: '2026-12-30T03:52:00.000Z',
  timezone_offset: '-05:00',
  score_state: 'SCORED',
  score: {
    strain: 12.6,
    kilojoule: 9104,
    average_heart_rate: 71,
    max_heart_rate: 168,
  },
};

export const recordedYesterdayRecovery: RecordedWhoopRecovery = {
  cycle_id: 18422001,
  sleep_id: 'sleep-2026-12-29',
  created_at: '2026-12-29T11:42:00.000Z',
  updated_at: '2026-12-29T11:42:00.000Z',
  score_state: 'SCORED',
  score: {
    user_calibrating: false,
    recovery_score: 67,
    resting_heart_rate: 51,
    hrv_rmssd_milli: 61.4,
    spo2_percentage: 96.2,
    skin_temp_celsius: 33.1,
  },
};

export const recordedYesterdaySleep: RecordedWhoopSleep = {
  id: 'sleep-2026-12-29',
  cycle_id: 18422001,
  start: '2026-12-29T03:08:00.000Z',
  end: '2026-12-29T11:36:00.000Z',
  timezone_offset: '-05:00',
  nap: false,
  score_state: 'SCORED',
  score: {
    sleep_performance_percentage: 86,
    sleep_consistency_percentage: 79,
    sleep_efficiency_percentage: 91,
    respiratory_rate: 14.1,
    stage_summary: {
      total_in_bed_time_milli: 30_480_000,
      total_awake_time_milli: 1_680_000,
      total_light_sleep_time_milli: 14_400_000,
      total_slow_wave_sleep_time_milli: 5_400_000,
      total_rem_sleep_time_milli: 7_200_000,
      sleep_cycle_count: 5,
      disturbance_count: 7,
    },
    sleep_needed: {
      baseline_milli: 27_600_000,
      need_from_sleep_debt_milli: 1_080_000,
      need_from_recent_strain_milli: 720_000,
      need_from_recent_nap_milli: 0,
    },
  },
};

/** Open pending cycle for today: strain accumulating, recovery not scored yet. */
export const recordedTodayPendingCycle: RecordedWhoopCycle = {
  id: 18422002,
  start: '2026-12-30T03:52:00.000Z',
  end: null,
  timezone_offset: '-05:00',
  score_state: 'PENDING_SCORE',
  score: {
    strain: 4.8,
    kilojoule: 3120,
    average_heart_rate: 74,
    max_heart_rate: 141,
  },
};

export const recordedUnscorableCycle: RecordedWhoopCycle = {
  id: 18421990,
  start: '2026-12-20T05:02:00.000Z',
  end: '2026-12-21T04:44:00.000Z',
  timezone_offset: '-05:00',
  score_state: 'UNSCORABLE',
};

export const recordedUnscorableRecovery: RecordedWhoopRecovery = {
  cycle_id: 18421990,
  sleep_id: 'sleep-unscorable',
  created_at: '2026-12-20T12:10:00.000Z',
  updated_at: '2026-12-20T12:10:00.000Z',
  score_state: 'UNSCORABLE',
};

export const recordedUnscorableSleep: RecordedWhoopSleep = {
  id: 'sleep-unscorable',
  cycle_id: 18421990,
  start: '2026-12-20T04:22:00.000Z',
  end: '2026-12-20T11:05:00.000Z',
  timezone_offset: '-05:00',
  nap: false,
  score_state: 'UNSCORABLE',
};

export const recordedMidnightSleep: RecordedWhoopSleep = {
  id: 'sleep-midnight-est',
  cycle_id: 18422010,
  start: '2026-12-30T03:12:00.000Z',
  end: '2026-12-30T11:48:00.000Z',
  timezone_offset: '-05:00',
  nap: false,
  score_state: 'SCORED',
  score: {
    sleep_performance_percentage: 84,
    sleep_consistency_percentage: 77,
    sleep_efficiency_percentage: 90,
    respiratory_rate: 14.4,
    stage_summary: {
      total_in_bed_time_milli: 30_960_000,
      total_awake_time_milli: 1_800_000,
      total_light_sleep_time_milli: 14_160_000,
      total_slow_wave_sleep_time_milli: 5_280_000,
      total_rem_sleep_time_milli: 7_020_000,
      sleep_cycle_count: 4,
      disturbance_count: 9,
    },
    sleep_needed: {
      baseline_milli: 27_600_000,
      need_from_sleep_debt_milli: 900_000,
      need_from_recent_strain_milli: 600_000,
      need_from_recent_nap_milli: 0,
    },
  },
};

export const recordedWorkouts: RecordedWhoopWorkout[] = [
  {
    id: 'workout-est-evening',
    start: '2026-12-30T02:40:00.000Z',
    end: '2026-12-30T03:28:00.000Z',
    timezone_offset: '-05:00',
    sport_name: 'weightlifting',
    sport_id: 45,
    score_state: 'SCORED',
    score: {
      strain: 9.8,
      average_heart_rate: 126,
      max_heart_rate: 161,
      kilojoule: 1388,
      percent_recorded: 100,
      zone_durations: {
        zone_zero_milli: 90_000,
        zone_one_milli: 300_000,
        zone_two_milli: 780_000,
        zone_three_milli: 840_000,
        zone_four_milli: 240_000,
        zone_five_milli: 60_000,
      },
    },
  },
  {
    id: 'workout-edt-late',
    start: '2026-12-30T03:10:00.000Z',
    end: '2026-12-30T03:55:00.000Z',
    timezone_offset: '-04:00',
    sport_name: 'running',
    sport_id: 0,
    score_state: 'SCORED',
    score: {
      strain: 11.1,
      average_heart_rate: 148,
      max_heart_rate: 176,
      kilojoule: 1620,
      percent_recorded: 99,
      zone_durations: {
        zone_zero_milli: 30_000,
        zone_one_milli: 180_000,
        zone_two_milli: 420_000,
        zone_three_milli: 960_000,
        zone_four_milli: 540_000,
        zone_five_milli: 180_000,
      },
    },
  },
  {
    id: 'workout-utc-after-midnight',
    start: '2026-12-30T00:20:00.000Z',
    end: '2026-12-30T01:05:00.000Z',
    timezone_offset: '+00:00',
    sport_name: 'functional_fitness',
    sport_id: 48,
    score_state: 'SCORED',
    score: {
      strain: 8.4,
      average_heart_rate: 132,
      max_heart_rate: 158,
      kilojoule: 1210,
      percent_recorded: 100,
      zone_durations: {
        zone_zero_milli: 60_000,
        zone_one_milli: 240_000,
        zone_two_milli: 900_000,
        zone_three_milli: 720_000,
        zone_four_milli: 180_000,
        zone_five_milli: 0,
      },
    },
  },
];

function msToMin(ms: number): number {
  return Math.round(ms / 60_000);
}

/** Maps a recorded WHOOP v2 day onto the stored daily-metric row analytics consume. */
export function mapRecordedDay(params: {
  dayDate: string;
  cycle: RecordedWhoopCycle;
  recovery?: RecordedWhoopRecovery;
  sleep?: RecordedWhoopSleep;
}): WhoopDailyMetric {
  const { dayDate, cycle, recovery, sleep } = params;
  const unscorableCycle = cycle.score_state === 'UNSCORABLE';
  const unscorableRecovery = recovery?.score_state === 'UNSCORABLE';
  const unscorableSleep = sleep?.score_state === 'UNSCORABLE';
  const stages = unscorableSleep ? undefined : sleep?.score?.stage_summary;
  const light = stages ? msToMin(stages.total_light_sleep_time_milli) : null;
  const deep = stages ? msToMin(stages.total_slow_wave_sleep_time_milli) : null;
  const rem = stages ? msToMin(stages.total_rem_sleep_time_milli) : null;
  const sleepDuration =
    light != null || deep != null || rem != null ? (light ?? 0) + (deep ?? 0) + (rem ?? 0) : null;

  return makeWhoopDay({
    day_date: dayDate,
    id: `mapped-${dayDate}-${cycle.id}`,
    cycle_id: String(cycle.id),
    cycle_start: cycle.start,
    cycle_end: cycle.end,
    cycle_score_state: cycle.score_state,
    strain: unscorableCycle ? null : (cycle.score?.strain ?? null),
    kilojoule: unscorableCycle ? null : (cycle.score?.kilojoule ?? null),
    avg_hr: unscorableCycle ? null : (cycle.score?.average_heart_rate ?? null),
    max_hr: unscorableCycle ? null : (cycle.score?.max_heart_rate ?? null),
    recovery_score_state: recovery?.score_state ?? null,
    recovery_score: unscorableRecovery ? null : (recovery?.score?.recovery_score ?? null),
    resting_heart_rate: unscorableRecovery ? null : (recovery?.score?.resting_heart_rate ?? null),
    hrv_rmssd_milli: unscorableRecovery ? null : (recovery?.score?.hrv_rmssd_milli ?? null),
    spo2_percentage: unscorableRecovery ? null : (recovery?.score?.spo2_percentage ?? null),
    skin_temp_celsius: unscorableRecovery ? null : (recovery?.score?.skin_temp_celsius ?? null),
    user_calibrating: recovery?.score?.user_calibrating ?? null,
    sleep_id: sleep?.id ?? null,
    sleep_start: sleep?.start ?? null,
    sleep_end: sleep?.end ?? null,
    sleep_score_state: sleep?.score_state ?? null,
    sleep_performance: unscorableSleep ? null : (sleep?.score?.sleep_performance_percentage ?? null),
    sleep_consistency: unscorableSleep ? null : (sleep?.score?.sleep_consistency_percentage ?? null),
    sleep_efficiency: unscorableSleep ? null : (sleep?.score?.sleep_efficiency_percentage ?? null),
    respiratory_rate: unscorableSleep ? null : (sleep?.score?.respiratory_rate ?? null),
    sleep_duration_min: unscorableSleep ? null : sleepDuration,
    light_min: unscorableSleep ? null : light,
    deep_min: unscorableSleep ? null : deep,
    rem_min: unscorableSleep ? null : rem,
    awake_min: unscorableSleep || !stages ? null : msToMin(stages.total_awake_time_milli),
    total_in_bed_min: unscorableSleep || !stages ? null : msToMin(stages.total_in_bed_time_milli),
    sleep_cycles: unscorableSleep || !stages ? null : stages.sleep_cycle_count,
    sleep_disturbances: unscorableSleep || !stages ? null : stages.disturbance_count,
    sleep_debt_min:
      unscorableSleep || !sleep?.score
        ? null
        : msToMin(sleep.score.sleep_needed.need_from_sleep_debt_milli),
    sleep_need_baseline_min:
      unscorableSleep || !sleep?.score ? null : msToMin(sleep.score.sleep_needed.baseline_milli),
    sleep_need_strain_min:
      unscorableSleep || !sleep?.score
        ? null
        : msToMin(sleep.score.sleep_needed.need_from_recent_strain_milli),
    sleep_need_nap_min:
      unscorableSleep || !sleep?.score
        ? null
        : msToMin(sleep.score.sleep_needed.need_from_recent_nap_milli),
    timezone_offset: sleep?.timezone_offset ?? cycle.timezone_offset,
  });
}

export function mapRecordedWorkout(record: RecordedWhoopWorkout): WhoopWorkout {
  const startMs = Date.parse(record.start);
  const endMs = Date.parse(record.end);
  const durationMin =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? Math.max(1, Math.round((endMs - startMs) / 60_000))
      : null;
  const unscorable = record.score_state === 'UNSCORABLE';

  return makeWhoopWorkout({
    id: record.id,
    whoop_workout_id: record.id,
    start_time: record.start,
    end_time: record.end,
    timezone_offset: record.timezone_offset,
    sport_id: record.sport_id,
    sport_name: record.sport_name,
    duration_min: durationMin,
    strain: unscorable ? null : (record.score?.strain ?? null),
    avg_hr: unscorable ? null : (record.score?.average_heart_rate ?? null),
    max_hr: unscorable ? null : (record.score?.max_heart_rate ?? null),
    kilojoule: unscorable ? null : (record.score?.kilojoule ?? null),
    percent_recorded: unscorable ? null : (record.score?.percent_recorded ?? null),
    zone_durations: unscorable ? {} : (record.score?.zone_durations ?? {}),
    time_of_day: null,
  });
}

export const mappedYesterdayScored = mapRecordedDay({
  dayDate: '2026-12-29',
  cycle: recordedYesterdayScoredCycle,
  recovery: recordedYesterdayRecovery,
  sleep: recordedYesterdaySleep,
});

export const mappedTodayPending = mapRecordedDay({
  dayDate: '2026-12-30',
  cycle: recordedTodayPendingCycle,
});

export const mappedUnscorableDay = mapRecordedDay({
  dayDate: '2026-12-20',
  cycle: recordedUnscorableCycle,
  recovery: recordedUnscorableRecovery,
  sleep: recordedUnscorableSleep,
});
