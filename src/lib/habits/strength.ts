import { shiftDayDate } from '@/lib/analytics/insights';
import type { Habit, HabitLog } from '@/types/os';

export interface HabitStrengthSnapshot {
  /** 0..100 forgiving exponential moving average strength (clean-room Loop EMA) */
  strengthPct: number;
  /** Completed days out of eligible (non-exempt) days in the trailing 10-day window */
  last10Completed: number;
  last10Eligible: number;
  /** Human-readable rolling ratio e.g. "8/10" */
  rollingLabel: string;
  /** Count of rest/travel/WHOOP recovery passes honored in the trailing 30 days */
  passes30d: number;
  /** Calm qualitative band */
  band: 'anchored' | 'steady' | 'building' | 'fresh';
}

/**
 * Clean-room forgiving EMA habit strength model inspired by behavioral consistency curves.
 *
 * - Daily habits (f = 1.0) use a 13-day half-life: m = 0.5^(sqrt(1) / 13) ~= 0.9481
 * - Weekly habits (e.g. 3x/wk -> f = 3/7) decay more slowly (~19.9d half-life): m = 0.5^(sqrt(f) / 13)
 * - Planned Rest / Travel / WHOOP Recovery Pass (`exempt_reason != null`) freezes strength with 0 decay.
 */
export function computeHabitStrength(
  habit: Pick<Habit, 'id' | 'cadence' | 'target_days_per_week' | 'created_at'>,
  logs: readonly HabitLog[],
  todayDate: string,
  lookbackDays = 60,
): HabitStrengthSnapshot {
  const targetPerWeek =
    habit.cadence === 'weekly'
      ? Math.max(1, Math.min(7, habit.target_days_per_week || 3))
      : 7;
  const freq = targetPerWeek / 7;
  const multiplier = Math.pow(0.5, Math.sqrt(freq) / 13);

  const byDay = new Map<string, HabitLog>();
  for (const log of logs) {
    if (log.habit_id === habit.id) {
      byDay.set(log.day_date, log);
    }
  }

  const createdDay = habit.created_at?.slice(0, 10);
  const windowDays = Math.max(10, Math.min(180, lookbackDays));
  const earliestDay = shiftDayDate(todayDate, -(windowDays - 1));
  const startDay = createdDay && createdDay > earliestDay && createdDay <= todayDate
    ? createdDay
    : earliestDay;

  let score = 0;
  let cursor = startDay;
  let guard = 0;

  while (cursor <= todayDate && guard < 366) {
    const log = byDay.get(cursor);
    const isExempt = Boolean(log?.exempt_reason);
    const isDone = log?.completed === true;

    if (isExempt) {
      // Planned Rest / Travel / WHOOP Recovery Pass: zero decay, score stays frozen.
    } else if (cursor === todayDate && !log) {
      // Today is still in progress — do not penalize before the day finishes.
    } else {
      const value = isDone ? 1 : 0;
      score = score * multiplier + value * (1 - multiplier);
    }

    cursor = shiftDayDate(cursor, 1);
    guard += 1;
  }

  // Rolling 10-day forgiving window (excluding exempt rest/recovery passes)
  let last10Completed = 0;
  let last10Eligible = 0;
  for (let offset = 9; offset >= 0; offset -= 1) {
    const day = shiftDayDate(todayDate, -offset);
    if (day < startDay) continue;
    const log = byDay.get(day);
    if (log?.exempt_reason) continue;
    // If today has not been logged yet, only count it once done so the morning badge doesn't penalize
    if (day === todayDate && !log) continue;
    last10Eligible += 1;
    if (log?.completed === true) last10Completed += 1;
  }

  // Count recovery/rest passes in trailing 30 days
  let passes30d = 0;
  const cutoff30 = shiftDayDate(todayDate, -29);
  for (const [day, log] of byDay) {
    if (day >= cutoff30 && day <= todayDate && log.exempt_reason) {
      passes30d += 1;
    }
  }

  const strengthPct = Math.max(0, Math.min(100, Math.round(score * 100)));
  const rollingLabel = last10Eligible > 0 ? `${last10Completed}/${last10Eligible}` : '—';
  const band: HabitStrengthSnapshot['band'] =
    strengthPct >= 80
      ? 'anchored'
      : strengthPct >= 55
        ? 'steady'
        : strengthPct >= 25
          ? 'building'
          : 'fresh';

  return {
    strengthPct,
    last10Completed,
    last10Eligible,
    rollingLabel,
    passes30d,
    band,
  };
}
