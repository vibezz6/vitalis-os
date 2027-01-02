import { describe, expect, it } from 'vitest';
import { computeHabitStrength } from '@/lib/habits/strength';
import { buildSearchIndex, querySearchIndex, searchOS } from '@/lib/os/search';
import {
  hydrateMiniSearchEngine,
  serializeMiniSearchEngine,
} from '@/lib/search/mini-index';
import { parseTaskNlpAsync, parseTaskNlpSync } from '@/lib/tasks/nlp-parser';
import { makeHabit, makeHabitLog, makeOsPayload, makeTask } from './fixtures/os-payload';

describe('v3.2 MiniSearch fuzzy knowledge search + snap OCR corpus', () => {
  it('matches fuzzy typos via MiniSearch BM25 while preserving exact prefix/title ranking', () => {
    const payload = makeOsPayload({
      tasks: [
        makeTask({ id: 't-1', title: 'Complete physiology review', scheduled_date: '2027-01-02' }),
        makeTask({ id: 't-2', title: 'Refactor Supabase migrations', scheduled_date: '2027-01-02' }),
      ],
    });

    // Typo query: "physiolgy" -> fuzzy matches "physiology"
    const fuzzy = searchOS(payload, 'physiolgy');
    expect(fuzzy.map((r) => r.id)).toContain('task:t-1');

    // Serialize + hydrate round-trip
    const idx = buildSearchIndex(payload);
    const hydrated = hydrateMiniSearchEngine(serializeMiniSearchEngine(idx.mini));
    expect(hydrated).not.toBeNull();
    expect(hydrated?.search('physiolgy')[0]?.id).toBe('task:t-1');
  });

  it('indexes Visual Snaps OCR text into unified search index', () => {
    const payload = makeOsPayload();
    const idx = buildSearchIndex(payload, [
      {
        id: 'snap-42',
        title: 'Swift compiler error',
        app_name: 'Xcode',
        ocr_text: 'Cannot convert value of type Sendable to MainActor #swift',
        day_date: '2027-01-02',
      },
    ]);
    const hits = querySearchIndex(idx, 'Sendable');
    expect(hits[0]?.id).toBe('snap:snap-42');
    expect(hits[0]?.kind).toBe('snap');
    expect(hits[0]?.href).toBe('/snaps?date=2027-01-02&snap=snap-42');
  });
});

describe('v3.2 NLP task parser (two-stage + chrono-node/en)', () => {
  const ref = new Date('2027-01-02T15:00:00Z'); // Saturday Jan 2, 2027

  it('parses #project, @context, ^energy, !slot, ~estimate, recurrence, and natural date', async () => {
    const parsed = await parseTaskNlpAsync(
      'Draft v3.2 spec #malexos @writing ^deep !1 ~45m tomorrow',
      { refDate: ref, timeZone: 'UTC' },
    );
    expect(parsed.cleanTitle).toBe('Draft v3.2 spec');
    expect(parsed.project).toBe('malexos');
    expect(parsed.contexts).toEqual(['writing']);
    expect(parsed.cognitiveLoad).toBe('deep');
    expect(parsed.prioritySlot).toBe(1);
    expect(parsed.estimateMin).toBe(45);
    expect(parsed.dueDate).toBe('2027-01-03');
    expect(parsed.tags).toEqual(['malexos', 'deep', 'writing']);
  });

  it('protects issue numbers (#124), email addresses, and URL fragments from false parsing', async () => {
    const parsed = await parseTaskNlpAsync(
      'Fix PR #124 and email alex@acme.com about https://docs.dev/api#auth ~1.5h every tue',
      { refDate: ref, timeZone: 'UTC' },
    );
    expect(parsed.project).toBeNull();
    expect(parsed.contexts).toEqual([]);
    expect(parsed.estimateMin).toBe(90);
    expect(parsed.recurRule).toBe('weekly');
    expect(parsed.recurWeekday).toBe(2); // Tuesday
    expect(parsed.cleanTitle).toContain('PR #124');
    expect(parsed.cleanTitle).toContain('alex@acme.com');
    expect(parsed.cleanTitle).toContain('https://docs.dev/api#auth');
  });

  it('lets users dismiss any parsed token to preserve literal text', () => {
    const dismissed = new Set(['project:#work']);
    const parsed = parseTaskNlpSync('Ship #work ~30m', { dismissedIds: dismissed, refDate: ref });
    expect(parsed.project).toBeNull();
    expect(parsed.estimateMin).toBe(30);
    expect(parsed.cleanTitle).toBe('Ship #work');
  });
});

describe('v3.2 Forgiving EMA Habit Strength', () => {
  it('decays gently after a single missed day and freezes with zero decay on Planned Rest', () => {
    const habit = makeHabit({
      id: 'h-read',
      name: 'Read 20m',
      cadence: 'daily',
      target_days_per_week: 7,
      created_at: '2026-11-01T12:00:00Z',
    });

    // 30 consecutive completed days up to 2026-12-30
    const logs = Array.from({ length: 30 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10);
      return makeHabitLog({ id: `l-${i}`, habit_id: 'h-read', day_date: day, completed: true });
    });

    const onStreak = computeHabitStrength(habit, logs, '2026-12-30');
    expect(onStreak.strengthPct).toBeGreaterThanOrEqual(78);
    expect(onStreak.rollingLabel).toBe('10/10');

    // Miss Dec 31 -> gentle ~4-5% dip, never resets to 0
    const afterOneMiss = computeHabitStrength(habit, logs, '2026-12-31');
    // Dec 31 not logged yet => today in progress; test on Jan 1 where Dec 31 is missed
    const afterConfirmedMiss = computeHabitStrength(habit, logs, '2027-01-01');
    expect(afterConfirmedMiss.strengthPct).toBeGreaterThanOrEqual(72);
    expect(afterConfirmedMiss.strengthPct).toBeLessThan(onStreak.strengthPct);
    expect(afterOneMiss.strengthPct).toBe(onStreak.strengthPct);

    // Mark Dec 31 as Planned Rest / WHOOP Recovery Pass -> ZERO decay!
    const withPass = computeHabitStrength(
      habit,
      [
        ...logs,
        makeHabitLog({
          id: 'l-pass',
          habit_id: 'h-read',
          day_date: '2026-12-31',
          completed: false,
          exempt_reason: 'planned_rest',
        }),
      ],
      '2027-01-01',
    );
    expect(withPass.strengthPct).toBe(onStreak.strengthPct);
    expect(withPass.passes30d).toBe(1);
  });
});
