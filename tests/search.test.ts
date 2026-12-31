import { describe, expect, it } from 'vitest';
import { searchOS } from '@/lib/os/search';
import {
  makeDailyEntry,
  makeOsPayload,
  makeTask,
} from './fixtures/os-payload';

describe('searchOS ranking', () => {
  it('ranks prefix matches above title, title-token, and body matches', () => {
    const payload = makeOsPayload({
      tasks: [
        makeTask({
          id: 'task-prefix',
          title: 'Deep Work Sprint',
          scheduled_date: '2026-12-20',
        }),
        makeTask({
          id: 'task-title',
          title: 'Morning Deep Work',
          scheduled_date: '2026-12-28',
        }),
        makeTask({
          id: 'task-tokens',
          title: 'Work Deep Notes',
          scheduled_date: '2026-12-29',
        }),
        makeTask({
          id: 'task-body',
          title: 'Scratch notes',
          notes: 'Need deep work tonight',
          scheduled_date: '2026-12-30',
        }),
      ],
    });

    const results = searchOS(payload, 'deep work');
    expect(results.map((row) => row.id)).toEqual([
      'task:task-prefix',
      'task:task-title',
      'task:task-tokens',
      'task:task-body',
    ]);
    expect(results[0]?.score).toBeGreaterThan(results[1]?.score ?? 0);
    expect(results[1]?.score).toBeGreaterThan(results[2]?.score ?? 0);
    expect(results[2]?.score).toBeGreaterThan(results[3]?.score ?? 0);
  });
});

describe('searchOS tags and filters', () => {
  it('matches #tag queries against dailyEntries.tags and inline tags', () => {
    const payload = makeOsPayload({
      dailyEntries: [
        makeDailyEntry({
          id: 'journal-explicit-tag',
          day_date: '2026-12-28',
          tags: ['protocol'],
          quick_notes: [
            {
              id: 'qn-1',
              text: 'Kept the morning stack',
              created_at: '2026-12-28T12:00:00.000Z',
            },
          ],
        }),
        makeDailyEntry({
          id: 'journal-inline-note',
          day_date: '2026-12-29',
          quick_notes: [
            {
              id: 'qn-2',
              text: 'Felt recovered #recovery after the walk',
              created_at: '2026-12-29T12:00:00.000Z',
            },
          ],
        }),
        makeDailyEntry({
          id: 'journal-inline-markdown',
          day_date: '2026-12-30',
          journal_markdown: 'Closed the day with #deepwork and a short review.',
        }),
      ],
    });

    expect(searchOS(payload, '#protocol').map((row) => row.id)).toEqual([
      'journal:journal-explicit-tag',
    ]);
    expect(searchOS(payload, '#recovery').map((row) => row.id)).toEqual([
      'journal:journal-inline-note',
    ]);
    expect(searchOS(payload, '#deepwork').map((row) => row.id)).toEqual([
      'journal:journal-inline-markdown',
    ]);
  });

  it('lets pinned journal entries win recency tie-breaks and excludes archived tasks', () => {
    const payload = makeOsPayload({
      dailyEntries: [
        makeDailyEntry({
          id: 'journal-unpinned',
          day_date: '2026-12-30',
          pinned: false,
          quick_notes: [
            {
              id: 'qn-unpinned',
              text: 'Recovery notes for today',
              created_at: '2026-12-30T18:00:00.000Z',
            },
          ],
        }),
        makeDailyEntry({
          id: 'journal-pinned',
          day_date: '2026-12-30',
          pinned: true,
          quick_notes: [
            {
              id: 'qn-pinned',
              text: 'Recovery notes pinned',
              created_at: '2026-12-30T08:00:00.000Z',
            },
          ],
        }),
      ],
      tasks: [
        makeTask({
          id: 'task-open',
          title: 'Archive candidate review',
          status: 'todo',
        }),
        makeTask({
          id: 'task-archived',
          title: 'Archive candidate review',
          status: 'archived',
        }),
      ],
    });

    const journalHits = searchOS(payload, 'recovery notes');
    expect(journalHits.map((row) => row.id)).toEqual([
      'journal:journal-pinned',
      'journal:journal-unpinned',
    ]);
    expect(journalHits[0]?.score).toBeGreaterThan(journalHits[1]?.score ?? 0);

    const taskHits = searchOS(payload, 'archive candidate');
    expect(taskHits.map((row) => row.id)).toEqual(['task:task-open']);
  });
});
