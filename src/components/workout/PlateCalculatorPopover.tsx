'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { LoadType } from '@/types/os';

const PLATE_DENOMS = [45, 35, 25, 10, 5, 2.5] as const;
const BAR_PRESETS = [45, 35, 15, 0] as const;
const HANDLE_PRESETS = [0, 5] as const;

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';

export interface PlateBreakdown {
  perSide: Array<{ weight: number; count: number }>;
  exactTotalLb: number;
  remainderLb: number;
}

function roundLb(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatLb(value: number): string {
  const rounded = roundLb(value);
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function greedyPlates(loadLb: number): { plates: Array<{ weight: number; count: number }>; loaded: number } {
  let remaining = Math.max(0, roundLb(loadLb));
  const plates: Array<{ weight: number; count: number }> = [];
  for (const weight of PLATE_DENOMS) {
    const count = Math.floor((remaining + 1e-9) / weight);
    if (count > 0) {
      plates.push({ weight, count });
      remaining = roundLb(remaining - count * weight);
    }
  }
  return { plates, loaded: roundLb(Math.max(0, loadLb) - Math.max(0, remaining)) };
}

function defaultBarLb(loadType: LoadType): number {
  return loadType === 'total' ? 45 : 0;
}

/**
 * Greedy plate math for barbell totals, belt-added loads, and per-hand dumbbells.
 * `perSide` is the plate stack for one barbell/dumbbell side, or the single stack
 * for added belt loads and fixed (0 lb handle) dumbbells.
 */
export function calculatePlates(targetLb: number, barLb: number, loadType: LoadType): PlateBreakdown {
  const target = Number.isFinite(targetLb) ? Math.max(0, targetLb) : 0;
  const fallbackBar = defaultBarLb(loadType);
  const bar = Number.isFinite(barLb) ? Math.max(0, barLb) : fallbackBar;

  if (loadType === 'added' || loadType === 'bodyweight') {
    const { plates, loaded } = greedyPlates(target);
    return {
      perSide: plates,
      exactTotalLb: loaded,
      remainderLb: roundLb(Math.max(0, target - loaded)),
    };
  }

  if (loadType === 'per_hand') {
    const plateLoad = Math.max(0, target - bar);
    if (bar > 0) {
      const { plates, loaded } = greedyPlates(plateLoad / 2);
      const exactTotalLb = roundLb(bar + loaded * 2);
      return {
        perSide: plates,
        exactTotalLb,
        remainderLb: roundLb(Math.max(0, target - exactTotalLb)),
      };
    }
    const { plates, loaded } = greedyPlates(plateLoad);
    return {
      perSide: plates,
      exactTotalLb: loaded,
      remainderLb: roundLb(Math.max(0, target - loaded)),
    };
  }

  if (target <= bar) {
    return { perSide: [], exactTotalLb: bar, remainderLb: 0 };
  }

  const { plates, loaded } = greedyPlates((target - bar) / 2);
  const exactTotalLb = roundLb(bar + loaded * 2);
  return {
    perSide: plates,
    exactTotalLb,
    remainderLb: roundLb(Math.max(0, target - exactTotalLb)),
  };
}

function formatPlatePills(perSide: Array<{ weight: number; count: number }>): string {
  if (perSide.length === 0) return 'No plates';
  return perSide.map((plate) => `${plate.count}×${formatLb(plate.weight)}`).join(' · ');
}

function stackSuffix(loadType: LoadType, barLb: number): string {
  if (loadType === 'total') return ' / side';
  if (loadType === 'per_hand' && barLb > 0) return ' / side';
  if (loadType === 'per_hand') return ' / hand';
  return '';
}

export function PlateCalculatorPopover({
  weightLb,
  loadType,
  exerciseName,
}: {
  weightLb: number;
  loadType: LoadType;
  exerciseName?: string;
}) {
  const uid = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<{ loadType: LoadType; barLb: number }>(() => ({
    loadType,
    barLb: defaultBarLb(loadType),
  }));
  const barLb = preset.loadType === loadType ? preset.barLb : defaultBarLb(loadType);

  function chooseBar(nextBar: number) {
    setPreset({ loadType, barLb: nextBar });
  }

  useEffect(() => {
    if (!open) return;

    const closeAndRestore = () => {
      setOpen(false);
      triggerRef.current?.focus();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeAndRestore();
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const breakdown = calculatePlates(weightLb, barLb, loadType);
  const pills = formatPlatePills(breakdown.perSide);
  const suffix = stackSuffix(loadType, barLb);
  const presets = loadType === 'per_hand' ? HANDLE_PRESETS : loadType === 'total' ? BAR_PRESETS : null;
  const presetLabel = loadType === 'per_hand' ? 'Handle' : 'Bar';
  const belowBar = loadType === 'total' && weightLb < barLb;
  const title = exerciseName ? `Plate calculator for ${exerciseName}` : 'Plate calculator';

  return (
    <div className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={`${uid}-plates`}
        aria-haspopup="dialog"
        aria-label={title}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
      >
        Plates
      </button>
      {open ? (
        <div
          ref={popoverRef}
          id={`${uid}-plates`}
          role="dialog"
          aria-label={title}
          className="absolute left-0 top-[calc(100%+0.35rem)] z-30 w-[min(22rem,calc(100vw-4.5rem))] rounded-2xl border border-outline bg-surface-container p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="font-body text-[13px] text-on-surface">Plate calculator</p>
              <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
                {loadType === 'per_hand'
                  ? `${formatLb(weightLb)} lb / hand`
                  : loadType === 'added'
                    ? `+${formatLb(weightLb)} lb`
                    : `${formatLb(weightLb)} lb total`}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close plate calculator"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>

          {presets ? (
            <div className="mt-2 flex flex-col gap-1.5">
              <p className="font-body text-xs text-on-surface-muted">{presetLabel}</p>
              <div role="group" aria-label={`${presetLabel} weight presets`} className="flex flex-wrap gap-1.5">
                {presets.map((option) => {
                  const active = barLb === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => chooseBar(option)}
                      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3 font-mono text-[12px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS} ${
                        active
                          ? 'border-outline bg-surface-container-high text-on-surface'
                          : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="mt-3 flex flex-col gap-1.5">
            {belowBar ? (
              <p className="font-body text-[13px] text-on-surface-variant">Target is below bar weight.</p>
            ) : (
              <>
                {breakdown.perSide.length > 0 ? (
                  <ol className="mt-3 flex items-end justify-center gap-1" aria-label="Plates per side">
                    {breakdown.perSide.flatMap((plate) =>
                      Array.from({ length: plate.count }, (_, i) => (
                        <li
                          key={`${plate.weight}-${i}`}
                          className="flex w-7 items-center justify-center rounded-sm border border-outline bg-surface-container-high font-mono text-[10px] tabular-nums text-on-surface"
                          style={{ height: `${28 + plate.weight * 0.7}px` }}
                        >
                          {formatLb(plate.weight)}
                        </li>
                      )),
                    )}
                  </ol>
                ) : null}
                <p className="mt-2 text-center font-mono text-[12px] tabular-nums text-on-surface-variant">
                  {pills}
                  {breakdown.perSide.length > 0 ? suffix : ''}
                </p>
              </>
            )}
            <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
              Loaded {formatLb(breakdown.exactTotalLb)} lb
              {breakdown.remainderLb > 0 ? ` · Remainder ${formatLb(breakdown.remainderLb)} lb` : ''}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
