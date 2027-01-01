import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWeeklyFocusRhythm } from '@/lib/lockin/analytics';
import type { DesktopDayRollup, StudySession } from '@/types/os';
import { FIXTURE_USER_ID } from './fixtures/os-payload';

const ROOT = path.resolve(__dirname, '..');

function makeSession(day_date: string, duration_min: number, verified_sec?: number): StudySession {
  return {
    id: `sess-${day_date}-${duration_min}`,
    user_id: FIXTURE_USER_ID,
    day_date,
    subject: 'Malex Math',
    topic: null,
    duration_min,
    started_at: `${day_date}T14:00:00.000Z`,
    time_of_day: 'morning',
    focus_rating: 5,
    notes: null,
    created_at: `${day_date}T14:50:00.000Z`,
    kind: 'study',
    task_id: null,
    mode: 'stopwatch',
    planned_min: null,
    goal_id: null,
    is_lock_in: true,
    verified_sec: verified_sec ?? duration_min * 60,
    trimmed_idle_sec: 0,
    idle_pauses: 0,
    app_breakdown: null,
    preset_key: 'malex-math',
  };
}

function makeRollup(dayDate: string, deepWorkMin: number): DesktopDayRollup {
  return {
    dayDate,
    deepWorkMin,
    shallowMin: 20,
    commsMin: 10,
    callMin: 0,
    distractionMin: 5,
    idleMin: 10,
    privateMin: 0,
    activeMin: deepWorkMin + 35,
    contextSwitches: 10,
    contextSwitchesPerHour: 5.5,
    lateNightScreenMin: 0,
    topApps: [],
    blockCount: 12,
  };
}

describe('MalexOS v2.9 Deep Focus Intelligence, Global Launch & 7-Day Rhythm', () => {
  it('buildWeeklyFocusRhythm computes 7-day WHOOP-aligned targets, Mac deep work, and week-over-week delta', () => {
    const todayDate = '2026-04-17';
    const sessions = [
      // Current 7d window (2026-04-11..2026-04-17)
      makeSession('2026-04-17', 90),  // Red recovery -> target 60 -> hit!
      makeSession('2026-04-16', 185), // Green recovery -> target 180 -> hit!
      makeSession('2026-04-15', 60),  // Amber recovery -> target 120 -> 50%
      // Prior 7d window (2026-04-04..2026-04-10)
      makeSession('2026-04-09', 100),
      makeSession('2026-04-08', 100),
    ];

    const metrics = [
      { day_date: '2026-04-17', recovery_score: 28 },
      { day_date: '2026-04-16', recovery_score: 82 },
      { day_date: '2026-04-15', recovery_score: 52 },
    ];

    const desktopDays = [makeRollup('2026-04-17', 140), makeRollup('2026-04-16', 210)];

    const rhythm = buildWeeklyFocusRhythm({
      studySessions: sessions,
      metrics,
      desktopDays,
      todayDate,
    });

    expect(rhythm.days).toHaveLength(7);
    expect(rhythm.totalVerifiedMin7d).toBe(335);
    expect(rhythm.prev7dVerifiedMin).toBe(200);
    expect(rhythm.deltaMin).toBe(135);
    expect(rhythm.daysHitTarget).toBe(2);
    expect(rhythm.bestDayMin).toBe(185);

    const today = rhythm.days[6]!;
    expect(today.isToday).toBe(true);
    expect(today.targetMin).toBe(60);
    expect(today.hitTarget).toBe(true);
    expect(today.macDeepWorkMin).toBe(140);

    const yesterday = rhythm.days[5]!;
    expect(yesterday.targetMin).toBe(180);
    expect(yesterday.hitTarget).toBe(true);
    expect(yesterday.pctOfTarget).toBe(100);
  });

  it('wires 1-tap MIT Lock-In on TodayTasksPanel, #malexos-desktop anchor, and all 5 presets in QuickCapturePalette', () => {
    const tasksSrc = fs.readFileSync(path.join(ROOT, 'src/components/today/TodayTasksPanel.tsx'), 'utf8');
    expect(tasksSrc).toContain('Locked in');
    expect(tasksSrc).toContain('isLockIn: true');

    const pulseSrc = fs.readFileSync(path.join(ROOT, 'src/features/lockin/AttentionPulseCard.tsx'), 'utf8');
    expect(pulseSrc).toContain('/settings#malexos-desktop');
    expect(pulseSrc).not.toContain('#desktop-companion');
    expect(pulseSrc).toContain('buildWeeklyFocusRhythm');

    const paletteSrc = fs.readFileSync(path.join(ROOT, 'src/components/QuickCapturePalette.tsx'), 'utf8');
    expect(paletteSrc).toContain('presets.slice(0, 5)');
    expect(paletteSrc).toContain('isLockIn: true');
  });
});
