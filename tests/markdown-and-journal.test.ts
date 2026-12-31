import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildStoredZip, formatLast7DaysMarkdown } from '@/lib/os/markdown-export';
import { enqueueDurableMutation, readDurableMutations } from '@/lib/os/mutation-journal';
import {
  FIXTURE_TODAY,
  FIXTURE_USER_ID,
  makeDailyEntry,
  makeOsPayload,
  makeWhoopDay,
} from './fixtures/os-payload';

const STORAGE_KEY = 'malexos:mutation-journal:v1';

function installMemoryStorage(): void {
  const store = new Map<string, string>();
  const localStorage = {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage },
  });
}

describe('buildStoredZip', () => {
  it('stores multi-byte UTF-8 payloads with PKZIP signatures and exact byte lengths', () => {
    const name = 'journal/2026-12-30.md';
    const content = 'Recovery — sleep · effort 🔥';
    const encoder = new TextEncoder();
    const nameBytes = encoder.encode(name);
    const dataBytes = encoder.encode(content);

    expect(content.length).toBeLessThan(dataBytes.length);
    expect(dataBytes.length).toBe(
      encoder.encode('Recovery ').length +
        3 +
        encoder.encode(' sleep ').length +
        2 +
        encoder.encode(' effort ').length +
        4,
    );

    const zip = buildStoredZip([{ name, content }]);
    expect(Array.from(zip.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const eocd = zip.slice(zip.length - 22);
    expect(Array.from(eocd.slice(0, 4))).toEqual([0x50, 0x4b, 0x05, 0x06]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint16(26, true)).toBe(nameBytes.length);
    expect(view.getUint32(18, true)).toBe(dataBytes.length);
    expect(view.getUint32(22, true)).toBe(dataBytes.length);

    const payloadStart = 30 + nameBytes.length;
    expect(Array.from(zip.slice(payloadStart, payloadStart + dataBytes.length))).toEqual(
      Array.from(dataBytes),
    );
    expect(view.getUint16(zip.length - 22 + 8, true)).toBe(1);
    expect(view.getUint32(zip.length - 22 + 12, true)).toBe(46 + nameBytes.length);
  });
});

describe('formatLast7DaysMarkdown', () => {
  it('includes recovery, workouts, and bullets cleanly', () => {
    const markdown = formatLast7DaysMarkdown(
      makeOsPayload({
        allHistoryMetrics: [
          makeWhoopDay({
            day_date: FIXTURE_TODAY,
            recovery_score: 81,
            hrv_rmssd_milli: 62,
            resting_heart_rate: 49,
            sleep_duration_min: 452,
            strain: 12.4,
          }),
        ],
        workoutSessions: [
          {
            id: 'session-upper',
            user_id: FIXTURE_USER_ID,
            title: 'Upper strength',
            day_date: FIXTURE_TODAY,
            started_at: `${FIXTURE_TODAY}T18:00:00.000Z`,
            ended_at: `${FIXTURE_TODAY}T19:00:00.000Z`,
            duration_min: 60,
            focus: 'upper',
            notes: null,
            muscles_worked: ['chest'],
            recovery_at_start: 81,
            avg_live_hr: null,
            max_live_hr: null,
            total_volume_lb: 4200,
            deleted_at: null,
            created_at: `${FIXTURE_TODAY}T18:00:00.000Z`,
            sets: [],
          },
        ],
        dailyEntries: [
          makeDailyEntry({
            id: 'entry-today',
            day_date: FIXTURE_TODAY,
            quick_notes: [
              {
                id: 'bullet-1',
                text: 'Closed the training block',
                created_at: `${FIXTURE_TODAY}T20:00:00.000Z`,
              },
            ],
          }),
        ],
      }),
    );

    expect(markdown).toContain('# MalexOS · Last 7 days');
    expect(markdown).toContain('Avg recovery: 81%');
    expect(markdown).toContain('recovery 81%');
    expect(markdown).toContain('Upper strength');
    expect(markdown).toContain('Closed the training block');
    expect(markdown).toMatch(/ {2}- Closed the training block/);
  });
});

describe('enqueueDurableMutation', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    installMemoryStorage();
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
      return;
    }
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
  });

  it('deduplicates by dedupeKey so the latest habit toggle replaces the older queued body', () => {
    const dedupeKey = 'habit_toggle:habit-walk:2026-12-30';

    enqueueDurableMutation({
      id: 'mut-habit-1',
      kind: 'habit_toggle',
      endpoint: '/api/habits/logs',
      method: 'POST',
      body: {
        habit_id: 'habit-walk',
        day_date: FIXTURE_TODAY,
        completed: true,
      },
      dedupeKey,
    });
    enqueueDurableMutation({
      id: 'mut-habit-2',
      kind: 'habit_toggle',
      endpoint: '/api/habits/logs',
      method: 'POST',
      body: {
        habit_id: 'habit-walk',
        day_date: FIXTURE_TODAY,
        completed: false,
      },
      dedupeKey,
    });

    const queued = readDurableMutations();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.body).toEqual({
      habit_id: 'habit-walk',
      day_date: FIXTURE_TODAY,
      completed: false,
    });
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain('"completed":false');
  });
});
