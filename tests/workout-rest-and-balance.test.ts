import { describe, expect, it } from 'vitest';
import { muscleBalanceHint } from '@/components/workout/MuscleBalanceStrip';
import {
  REST_PRESETS_SEC,
  clampRestTarget,
  shouldStartRestOnSet,
} from '@/components/workout/RestTimerBar';
import type { MuscleGroup, MuscleRecency } from '@/types/os';

const MUSCLE_GROUPS: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];

function makeRecency(
  overrides: Partial<Record<MuscleGroup, Partial<MuscleRecency>>> = {},
): Record<MuscleGroup, MuscleRecency> {
  const recency = {} as Record<MuscleGroup, MuscleRecency>;
  for (const group of MUSCLE_GROUPS) {
    recency[group] = {
      group,
      label: group,
      daysSinceTrained: 1,
      hoursSinceTrained: 24,
      lastTrainedDate: '2026-12-30',
      recentSets7d: 8,
      ...overrides[group],
    };
  }
  return recency;
}

describe('shouldStartRestOnSet', () => {
  it('starts rest only when a working set transitions to done', () => {
    expect(shouldStartRestOnSet(false, true, false)).toBe(true);
  });

  it('does not start rest for warm-up sets', () => {
    expect(shouldStartRestOnSet(false, true, true)).toBe(false);
  });

  it('does not start rest when un-checking a set', () => {
    expect(shouldStartRestOnSet(true, false, false)).toBe(false);
    expect(shouldStartRestOnSet(true, false, true)).toBe(false);
  });
});

describe('clampRestTarget', () => {
  it('clamps to the 15 and 600 second bounds', () => {
    expect(clampRestTarget(15)).toBe(15);
    expect(clampRestTarget(14)).toBe(15);
    expect(clampRestTarget(0)).toBe(15);
    expect(clampRestTarget(600)).toBe(600);
    expect(clampRestTarget(601)).toBe(600);
    expect(clampRestTarget(900)).toBe(600);
  });
});

describe('REST_PRESETS_SEC', () => {
  it('exposes the 60 / 90 / 120 / 180 rest presets', () => {
    expect([...REST_PRESETS_SEC]).toEqual([60, 90, 120, 180]);
  });
});

describe('muscleBalanceHint', () => {
  it('reports empty 7-day volume before recovery zoning', () => {
    const recency = makeRecency({
      chest: { recentSets7d: 0, daysSinceTrained: null },
      back: { recentSets7d: 0, daysSinceTrained: null },
      shoulders: { recentSets7d: 0, daysSinceTrained: null },
      arms: { recentSets7d: 0, daysSinceTrained: null },
      core: { recentSets7d: 0, daysSinceTrained: null },
      legs: { recentSets7d: 0, daysSinceTrained: null },
    });
    expect(muscleBalanceHint(recency, 82)).toBe('No working sets in the last 7 days.');
  });

  it('names rested groups on green recovery, including Legs', () => {
    const recency = makeRecency({
      legs: { recentSets7d: 0, daysSinceTrained: 4 },
    });
    const hint = muscleBalanceHint(recency, 80);
    expect(hint).toContain('Green recovery');
    expect(hint).toContain('Legs');
    expect(hint).toContain('ready for stimulus');
  });

  it('returns the amber recovery volume cue', () => {
    expect(muscleBalanceHint(makeRecency(), 50)).toBe(
      'Amber recovery — keep volume even; no extra sets.',
    );
  });

  it('returns the red recovery volume cue', () => {
    expect(muscleBalanceHint(makeRecency(), 20)).toBe(
      'Red recovery — favor rested groups; skip extra volume.',
    );
  });

  it('returns null for unknown recovery so the strip can show bars only', () => {
    expect(muscleBalanceHint(makeRecency(), null)).toBeNull();
  });
});
