import { shiftDayDate } from '@/lib/analytics/insights';
import { formatMinutes } from '@/lib/format';
import { sessionVerifiedMinutes } from '@/lib/lockin/analytics';
import { toNum } from '@/lib/math';
import type { Decision, OSPayload } from '@/types/os';

export interface DailyEvidenceBullet {
  label: 'Shipped' | 'Energy & Focus' | 'Tomorrow';
  text: string;
  citations: string[];
}

export interface OnThisDayCallback {
  label: string; // e.g. "30 days ago" or "7 days ago"
  dayDate: string;
  excerpt: string;
}

export interface DailyEvidenceSummary {
  dayDate: string;
  completedTasksCount: number;
  mitCompletedCount: number;
  mitPlannedCount: number;
  focusMinutes: number;
  deepWorkMacMinutes: number;
  workoutsCount: number;
  recoveryScore: number | null;
  sleepMinutes: number | null;
  bullets: DailyEvidenceBullet[];
  markdownDraft: string;
  dueDecisions: Decision[];
  onThisDay: OnThisDayCallback | null;
}

/**
 * Deterministic, zero-hallucination evidence-backed "Today in Review" generator.
 * Synthesizes completed tasks, verified focus blocks, Mac deep work, workouts, and WHOOP readiness
 * into a crisp 3-bullet draft so Evening Shutdown takes <30s of react-and-edit instead of a blank page.
 */
export function buildDailyEvidenceSummary(
  data: OSPayload,
  dayDate: string,
): DailyEvidenceSummary {
  const completedTasks = data.tasks.filter(
    (t) => t.status === 'done' && t.completed_day_date === dayDate,
  );
  const todayMits = data.tasks.filter(
    (t) => t.is_priority && t.scheduled_date === dayDate && t.status !== 'archived',
  );
  const mitCompleted = todayMits.filter((t) => t.status === 'done');
  const openMits = todayMits.filter((t) => t.status === 'todo');

  const sessions = data.studySessions.filter((s) => s.day_date === dayDate);
  const focusMinutes = sessions.reduce((acc, s) => acc + sessionVerifiedMinutes(s), 0);
  const topSubjects = Array.from(new Set(sessions.map((s) => s.subject).filter(Boolean))).slice(0, 3);

  const macDay = data.desktopActivity?.days.find((d) => d.dayDate === dayDate) ?? null;
  const deepWorkMacMinutes = Math.round(macDay?.deepWorkMin ?? 0);

  const workouts = data.workoutSessions.filter((w) => w.day_date === dayDate);
  const whoop = data.allHistoryMetrics.find((m) => m.day_date === dayDate)
    ?? (dayDate === data.todayDate ? data.currentVitals.primary : null);
  const recoveryScore = toNum(whoop?.recovery_score);
  const sleepMinutes = toNum(whoop?.sleep_duration_min);

  const shippedCitations: string[] = [];
  let shippedText: string;
  if (completedTasks.length > 0) {
    const sampleTitles = completedTasks.slice(0, 3).map((t) => t.title);
    for (let i = 0; i < Math.min(3, completedTasks.length); i += 1) {
      shippedCitations.push(`T${i + 1}`);
    }
    const mitPart = todayMits.length > 0 ? ` (${mitCompleted.length}/${todayMits.length} Top 3)` : '';
    shippedText = `Completed ${completedTasks.length} ${completedTasks.length === 1 ? 'task' : 'tasks'}${mitPart}: ${sampleTitles.join('; ')}.`;
  } else if (focusMinutes > 0 || deepWorkMacMinutes >= 25) {
    shippedCitations.push('F1');
    const mins = Math.max(focusMinutes, deepWorkMacMinutes);
    shippedText = `Logged ${formatMinutes(mins)} of focused work${topSubjects.length > 0 ? ` on ${topSubjects.join(', ')}` : ''}.`;
  } else {
    shippedText = 'Light execution day — jot the 1 main thing that moved forward today.';
  }

  const energyCitations: string[] = [];
  const energyParts: string[] = [];
  if (recoveryScore != null) {
    energyParts.push(`${Math.round(recoveryScore)}% WHOOP recovery`);
    energyCitations.push('WHOOP');
  }
  if (sleepMinutes != null) {
    energyParts.push(`${formatMinutes(Math.round(sleepMinutes))} sleep`);
  }
  if (focusMinutes > 0) {
    energyParts.push(`${formatMinutes(focusMinutes)} Lock-In`);
    energyCitations.push('Focus');
  } else if (deepWorkMacMinutes > 0) {
    energyParts.push(`${formatMinutes(deepWorkMacMinutes)} Mac deep work`);
    energyCitations.push('Mac');
  }
  if (workouts.length > 0) {
    energyParts.push(workouts.map((w) => w.title).slice(0, 2).join(', '));
    energyCitations.push('Workout');
  }
  const energyText =
    energyParts.length > 0
      ? `${energyParts.join(' · ')}.`
      : 'No biometrics or focus blocks synced yet for this day.';

  const tomorrowCitations: string[] = [];
  let tomorrowText: string;
  if (openMits.length > 0) {
    tomorrowCitations.push('MIT');
    tomorrowText = `Carry forward or trim: ${openMits.slice(0, 2).map((t) => `“${t.title}”`).join(', ')}.`;
  } else if (recoveryScore != null && recoveryScore < 34) {
    tomorrowCitations.push('WHOOP');
    tomorrowText = 'Protect sleep tonight — cap tomorrow at 1–2 MITs until HRV rebounds.';
  } else {
    tomorrowText = 'Pick tomorrow’s #1 MIT before closing the lid so morning starts zero-friction.';
  }

  const bullets: DailyEvidenceBullet[] = [
    { label: 'Shipped', text: shippedText, citations: shippedCitations },
    { label: 'Energy & Focus', text: energyText, citations: energyCitations },
    { label: 'Tomorrow', text: tomorrowText, citations: tomorrowCitations },
  ];

  const markdownDraft = [
    `### Today in Review (${dayDate})`,
    ...bullets.map((b) => `- **${b.label}:** ${b.text}`),
  ].join('\n');

  // Decisions due for review on or before dayDate
  const dueDecisions = (data.decisions ?? []).filter(
    (d) => d.status === 'open' && d.review_date != null && d.review_date <= dayDate,
  );

  // Calm 1-line "On This Day" memory callback (30d, 90d, or 7d ago)
  let onThisDay: OnThisDayCallback | null = null;
  const lookbacks: Array<{ days: number; label: string }> = [
    { days: 30, label: '30 days ago' },
    { days: 90, label: '90 days ago' },
    { days: 7, label: '7 days ago' },
  ];
  for (const lb of lookbacks) {
    const targetDay = shiftDayDate(dayDate, -lb.days);
    const past = data.dailyEntries.find((e) => e.day_date === targetDay);
    if (!past) continue;
    const raw =
      past.quick_notes.map((n) => n.text.trim()).find(Boolean) ??
      past.journal_markdown
        .split('\n')
        .map((l) => l.replace(/^[-*#\s]+/, '').trim())
        .find((l) => l.length > 10);
    if (raw) {
      onThisDay = {
        label: lb.label,
        dayDate: targetDay,
        excerpt: raw.length > 120 ? `${raw.slice(0, 119).trimEnd()}…` : raw,
      };
      break;
    }
  }

  return {
    dayDate,
    completedTasksCount: completedTasks.length,
    mitCompletedCount: mitCompleted.length,
    mitPlannedCount: todayMits.length,
    focusMinutes,
    deepWorkMacMinutes,
    workoutsCount: workouts.length,
    recoveryScore,
    sleepMinutes,
    bullets,
    markdownDraft,
    dueDecisions,
    onThisDay,
  };
}
