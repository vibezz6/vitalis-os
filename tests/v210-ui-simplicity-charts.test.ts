import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeLockInRecoveryGuidance } from '@/lib/lockin/presets';

const ROOT = path.resolve(__dirname, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

describe('MalexOS v2.10 UI Polish, Simplicity, Writing Craft & /charts Overhaul', () => {
  it('collapses /charts into a single unified 3-way view control and respects Simple Mode', () => {
    const chartsPage = read('src/app/charts/page.tsx');
    expect(chartsPage).toContain('useSimpleMode');
    expect(chartsPage).toContain('Overview');
    expect(chartsPage).toContain('Deep Dive');
    expect(chartsPage).toContain('Experiments');
    // Second redundant tab switcher removed
    expect(chartsPage).not.toContain('Insights depth');
    expect(chartsPage).not.toContain('N-of-1 Lab');
  });

  it('unifies Obsidian surface tokens across Charts cards and eliminates overlapping heatmap tooltips', () => {
    const primitives = read('src/features/charts/chartPrimitives.tsx');
    expect(primitives).toContain('bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]');
    expect(primitives).toContain('export function SeriesArea');

    const heatmap = read('src/components/charts/ConsistencyHeatmap.tsx');
    expect(heatmap).toContain('bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]');
    expect(heatmap).not.toContain('absolute bottom-0');
    expect(heatmap).toContain("label: 'Habits'");

    const macCard = read('src/components/charts/MacFocusPhysiologyCard.tsx');
    expect(macCard).toContain('bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]');

    const experiments = read('src/components/charts/ExperimentsPanel.tsx');
    expect(experiments).toContain('bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]');
  });

  it('keeps SleepCard calm with progressive disclosure and Focus by Recovery human-readable', () => {
    const overview = read('src/features/charts/OverviewCharts.tsx');
    expect(overview).toContain('obsidian-disclosure');
    expect(overview).toContain('Sleep need &amp; timing details');
    expect(overview).toContain('SeriesArea');

    const correlation = read('src/features/charts/LockInRecoveryCorrelationCard.tsx');
    expect(correlation).toContain('Focus by Recovery');
    expect(correlation).toContain('computeZoneTakeaway');
    expect(correlation).not.toContain('human-declared study volume');
  });

  it('keeps Lock-In, Receipt, Attention, and Malex Math copy warm, plain-English, and free of engineering jargon', () => {
    const studio = read('src/features/lockin/LockInStudioHeader.tsx');
    expect(studio).toContain('Today’s Sessions');
    expect(studio).not.toContain('Human-Declared Ground Truth');
    expect(studio).not.toContain('CGEventSource');
    expect(studio).not.toContain('hook armed');

    const receipt = read('src/features/lockin/LockInReceiptDialog.tsx');
    expect(receipt).toContain('Session complete');
    expect(receipt).not.toContain('SESSION RECEIPT');
    expect(receipt).not.toContain('Verified Duration');

    const pulse = read('src/features/lockin/AttentionPulseCard.tsx');
    expect(pulse).toContain('Mac Today');
    expect(pulse).toContain('/charts?view=deep');
    expect(pulse).not.toContain('host metadata only');

    const math = read('src/features/lockin/MalexMathBridgeCard.tsx');
    expect(math).not.toContain('MALEX_MATH_SUPABASE_URL');
    expect(math).not.toContain('FSRS Due');

    // Recovery guidance should not duplicate the percentage prefix shown in the card
    const green = computeLockInRecoveryGuidance(84, 3);
    const amber = computeLockInRecoveryGuidance(52, 2);
    const red = computeLockInRecoveryGuidance(24, 1);
    expect(green.headline).not.toMatch(/84%/);
    expect(amber.headline).not.toMatch(/52%/);
    expect(red.headline).not.toMatch(/24%/);
    expect(red.headline).not.toContain('FSRS');
  });
});
