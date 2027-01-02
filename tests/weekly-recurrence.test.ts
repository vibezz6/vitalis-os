import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  removeUntouchedWeeklySpawn,
  spawnNextWeeklyTask,
  type RecurringTaskRow,
  type WeeklyRecurrenceClient,
} from '@/lib/tasks/weekly-recurrence';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PARENT_ID = '22222222-2222-4222-8222-222222222222';
const SPAWN_ID = '33333333-3333-4333-8333-333333333333';

type Row = Record<string, unknown>;

function weeklyTask(overrides: Partial<RecurringTaskRow> = {}): RecurringTaskRow {
  return {
    id: PARENT_ID,
    title: 'Weekly review',
    notes: null,
    scheduled_date: '2026-12-31',
    due_date: '2026-12-31',
    completed_day_date: '2026-12-31',
    goal_id: null,
    category: null,
    tags: ['ops'],
    sort_order: 1,
    estimate_min: 30,
    recur_rule: 'weekly',
    recur_weekday: 4,
    recur_parent_id: null,
    ...overrides,
  };
}

function createMockClient(initialTasks: Row[] = []) {
  const tasks = initialTasks.map((row) => ({ ...row }));
  const inserts: Row[] = [];
  const deletedIds: string[] = [];

  const client = {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let mode: 'select' | 'insert' | 'delete' = 'select';
      let insertRow: Row | null = null;
      let selected = '*';

      const matching = () => tasks.filter((row) => filters.every((fn) => fn(row)));

      const execute = async () => {
        if (table === 'profiles') {
          return { data: { timezone: 'America/New_York' }, error: null };
        }
        if (mode === 'insert' && insertRow) {
          const created = { id: SPAWN_ID, status: 'todo', ...insertRow };
          inserts.push(created);
          tasks.push(created);
          return { data: created, error: null };
        }
        if (mode === 'delete') {
          const match = matching()[0];
          if (match) {
            deletedIds.push(String(match.id));
            const index = tasks.findIndex((row) => row.id === match.id);
            if (index >= 0) tasks.splice(index, 1);
          }
          return { data: match ?? null, error: null };
        }
        const match = matching()[0] ?? null;
        if (match && selected === 'id') return { data: { id: match.id }, error: null };
        return { data: match, error: null };
      };

      const api: Record<string, unknown> = {
        select(columns?: string) {
          selected = columns ?? '*';
          return api;
        },
        insert(row: Row) {
          mode = 'insert';
          insertRow = row;
          return api;
        },
        delete() {
          mode = 'delete';
          return api;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return api;
        },
        neq(column: string, value: unknown) {
          filters.push((row) => row[column] !== value);
          return api;
        },
        or(expression: string) {
          const clauses = expression.split(',');
          filters.push((row) =>
            clauses.some((clause) => {
              const [column, operator, value] = clause.split('.');
              return operator === 'eq' && String(row[column ?? '']) === value;
            }),
          );
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle: execute,
        then(
          resolve: (value: { data: unknown; error: null }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) {
          return execute().then(resolve, reject);
        },
      };

      return api;
    },
  };

  return {
    client: client as unknown as WeeklyRecurrenceClient,
    tasks,
    inserts,
    deletedIds,
  };
}

describe('weekly recurrence helpers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T17:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('spawns the next weekly occurrence after completion', async () => {
    const mock = createMockClient();
    const spawned = await spawnNextWeeklyTask(mock.client, USER_ID, weeklyTask());
    expect(spawned).toMatchObject({
      id: SPAWN_ID,
      title: 'Weekly review',
      scheduled_date: '2027-01-07',
      due_date: '2027-01-07',
      recur_rule: 'weekly',
      recur_weekday: 4,
      recur_parent_id: PARENT_ID,
    });
    expect(mock.inserts).toHaveLength(1);
  });

  it('returns an existing next occurrence instead of inserting a duplicate', async () => {
    const mock = createMockClient([
      {
        id: SPAWN_ID,
        user_id: USER_ID,
        scheduled_date: '2027-01-07',
        recur_parent_id: PARENT_ID,
        status: 'todo',
      },
    ]);
    const spawned = await spawnNextWeeklyTask(mock.client, USER_ID, weeklyTask());
    expect(spawned).toMatchObject({ id: SPAWN_ID });
    expect(mock.inserts).toHaveLength(0);
  });

  it('removes an untouched weekly spawn when a completion is undone', async () => {
    const mock = createMockClient([
      {
        id: SPAWN_ID,
        user_id: USER_ID,
        status: 'todo',
        recur_parent_id: PARENT_ID,
        scheduled_date: '2027-01-07',
      },
    ]);
    const removed = await removeUntouchedWeeklySpawn(
      mock.client,
      USER_ID,
      weeklyTask(),
      '2026-12-31',
    );
    expect(removed).toBe(SPAWN_ID);
    expect(mock.deletedIds).toEqual([SPAWN_ID]);
  });

  it('skips spawn and removal when the task is not weekly', async () => {
    const mock = createMockClient();
    const task = weeklyTask({ recur_rule: null });
    expect(await spawnNextWeeklyTask(mock.client, USER_ID, task)).toBeNull();
    expect(await removeUntouchedWeeklySpawn(mock.client, USER_ID, task, '2026-12-31')).toBeNull();
    expect(mock.inserts).toHaveLength(0);
    expect(mock.deletedIds).toHaveLength(0);
  });
});

describe('desktop complete_task weekly wiring', () => {
  it('spawns or removes weekly recurrences before building desktop status', () => {
    const routeSource = readFileSync(
      path.resolve(import.meta.dirname, '../src/app/api/desktop/quick-action/route.ts'),
      'utf8',
    );
    const tasksSource = readFileSync(
      path.resolve(import.meta.dirname, '../src/lib/desktop/actions/tasks.ts'),
      'utf8',
    );
    expect(tasksSource).toContain("from '@/lib/tasks/weekly-recurrence'");
    expect(tasksSource).toContain('spawnNextWeeklyTask');
    expect(tasksSource).toContain('removeUntouchedWeeklySpawn');
    expect(tasksSource).toContain('okResult({ task: data, spawnedTask, removedSpawnId })');
    const completeIdx = tasksSource.indexOf("case 'complete_task'");
    const spawnIdx = tasksSource.indexOf('spawnNextWeeklyTask', completeIdx);
    const removeIdx = tasksSource.indexOf('removeUntouchedWeeklySpawn', completeIdx);
    expect(completeIdx).toBeGreaterThan(-1);
    expect(spawnIdx).toBeGreaterThan(completeIdx);
    expect(removeIdx).toBeGreaterThan(completeIdx);
    const dispatchIdx = routeSource.indexOf('dispatchQuickAction(ctx, action)');
    const statusIdx = routeSource.indexOf('buildDesktopStatusPayload', dispatchIdx);
    expect(dispatchIdx).toBeGreaterThan(-1);
    expect(statusIdx).toBeGreaterThan(dispatchIdx);
  });
});
