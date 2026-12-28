import type { WhoopDailyMetric, WhoopWorkout } from '@/types/vitalis';

export function buildDemoWhoopHistory(userId: string): WhoopDailyMetric[] {
  const now = new Date();
  const samples = [
    { rec: 84, hrv: 92.4, rhr: 51, spo2: 98.2, temp: 33.4, sleepPerf: 91, dur: 468, rem: 112, deep: 98, light: 258, awake: 24, debt: 18, resp: 14.2, strain: 13.8, kj: 9840, avgHr: 74, maxHr: 176 },
    { rec: 72, hrv: 81.2, rhr: 53, spo2: 97.9, temp: 33.5, sleepPerf: 85, dur: 442, rem: 96, deep: 88, light: 258, awake: 31, debt: 34, resp: 14.5, strain: 15.4, kj: 10920, avgHr: 78, maxHr: 182 },
    { rec: 58, hrv: 68.7, rhr: 56, spo2: 97.5, temp: 33.8, sleepPerf: 76, dur: 398, rem: 82, deep: 74, light: 242, awake: 38, debt: 52, resp: 15.0, strain: 11.2, kj: 8650, avgHr: 71, maxHr: 164 },
    { rec: 79, hrv: 87.5, rhr: 52, spo2: 98.4, temp: 33.3, sleepPerf: 89, dur: 461, rem: 108, deep: 94, light: 259, awake: 21, debt: 22, resp: 14.1, strain: 14.1, kj: 10150, avgHr: 75, maxHr: 178 },
    { rec: 91, hrv: 101.3, rhr: 49, spo2: 98.6, temp: 33.2, sleepPerf: 95, dur: 486, rem: 121, deep: 106, light: 259, awake: 19, debt: 8, resp: 13.9, strain: 16.2, kj: 11400, avgHr: 79, maxHr: 186 },
    { rec: 64, hrv: 73.1, rhr: 55, spo2: 97.8, temp: 33.6, sleepPerf: 80, dur: 418, rem: 89, deep: 79, light: 250, awake: 29, debt: 41, resp: 14.6, strain: 10.6, kj: 8240, avgHr: 70, maxHr: 158 },
    { rec: 87, hrv: 96.8, rhr: 50, spo2: 98.5, temp: 33.3, sleepPerf: 92, dur: 474, rem: 115, deep: 102, light: 257, awake: 22, debt: 14, resp: 14.0, strain: 12.9, kj: 9520, avgHr: 73, maxHr: 172 },
  ];

  return samples.map((s, idx) => {
    const d = new Date(now);
    d.setDate(now.getDate() - idx);
    const dayDate = d.toISOString().slice(0, 10);
    return {
      id: `demo-${dayDate}`,
      user_id: userId,
      day_date: dayDate,
      cycle_id: `demo-cycle-${idx}`,
      recovery_score: s.rec,
      hrv_rmssd_milli: s.hrv,
      resting_heart_rate: s.rhr,
      spo2_percentage: s.spo2,
      skin_temp_celsius: s.temp,
      sleep_performance: s.sleepPerf,
      sleep_consistency: Math.min(98, s.sleepPerf + 2),
      sleep_efficiency: 93,
      sleep_duration_min: s.dur,
      rem_min: s.rem,
      deep_min: s.deep,
      light_min: s.light,
      awake_min: s.awake,
      sleep_debt_min: s.debt,
      respiratory_rate: s.resp,
      strain: s.strain,
      kilojoule: s.kj,
      avg_hr: s.avgHr,
      max_hr: s.maxHr,
      updated_at: now.toISOString(),
    };
  });
}

export function buildDemoWhoopWorkouts(userId: string): WhoopWorkout[] {
  const now = Date.now();
  return [
    {
      id: 'demo-w-1',
      user_id: userId,
      whoop_workout_id: 'demo-whoop-1',
      sport_name: 'Functional Strength (Room Gym)',
      start_time: new Date(now - 26 * 3_600_000).toISOString(),
      end_time: new Date(now - 25 * 3_600_000).toISOString(),
      strain: 13.4,
      avg_hr: 138,
      max_hr: 174,
      kilojoule: 2180,
      zone_durations: {
        zone_zero_milli: 240000,
        zone_one_milli: 600000,
        zone_two_milli: 1080000,
        zone_three_milli: 960000,
        zone_four_milli: 540000,
        zone_five_milli: 180000,
      },
      created_at: new Date(now - 25 * 3_600_000).toISOString(),
    },
    {
      id: 'demo-w-2',
      user_id: userId,
      whoop_workout_id: 'demo-whoop-2',
      sport_name: 'Calisthenics & Core',
      start_time: new Date(now - 52 * 3_600_000).toISOString(),
      end_time: new Date(now - 51.2 * 3_600_000).toISOString(),
      strain: 11.1,
      avg_hr: 129,
      max_hr: 165,
      kilojoule: 1690,
      zone_durations: {
        zone_zero_milli: 300000,
        zone_one_milli: 720000,
        zone_two_milli: 1020000,
        zone_three_milli: 660000,
        zone_four_milli: 180000,
        zone_five_milli: 0,
      },
      created_at: new Date(now - 51 * 3_600_000).toISOString(),
    },
  ];
}
