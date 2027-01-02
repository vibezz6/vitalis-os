'use client';

import { useMemo, useState, type KeyboardEvent } from 'react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  HEADLINE_MD_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  MONO_CLASS,
  PRIMARY_PILL_CLASS,
  QUIET_PILL_CLASS,
} from '@/components/ui/tokens';
import { isoWeekStartMonday, shiftDayDate } from '@/lib/analytics/insights';
import { computeHabitStrength } from '@/lib/habits/strength';
import type { Habit, HabitCadence, HabitTimeOfDay } from '@/types/os';

const CHIP_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const CHECK_CLASS = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-on-surface transition-[transform] duration-100 active:scale-[0.985] motion-reduce:active:scale-100 ${FOCUS_CLASS}`;

const STARTER_HABITS = ['Sunlight', 'Creatine', 'Read 20m', 'No phone in bed', 'Stretch'] as const;
const WEEKLY_TARGETS = [1, 2, 3, 4, 5, 6] as const;
const WINDOW_OPTIONS: ReadonlyArray<{ value: HabitTimeOfDay; label: string }> = [
  { value: 'anytime', label: 'Anytime' },
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
];
const WINDOW_GROUPS: ReadonlyArray<{
  key: 'morning' | 'afternoon' | 'evening' | 'night' | 'anytime';
  label: string;
}> = [
  { key: 'morning', label: 'Morning' },
  { key: 'afternoon', label: 'Afternoon' },
  { key: 'evening', label: 'Evening' },
  { key: 'night', label: 'Night' },
  { key: 'anytime', label: 'Anytime' },
];

function isImeComposing(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function asHabitWindow(value: string | null | undefined): HabitTimeOfDay {
  if (
    value === 'morning' ||
    value === 'afternoon' ||
    value === 'evening' ||
    value === 'night' ||
    value === 'anytime'
  ) {
    return value;
  }
  return 'anytime';
}

function WindowSelect({
  value,
  onChange,
  label,
}: {
  value: HabitTimeOfDay;
  onChange: (next: HabitTimeOfDay) => void;
  label: string;
}) {
  const options =
    value === 'night'
      ? [...WINDOW_OPTIONS, { value: 'night' as const, label: 'Night' }]
      : WINDOW_OPTIONS;
  return (
    <select
      value={value}
      onChange={(event) => onChange(asHabitWindow(event.target.value))}
      aria-label={label}
      className={`${INPUT_CLASS} max-w-[160px]`}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 items-center justify-center rounded-[4px] border transition-colors duration-100 ${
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
  const { data } = useOSData();
  const { createHabit, archiveHabit, toggleHabit, updateHabit, refresh } = useOSActions();
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [cadence, setCadence] = useState<HabitCadence>('daily');
  const [weeklyTarget, setWeeklyTarget] = useState(3);
  const [timeOfDay, setTimeOfDay] = useState<HabitTimeOfDay>('anytime');
  const [error, setError] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [restoreConflictId, setRestoreConflictId] = useState<string | null>(null);
  const [restoreName, setRestoreName] = useState('');
  const [exemptOverride, setExemptOverride] = useState<Record<string, boolean>>({});
  const [clearedTodayIds, setClearedTodayIds] = useState<Record<string, true>>({});
  const [exemptBusyId, setExemptBusyId] = useState<string | null>(null);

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
  const exemptMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const log of data?.habitLogs ?? []) {
      map.set(`${log.habit_id}:${log.day_date}`, Boolean(log.exempt_reason));
    }
    return map;
  }, [data?.habitLogs]);
  const days = useMemo(() => (todayDate ? lastFourteenDays(todayDate) : []), [todayDate]);
  const doneTodayCount = activeHabits.filter((habit) => {
    const key = `${habit.id}:${todayDate}`;
    if (clearedTodayIds[habit.id] && completedMap.get(key) !== true) return false;
    if (completedMap.get(key) === true) return true;
    const override = exemptOverride[habit.id];
    if (override != null) return override;
    return exemptMap.get(key) === true;
  }).length;
  const shouldGroup = activeHabits.some((habit) => {
    const window = asHabitWindow(habit.time_of_day);
    return window !== 'anytime';
  });
  const groupedHabits = useMemo(() => {
    const groups: Record<'morning' | 'afternoon' | 'evening' | 'night' | 'anytime', Habit[]> = {
      morning: [],
      afternoon: [],
      evening: [],
      night: [],
      anytime: [],
    };
    for (const habit of activeHabits) {
      groups[asHabitWindow(habit.time_of_day)].push(habit);
    }
    return groups;
  }, [activeHabits]);

  if (!data) return null;

  async function addHabit(
    habitName: string,
    nextCadence: HabitCadence = 'daily',
    target = 7,
    nextWindow: HabitTimeOfDay = 'anytime',
  ) {
    const trimmed = habitName.trim();
    if (!trimmed) return;
    setError(null);
    const result = await createHabit({
      name: trimmed,
      cadence: nextCadence,
      target_days_per_week: nextCadence === 'daily' ? 7 : target,
      time_of_day: nextWindow,
    });
    if (!result.ok) {
      setError(result.error || 'Could not add habit.');
      return;
    }
    setName('');
    setTimeOfDay('anytime');
    setAddOpen(false);
  }

  function onNameEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void addHabit(name, cadence, weeklyTarget, timeOfDay);
    }
  }

  async function handleToggle(habit: Habit, nextCompleted?: boolean) {
    setError(null);
    setClearedTodayIds((prev) => {
      if (!prev[habit.id]) return prev;
      const next = { ...prev };
      delete next[habit.id];
      return next;
    });
    const result = await toggleHabit(habit.id, todayDate, nextCompleted);
    if (!result.ok) setError(result.error || 'Could not update habit.');
  }

  async function handleExempt(habit: Habit, isExempt: boolean) {
    const nextExempt = !isExempt;
    setError(null);
    setExemptBusyId(habit.id);
    setExemptOverride((prev) => ({ ...prev, [habit.id]: nextExempt }));
    try {
      const res = await fetch('/api/habits/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_exempt',
          habit_id: habit.id,
          day_date: todayDate,
          exempt_reason: nextExempt ? 'planned_rest' : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        cleared?: boolean;
        log?: { completed?: boolean | null; exempt_reason?: string | null } | null;
      };
      if (!res.ok) {
        setExemptOverride((prev) => {
          const next = { ...prev };
          delete next[habit.id];
          return next;
        });
        setError(json.error || 'Could not update rest day.');
        return;
      }
      if (!nextExempt) {
        const cleared =
          json.cleared === true ||
          json.log == null ||
          (json.log.completed !== true && !json.log.exempt_reason);
        if (cleared) {
          setClearedTodayIds((prev) => ({ ...prev, [habit.id]: true }));
        }
      } else {
        setClearedTodayIds((prev) => {
          if (!prev[habit.id]) return prev;
          const next = { ...prev };
          delete next[habit.id];
          return next;
        });
      }
      await (refresh as (force?: boolean) => Promise<void>)(true);
      setExemptOverride((prev) => {
        const next = { ...prev };
        delete next[habit.id];
        return next;
      });
    } catch {
      setExemptOverride((prev) => {
        const next = { ...prev };
        delete next[habit.id];
        return next;
      });
      setError('Network error updating rest day.');
    } finally {
      setExemptBusyId(null);
    }
  }

  async function handleArchive(habit: Habit) {
    if (archiveId !== habit.id) {
      setArchiveId(habit.id);
      return;
    }
    setError(null);
    const result = await archiveHabit(habit.id, true);
    setArchiveId(null);
    setMenuId(null);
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

  async function saveWindow(habit: Habit, nextWindow: HabitTimeOfDay) {
    if (asHabitWindow(habit.time_of_day) === nextWindow) return;
    setError(null);
    const result = await updateHabit(habit.id, { time_of_day: nextWindow });
    if (!result.ok) setError(result.error || 'Could not update habit window.');
  }

  function beginEdit(habit: Habit) {
    setEditingId(habit.id);
    setEditName(habit.name);
    setMenuId(null);
  }

  function onRenameKey(event: KeyboardEvent<HTMLInputElement>, habit: Habit) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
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
    if (event.key === 'Enter' && !isImeComposing(event)) {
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

  function renderHabitRow(habit: Habit) {
    const key = `${habit.id}:${todayDate}`;
    const locallyCleared =
      Boolean(clearedTodayIds[habit.id]) && completedMap.get(key) !== true;
    const checked = completedMap.get(key) === true && !locallyCleared;
    const logged = loggedKeys.has(key) && !locallyCleared;
    const isExempt = locallyCleared
      ? false
      : (exemptOverride[habit.id] ?? exemptMap.get(key) === true);
    const skipped = logged && !checked && !isExempt;
    const completedIn14 = days.filter(
      (day) => completedMap.get(`${habit.id}:${day}`) === true,
    ).length;
    const streak = habitStreak(habit.id, todayDate, completedMap);
    const weekDone = weeklyDoneCount(habit.id, todayDate, completedMap);
    const strength = computeHabitStrength(habit, data?.habitLogs ?? [], todayDate);
    const progressLabel =
      habit.cadence === 'weekly'
        ? `${weekDone}/${habit.target_days_per_week} wk`
        : strength.strengthPct > 0
          ? `${strength.strengthPct}%`
          : streak > 0
            ? `${streak}d`
            : '—';
    const progressTitle =
      strength.last10Eligible > 0
        ? `Strength ${strength.strengthPct}% · ${strength.rollingLabel} recent days${strength.passes30d > 0 ? ` · ${strength.passes30d} rest pass${strength.passes30d === 1 ? "" : "es"} honored` : ""}`
        : "Forgiving habit strength builds as you log days";
    const menuOpen = menuId === habit.id;
    return (
      <li key={habit.id} className="py-0.5">
        <div className="flex flex-wrap items-center gap-1">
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
                className={`inline-flex min-h-11 max-w-full items-center truncate text-left font-body text-[14px] ${FOCUS_CLASS} ${
                  checked || skipped || isExempt ? 'text-on-surface-muted' : 'text-on-surface'
                }`}
                onClick={() => beginEdit(habit)}
              >
                {habit.name}
              </button>
            )}
          </div>
          {isExempt ? (
            <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
              Rest
            </span>
          ) : skipped ? (
            <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
              Skipped
            </span>
          ) : null}
          <span
            title={progressTitle}
            className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[12px] tabular-nums text-on-surface-muted"
          >
            <span>{progressLabel}</span>
            {strength.last10Eligible >= 3 ? (
              <span className="rounded-full border border-outline-subtle px-1.5 py-0.5 text-[10px] text-on-surface-muted">
                {strength.rollingLabel}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-label={`More actions for ${habit.name}`}
            className={`${QUIET_PILL_CLASS} min-w-11`}
            onClick={() => {
              setMenuId(menuOpen ? null : habit.id);
              setArchiveId(null);
            }}
          >
            ⋯
          </button>
        </div>
        {menuOpen ? (
          <div className={`mt-1 flex flex-col gap-2 ${INSET_CLASS} px-2.5 py-2`}>
            <button
              type="button"
              className={`${QUIET_PILL_CLASS} self-start`}
              aria-pressed={isExempt}
              disabled={exemptBusyId === habit.id}
              onClick={() => void handleExempt(habit, isExempt)}
            >
              {isExempt ? 'Clear rest' : 'Rest'}
            </button>
            <div
              className="flex items-center gap-[3px]"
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
            <div className="flex flex-wrap items-center gap-1">
              {habit.cadence === 'daily' && !logged ? (
                <button
                  type="button"
                  className={QUIET_PILL_CLASS}
                  onClick={() => void handleToggle(habit, false)}
                >
                  Skip
                </button>
              ) : null}
              <WindowSelect
                value={asHabitWindow(habit.time_of_day)}
                label={`Window for ${habit.name}`}
                onChange={(next) => void saveWindow(habit, next)}
              />
              <button
                type="button"
                className={QUIET_PILL_CLASS}
                onClick={() => void handleArchive(habit)}
              >
                {archiveId === habit.id ? 'Confirm' : 'Archive'}
              </button>
            </div>
          </div>
        ) : null}
      </li>
    );
  }

  const showForm = addOpen || activeHabits.length === 0;

  return (
    <section className={CARD_CLASS}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className={`${HEADLINE_MD_CLASS} text-balance`}>Daily habits</h2>
          <span className={MONO_CLASS}>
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
      ) : shouldGroup ? (
        <div className="mt-3 flex flex-col gap-4">
          {WINDOW_GROUPS.map((group) => {
            const habits = groupedHabits[group.key];
            if (habits.length === 0) return null;
            const doneInGroup = habits.filter((habit) => {
              const key = `${habit.id}:${todayDate}`;
              if (clearedTodayIds[habit.id] && completedMap.get(key) !== true) return false;
              if (completedMap.get(key) === true) return true;
              const override = exemptOverride[habit.id];
              if (override != null) return override;
              return exemptMap.get(key) === true;
            }).length;
            return (
              <section key={group.key}>
                <header className="mb-1 flex items-baseline justify-between border-b border-outline-subtle pb-1">
                  <h3 className="font-body text-[12px] font-medium text-on-surface-muted">{group.label}</h3>
                  <span className={MONO_CLASS}>
                    {doneInGroup}/{habits.length}
                  </span>
                </header>
                <ul className="divide-y divide-outline-subtle">{habits.map((habit) => renderHabitRow(habit))}</ul>
              </section>
            );
          })}
        </div>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-outline-subtle">{activeHabits.map((habit) => renderHabitRow(habit))}</ul>
      )}

      {showForm ? (
        <div className={`mt-4 flex flex-col gap-3 ${INSET_CLASS} p-3`}>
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
          {addOpen || activeHabits.length === 0 ? (
            <>
              {addOpen ? (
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
              ) : null}
              {addOpen && cadence === 'weekly' ? (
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
              <WindowSelect
                value={timeOfDay}
                label="Habit window"
                onChange={setTimeOfDay}
              />
            </>
          ) : null}
          <button
            type="button"
            className={`${PRIMARY_PILL_CLASS} self-start`}
            disabled={!name.trim()}
            onClick={() => void addHabit(name, addOpen ? cadence : 'daily', weeklyTarget, timeOfDay)}
          >
            Add
          </button>
        </div>
      ) : null}

      {archivedHabits.length > 0 ? (
        <details className="obsidian-disclosure mt-4 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-1">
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
