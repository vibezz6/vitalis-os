import { toNum } from '@/lib/math';
import type { Task, WhoopDailyMetric } from '@/types/os';

export interface WhoopPacingPlan {
  zone: 'green' | 'yellow' | 'red' | 'unknown';
  recoveryScore: number | null;
  hrv7dAvg: number | null;
  hrv14dAvg: number | null;
  decliningDays: number;
  recommendedMitCap: 2 | 3;
  deepWorkMultiplier: number; // 1.3 Green, 1.0 Yellow, 0.7 Red
  lowBatteryModeSuggested: boolean;
  suggestHabitRecoveryPass: boolean;
  eveningShutdownLeadMin: number; // 0 | 15 | 40 earlier
  caffeineCutoffHint: string | null;
  headline: string;
}

/**
 * Computes calm, editable WHOOP rolling HRV/recovery daily pacing defaults.
 * Never blocks or hides tasks — adjusts suggestions, MIT cap hint, Low-Battery filter,
 * Habit Recovery Pass cue, and Night Sanctuary lead timing.
 */
export function computeWhoopPacingPlan(
  history: readonly WhoopDailyMetric[],
  primary: WhoopDailyMetric | null,
): WhoopPacingPlan {
  const scored = [...history]
    .filter((m) => toNum(m.recovery_score) != null)
    .sort((a, b) => a.day_date.localeCompare(b.day_date));

  const latest = primary ?? scored[scored.length - 1] ?? null;
  const recoveryScore = toNum(latest?.recovery_score);
  const sleepDebtMin = toNum(latest?.sleep_debt_min) ?? 0;

  const hrvValues = (slice: WhoopDailyMetric[]) =>
    slice.map((m) => toNum(m.hrv_rmssd_milli)).filter((v): v is number => v != null);

  const avg = (arr: number[]) =>
    arr.length > 0 ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10 : null;

  const hrv7dAvg = avg(hrvValues(scored.slice(-7)));
  const hrv14dAvg = avg(hrvValues(scored.slice(-14)));

  // Count consecutive declining recovery days at the tail of history
  let decliningDays = 0;
  for (let i = scored.length - 1; i > 0; i -= 1) {
    const cur = toNum(scored[i]?.recovery_score);
    const prev = toNum(scored[i - 1]?.recovery_score);
    if (cur != null && prev != null && cur < prev) {
      decliningDays += 1;
    } else {
      break;
    }
  }

  const hrvDip = hrv7dAvg != null && hrv14dAvg != null && hrv7dAvg < hrv14dAvg * 0.88;

  if (recoveryScore == null) {
    return {
      zone: 'unknown',
      recoveryScore: null,
      hrv7dAvg,
      hrv14dAvg,
      decliningDays,
      recommendedMitCap: 3,
      deepWorkMultiplier: 1.0,
      lowBatteryModeSuggested: false,
      suggestHabitRecoveryPass: false,
      eveningShutdownLeadMin: 0,
      caffeineCutoffHint: null,
      headline: 'Awaiting WHOOP readiness — default 3 MITs',
    };
  }

  if (recoveryScore < 34 || decliningDays >= 3 || (recoveryScore < 45 && (hrvDip || sleepDebtMin >= 90))) {
    return {
      zone: 'red',
      recoveryScore: Math.round(recoveryScore),
      hrv7dAvg,
      hrv14dAvg,
      decliningDays,
      recommendedMitCap: 2,
      deepWorkMultiplier: 0.7,
      lowBatteryModeSuggested: true,
      suggestHabitRecoveryPass: true,
      eveningShutdownLeadMin: 40,
      caffeineCutoffHint: 'Pause caffeine 11h before bed tonight',
      headline:
        decliningDays >= 3
          ? `3+ declining recovery days (${Math.round(recoveryScore)}%) · Low-Battery pace (2 MITs)`
          : `Red recovery (${Math.round(recoveryScore)}%) · Protect nervous system (2 MITs)`,
    };
  }

  if (recoveryScore < 67 || sleepDebtMin >= 75) {
    return {
      zone: 'yellow',
      recoveryScore: Math.round(recoveryScore),
      hrv7dAvg,
      hrv14dAvg,
      decliningDays,
      recommendedMitCap: sleepDebtMin >= 90 ? 2 : 3,
      deepWorkMultiplier: 1.0,
      lowBatteryModeSuggested: false,
      suggestHabitRecoveryPass: false,
      eveningShutdownLeadMin: 15,
      caffeineCutoffHint: 'Caffeine cutoff 10h before target sleep',
      headline: `Yellow recovery (${Math.round(recoveryScore)}%) · Steady cadence`,
    };
  }

  return {
    zone: 'green',
    recoveryScore: Math.round(recoveryScore),
    hrv7dAvg,
    hrv14dAvg,
    decliningDays,
    recommendedMitCap: 3,
    deepWorkMultiplier: 1.3,
    lowBatteryModeSuggested: false,
    suggestHabitRecoveryPass: false,
    eveningShutdownLeadMin: 0,
    caffeineCutoffHint: null,
    headline: `Green recovery (${Math.round(recoveryScore)}%) · Peak deep-work window (×1.3)`,
  };
}

/**
 * Low-Battery filter helper: surfaces quick <=20m or ^shallow tasks on Red recovery days.
 */
export function filterLowBatteryTasks(tasks: readonly Task[]): Task[] {
  return tasks.filter((task) => {
    if (task.status !== 'todo') return false;
    const isShort = task.estimate_min != null && task.estimate_min <= 20;
    const isShallow = (task.tags ?? []).some((t) => t.toLowerCase() === 'shallow');
    const isNotDeep = !(task.tags ?? []).some((t) => t.toLowerCase() === 'deep');
    return isShort || isShallow || (task.estimate_min == null && isNotDeep);
  });
}
