'use client';

import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  MONO_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import {
  formatBottleAmount,
  formatBottleCount,
  formatBottlesLabel,
  formatLiters,
  getClientTodayDate,
  getHourInTimeZone,
} from '@/lib/format';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function middayExpectedBottles(hour: number, goalBottles: number): number {
  const fraction = clamp((hour - 8) / 14, 0, 1);
  return Math.round(fraction * goalBottles * 2) / 2;
}

interface WaterBottleCardProps {
  dayDate?: string;
  variant?: 'card' | 'inline';
}

export function WaterBottleCard({ dayDate, variant = 'card' }: WaterBottleCardProps) {
  const { data } = useOSData();
  const { logWater, undoWater } = useOSActions();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!data) return null;

  const targetDay = dayDate || getClientTodayDate(data.timezone);
  const bottleSizeMl = data.hydration.bottleSizeMl || 500;
  const halfBottleMl = Math.max(50, Math.round(bottleSizeMl / 2));
  const goalBottles = data.hydration.goalBottles || 7;
  const goalMl = bottleSizeMl * goalBottles;
  const dayMl = data.hydration.byDay[targetDay] ?? 0;

  const dayLogs = data.hydration.logs.filter((l) => l.day_date === targetDay);
  const lastLog = dayLogs[0] ?? null;

  const filledExact = Math.max(0, dayMl) / bottleSizeMl;
  const overflowBottles = filledExact > goalBottles ? filledExact - goalBottles : 0;
  const overflowLabel =
    overflowBottles >= 0.25 ? `+${formatBottleCount(overflowBottles * bottleSizeMl, bottleSizeMl)}` : null;

  const progressText = `${(Math.round(filledExact * 2) / 2).toString()} of ${goalBottles} bottles`;

  const viewingToday = !dayDate || dayDate === data.todayDate;
  const localHour = getHourInTimeZone(new Date(), data.timezone);
  const expectedBottles = middayExpectedBottles(localHour, goalBottles);
  const showPaceCue =
    viewingToday &&
    localHour >= 12 &&
    localHour < 23 &&
    dayMl < goalMl &&
    expectedBottles - filledExact >= 0.5;
  const paceCue = showPaceCue ? (
    <p className="font-mono text-[12px] text-on-surface-muted tabular-nums">
      Pace ·{' '}
      <span className="text-water-cyan">{formatBottleCount(dayMl, bottleSizeMl)}</span> of{' '}
      {formatBottleCount(expectedBottles * bottleSizeMl, bottleSizeMl)} expected
    </p>
  ) : null;

  function handleAdd(amountMl: number) {
    setError(null);
    const label = formatBottleAmount(amountMl, bottleSizeMl);
    setNotice(`Added ${label}.`);
    void logWater(amountMl, dayDate).then((res) => {
      if (!res.ok) {
        setError(res.error || 'Could not save water entry.');
      }
    });
  }

  function handleUndo() {
    if (!lastLog) return;
    setError(null);
    const label = formatBottleAmount(lastLog.amount_ml, bottleSizeMl);
    setNotice(`Removed ${label}.`);
    void undoWater(dayDate).then((res) => {
      if (!res.ok) {
        setError(res.error || 'Could not undo water entry.');
      }
    });
  }

  const segmentList = Array.from({ length: goalBottles }, (_, idx) => {
    const rem = filledExact - idx;
    if (rem >= 0.85) return 'full' as const;
    if (rem >= 0.35) return 'half' as const;
    return 'empty' as const;
  });

  if (variant === 'inline') {
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-outline-subtle bg-surface-container-low p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono text-[14px] font-medium text-water-cyan tabular-nums">
                {formatBottlesLabel(dayMl, goalBottles, bottleSizeMl)}
              </span>
              <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                {formatLiters(dayMl)} of {formatLiters(goalMl)}
              </span>
            </div>
            {paceCue}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleAdd(bottleSizeMl)}
              className={`${SECONDARY_PILL_CLASS} px-3`}
            >
              +1 Bottle
            </button>
            <button
              type="button"
              onClick={() => handleAdd(halfBottleMl)}
              className={`${SECONDARY_PILL_CLASS} px-3 font-mono tabular-nums`}
            >
              +½
            </button>
            {lastLog ? (
              <button
                type="button"
                onClick={handleUndo}
                aria-label={`Undo ${formatBottleAmount(lastLog.amount_ml, bottleSizeMl)}`}
                className={`inline-flex min-h-11 items-center gap-1 rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <Undo2 className="h-3 w-3" aria-hidden="true" />
                <span>Undo</span>
              </button>
            ) : null}
          </div>
        </div>

        <div
          role="progressbar"
          aria-label="Water bottles"
          aria-valuemin={0}
          aria-valuemax={goalBottles}
          aria-valuenow={Math.min(goalBottles, Math.round(filledExact * 10) / 10)}
          aria-valuetext={progressText}
          className="flex items-center gap-1"
        >
          <div className="flex flex-1 items-center gap-1">
            {segmentList.map((state, idx) => (
              <div
                key={idx}
                className="relative h-2.5 flex-1 overflow-hidden rounded-sm border border-outline-subtle bg-surface-container-high"
              >
                <div
                  className="absolute inset-y-0 left-0 bg-water-cyan transition-[width] duration-150 ease-out"
                  style={{ width: state === 'full' ? '100%' : state === 'half' ? '50%' : '0%' }}
                />
              </div>
            ))}
          </div>
          {overflowLabel ? (
            <span className="font-mono text-[11px] text-water-cyan tabular-nums">
              {overflowLabel}
            </span>
          ) : null}
        </div>
        <p role="status" className="sr-only">
          {notice}
        </p>
        {error ? (
          <p role="alert" className="font-body text-[12px] text-on-surface-variant">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  // Primary Card variant (Home)
  const useCompactBar = goalBottles > 10;

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Water</h2>
        {lastLog ? (
          <button
            type="button"
            onClick={handleUndo}
            className={`-my-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <Undo2 className="h-3 w-3" aria-hidden="true" />
            <span>Undo {formatBottleAmount(lastLog.amount_ml, bottleSizeMl)}</span>
          </button>
        ) : (
          <span className={MONO_CLASS}>{bottleSizeMl}ml bottle</span>
        )}
      </header>

      <div className="flex flex-col gap-0.5">
        <p className="font-headline text-[28px] leading-[34px] text-on-surface tabular-nums">
          {formatBottlesLabel(dayMl, goalBottles, bottleSizeMl)}
        </p>
        <p className={MONO_CLASS}>
          {formatLiters(dayMl)} of {formatLiters(goalMl)}
        </p>
        {paceCue}
      </div>

      {useCompactBar ? (
        <div
          role="progressbar"
          aria-label="Daily water bottles"
          aria-valuemin={0}
          aria-valuemax={goalBottles}
          aria-valuenow={Math.min(goalBottles, Math.round(filledExact * 10) / 10)}
          aria-valuetext={progressText}
          className="flex items-center gap-2"
        >
          <div className="flex flex-1 items-center gap-1.5">
            {segmentList.map((state, idx) => (
              <div
                key={idx}
                className="relative h-3 flex-1 overflow-hidden rounded-sm border border-outline-subtle bg-surface-container-high"
              >
                <div
                  className="absolute inset-x-0 bottom-0 bg-water-cyan transition-[height] duration-150 ease-out"
                  style={{
                    height: state === 'full' ? '100%' : state === 'half' ? '50%' : '0%',
                  }}
                />
              </div>
            ))}
          </div>
          {overflowLabel ? (
            <span className="shrink-0 font-mono text-[12px] text-water-cyan tabular-nums">
              {overflowLabel}
            </span>
          ) : null}
        </div>
      ) : (
        <div
          role="progressbar"
          aria-label="Daily water bottles"
          aria-valuemin={0}
          aria-valuemax={goalBottles}
          aria-valuenow={Math.min(goalBottles, Math.round(filledExact * 10) / 10)}
          aria-valuetext={progressText}
          className="flex items-end gap-2"
        >
          <p className="sr-only" aria-live="polite">
            {progressText}
          </p>
          <div className="flex flex-1 items-end gap-1.5">
            {segmentList.map((state, idx) => (
              <div
                key={idx}
                className={`relative h-11 flex-1 overflow-hidden rounded-md border bg-surface-container-high ${
                  state === 'empty' ? 'border-outline-subtle' : 'border-water-cyan/40'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 bg-water-cyan shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-[height] duration-150 ease-out"
                  style={{ height: state === 'full' ? '100%' : state === 'half' ? '50%' : '0%' }}
                />
              </div>
            ))}
          </div>
          {overflowLabel ? (
            <span className="shrink-0 font-mono text-[12px] text-water-cyan tabular-nums">
              {overflowLabel}
            </span>
          ) : null}
        </div>
      )}

      <footer className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => handleAdd(bottleSizeMl)}
          className={`${PRIMARY_PILL_CLASS} flex-[2]`}
        >
          +1 Bottle
        </button>
        <button
          type="button"
          onClick={() => handleAdd(halfBottleMl)}
          aria-label={`Add half bottle (${halfBottleMl}ml)`}
          className={`${SECONDARY_PILL_CLASS} flex-1 font-mono tabular-nums`}
        >
          +½
        </button>
      </footer>

      <p role="status" className="sr-only">
        {notice}
      </p>
      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
    </article>
  );
}
