'use client';

import { useMemo, useState } from 'react';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateLong, formatMinutes, getRecoveryColorClass } from '@/lib/format';
import type { DaySummary } from '@/types/os';

type HeatmapMode = 'recovery' | 'protocol' | 'focus';

const WEEKS = 13;
const DAYS_PER_WEEK = 7;
const WINDOW_DAYS = WEEKS * DAYS_PER_WEEK;
const WEEKDAY_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
const MODES: Array<{ id: HeatmapMode; label: string }> = [
  { id: 'recovery', label: 'Recovery' },
  { id: 'protocol', label: 'Habits' },
  { id: 'focus', label: 'Focus' },
];

const NO_DATA = 'bg-surface-container-low';
const RECOVERY_GREEN = '#1FD66C';
const RECOVERY_AMBER = '#F59E0B';
const RECOVERY_RED = '#EF4444';
const MONO_STEPS = [
  'bg-surface-container-low',
  'bg-surface-container-high',
  'bg-outline',
  'bg-on-surface-muted',
  'bg-on-surface',
] as const;

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const PANEL =
  'min-w-0 rounded-2xl border border-outline-subtle bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const GRID_ROWS = { gridTemplateRows: 'repeat(7, minmax(0, 1fr))' } as const;

function weekdayIndex(dayDate: string): number {
  const dt = new Date(`${dayDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return 0;
  return dt.getUTCDay();
}

function formatHeatmapDate(dayDate: string): string {
  const dt = new Date(`${dayDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dayDate;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function recoveryScore(day: DaySummary | undefined): number | null {
  const raw = day?.whoop?.recovery_score;
  if (raw == null) return null;
  return Number.isFinite(raw) ? raw : null;
}

function hasExemptHabitDay(day: DaySummary | undefined): boolean {
  if (!day) return false;
  return day.habitLogs.some((log) => log.exempt_reason != null && !log.completed);
}

function habitsCopy(day: DaySummary | undefined): string {
  if (!day) return '—';
  if (day.habitLoggedCount <= 0) {
    return hasExemptHabitDay(day) ? 'Rest' : '—';
  }
  const exemptSuffix = hasExemptHabitDay(day) ? ' · rest' : '';
  return `${day.habitCompletedCount}/${day.habitLoggedCount}${exemptSuffix}`;
}

function focusCopy(day: DaySummary | undefined): string {
  if (!day || day.focusMinutes <= 0) return '—';
  return formatMinutes(day.focusMinutes);
}

function recoveryCopy(score: number | null): string {
  return score == null ? '—' : `${Math.round(score)}%`;
}

function recoveryFill(score: number | null): { className: string; hex?: string } {
  if (score == null) return { className: NO_DATA };
  if (score >= 67) return { className: '', hex: RECOVERY_GREEN };
  if (score >= 34) return { className: '', hex: RECOVERY_AMBER };
  return { className: '', hex: RECOVERY_RED };
}

const EXEMPT_HATCH_BG =
  'repeating-linear-gradient(135deg, rgba(255,255,255,0.22) 0px, rgba(255,255,255,0.22) 2px, transparent 2px, transparent 5px)';

function protocolFill(day: DaySummary | undefined): { className: string; hatch?: boolean } {
  const exempt = hasExemptHabitDay(day);
  if (!day || day.habitLoggedCount <= 0 || day.habitCompletionRate == null) {
    return { className: NO_DATA, hatch: exempt };
  }
  const rate = day.habitCompletionRate;
  if (rate <= 0) return { className: MONO_STEPS[1], hatch: exempt };
  if (rate < 0.34) return { className: MONO_STEPS[1], hatch: exempt };
  if (rate < 0.67) return { className: MONO_STEPS[2], hatch: exempt };
  if (rate < 1) return { className: MONO_STEPS[3], hatch: exempt };
  return { className: MONO_STEPS[4], hatch: exempt };
}

function focusFill(day: DaySummary | undefined, peakFocus: number): { className: string } {
  const minutes = day?.focusMinutes ?? 0;
  if (minutes <= 0) return { className: NO_DATA };
  const scale = Math.max(peakFocus, 1);
  const t = minutes / scale;
  if (t < 0.25) return { className: MONO_STEPS[1] };
  if (t < 0.5) return { className: MONO_STEPS[2] };
  if (t < 0.75) return { className: MONO_STEPS[3] };
  return { className: MONO_STEPS[4] };
}

function cellFill(
  mode: HeatmapMode,
  day: DaySummary | undefined,
  peakFocus: number,
): { className: string; hex?: string; hatch?: boolean } {
  if (mode === 'recovery') return recoveryFill(recoveryScore(day));
  if (mode === 'protocol') return protocolFill(day);
  return focusFill(day, peakFocus);
}

function dayAriaLabel(dayDate: string, day: DaySummary | undefined): string {
  return `${formatDateLong(dayDate)}, Recovery ${recoveryCopy(recoveryScore(day))}, Habits ${habitsCopy(day)}, Focus ${focusCopy(day)}`;
}

function modePillClass(active: boolean): string {
  return `inline-flex min-h-9 items-center rounded-full px-3.5 font-body text-[13px] font-medium transition-colors duration-100 ${FOCUS} ${
    active ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-muted hover:text-on-surface'
  }`;
}

export function ConsistencyHeatmap({
  dayArchive,
  todayDate,
  selectedDate,
  onSelectDate,
}: {
  dayArchive: DaySummary[];
  todayDate: string;
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
}) {
  const [mode, setMode] = useState<HeatmapMode>('recovery');
  const [previewDate, setPreviewDate] = useState<string | null>(null);

  const byDate = useMemo(() => {
    const map = new Map<string, DaySummary>();
    for (const day of dayArchive) {
      if (!map.has(day.dayDate)) map.set(day.dayDate, day);
    }
    return map;
  }, [dayArchive]);

  const windowStart = shiftDayDate(todayDate, -(WINDOW_DAYS - 1));
  const dates = useMemo(
    () => Array.from({ length: WINDOW_DAYS }, (_, index) => shiftDayDate(windowStart, index)),
    [windowStart],
  );
  const startWeekday = weekdayIndex(windowStart);
  const weekdayLabels = Array.from(
    { length: DAYS_PER_WEEK },
    (_, row) => WEEKDAY_SHORT[(startWeekday + row) % DAYS_PER_WEEK],
  );

  const peakFocus = useMemo(() => {
    let peak = 0;
    for (const date of dates) {
      peak = Math.max(peak, byDate.get(date)?.focusMinutes ?? 0);
    }
    return peak;
  }, [byDate, dates]);

  const summaryDate = previewDate ?? selectedDate ?? todayDate;
  const summaryDay = byDate.get(summaryDate);
  const summaryRecovery = recoveryScore(summaryDay);
  const modeLabel = MODES.find((item) => item.id === mode)?.label ?? 'Recovery';

  return (
    <section aria-labelledby="consistency-heatmap" className={`${PANEL} flex flex-col gap-4 p-5 sm:p-6`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="consistency-heatmap" className="font-headline text-[20px] leading-[26px] text-on-surface text-balance">
            Consistency
          </h2>
          <p className={LABEL}>Last 91 days · Recovery, habits, and focus</p>
        </div>
        <div
          role="group"
          aria-label="Heatmap metric"
          className="inline-flex items-center gap-0.5 rounded-full border border-outline-subtle bg-surface p-1"
        >
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              onClick={() => setMode(item.id)}
              className={modePillClass(mode === item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <div className="flex min-w-max gap-2">
          <div
            className="grid shrink-0 gap-1.5 font-mono text-[10px] leading-none text-on-surface-muted tabular-nums"
            style={GRID_ROWS}
            aria-hidden="true"
          >
            {weekdayLabels.map((label, index) => (
              <span key={`${label}-${index}`} className="flex min-h-11 items-center sm:min-h-3.5">
                {label}
              </span>
            ))}
          </div>
          <div
            role="group"
            aria-label={`${modeLabel} consistency over the last 91 days`}
            className="grid grid-flow-col gap-1.5"
            style={{
              ...GRID_ROWS,
              gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))`,
            }}
            onMouseLeave={() => setPreviewDate(null)}
          >
            {dates.map((date) => {
              const day = byDate.get(date);
              const selected = selectedDate === date;
              const isToday = date === todayDate;
              const fill = cellFill(mode, day, peakFocus);
              return (
                <button
                  key={date}
                  type="button"
                  aria-label={dayAriaLabel(date, day)}
                  aria-pressed={selected}
                  aria-controls="charts-day-telemetry-drawer"
                  onClick={() => onSelectDate(date)}
                  onMouseEnter={() => setPreviewDate(date)}
                  onFocus={() => setPreviewDate(date)}
                  onBlur={() =>
                    setPreviewDate((current) => (current === date ? null : current))
                  }
                  className={`min-h-11 min-w-11 rounded-[3px] transition-opacity duration-100 sm:h-3.5 sm:w-3.5 sm:min-h-0 sm:min-w-0 ${FOCUS} ${
                    selected ? 'ring-1 ring-on-surface ring-offset-1 ring-offset-surface' : ''
                  } ${isToday && !selected ? 'ring-1 ring-outline' : ''} ${fill.className}`}
                  style={
                    fill.hex
                      ? { backgroundColor: fill.hex }
                      : fill.hatch
                        ? { backgroundImage: EXEMPT_HATCH_BG }
                        : undefined
                  }
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Non-overlapping inline readout & color legend */}
      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline-subtle/70 bg-surface-container-low/75 px-3.5 py-2.5">
        <p
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-on-surface-variant"
        >
          <span className="font-medium text-on-surface">{formatHeatmapDate(summaryDate)}</span>
          <span className={summaryRecovery != null ? getRecoveryColorClass(summaryRecovery) : 'text-on-surface-muted'}>
            Recovery {recoveryCopy(summaryRecovery)}
          </span>
          <span>Habits {habitsCopy(summaryDay)}</span>
          <span>Focus {focusCopy(summaryDay)}</span>
        </p>

        {mode === 'recovery' ? (
          <div className="flex items-center gap-2.5 font-body text-[11px] text-on-surface-muted" aria-hidden="true">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-recovery-red" />
              Red
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-recovery-amber" />
              Amber
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-recovery-green" />
              Green
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 font-body text-[11px] text-on-surface-muted" aria-hidden="true">
            <span>Less</span>
            {MONO_STEPS.map((cls) => (
              <span key={cls} className={`h-2.5 w-2.5 rounded-[2px] ${cls}`} />
            ))}
            <span>More</span>
            {mode === 'protocol' ? (
              <span className="ml-2 inline-flex items-center gap-1">
                <span
                  className="h-2.5 w-2.5 rounded-[2px] bg-surface-container-low"
                  style={{ backgroundImage: EXEMPT_HATCH_BG }}
                />
                Rest
              </span>
            ) : null}
          </div>
        )}
      </footer>
    </section>
  );
}
