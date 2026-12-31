'use client';

import { useMemo, useState, type KeyboardEvent } from 'react';
import { useOS } from '@/components/OSProvider';
import { formatDateShort } from '@/lib/format';
import type { Goal, GoalDomain } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const CHIP_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`;
const CHECK_CLASS = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg ${FOCUS_CLASS}`;

const DOMAINS: ReadonlyArray<{ value: GoalDomain; label: string }> = [
  { value: 'health', label: 'Health' },
  { value: 'work', label: 'Work' },
  { value: 'learning', label: 'Learning' },
  { value: 'finance', label: 'Finance' },
  { value: 'personal', label: 'Personal' },
];

const DOMAIN_LABEL: Record<string, string> = {
  health: 'Health',
  work: 'Work',
  learning: 'Learning',
  finance: 'Finance',
  personal: 'Personal',
};

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-4 w-4 items-center justify-center rounded-[3px] border ${
        checked ? 'border-on-surface bg-on-surface' : 'border-outline bg-transparent'
      }`}
    >
      {checked ? (
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 text-surface" fill="none" aria-hidden="true">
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

function GoalForm({
  onCreate,
}: {
  onCreate: (input: {
    title: string;
    domain: GoalDomain;
    target_value: number | null;
    unit: string | null;
    target_date: string | null;
  }) => Promise<boolean>;
}) {
  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState<GoalDomain>('personal');
  const [targetValue, setTargetValue] = useState('');
  const [unit, setUnit] = useState('');
  const [targetDate, setTargetDate] = useState('');

  async function submit() {
    const trimmed = title.trim();
    if (!trimmed) return;
    const parsed = targetValue.trim() === '' ? null : Number(targetValue);
    const ok = await onCreate({
      title: trimmed,
      domain,
      target_value: parsed != null && Number.isFinite(parsed) ? parsed : null,
      unit: unit.trim() || null,
      target_date: targetDate || null,
    });
    if (ok) {
      setTitle('');
      setTargetValue('');
      setUnit('');
      setTargetDate('');
    }
  }

  function onEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={onEnter}
        placeholder="Horizon title"
        aria-label="Horizon title"
        maxLength={120}
        className={INPUT_CLASS}
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Domain">
        {DOMAINS.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={domain === item.value}
            className={`${CHIP_CLASS} ${domain === item.value ? 'border-outline text-on-surface' : ''}`}
            onClick={() => setDomain(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input
          value={targetValue}
          onChange={(event) => setTargetValue(event.target.value)}
          onKeyDown={onEnter}
          placeholder="Target value"
          aria-label="Target value"
          inputMode="decimal"
          className={INPUT_CLASS}
        />
        <input
          value={unit}
          onChange={(event) => setUnit(event.target.value)}
          onKeyDown={onEnter}
          placeholder="Unit"
          aria-label="Unit"
          maxLength={16}
          className={INPUT_CLASS}
        />
      </div>
      <input
        type="date"
        value={targetDate}
        onChange={(event) => setTargetDate(event.target.value)}
        aria-label="Target date"
        className={INPUT_CLASS}
      />
      <button
        type="button"
        className={`${PRIMARY_PILL_CLASS} self-start`}
        disabled={!title.trim()}
        onClick={() => void submit()}
      >
        Add
      </button>
    </div>
  );
}

export function HorizonsPanel() {
  const {
    data,
    createGoal,
    incrementGoal,
    updateGoal,
    deleteGoal,
    createGoalMilestone,
    toggleGoalMilestone,
    deleteGoalMilestone,
  } = useOS();

  const [addOpen, setAddOpen] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [milestoneDrafts, setMilestoneDrafts] = useState<Record<string, string>>({});
  const [removeId, setRemoveId] = useState<string | null>(null);

  const activeGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status === 'active'),
    [data?.goals],
  );
  const inactiveGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status !== 'active'),
    [data?.goals],
  );

  if (!data) return null;

  const payload = data;

  async function handleCreate(input: {
    title: string;
    domain: GoalDomain;
    target_value: number | null;
    unit: string | null;
    target_date: string | null;
  }): Promise<boolean> {
    setError(null);
    const result = await createGoal(input);
    if (!result.ok) {
      setError(result.error || 'Could not add horizon.');
      return false;
    }
    setAddOpen(false);
    return true;
  }

  async function handleIncrement(goal: Goal, delta: number) {
    setError(null);
    const result = await incrementGoal(goal.id, delta);
    if (!result.ok) setError(result.error || 'Could not update progress.');
  }

  async function handleComplete(goal: Goal) {
    setError(null);
    const result = await updateGoal(goal.id, { status: 'completed' });
    if (!result.ok) setError(result.error || 'Could not complete horizon.');
  }

  async function handleRemove(goal: Goal) {
    if (removeId !== goal.id) {
      setRemoveId(goal.id);
      return;
    }
    setError(null);
    const result = await deleteGoal(goal.id);
    setRemoveId(null);
    if (!result.ok) setError(result.error || 'Could not remove horizon.');
  }

  async function addMilestone(goalId: string) {
    const title = (milestoneDrafts[goalId] ?? '').trim();
    if (!title) return;
    setError(null);
    const result = await createGoalMilestone(goalId, title);
    if (!result.ok) {
      setError(result.error || 'Could not add milestone.');
      return;
    }
    setMilestoneDrafts((prev) => ({ ...prev, [goalId]: '' }));
  }

  function onMilestoneEnter(event: KeyboardEvent<HTMLInputElement>, goalId: string) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void addMilestone(goalId);
    }
  }

  const visibleGoals = showInactive ? [...activeGoals, ...inactiveGoals] : activeGoals;

  return (
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className="font-headline text-[20px] leading-6 text-on-surface">Horizons</h2>
          <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">
            {activeGoals.length}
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

      {inactiveGoals.length > 0 ? (
        <button
          type="button"
          className={`mt-2 inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
          onClick={() => setShowInactive((open) => !open)}
        >
          {showInactive ? 'Hide completed & paused' : 'Show completed & paused'}
        </button>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}

      {activeGoals.length === 0 ? (
        <div className="mt-4">
          <p className="font-body text-[14px] text-on-surface-variant">
            Add a horizon to anchor today’s priorities.
          </p>
          <div className="mt-3">
            <GoalForm onCreate={handleCreate} />
          </div>
        </div>
      ) : addOpen ? (
        <div className="mt-4 rounded-xl border border-outline-subtle bg-surface-container-low p-3">
          <GoalForm onCreate={handleCreate} />
        </div>
      ) : null}

      {visibleGoals.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3">
          {visibleGoals.map((goal) => {
            const milestones = payload.goalMilestones.filter(
              (milestone) => milestone.goal_id === goal.id,
            );
            const hasTarget = goal.target_value != null && goal.target_value > 0;
            const progress = hasTarget
              ? clampPercent((Number(goal.current_value) / Number(goal.target_value)) * 100)
              : 0;
            return (
              <li
                key={goal.id}
                className="rounded-xl border border-outline-subtle bg-surface-container-low p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-body text-[15px] text-on-surface">{goal.title}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                        {DOMAIN_LABEL[goal.domain] ?? goal.domain}
                      </span>
                      {goal.target_date ? (
                        <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                          {formatDateShort(goal.target_date)}
                        </span>
                      ) : null}
                      {goal.status !== 'active' ? (
                        <span className="font-body text-[11px] text-on-surface-muted">
                          {goal.status === 'completed' ? 'Completed' : 'Paused'}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {hasTarget ? (
                  <div className="mt-3">
                    <div
                      role="progressbar"
                      aria-label={`${goal.title} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(progress)}
                      className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high"
                    >
                      <div
                        className="h-full rounded-full bg-on-surface"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">
                        {goal.current_value} / {goal.target_value}
                        {goal.unit ? ` ${goal.unit}` : ''}
                      </p>
                      {goal.status === 'active' ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void handleIncrement(goal, -1)}
                          >
                            −1
                          </button>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void handleIncrement(goal, 1)}
                          >
                            +1
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {milestones.length > 0 ? (
                  <ul className="mt-2 flex flex-col">
                    {milestones.map((milestone) => (
                      <li key={milestone.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={milestone.done}
                          aria-label={
                            milestone.done
                              ? `Mark ${milestone.title} incomplete`
                              : `Complete ${milestone.title}`
                          }
                          className={CHECK_CLASS}
                          onClick={() =>
                            void toggleGoalMilestone(milestone.id, !milestone.done, payload.todayDate)
                          }
                        >
                          <CheckMark checked={milestone.done} />
                        </button>
                        <p
                          className={`min-w-0 flex-1 truncate font-body text-[13px] ${
                            milestone.done
                              ? 'text-on-surface-muted line-through'
                              : 'text-on-surface'
                          }`}
                        >
                          {milestone.title}
                        </p>
                        <button
                          type="button"
                          aria-label={`Delete ${milestone.title}`}
                          className={QUIET_PILL_CLASS}
                          onClick={() => void deleteGoalMilestone(milestone.id)}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {goal.status === 'active' ? (
                  <div className="mt-2 flex gap-2">
                    <input
                      value={milestoneDrafts[goal.id] ?? ''}
                      onChange={(event) =>
                        setMilestoneDrafts((prev) => ({ ...prev, [goal.id]: event.target.value }))
                      }
                      onKeyDown={(event) => onMilestoneEnter(event, goal.id)}
                      placeholder="+ Milestone"
                      aria-label={`Add milestone to ${goal.title}`}
                      maxLength={160}
                      className={INPUT_CLASS}
                    />
                  </div>
                ) : null}

                <div className="mt-2 flex flex-wrap gap-1">
                  {goal.status === 'active' ? (
                    <button
                      type="button"
                      className={QUIET_PILL_CLASS}
                      onClick={() => void handleComplete(goal)}
                    >
                      Complete
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={QUIET_PILL_CLASS}
                      onClick={() => void updateGoal(goal.id, { status: 'active' })}
                    >
                      Reopen
                    </button>
                  )}
                  <button
                    type="button"
                    className={QUIET_PILL_CLASS}
                    onClick={() => void handleRemove(goal)}
                  >
                    {removeId === goal.id ? 'Confirm remove' : 'Remove'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
