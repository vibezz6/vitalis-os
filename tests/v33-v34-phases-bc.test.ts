import { describe, expect, it } from 'vitest';
import { DesktopSnapJsonUploadSchema } from '@/lib/desktop/snaps';
import { buildDailyEvidenceSummary } from '@/lib/journal/daily-evidence';
import { reorderTasksByEdge, reorderTasksByKeyboard } from '@/lib/tasks/pragmatic-reorder';
import { computeNextOccurrenceServer } from '@/lib/tasks/recurrence-server';
import { computeWhoopPacingPlan, filterLowBatteryTasks } from '@/lib/v3/whoop-pacing';
import { extractWikilinks } from '@/components/vault/VaultBacklinksPanel';
import {
  FIXTURE_USER_ID,
  makeDailyEntry,
  makeOsPayload,
  makeTask,
  makeWhoopDay,
} from './fixtures/os-payload';

describe('v3.3 Phase B: Evidence-Backed Evening Shutdown & On This Day', () => {
  it('synthesizes grounded 3-bullet review, due decisions, and 30-day On This Day callback', () => {
    const payload = makeOsPayload({
      todayDate: '2027-01-02',
      tasks: [
        makeTask({
          id: 't-mit1',
          title: 'Ship MalexOS v3.3',
          is_priority: true,
          priority_slot: 1,
          scheduled_date: '2027-01-02',
          status: 'done',
          completed_day_date: '2027-01-02',
        }),
      ],
      studySessions: [
        {
          id: 's-1',
          user_id: FIXTURE_USER_ID,
          day_date: '2027-01-02',
          started_at: '2027-01-02T14:00:00.000Z',
          subject: 'Systems architecture',
          topic: null,
          kind: 'deep_work',
          mode: 'countdown',
          planned_min: 75,
          duration_min: 75,
          time_of_day: 'afternoon',
          focus_rating: 5,
          notes: null,
          goal_id: null,
          task_id: null,
          is_lock_in: true,
          verified_sec: 4500,
          trimmed_idle_sec: 0,
          idle_pauses: 0,
          preset_key: null,
          app_breakdown: null,
          created_at: '2027-01-02T15:15:00.000Z',
        },
      ],
      allHistoryMetrics: [
        makeWhoopDay({
          day_date: '2027-01-02',
          recovery_score: 82,
          sleep_duration_min: 465,
        }),
      ],
      dailyEntries: [
        makeDailyEntry({
          id: 'e-past',
          day_date: '2026-12-03',
          quick_notes: [
            {
              id: 'qn-1',
              text: 'Started testing monochrome obsidian HUD ergonomics',
              created_at: '2026-12-03T18:00:00Z',
            },
          ],
        }),
      ],
    });

    const summary = buildDailyEvidenceSummary(payload, '2027-01-02');
    expect(summary.completedTasksCount).toBe(1);
    expect(summary.mitCompletedCount).toBe(1);
    expect(summary.focusMinutes).toBe(75);
    expect(summary.bullets).toHaveLength(3);
    expect(summary.markdownDraft).toContain('Ship MalexOS v3.3');
    expect(summary.markdownDraft).toContain('82% WHOOP recovery');
    expect(summary.onThisDay?.label).toBe('30 days ago');
    expect(summary.onThisDay?.excerpt).toContain('monochrome obsidian');
  });
});

describe('v3.3 Phase B: WHOOP Rolling HRV & Declining-Recovery Pacing', () => {
  it('activates Red Low-Battery pace + Habit Recovery Pass on 3 consecutive declining days', () => {
    const history = [
      makeWhoopDay({ day_date: '2026-12-30', recovery_score: 78, hrv_rmssd_milli: 72 }),
      makeWhoopDay({ day_date: '2026-12-31', recovery_score: 64, hrv_rmssd_milli: 65 }),
      makeWhoopDay({ day_date: '2027-01-01', recovery_score: 52, hrv_rmssd_milli: 58 }),
      makeWhoopDay({ day_date: '2027-01-02', recovery_score: 41, hrv_rmssd_milli: 50 }),
    ];
    const plan = computeWhoopPacingPlan(history, history[3]);
    expect(plan.zone).toBe('red');
    expect(plan.decliningDays).toBe(3);
    expect(plan.recommendedMitCap).toBe(2);
    expect(plan.lowBatteryModeSuggested).toBe(true);
    expect(plan.suggestHabitRecoveryPass).toBe(true);
    expect(plan.eveningShutdownLeadMin).toBe(40);

    const lowBattery = filterLowBatteryTasks([
      makeTask({ id: 'a', title: 'Deep proof', estimate_min: 90, tags: ['deep'] }),
      makeTask({ id: 'b', title: 'Reply emails', estimate_min: 15, tags: ['shallow'] }),
    ]);
    expect(lowBattery.map((t) => t.id)).toEqual(['b']);
  });

  it('boosts Green recovery deep-work multiplier to 1.3x', () => {
    const m = makeWhoopDay({ day_date: '2027-01-02', recovery_score: 88, hrv_rmssd_milli: 80 });
    const plan = computeWhoopPacingPlan([m], m);
    expect(plan.zone).toBe('green');
    expect(plan.recommendedMitCap).toBe(3);
    expect(plan.deepWorkMultiplier).toBe(1.3);
  });
});

describe('v3.3 Phase B: Desktop Snap OCR boxes + dHash schema validation', () => {
  it('accepts normalized ocrBoxes, 16-hex dhash, and clusterId', () => {
    const parsed = DesktopSnapJsonUploadSchema.safeParse({
      sourceApp: 'Cursor',
      imageBase64: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64'),
      ocrBoxes: [{ t: 'export const x = 1;', x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
      dhash: '0123456789abcdef',
      clusterId: 'cluster-cursor-01',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('v3.4 Phase C: Server-Side rrule-temporal, Pragmatic DnD, and Vault Wikilinks', () => {
  it('expands DST-safe weekly RRULE and after-completion every! N days cleanly', () => {
    // 2027-03-13 is Saturday right before US Spring Forward DST (March 14, 2027)
    const nextDst = computeNextOccurrenceServer({
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      anchorDayDate: '2027-03-13',
      timeZone: 'America/New_York',
    });
    expect(nextDst).toBe('2027-03-15');

    const afterDone = computeNextOccurrenceServer({
      afterCompletionDays: 14,
      anchorDayDate: '2027-01-02',
      timeZone: 'America/New_York',
    });
    expect(afterDone).toBe('2027-01-16');
  });

  it('reorders task lists via Pragmatic DnD edge drops and Option+Arrow keyboard moves', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const edgeMoved = reorderTasksByEdge(items, 'c', 'a', 'top');
    expect(edgeMoved.map((i) => i.id)).toEqual(['c', 'a', 'b']);

    const kbMoved = reorderTasksByKeyboard(items, 'b', 'up');
    expect(kbMoved?.map((i) => i.id)).toEqual(['b', 'a', 'c']);
    expect(reorderTasksByKeyboard(items, 'a', 'up')).toBeNull();
  });

  it('extracts deduplicated [[wikilinks]] with alias syntax cleanly', () => {
    const links = extractWikilinks('Review [[2027-01-02]] and [[WHOOP Protocol|WHOOP]] plus [[2027-01-02]].');
    expect(links).toEqual(['2027-01-02', 'WHOOP Protocol']);
  });
});
