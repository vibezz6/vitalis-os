import type { SupabaseClient } from '@supabase/supabase-js';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import { computeNextOccurrenceServer } from '@/lib/tasks/recurrence-server';
import type { Database } from '@/types/database';

export type WeeklyRecurrenceClient = Pick<SupabaseClient<Database>, 'from'>;

export type RecurringTaskRow = {
  id: string;
  title: string;
  notes: string | null;
  scheduled_date: string | null;
  due_date: string | null;
  completed_day_date: string | null;
  goal_id: string | null;
  category: string | null;
  tags: string[] | null;
  sort_order: number | null;
  estimate_min: number | null;
  recur_rule: string | null;
  recur_weekday: number | null;
  recur_parent_id: string | null;
};

export function weekdayFromDayDate(dayDate: string): number {
  return new Date(`${dayDate}T12:00:00Z`).getUTCDay();
}

function maxDayDate(...dates: Array<string | null | undefined>): string | null {
  const present = dates.filter((value): value is string => Boolean(value));
  if (present.length === 0) return null;
  return present.reduce((latest, value) => (value > latest ? value : latest));
}

function nextWeeklyDateAfter(afterDate: string, weekday: number | null): string {
  if (weekday == null) return shiftDayDate(afterDate, 7);
  for (let offset = 1; offset <= 7; offset += 1) {
    const candidate = shiftDayDate(afterDate, offset);
    if (weekdayFromDayDate(candidate) === weekday) return candidate;
  }
  return shiftDayDate(afterDate, 7);
}

function dayDelta(fromDate: string, toDate: string): number {
  return Math.round(
    (Date.parse(`${toDate}T12:00:00Z`) - Date.parse(`${fromDate}T12:00:00Z`)) / 86_400_000,
  );
}

const ICAL_WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

async function loadUserTodayContext(
  supabase: WeeklyRecurrenceClient,
  userId: string,
): Promise<{ today: string; timeZone: string }> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle();
  const timeZone = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  return { today: formatDateInTimeZone(new Date(), timeZone), timeZone };
}

function computeWeeklyNextDate(
  task: RecurringTaskRow,
  today: string,
  timeZone: string,
  completedDayDate?: string | null,
): string {
  const afterDate =
    maxDayDate(task.scheduled_date, completedDayDate ?? task.completed_day_date, today) ?? today;
  const weekday = task.recur_weekday ?? weekdayFromDayDate(afterDate);
  const byDay = ICAL_WEEKDAYS[weekday] ?? 'MO';
  const temporalNext = computeNextOccurrenceServer({
    rrule: `FREQ=WEEKLY;BYDAY=${byDay}`,
    anchorDayDate: afterDate,
    timeZone,
  });
  return temporalNext ?? nextWeeklyDateAfter(afterDate, task.recur_weekday);
}

export async function spawnNextWeeklyTask(
  supabase: WeeklyRecurrenceClient,
  userId: string,
  task: RecurringTaskRow,
) {
  if (task.recur_rule !== 'weekly') return null;

  const { today, timeZone } = await loadUserTodayContext(supabase, userId);
  const nextDate = computeWeeklyNextDate(task, today, timeZone);
  const parentId = task.recur_parent_id ?? task.id;

  const { data: existing } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', userId)
    .eq('scheduled_date', nextDate)
    .or(`recur_parent_id.eq.${parentId},id.eq.${parentId}`)
    .limit(1)
    .maybeSingle();

  if (existing) return existing;

  const dueShift =
    task.due_date && task.scheduled_date
      ? dayDelta(task.scheduled_date, nextDate)
      : task.due_date
        ? dayDelta(task.completed_day_date || today, nextDate)
        : 0;

  const { data: spawned } = await supabase
    .from('tasks')
    .insert({
      user_id: userId,
      title: task.title,
      notes: task.notes,
      scheduled_date: nextDate,
      due_date: task.due_date ? shiftDayDate(task.due_date, dueShift) : null,
      is_priority: false,
      priority_slot: null,
      goal_id: task.goal_id,
      category: task.category,
      tags: task.tags ?? [],
      sort_order: task.sort_order ?? 0,
      estimate_min: task.estimate_min,
      recur_rule: 'weekly',
      recur_weekday: task.recur_weekday ?? weekdayFromDayDate(nextDate),
      recur_parent_id: parentId,
    })
    .select('*')
    .maybeSingle();

  return spawned;
}

export async function removeUntouchedWeeklySpawn(
  supabase: WeeklyRecurrenceClient,
  userId: string,
  task: RecurringTaskRow,
  completedDayDate: string,
): Promise<string | null> {
  if (task.recur_rule !== 'weekly') return null;

  const { today, timeZone } = await loadUserTodayContext(supabase, userId);
  const nextDate = computeWeeklyNextDate(task, today, timeZone, completedDayDate);
  const parentId = task.recur_parent_id ?? task.id;

  const { data: spawned } = await supabase
    .from('tasks')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'todo')
    .eq('recur_parent_id', parentId)
    .eq('scheduled_date', nextDate)
    .neq('id', task.id)
    .limit(1)
    .maybeSingle();

  if (!spawned) return null;

  const { error } = await supabase.from('tasks').delete().eq('id', spawned.id).eq('user_id', userId);
  if (error) return null;
  return spawned.id;
}
