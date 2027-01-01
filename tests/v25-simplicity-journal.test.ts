import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanTags,
  dayPreview,
  draftFromEntry,
  draftsEqual,
  hasSubstantiveJournalDay,
  matchesJournalQuery,
  stripMarkdownPreview,
} from '@/features/journal/journalSync';
import {
  readStoredSimpleMode,
  writeStoredSimpleMode,
} from '@/lib/ui/simple-mode';
import { FIXTURE_TODAY, makeDailyEntry } from './fixtures/os-payload';
import type { DaySummary } from '@/types/os';

function installWindowStorage(): void {
  const store = new Map<string, string>();
  const listeners = new Set<() => void>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      localStorage: {
        getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
        setItem: (key: string, value: string) => store.set(key, String(value)),
        removeItem: (key: string) => store.delete(key),
      },
      addEventListener: (_type: string, cb: () => void) => listeners.add(cb),
      removeEventListener: (_type: string, cb: () => void) => listeners.delete(cb),
      dispatchEvent: () => {
        listeners.forEach((cb) => cb());
        return true;
      },
    },
  });
}

function makeDaySummary(overrides: Partial<DaySummary> = {}): DaySummary {
  return {
    dayDate: FIXTURE_TODAY,
    whoop: null,
    whoopWorkouts: [],
    workoutSessions: [],
    hydrationMl: 0,
    studySessions: [],
    studyMinutes: 0,
    focusMinutes: 0,
    tasksCompleted: [],
    tasksCompletedCount: 0,
    mitCompletedCount: 0,
    habitLogs: [],
    habitCompletedCount: 0,
    habitLoggedCount: 0,
    habitCompletionRate: null,
    entry: null,
    ...overrides,
  };
}

describe('MalexOS v2.5 Quiet Notebook & Simple Mode helpers', () => {
  beforeEach(() => installWindowStorage());
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('persists and reads local Simple Mode toggle cleanly', () => {
    expect(readStoredSimpleMode()).toBeNull();
    writeStoredSimpleMode(true);
    expect(readStoredSimpleMode()).toBe(true);
    writeStoredSimpleMode(false);
    expect(readStoredSimpleMode()).toBe(false);
  });

  it('strips markdown headings and bullets for clean editorial previews', () => {
    const clean = stripMarkdownPreview('## Morning Intent\n\n- **Finish** [Malex Math](https://malex-app.vercel.app)\n');
    expect(clean).toBe('Morning Intent Finish Malex Math');
  });

  it('prefers written journal text over quick thoughts in dayPreview', () => {
    const entry = makeDailyEntry({
      id: 'e1',
      day_date: FIXTURE_TODAY,
      journal_markdown: '## Calm Start\nWoke up clear and focused.',
      quick_notes: [{ id: '1', text: 'Buy water filter', created_at: `${FIXTURE_TODAY}T12:00:00Z` }],
    });
    expect(dayPreview(entry)).toContain('Calm Start');
    expect(dayPreview(makeDailyEntry({ id: 'e2', day_date: FIXTURE_TODAY, journal_markdown: '', quick_notes: entry.quick_notes }))).toBe(
      'Buy water filter',
    );
  });

  it('matches journal queries across notes, mood, and study subjects', () => {
    const day = makeDaySummary({
      entry: makeDailyEntry({
        id: 'e3',
        day_date: FIXTURE_TODAY,
        mood: 'Calm',
        journal_markdown: 'Finished calculus chain rule',
        tags: ['math'],
      }),
    });
    expect(matchesJournalQuery(day, 'chain rule', FIXTURE_TODAY)).toBe(true);
    expect(matchesJournalQuery(day, 'calm', FIXTURE_TODAY)).toBe(true);
    expect(matchesJournalQuery(day, 'nonexistent', FIXTURE_TODAY)).toBe(false);
  });

  it('identifies substantive days and normalizes deduplicated tags', () => {
    expect(hasSubstantiveJournalDay(makeDaySummary())).toBe(false);
    expect(hasSubstantiveJournalDay(makeDaySummary({ focusMinutes: 25 }))).toBe(true);
    expect(cleanTags(['#Math', 'math', ' GED '])).toEqual(['math', 'ged']);
    const d1 = draftFromEntry(makeDailyEntry({ id: 'e4', day_date: FIXTURE_TODAY, mood: 'Steady', day_rating: 4 }));
    const d2 = draftFromEntry(makeDailyEntry({ id: 'e4', day_date: FIXTURE_TODAY, mood: 'Steady', day_rating: 4 }));
    expect(draftsEqual(d1, d2)).toBe(true);
  });
});
