'use client';

import { useMemo, useState, type KeyboardEvent } from 'react';
import { useOS } from '@/components/OSProvider';
import { isoWeekStartMonday, shiftDayDate } from '@/lib/analytics/insights';
import type { Habit, HabitCadence } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const CHIP_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const CHECK_CLASS = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-outline-subtle bg-surface-container-low text-on-surface transition-colors duration-100 hover:border-outline ${FOCUS_CLASS}`;

const STARTER_HABITS = ['Sunlight', 'Creatine', 'Read 20m', 'No phone in bed', 'Stretch'] as const;
const WEEKLY_TARGETS = [1, 2, 3, 4, 5, 6] as const;

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 items-center justify-center rounded-[4px] border ${
        checked ? 'border-on-surface bg-on-surface' : 'border-outline bg-transparent'
      }`}
    >
      {checked ? (
        <svg viewBox="0 0 12 12" className="h-3 w-3 text-surface" fill="none" aria-hidden="true">
          <path
            d="M2.5 6.2 4.8 8.5 9.5 3.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  );
}

function lastFourteenDays(todayDate: string): string[] {
  return Array.from({ length: 14 }, (_, index) => shiftDayDate(todayDate, index - 13));
}

function habitStreak(
  habitId: string,
  todayDate: string,
  completed: Map<string, boolean>,
): number {
  const todayDone = completed.get(`${habitId}:${todayDate}`) === true;
  let cursor = todayDone ? todayDate : shiftDayDate(todayDate, -1);
  let streak = 0;
  while (completed.get(`${habitId}:${cursor}`) === true) {
    streak += 1;
    cursor = shiftDayDate(cursor, -1);
    if (streak > 400) break;
  }
  return streak;
}

function weeklyDoneCount(
  habitId: string,
  todayDate: string,
  completed: Map<string, boolean>,
): number {
  const weekStart = isoWeekStartMonday(todayDate);
  let cursor = weekStart;
  let done = 0;
  while (cursor <= todayDate) {
    if (completed.get(`${habitId}:${cursor}`) === true) done += 1;
    cursor = shiftDayDate(cursor, 1);
    if (done > 14) break;
  }
  return done;
}

export function DailyProtocolPanel() {
  const { data, createHabit, archiveHabit, toggleHabit, updateHabit } = useOS();
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [cadence, setCadence] = useState<HabitCadence>('daily');
  const [weeklyTarget, setWeeklyTarget] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [restoreConflictId, setRestoreConflictId] = useState<string | null>(null);
  const [restoreName, setRestoreName] = useState('');

  const todayDate = data?.todayDate ?? '';
  const activeHabits = useMemo(
    () => (data?.habits ?? []).filter((habit) => !habit.archived),
    [data?.habits],
  );
  const archivedHabits = useMemo(
    () => (data?.habits ?? []).filter((habit) => habit.archived),
    [data?.habits],
  );
  const completedMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const log of data?.habitLogs ?? []) {
      map.set(`${log.habit_id}:${log.day_date}`, log.completed === true);
    }
    return map;
  }, [data?.habitLogs]);
  const loggedKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const log of data?.habitLogs ?? []) {
      keys.add(`${log.habit_id}:${log.day_date}`);
    }
    return keys;
  }, [data?.habitLogs]);
  const days = useMemo(() => (todayDate ? lastFourteenDays(todayDate) : []), [todayDate]);
  const doneTodayCount = activeHabits.filter(
    (habit) => completedMap.get(`${habit.id}:${todayDate}`) === true,
  ).length;

  if (!data) return null;

  async function addHabit(habitName: string, nextCadence: HabitCadence = 'daily', target = 7) {
    const trimmed = habitName.trim();
    if (!trimmed) return;
    setError(null);
    const result = await createHabit({
      name: trimmed,
      cadence: nextCadence,
      target_days_per_week: nextCadence === 'daily' ? 7 : target,
    });
    if (!result.ok) {
      setError(result.error || 'Could not add habit.');
      return;
    }
    setName('');
    setAddOpen(false);
  }

  function onNameEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void addHabit(name, cadence, weeklyTarget);
    }
  }

  async function handleToggle(habit: Habit, nextCompleted?: boolean) {
    setError(null);
    const result = await toggleHabit(habit.id, todayDate, nextCompleted);
    if (!result.ok) setError(result.error || 'Could not update habit.');
  }

  async function handleArchive(habit: Habit) {
    if (archiveId !== habit.id) {
      setArchiveId(habit.id);
      return;
    }
    setError(null);
    const result = await archiveHabit(habit.id, true);
    setArchiveId(null);
    if (!result.ok) setError(result.error || 'Could not archive habit.');
  }

  async function saveRename(habit: Habit) {
    const next = editName.trim();
    if (!next || next === habit.name) {
      setEditingId(null);
      return;
    }
    setError(null);
    const result = await updateHabit(habit.id, { name: next });
    if (!result.ok) {
      setError(
        result.conflict
          ? result.error || 'An active habit with that name already exists.'
          : result.error || 'Could not rename habit.',
      );
      return;
    }
    setEditingId(null);
  }

  function onRenameKey(event: KeyboardEvent<HTMLInputElement>, habit: Habit) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void saveRename(habit);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditingId(null);
    }
  }

  async function restoreHabit(habit: Habit, nextName?: string) {
    setError(null);
    const result = await updateHabit(habit.id, {
      archived: false,
      ...(nextName ? { name: nextName } : {}),
    });
    if (!result.ok) {
      if (result.conflict) {
        setRestoreConflictId(habit.id);
        setRestoreName(habit.name);
        setError(result.error || 'An active habit with that name already exists.');
        return;
      }
      setError(result.error || 'Could not restore habit.');
      return;
    }
    setRestoreConflictId(null);
    setRestoreName('');
  }

  function onRestoreRenameKey(event: KeyboardEvent<HTMLInputElement>, habit: Habit) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const next = restoreName.trim();
      if (!next) return;
      void restoreHabit(habit, next);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setRestoreConflictId(null);
    }
  }

  const showForm = addOpen || activeHabits.length === 0;

  return (
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className="font-headline text-[20px] leading-6 text-on-surface">Daily Protocol</h2>
          <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">
            {doneTodayCount}/{activeHabits.length}
          </span>
        </div>
        <button
          type="button"
          className={QUIET_PILL_CLASS}
          aria-expanded={addOpen}
          onClick={() => setAddOpen((open) => !open)}
        >
          + Add
        </button>
      </div>

      {error ? (
        <p role="alert" className="mt-3 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}

      {activeHabits.length === 0 ? (
        <div className="mt-4">
          <p className="font-body text-[14px] text-on-surface-variant">Add your first daily habit.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {STARTER_HABITS.map((starter) => (
              <button
                key={starter}
                type="button"
                className={CHIP_CLASS}
                onClick={() => void addHabit(starter)}
              >
                {starter}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="mt-3 flex flex-col">
          {activeHabits.map((habit) => {
            const key = `${habit.id}:${todayDate}`;
            const checked = completedMap.get(key) === true;
            const logged = loggedKeys.has(key);
            const skipped = logged && !checked;
            const completedIn14 = days.filter(
              (day) => completedMap.get(`${habit.id}:${day}`) === true,
            ).length;
            const streak = habitStreak(habit.id, todayDate, completedMap);
            const weekDone = weeklyDoneCount(habit.id, todayDate, completedMap);
            const progressLabel =
              habit.cadence === 'weekly'
                ? `${weekDone}/${habit.target_days_per_week} wk`
                : streak > 0
                  ? `${streak}d`
                  : '—';
            return (
              <li key={habit.id} className="flex flex-wrap items-center gap-1 py-0.5">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  aria-label={checked ? `Uncheck ${habit.name}` : `Complete ${habit.name}`}
                  className={CHECK_CLASS}
                  onClick={() => void handleToggle(habit, skipped ? true : undefined)}
                >
                  <CheckMark checked={checked} />
                </button>
                <div className="min-w-0 flex-1">
                  {editingId === habit.id ? (
                    <input
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      onKeyDown={(event) => onRenameKey(event, habit)}
                      aria-label={`Rename ${habit.name}`}
                      maxLength={80}
                      autoFocus
                      className={INPUT_CLASS}
                    />
                  ) : (
                    <button
                      type="button"
                      className={`block max-w-full truncate text-left font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
                      onClick={() => {
                        setEditingId(habit.id);
                        setEditName(habit.name);
                      }}
                    >
                      {habit.name}
                    </button>
                  )}
                  <div
                    className="mt-1 flex items-center gap-[3px]"
                    role="img"
                    aria-label={`${completedIn14} of 14 days completed`}
                    title={`${completedIn14} of 14 days completed`}
                  >
                    {days.map((day) => {
                      const done = completedMap.get(`${habit.id}:${day}`) === true;
                      const isToday = day === todayDate;
                      return (
                        <span
                          key={day}
                          className={`h-2 w-2 rounded-[2px] ${
                            done ? 'bg-on-surface' : 'bg-surface-container-high'
                          } ${isToday ? 'ring-1 ring-on-surface-muted' : ''}`}
                        />
                      );
                    })}
                  </div>
                  {skipped ? (
                    <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">Skipped</p>
                  ) : null}
                </div>
                <span className="shrink-0 font-mono text-[12px] tabular-nums text-on-surface-muted">
                  {progressLabel}
                </span>
                {habit.cadence === 'daily' && !logged ? (
                  <button
                    type="button"
                    className={QUIET_PILL_CLASS}
                    onClick={() => void handleToggle(habit, false)}
                  >
                    Skip
                  </button>
                ) : null}
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => {
                    setEditingId(habit.id);
                    setEditName(habit.name);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void handleArchive(habit)}
                >
                  {archiveId === habit.id ? 'Confirm' : 'Archive'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {showForm ? (
        <div className="mt-4 flex flex-col gap-3">
          {activeHabits.length >= 8 ? (
            <p className="font-body text-[12px] text-on-surface-muted">
              A shorter protocol is easier to keep. You already have {activeHabits.length} habits.
            </p>
          ) : null}
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={onNameEnter}
            placeholder="Habit name"
            aria-label="Habit name"
            maxLength={80}
            className={INPUT_CLASS}
          />
          {addOpen ? (
            <>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Cadence">
                <button
                  type="button"
                  aria-pressed={cadence === 'daily'}
                  className={`${CHIP_CLASS} ${
                    cadence === 'daily' ? 'border-outline text-on-surface' : ''
                  }`}
                  onClick={() => setCadence('daily')}
                >
                  Daily
                </button>
                <button
                  type="button"
                  aria-pressed={cadence === 'weekly'}
                  className={`${CHIP_CLASS} ${
                    cadence === 'weekly' ? 'border-outline text-on-surface' : ''
                  }`}
                  onClick={() => setCadence('weekly')}
                >
                  Weekly
                </button>
              </div>
              {cadence === 'weekly' ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Days per week">
                  {WEEKLY_TARGETS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={weeklyTarget === value}
                      className={`${CHIP_CLASS} min-w-11 font-mono tabular-nums ${
                        weeklyTarget === value ? 'border-outline text-on-surface' : ''
                      }`}
                      onClick={() => setWeeklyTarget(value)}
                    >
                      {value}
                    </button>
                  ))}
                  <span className="inline-flex min-h-11 items-center font-body text-[12px] text-on-surface-muted">
                    days/wk
                  </span>
                </div>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            className={`${PRIMARY_PILL_CLASS} self-start`}
            disabled={!name.trim()}
            onClick={() => void addHabit(name, addOpen ? cadence : 'daily', weeklyTarget)}
          >
            Add
          </button>
        </div>
      ) : null}

      {archivedHabits.length > 0 ? (
        <details className="mt-4 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-1">
          <summary
            className={`flex min-h-11 cursor-pointer items-center font-body text-[13px] text-on-surface-muted ${FOCUS_CLASS}`}
          >
            Archived ({archivedHabits.length})
          </summary>
          <ul className="flex flex-col pb-2">
            {archivedHabits.map((habit) => (
              <li key={habit.id} className="flex flex-wrap items-center gap-2 py-1">
                <span className="min-w-0 flex-1 truncate font-body text-[13px] text-on-surface-variant">
                  {habit.name}
                </span>
                {restoreConflictId === habit.id ? (
                  <input
                    value={restoreName}
                    onChange={(event) => setRestoreName(event.target.value)}
                    onKeyDown={(event) => onRestoreRenameKey(event, habit)}
                    aria-label={`Rename ${habit.name} to restore`}
                    maxLength={80}
                    className={`${INPUT_CLASS} max-w-[180px]`}
                  />
                ) : null}
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() =>
                    void restoreHabit(
                      habit,
                      restoreConflictId === habit.id ? restoreName.trim() : undefined,
                    )
                  }
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
