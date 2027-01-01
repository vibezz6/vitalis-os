'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import {
  formatMinutes,
  formatTimeShort,
  getRecoveryColorClass,
} from '@/lib/format';
import { toNum } from '@/lib/math';
import type { DaySummary, OSPayload } from '@/types/os';

export function JournalDayContextLine({
  day,
  timezone,
  simpleMode,
}: {
  day: DaySummary;
  data?: OSPayload;
  timezone: string;
  simpleMode: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  const recovery = toNum(day.whoop?.recovery_score);
  const sleep = toNum(day.whoop?.sleep_duration_min);
  const strain = toNum(day.whoop?.strain);
  const hrv = toNum(day.whoop?.hrv_rmssd_milli);
  const rhr = toNum(day.whoop?.resting_heart_rate);

  const hasDetailEvents =
    day.studySessions.length > 0 ||
    day.workoutSessions.length > 0 ||
    day.whoopWorkouts.length > 0 ||
    day.tasksCompleted.length > 0 ||
    hrv != null ||
    rhr != null ||
    strain != null;

  const summaryParts: Array<{ key: string; node: React.ReactNode }> = [];
  if (recovery != null) {
    summaryParts.push({
      key: 'recovery',
      node: (
        <span className={getRecoveryColorClass(recovery)}>
          {Math.round(recovery)}% Recovery
        </span>
      ),
    });
  }
  if (sleep != null) {
    summaryParts.push({
      key: 'sleep',
      node: <span>{formatMinutes(sleep)} Sleep</span>,
    });
  }
  if (day.focusMinutes > 0) {
    summaryParts.push({
      key: 'focus',
      node: <span>{formatMinutes(day.focusMinutes)} Lock-In</span>,
    });
  }
  if (!simpleMode && day.tasksCompletedCount > 0) {
    summaryParts.push({
      key: 'tasks',
      node: (
        <span>
          {day.tasksCompletedCount} {day.tasksCompletedCount === 1 ? 'task' : 'tasks'} done
        </span>
      ),
    });
  }
  if (!simpleMode && (day.workoutSessions.length > 0 || day.whoopWorkouts.length > 0)) {
    const workoutName =
      day.workoutSessions[0]?.title || day.whoopWorkouts[0]?.sport_name || 'Workout';
    summaryParts.push({
      key: 'workout',
      node: <span>{workoutName}</span>,
    });
  }

  if (summaryParts.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[12px] leading-5 tabular-nums text-on-surface-muted">
        {summaryParts.map((part, idx) => (
          <span key={part.key} className="inline-flex items-center gap-2">
            {idx > 0 ? <span aria-hidden="true">·</span> : null}
            {part.node}
          </span>
        ))}

        {!simpleMode && hasDetailEvents ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className={`ml-1 inline-flex min-h-8 items-center gap-1 rounded-full px-2 font-body text-[11px] text-on-surface-muted transition-colors hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <span>{expanded ? 'Less' : 'Day log'}</span>
            <ChevronDown
              className={`h-3 w-3 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        ) : null}
      </div>

      {!simpleMode && expanded ? (
        <div className="flex flex-col gap-2.5 rounded-xl border border-outline-subtle bg-surface-container-low/70 px-4 py-3 font-body text-[13px] text-on-surface-variant">
          {hrv != null || rhr != null || strain != null ? (
            <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
              {[
                hrv != null ? `HRV ${Math.round(hrv)} ms` : null,
                rhr != null ? `RHR ${Math.round(rhr)} bpm` : null,
                strain != null ? `Strain ${strain.toFixed(1)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}

          {day.studySessions.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {day.studySessions.map((s) => (
                <li key={s.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="truncate text-on-surface">
                    {s.subject}
                    {s.topic ? ` — ${s.topic}` : ''}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {formatMinutes(s.duration_min)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          {day.workoutSessions.length > 0 || day.whoopWorkouts.length > 0 ? (
            <ul className="flex flex-col gap-1 border-t border-outline-subtle pt-2">
              {day.workoutSessions.map((w) => (
                <li key={w.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="truncate text-on-surface">{w.title}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {w.sets.length} sets · {formatTimeShort(w.started_at, timezone)}
                  </span>
                </li>
              ))}
              {day.whoopWorkouts.map((w) => (
                <li key={w.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="truncate text-on-surface">{w.sport_name || 'WHOOP Workout'}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-on-surface-muted">
                    {w.strain != null ? `${Number(w.strain).toFixed(1)} strain` : ''}
                    {w.duration_min != null ? ` · ${formatMinutes(w.duration_min)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          {day.tasksCompleted.length > 0 ? (
            <ul className="flex flex-col gap-1 border-t border-outline-subtle pt-2">
              {day.tasksCompleted.slice(0, 6).map((t) => (
                <li key={t.id} className="flex items-baseline gap-2 text-[12px] text-on-surface-variant">
                  <span className="font-mono text-[11px] text-on-surface-muted">✓</span>
                  <span className="truncate">{t.title}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
