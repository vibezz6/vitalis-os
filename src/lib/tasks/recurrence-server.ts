import { RRuleTemporal } from 'rrule-temporal';

export interface NextRecurrenceInput {
  /** Standard RFC 5545 RRULE string e.g. "FREQ=WEEKLY;BYDAY=MO,WE,FR" */
  rrule?: string | null;
  /** After-completion cadence (Todoist/Org-mode `every! N days`) */
  afterCompletionDays?: number | null;
  /** Logical completion/anchor calendar day (YYYY-MM-DD) */
  anchorDayDate: string;
  /** User IANA timezone e.g. "America/New_York" — preserves wall-clock across DST! */
  timeZone: string;
}

function addCalendarDays(dayDate: string, days: number): string {
  const [y, m, d] = dayDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function formatZdtDayDate(zdt: { year: number; month: number; day: number }): string {
  const y = String(zdt.year).padStart(4, '0');
  const m = String(zdt.month).padStart(2, '0');
  const d = String(zdt.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Server-side DST-safe recurrence expansion powered by `rrule-temporal` (0 KB client JS).
 * Supports both strict calendar RRULEs (preserving local calendar dates across DST shifts)
 * and after-completion cadences (`every! N days`).
 */
export function computeNextOccurrenceServer(input: NextRecurrenceInput): string | null {
  if (input.afterCompletionDays != null && input.afterCompletionDays > 0) {
    return addCalendarDays(input.anchorDayDate, Math.round(input.afterCompletionDays));
  }

  const rawRule = input.rrule?.trim();
  if (!rawRule) return null;

  const tz = input.timeZone || 'UTC';
  const normalizedRule = rawRule.toUpperCase().startsWith('RRULE:') ? rawRule : `RRULE:${rawRule}`;
  const dtStartCompact = input.anchorDayDate.replace(/-/g, '');
  const rruleString = `DTSTART;TZID=${tz}:${dtStartCompact}T090000\n${normalizedRule}`;

  try {
    const rule = new RRuleTemporal({ rruleString });
    // Start probing from anchor day UTC noon and advance until the resolved wall-clock
    // calendar date in `tz` is strictly greater than `anchorDayDate` (safe for UTC-12..UTC+14 & DST).
    let probe = new Date(`${input.anchorDayDate}T00:00:00Z`);
    for (let guard = 0; guard < 4; guard += 1) {
      const next = rule.next(probe, false);
      if (!next) return null;
      const candidateDay = formatZdtDayDate(next);
      if (candidateDay > input.anchorDayDate) {
        return candidateDay;
      }
      probe = new Date(next.epochMilliseconds + 1000);
    }
    return null;
  } catch {
    return null;
  }
}
