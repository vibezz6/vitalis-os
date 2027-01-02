import { computeBedtimeGuidance } from '@/lib/analytics/physiology';
import { formatMinutes, getHourInTimeZone } from '@/lib/format';
import {
  buildTodayAttentionSummary,
  computeDailyLockInTargetMin,
  computeLockInStreak,
  sessionVerifiedMinutes,
} from '@/lib/lockin/analytics';
import { computeLockInRecoveryGuidance, DEFAULT_LOCK_IN_PRESETS } from '@/lib/lockin/presets';
import { computeWhoopPacingPlan, filterLowBatteryTasks, type WhoopPacingPlan } from '@/lib/v3/whoop-pacing';
export { computeWhoopPacingPlan, filterLowBatteryTasks, type WhoopPacingPlan };
import { toNum } from '@/lib/math';
import type {
  DesktopActivityBlock,
  DesktopProjectShare,
  Habit,
  HabitTimeOfDay,
  OSPayload,
  Task,
  TimeOfDay,
} from '@/types/os';

export type AutopilotActionKind =
  | 'resume_focus'
  | 'sleep_sanctuary'
  | 'harvest_deep_work'
  | 'start_mit_focus'
  | 'log_water'
  | 'clear_habits'
  | 'add_first_mit'
  | 'start_preset_focus';

export type AutopilotAccent = 'green' | 'amber' | 'indigo' | 'cyan' | 'neutral';

export interface AutopilotAction {
  kind: AutopilotActionKind;
  eyebrow: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  accent: AutopilotAccent;
  href?: string;
  taskId?: string;
  taskTitle?: string;
  durationMin?: number;
  presetKey?: string;
  unloggedMinutes?: number;
  waterMl?: number;
}

export interface ExecutionScoreBreakdown {
  overall: number; // 0..100
  label: string;
  focus: number; // 0..100
  priorities: number; // 0..100
  body: number; // 0..100
  attention: number; // 0..100
}

export interface AutopilotBriefing {
  localHour: number;
  timeOfDay: TimeOfDay;
  recoveryScore: number | null;
  recoveryZone: 'green' | 'amber' | 'red' | 'unknown';
  suggestedBlockMin: number;
  dailyTargetMin: number;
  todayVerifiedMin: number;
  unloggedDeepWorkMin: number;
  streakDays: number;
  todayBottles: number;
  goalBottles: number;
  hydrationLagBottles: number;
  openMits: Task[];
  completedMitCount: number;
  plannedMitCount: number;
  openTaskCount: number;
  overdueTaskCount: number;
  plannedTaskEstimateMin: number;
  capacityRatio: number; // plannedTaskEstimateMin / dailyTargetMin
  dueWindow: HabitTimeOfDay;
  dueHabits: Array<{ habit: Habit; completed: boolean }>;
  dueHabitsRemaining: number;
  targetBedtimeClock: string | null;
  isPastWindDown: boolean;
  pacingPlan: WhoopPacingPlan;
  executionScore: ExecutionScoreBreakdown;
  nextBestAction: AutopilotAction;
  runnerUps: AutopilotAction[];
}

export interface HourlyAttentionPoint {
  hour: number; // 0..23
  label: string;
  deepWorkMin: number;
  distractionMin: number;
  activeMin: number;
  deepSharePct: number;
}

export interface AppAttentionSlice {
  name: string;
  domain: string | null;
  minutes: number;
  sharePct: number;
}

export interface ActivityIntelligence {
  hasTelemetry: boolean;
  hourlyProfile: HourlyAttentionPoint[];
  peakFocusHour: number | null;
  peakFocusWindowLabel: string | null;
  driftRiskHour: number | null;
  driftRiskWindowLabel: string | null;
  topDeepApps: AppAttentionSlice[];
  topDriftApps: AppAttentionSlice[];
  todayDeepMin: number;
  todayDriftMin: number;
  todayActiveMin: number;
  todayDeepSharePct: number | null;
  todayLateNightMin: number;
  todayContextSwitchesPerHr: number | null;
  todayFocusQuality: number | null;
  todayMicroGlances: number;
  todayCreationMin: number;
  todayReadingMin: number;
  todayPassiveMediaMin: number;
  topProjects: DesktopProjectShare[];
  weeklyDeepAvgMin: number | null;
  unloggedDeepWorkMin: number;
}

export interface CapacityBudget {
  plannedEstimateMin: number;
  dailyCapacityMin: number;
  remainingCapacityMin: number;
  ratio: number;
  status: 'light' | 'balanced' | 'stretched';
  summary: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatHourShort(hour: number): string {
  const h = ((Math.round(hour) % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

export function formatHourRange(startHour: number, spanHours = 2): string {
  return `${formatHourShort(startHour)}–${formatHourShort(startHour + spanHours)}`;
}

function formatBedClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hours24 >= 12 ? 'p' : 'a';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')}${suffix}`;
}

function habitWindowForHour(hour: number): HabitTimeOfDay {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 22) return 'evening';
  return 'night';
}

function expectedHydrationFraction(hour: number): number {
  // Active drinking window 7:00 -> 21:00
  if (hour <= 7) return 0.08;
  if (hour >= 21) return 1;
  return clamp((hour - 7) / 14, 0.1, 1);
}

export function computeCapacityBudget(
  openTasks: readonly Task[],
  dailyCapacityMin: number,
): CapacityBudget {
  const capacity = Math.max(45, Math.round(dailyCapacityMin));
  const plannedEstimateMin = openTasks.reduce((sum, task) => {
    const est = task.estimate_min != null && task.estimate_min > 0 ? task.estimate_min : task.is_priority ? 45 : 20;
    return sum + est;
  }, 0);
  const ratio = plannedEstimateMin / capacity;
  const remainingCapacityMin = Math.max(0, capacity - plannedEstimateMin);
  const status: CapacityBudget['status'] =
    ratio > 1.15 ? 'stretched' : ratio >= 0.45 ? 'balanced' : 'light';
  const summary =
    status === 'stretched'
      ? `${formatMinutes(plannedEstimateMin)} queued vs ${formatMinutes(capacity)} recovery budget — trim or defer low-leverage items`
      : status === 'balanced'
        ? `${formatMinutes(plannedEstimateMin)} planned fits inside your ${formatMinutes(capacity)} capacity`
        : `${formatMinutes(remainingCapacityMin)} of open focus capacity left today`;

  return {
    plannedEstimateMin,
    dailyCapacityMin: capacity,
    remainingCapacityMin,
    ratio: Math.round(ratio * 100) / 100,
    status,
    summary,
  };
}

export function computeAutopilotBriefing(data: OSPayload, now: Date = new Date()): AutopilotBriefing {
  const todayDate = data.todayDate;
  const localHour = getHourInTimeZone(now, data.timezone);
  const timeOfDay: TimeOfDay = localHour < 12 ? 'morning' : localHour < 17 ? 'afternoon' : localHour < 22 ? 'evening' : 'night';
  const primary = data.currentVitals.primary;
  const recoveryScore = toNum(primary?.recovery_score);
  const recoveryZone: AutopilotBriefing['recoveryZone'] =
    recoveryScore == null
      ? 'unknown'
      : recoveryScore >= 67
        ? 'green'
        : recoveryScore >= 34
          ? 'amber'
          : 'red';

  const guidance = computeLockInRecoveryGuidance(recoveryScore);
  const pacingPlan = computeWhoopPacingPlan(data.allHistoryMetrics, primary);
  const dailyTargetMin = computeDailyLockInTargetMin(recoveryScore);

  const todayStudySessions = data.studySessions.filter((s) => s.day_date === todayDate);
  const todayVerifiedMin = todayStudySessions.reduce(
    (acc, s) => acc + sessionVerifiedMinutes(s),
    0,
  );
  const streak = computeLockInStreak(data.studySessions, todayDate);

  const todayRollup = data.desktopActivity?.days.find((d) => d.dayDate === todayDate) ?? null;
  const attentionSummary = buildTodayAttentionSummary({
    blocks: data.desktopActivity?.blocks ?? [],
    todayRollup,
    loggedStudyMinToday: todayVerifiedMin,
    todayDate,
    timezone: data.timezone,
  });
  const unloggedDeepWorkMin = attentionSummary.unloggedDeepWorkMin;

  // Tasks & MITs
  const todayMits = data.tasks
    .filter(
      (t) =>
        t.is_priority === true &&
        t.scheduled_date === todayDate &&
        t.status !== 'archived',
    )
    .sort((a, b) => (a.priority_slot ?? 99) - (b.priority_slot ?? 99));
  const openMits = todayMits.filter((t) => t.status === 'todo');
  const completedMitCount = todayMits.filter((t) => t.status === 'done').length;
  const plannedMitCount = todayMits.length;

  const openRegularToday = data.tasks.filter(
    (t) =>
      t.status === 'todo' &&
      !t.is_priority &&
      (t.scheduled_date == null || t.scheduled_date === todayDate),
  );
  const overdueTasks = data.tasks.filter(
    (t) =>
      t.status === 'todo' &&
      ((t.due_date != null && t.due_date < todayDate) ||
        (t.scheduled_date != null && t.scheduled_date < todayDate)),
  );
  const openTaskCount = openMits.length + openRegularToday.length;

  const budget = computeCapacityBudget([...openMits, ...openRegularToday.slice(0, 6)], dailyTargetMin);

  // Hydration
  const bottleSizeMl = Math.max(100, data.hydration.bottleSizeMl || 500);
  const goalBottles = Math.max(1, data.hydration.goalBottles || 7);
  const todayBottles = Math.round((data.hydration.todayMl / bottleSizeMl) * 10) / 10;
  const expectedBottles = goalBottles * expectedHydrationFraction(localHour);
  const hydrationLagBottles = Math.max(0, Math.round((expectedBottles - todayBottles) * 10) / 10);

  // Habits for current time-of-day window
  const dueWindow = habitWindowForHour(localHour);
  const doneHabitIds = new Set(
    data.habitLogs
      .filter((log) => log.day_date === todayDate && log.completed === true)
      .map((log) => log.habit_id),
  );
  const activeHabits = data.habits.filter((h) => !h.archived);
  const matchingWindowHabits = activeHabits.filter(
    (h) => (h.time_of_day ?? 'anytime') === dueWindow || (h.time_of_day ?? 'anytime') === 'anytime',
  );
  const dueHabits = matchingWindowHabits.map((habit) => ({
    habit,
    completed: doneHabitIds.has(habit.id),
  }));
  const dueHabitsRemaining = dueHabits.filter((item) => !item.completed).length;

  // Circadian wind-down detection
  const bedtime = computeBedtimeGuidance(data.allHistoryMetrics, primary, todayDate);
  const targetBedtimeClock =
    bedtime.state !== 'locked' && bedtime.bedMin != null ? formatBedClock(bedtime.bedMin) : null;
  const currentMinOfDay = localHour * 60 + now.getMinutes();
  const isPastWindDown =
    localHour >= 23 ||
    localHour < 4 ||
    (bedtime.bedMin != null &&
      bedtime.bedMin >= 1200 &&
      currentMinOfDay >= bedtime.bedMin - 45);

  // 4-Pillar Daily Execution Score (0..100)
  const effectiveDeepMin = Math.max(todayVerifiedMin, Math.round(attentionSummary.deepWorkMin));
  const focusScore = clamp(Math.round((effectiveDeepMin / Math.max(30, dailyTargetMin)) * 100), 0, 100);

  const prioritiesScore =
    plannedMitCount > 0
      ? clamp(Math.round((completedMitCount / Math.min(3, plannedMitCount)) * 100), 0, 100)
      : localHour < 11
        ? 60
        : 30;

  const hydrationRatio = clamp(todayBottles / Math.max(0.5, expectedBottles), 0, 1);
  const habitRatio =
    dueHabits.length > 0 ? (dueHabits.length - dueHabitsRemaining) / dueHabits.length : 1;
  const bodyScore = clamp(Math.round((hydrationRatio * 0.55 + habitRatio * 0.45) * 100), 0, 100);

  const attentionScore = attentionSummary.hasData
    ? clamp(
        Math.round(
          (attentionSummary.deepWorkPct ?? 50) -
            Math.min(25, Math.round(attentionSummary.distractionMin * 0.6)) -
            Math.min(15, Math.round((todayRollup?.lateNightScreenMin ?? 0) * 0.4)),
        ),
        10,
        100,
      )
    : todayVerifiedMin > 0
      ? 85
      : 70;

  const overall = clamp(
    Math.round(focusScore * 0.35 + prioritiesScore * 0.3 + bodyScore * 0.2 + attentionScore * 0.15),
    0,
    100,
  );
  const scoreLabel =
    overall >= 80
      ? 'Locked in'
      : overall >= 60
        ? 'Strong rhythm'
        : overall >= 40
          ? 'Building momentum'
          : 'Fresh runway';

  // Build prioritized candidate actions (Zero Decision Fatigue)
  const candidates: AutopilotAction[] = [];

  if (data.activeFocus) {
    const paused = data.activeFocus.pausedAt != null;
    candidates.push({
      kind: 'resume_focus',
      eyebrow: paused ? 'Session paused' : 'Live Lock-In',
      title: paused ? `Resume ${data.activeFocus.subject}` : `In flow · ${data.activeFocus.subject}`,
      subtitle: paused
        ? 'Your timer is holding state — jump straight back in or finish with a receipt.'
        : 'Stay protected inside Lock-In Studio until this block finishes.',
      ctaLabel: paused ? 'Resume Focus' : 'Open Studio',
      accent: paused ? 'amber' : 'green',
      href: '/today',
    });
  }

  if (isPastWindDown && !data.activeFocus) {
    candidates.push({
      kind: 'sleep_sanctuary',
      eyebrow: 'Circadian guard',
      title: 'Protect tomorrow’s recovery',
      subtitle: targetBedtimeClock
        ? `Target bed is ${targetBedtimeClock}. Enter Night Sanctuary to quiet distractions and wake clean.`
        : 'Late-night screen time taxes tomorrow’s HRV and deep sleep. Wind down cleanly.',
      ctaLabel: 'Enter Sleep Mode',
      accent: 'indigo',
    });
  }

  if (unloggedDeepWorkMin >= 25) {
    candidates.push({
      kind: 'harvest_deep_work',
      eyebrow: '24/7 Mac detection',
      title: `Claim +${unloggedDeepWorkMin}m of unlogged deep work`,
      subtitle: 'Your Mac tracked real deep work while no timer was running — credit it in 1 click.',
      ctaLabel: `Claim +${unloggedDeepWorkMin}m`,
      accent: 'green',
      unloggedMinutes: Math.min(720, Math.max(5, unloggedDeepWorkMin)),
    });
  }

  if (openMits.length > 0 && !data.activeFocus) {
    const topMit = openMits[0];
    const blockMin = topMit.estimate_min && topMit.estimate_min >= 15 && topMit.estimate_min <= 90
      ? topMit.estimate_min
      : guidance.suggestedBlockMin;
    const driftHigh = attentionSummary.distractionMin >= 20;
    candidates.push({
      kind: 'start_mit_focus',
      eyebrow: driftHigh ? `Reset ${Math.round(attentionSummary.distractionMin)}m drift` : `MIT #0${topMit.priority_slot ?? 1}`,
      title: `Lock in ${blockMin}m on “${topMit.title}”`,
      subtitle:
        recoveryScore != null
          ? `Paced for ${Math.round(recoveryScore)}% recovery (${guidance.suggestedBlockMin}m optimal block). Zero setup required.`
          : 'Starts a verified focus block linked straight to your top priority.',
      ctaLabel: `Start ${blockMin}m Lock-In`,
      accent: driftHigh ? 'amber' : 'green',
      taskId: topMit.id,
      taskTitle: topMit.title,
      durationMin: blockMin,
    });
  } else if (plannedMitCount === 0 && !isPastWindDown) {
    candidates.push({
      kind: 'add_first_mit',
      eyebrow: 'Clear the fog',
      title: 'Choose your #1 win for today',
      subtitle: 'One clear priority turns 24/7 tracking into real momentum. Set MIT #1 in 5 seconds.',
      ctaLabel: 'Set Today’s Top 3',
      accent: 'neutral',
      href: '/tasks',
    });
  }

  if (hydrationLagBottles >= 1.2 && todayBottles < goalBottles) {
    candidates.push({
      kind: 'log_water',
      eyebrow: 'Hydration pace',
      title: `Behind pace · ${todayBottles}/${goalBottles} bottles`,
      subtitle: 'Hydration supports cognitive focus and evening HRV. Log a bottle right now.',
      ctaLabel: '+1 Bottle',
      accent: 'cyan',
      waterMl: bottleSizeMl,
    });
  }

  if (dueHabitsRemaining > 0) {
    candidates.push({
      kind: 'clear_habits',
      eyebrow: `${dueWindow[0].toUpperCase()}${dueWindow.slice(1)} protocol`,
      title: `${dueHabitsRemaining} ${dueHabitsRemaining === 1 ? 'habit' : 'habits'} waiting right now`,
      subtitle: dueHabits
        .filter((item) => !item.completed)
        .slice(0, 3)
        .map((item) => item.habit.name)
        .join(' · '),
      ctaLabel: 'Open Protocol',
      accent: 'neutral',
      href: '/goals',
    });
  }

  if (candidates.length === 0) {
    const preset = DEFAULT_LOCK_IN_PRESETS[0];
    candidates.push({
      kind: 'start_preset_focus',
      eyebrow: 'Momentum ready',
      title: `Start a ${guidance.suggestedBlockMin}m ${preset.label} sprint`,
      subtitle: `${formatMinutes(todayVerifiedMin)} of ${formatMinutes(dailyTargetMin)} logged today.`,
      ctaLabel: `Lock In ${guidance.suggestedBlockMin}m`,
      accent: 'green',
      presetKey: preset.key,
      durationMin: guidance.suggestedBlockMin,
    });
  }

  const [nextBestAction, ...rest] = candidates;

  return {
    localHour,
    timeOfDay,
    recoveryScore,
    recoveryZone,
    suggestedBlockMin: guidance.suggestedBlockMin,
    dailyTargetMin,
    todayVerifiedMin,
    unloggedDeepWorkMin,
    streakDays: streak.currentDays,
    todayBottles,
    goalBottles,
    hydrationLagBottles,
    openMits,
    completedMitCount,
    plannedMitCount,
    openTaskCount,
    overdueTaskCount: overdueTasks.length,
    plannedTaskEstimateMin: budget.plannedEstimateMin,
    capacityRatio: budget.ratio,
    dueWindow,
    dueHabits,
    dueHabitsRemaining,
    targetBedtimeClock,
    isPastWindDown,
    pacingPlan,
    executionScore: {
      overall,
      label: scoreLabel,
      focus: focusScore,
      priorities: prioritiesScore,
      body: bodyScore,
      attention: attentionScore,
    },
    nextBestAction,
    runnerUps: rest.slice(0, 2),
  };
}

export function computeActivityIntelligence(data: OSPayload): ActivityIntelligence {
  const days = data.desktopActivity?.days ?? [];
  const blocks: DesktopActivityBlock[] = data.desktopActivity?.blocks ?? [];
  const todayDate = data.todayDate;
  const todayRollup = days.find((d) => d.dayDate === todayDate) ?? null;

  const todayStudyMin = data.studySessions
    .filter((s) => s.day_date === todayDate)
    .reduce((acc, s) => acc + sessionVerifiedMinutes(s), 0);

  const todaySummary = buildTodayAttentionSummary({
    blocks,
    todayRollup,
    loggedStudyMinToday: todayStudyMin,
    todayDate,
    timezone: data.timezone,
  });

  // 24-hour aggregation from last 14 days hourlyBuckets + today's raw blocks for distraction breakdown
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: formatHourShort(hour),
    deepWorkMin: 0,
    distractionMin: 0,
    activeMin: 0,
    deepSharePct: 0,
  }));

  const recent14 = days.slice(-14);
  let usedHourlyBuckets = false;
  for (const day of recent14) {
    if (day.hourlyBuckets && day.hourlyBuckets.length > 0) {
      usedHourlyBuckets = true;
      for (const b of day.hourlyBuckets) {
        if (b.hour >= 0 && b.hour <= 23) {
          hourly[b.hour].deepWorkMin += b.deepSec / 60;
          hourly[b.hour].activeMin += b.activeSec / 60;
        }
      }
    }
  }

  for (const block of blocks) {
    const startMs = Date.parse(block.started_at);
    if (!Number.isFinite(startMs)) continue;
    const hour = getHourInTimeZone(new Date(startMs), data.timezone);
    if (hour < 0 || hour > 23) continue;
    const mins = Math.max(0, block.duration_sec) / 60;
    if (block.category === 'distraction') {
      hourly[hour].distractionMin += mins;
    }
    if (!usedHourlyBuckets) {
      if (block.category === 'deep_work') hourly[hour].deepWorkMin += mins;
      if (block.category !== 'idle') hourly[hour].activeMin += mins;
    }
  }

  for (const slot of hourly) {
    slot.deepWorkMin = Math.round(slot.deepWorkMin);
    slot.distractionMin = Math.round(slot.distractionMin);
    slot.activeMin = Math.round(slot.activeMin);
    slot.deepSharePct =
      slot.activeMin > 0 ? clamp(Math.round((slot.deepWorkMin / slot.activeMin) * 100), 0, 100) : 0;
  }

  // Peak 2-hour contiguous deep work window
  let bestWindowStart: number | null = null;
  let bestWindowMin = 0;
  for (let h = 0; h < 23; h += 1) {
    const combined = hourly[h].deepWorkMin + hourly[h + 1].deepWorkMin;
    if (combined >= 15 && combined > bestWindowMin) {
      bestWindowMin = combined;
      bestWindowStart = h;
    }
  }

  // Highest drift/distraction hour
  let worstDriftHour: number | null = null;
  let worstDriftMin = 0;
  for (const slot of hourly) {
    if (slot.distractionMin >= 5 && slot.distractionMin > worstDriftMin) {
      worstDriftMin = slot.distractionMin;
      worstDriftHour = slot.hour;
    }
  }

  // Split today's / recent blocks into Deep Work Engines vs Drift Leaks
  const deepMap = new Map<string, { name: string; domain: string | null; sec: number }>();
  const driftMap = new Map<string, { name: string; domain: string | null; sec: number }>();
  for (const block of blocks) {
    if (block.category === 'private' || block.category === 'idle') continue;
    const label = block.domain || block.app_name || 'Unknown';
    const key = label.toLowerCase();
    const target =
      block.category === 'deep_work'
        ? deepMap
        : block.category === 'distraction'
          ? driftMap
          : null;
    if (!target) continue;
    const prev = target.get(key);
    if (prev) {
      prev.sec += block.duration_sec;
    } else {
      target.set(key, { name: block.app_name, domain: block.domain, sec: block.duration_sec });
    }
  }

  const totalDeepSec = Array.from(deepMap.values()).reduce((acc, v) => acc + v.sec, 0);
  const totalDriftSec = Array.from(driftMap.values()).reduce((acc, v) => acc + v.sec, 0);

  let topDeepApps: AppAttentionSlice[] = Array.from(deepMap.values())
    .sort((a, b) => b.sec - a.sec)
    .slice(0, 6)
    .map((item) => ({
      name: item.domain ? `${item.name} · ${item.domain}` : item.name,
      domain: item.domain,
      minutes: Math.max(1, Math.round(item.sec / 60)),
      sharePct: totalDeepSec > 0 ? Math.round((item.sec / totalDeepSec) * 100) : 0,
    }));

  if (topDeepApps.length === 0 && todayRollup?.topApps?.length) {
    const rollupTotal = todayRollup.topApps.reduce((acc, a) => acc + a.minutes, 0);
    topDeepApps = todayRollup.topApps.slice(0, 5).map((app) => ({
      name: app.appName,
      domain: null,
      minutes: app.minutes,
      sharePct: rollupTotal > 0 ? Math.round((app.minutes / rollupTotal) * 100) : 0,
    }));
  }

  const topDriftApps: AppAttentionSlice[] = Array.from(driftMap.values())
    .sort((a, b) => b.sec - a.sec)
    .slice(0, 5)
    .map((item) => ({
      name: item.domain ? `${item.name} · ${item.domain}` : item.name,
      domain: item.domain,
      minutes: Math.max(1, Math.round(item.sec / 60)),
      sharePct: totalDriftSec > 0 ? Math.round((item.sec / totalDriftSec) * 100) : 0,
    }));

  const last7ActiveDays = days.slice(-7).filter((d) => d.activeMin > 0);
  const weeklyDeepAvgMin =
    last7ActiveDays.length > 0
      ? Math.round(
          last7ActiveDays.reduce((acc, d) => acc + d.deepWorkMin, 0) / last7ActiveDays.length,
        )
      : null;

  return {
    hasTelemetry: days.length > 0 || blocks.length > 0,
    hourlyProfile: hourly,
    peakFocusHour: bestWindowStart,
    peakFocusWindowLabel: bestWindowStart != null ? formatHourRange(bestWindowStart, 2) : null,
    driftRiskHour: worstDriftHour,
    driftRiskWindowLabel: worstDriftHour != null ? formatHourRange(worstDriftHour, 1) : null,
    topDeepApps,
    topDriftApps,
    todayDeepMin: Math.round(todaySummary.deepWorkMin),
    todayDriftMin: Math.round(todaySummary.distractionMin),
    todayActiveMin: Math.round(todaySummary.activeMin),
    todayDeepSharePct: todaySummary.deepWorkPct,
    todayLateNightMin: Math.round(todayRollup?.lateNightScreenMin ?? 0),
    todayContextSwitchesPerHr: todaySummary.contextSwitchesPerHour,
    todayFocusQuality: todaySummary.avgFocusQuality,
    todayMicroGlances: todaySummary.microGlances,
    todayCreationMin: todaySummary.creationMin,
    todayReadingMin: todaySummary.readingMin,
    todayPassiveMediaMin: todaySummary.passiveMediaMin,
    topProjects: todaySummary.topProjects,
    weeklyDeepAvgMin,
    unloggedDeepWorkMin: todaySummary.unloggedDeepWorkMin,
  };
}
