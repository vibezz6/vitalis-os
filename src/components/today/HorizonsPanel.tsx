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
  SEGMENTED_WRAP_CLASS,
} from '@/components/ui/tokens';
import { computeHorizonExecution } from '@/lib/analytics/insights';
import { formatDateShort, formatMinutes } from '@/lib/format';
import type { Goal, GoalDomain, GoalMilestone, HorizonExecutionSummary } from '@/types/os';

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

function parseTargetValue(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return { ok: false };
  return { ok: true, value: parsed };
}

function compoundingCopy(exec: HorizonExecutionSummary | undefined): string {
  if (!exec) return 'No linked focus or tasks yet';
  const parts: string[] = [];
  if (exec.focusMinutes > 0) parts.push(`${formatMinutes(exec.focusMinutes)} focus`);
  if (exec.tasksDone > 0) parts.push(`${exec.tasksDone} done`);
  if (exec.tasksOpen > 0) parts.push(`${exec.tasksOpen} open`);
  return parts.length > 0 ? parts.join(' · ') : 'No linked focus or tasks yet';
}

function isImeSafeEnter(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229;
}

type HorizonsView = 'list' | 'quarter';

const QUARTER_DOMAINS: ReadonlyArray<{ match: readonly string[]; label: string }> = [
  { match: ['health'], label: 'Health' },
  { match: ['learning'], label: 'Study' },
  { match: ['work'], label: 'Career' },
  { match: ['finance'], label: 'Finance' },
  { match: ['craft'], label: 'Craft' },
  { match: ['personal'], label: 'Life' },
];

function quarterExecutionCopy(exec: HorizonExecutionSummary | undefined): string {
  const focus = exec?.focusMinutes ?? 0;
  const done = exec?.tasksDone ?? 0;
  const open = exec?.tasksOpen ?? 0;
  return `${formatMinutes(focus)} focus · ${done} done · ${open} open`;
}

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
  const [formError, setFormError] = useState<string | null>(null);

  async function submit() {
    const trimmed = title.trim();
    if (!trimmed) return;
    const parsed = parseTargetValue(targetValue);
    if (!parsed.ok) {
      setFormError('Enter a numeric target value.');
      return;
    }
    setFormError(null);
    const ok = await onCreate({
      title: trimmed,
      domain,
      target_value: parsed.value,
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
    if (isImeSafeEnter(event)) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <div className={`flex flex-col gap-3 ${INSET_CLASS} p-3`}>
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
      {formError ? (
        <p role="alert" className="font-body text-[13px] text-on-surface-variant">
          {formError}
        </p>
      ) : null}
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
  const { data } = useOSData();
  const {
    createGoal,
    incrementGoal,
    updateGoal,
    deleteGoal,
    createGoalMilestone,
    toggleGoalMilestone,
    updateGoalMilestone,
    deleteGoalMilestone,
  } = useOSActions();

  const [addOpen, setAddOpen] = useState(false);
  const [view, setView] = useState<HorizonsView>('list');
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [milestoneDrafts, setMilestoneDrafts] = useState<Record<string, string>>({});
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTarget, setEditTarget] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [editMilestoneTitle, setEditMilestoneTitle] = useState('');
  const [expandedGoalId, setExpandedGoalId] = useState<string | null>(null);

  const activeGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status === 'active'),
    [data?.goals],
  );
  const inactiveGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status !== 'active'),
    [data?.goals],
  );
  const execution = useMemo(() => {
    if (!data) return {};
    return computeHorizonExecution({
      goals: data.goals,
      tasks: data.tasks,
      studySessions: data.studySessions,
    });
  }, [data]);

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
    if (delta < 0 && Number(goal.current_value) <= 0) return;
    setError(null);
    const result = await incrementGoal(goal.id, delta);
    if (!result.ok) setError(result.error || 'Could not update progress.');
  }

  async function handleComplete(goal: Goal) {
    setError(null);
    const result = await updateGoal(goal.id, { status: 'completed' });
    if (!result.ok) setError(result.error || 'Could not complete horizon.');
  }

  async function handlePause(goal: Goal) {
    setError(null);
    const result = await updateGoal(goal.id, { status: 'paused' });
    if (!result.ok) setError(result.error || 'Could not pause horizon.');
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

  function beginGoalEdit(goal: Goal) {
    setExpandedGoalId(goal.id);
    setEditingGoalId(goal.id);
    setEditTitle(goal.title);
    setEditTarget(goal.target_value != null ? String(goal.target_value) : '');
    setEditUnit(goal.unit ?? '');
    setEditDate(goal.target_date ?? '');
    setError(null);
  }

  async function saveGoalEdit(goal: Goal) {
    const title = editTitle.trim();
    if (!title) {
      setError('Enter a horizon title.');
      return;
    }
    const parsed = parseTargetValue(editTarget);
    if (!parsed.ok) {
      setError('Enter a numeric target value.');
      return;
    }
    setError(null);
    const result = await updateGoal(goal.id, {
      title,
      target_value: parsed.value,
      unit: editUnit.trim() || null,
      target_date: editDate || null,
    });
    if (!result.ok) {
      setError(result.error || 'Could not update horizon.');
      return;
    }
    setEditingGoalId(null);
  }

  function onGoalEditKey(event: KeyboardEvent<HTMLInputElement>, goal: Goal) {
    if (isImeSafeEnter(event)) {
      event.preventDefault();
      void saveGoalEdit(goal);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditingGoalId(null);
    }
  }

  async function saveMilestoneEdit(milestone: GoalMilestone) {
    const title = editMilestoneTitle.trim();
    if (!title || title === milestone.title) {
      setEditingMilestoneId(null);
      return;
    }
    setError(null);
    const result = await updateGoalMilestone(milestone.id, milestone.goal_id, { title });
    if (!result.ok) {
      setError(result.error || 'Could not rename milestone.');
      return;
    }
    setEditingMilestoneId(null);
  }

  function onMilestoneEditKey(event: KeyboardEvent<HTMLInputElement>, milestone: GoalMilestone) {
    if (isImeSafeEnter(event)) {
      event.preventDefault();
      void saveMilestoneEdit(milestone);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditingMilestoneId(null);
    }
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
    if (isImeSafeEnter(event)) {
      event.preventDefault();
      void addMilestone(goalId);
    }
  }

  function toggleExpanded(goalId: string) {
    setExpandedGoalId((current) => (current === goalId ? null : goalId));
    setRemoveId(null);
    if (editingGoalId === goalId) setEditingGoalId(null);
  }

  const visibleGoals = showInactive ? [...activeGoals, ...inactiveGoals] : activeGoals;
  const quarterGroups = QUARTER_DOMAINS.map((domain) => ({
    label: domain.label,
    goals: activeGoals.filter((goal) => domain.match.includes(goal.domain)),
  })).filter((group) => group.goals.length > 0);
  const quarterFocusMinutes = activeGoals.reduce(
    (acc, goal) => acc + (execution[goal.id]?.focusMinutes ?? 0),
    0,
  );
  const nextMilestoneDate = payload.goalMilestones
    .filter((milestone) => {
      if (milestone.done || !milestone.target_date) return false;
      return activeGoals.some((goal) => goal.id === milestone.goal_id);
    })
    .map((milestone) => milestone.target_date)
    .filter((date): date is string => date != null && date >= payload.todayDate)
    .sort()[0];

  return (
    <section className={CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className={HEADLINE_MD_CLASS}>Horizons</h2>
          <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">
            {activeGoals.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div
            className={SEGMENTED_WRAP_CLASS}
            role="group"
            aria-label="Horizons view"
          >
            <button
              type="button"
              aria-pressed={view === 'list'}
              className={`inline-flex min-h-11 items-center rounded-full px-3 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS} ${
                view === 'list'
                  ? 'bg-surface-container-high text-on-surface'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
              onClick={() => setView('list')}
            >
              List
            </button>
            <button
              type="button"
              aria-pressed={view === 'quarter'}
              className={`inline-flex min-h-11 items-center rounded-full px-3 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS} ${
                view === 'quarter'
                  ? 'bg-surface-container-high text-on-surface'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
              onClick={() => setView('quarter')}
            >
              Quarter
            </button>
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
      </div>

      {view === 'list' && inactiveGoals.length > 0 ? (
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
        <div className="mt-4">
          <GoalForm onCreate={handleCreate} />
        </div>
      ) : null}

      {view === 'quarter' && activeGoals.length > 0 ? (
        <div className="mt-4 flex flex-col gap-4">
          {quarterGroups.map((group) => (
            <section key={group.label} className="flex flex-col gap-2">
              <h3 className="font-body text-[12px] text-on-surface-muted">{group.label}</h3>
              <ul className="flex flex-col gap-2">
                {group.goals.map((goal) => {
                  const milestones = payload.goalMilestones.filter(
                    (milestone) => milestone.goal_id === goal.id,
                  );
                  const doneCount = milestones.filter((milestone) => milestone.done).length;
                  const hasTarget = goal.target_value != null && goal.target_value > 0;
                  const progress = hasTarget
                    ? clampPercent((Number(goal.current_value) / Number(goal.target_value)) * 100)
                    : 0;
                  const exec = execution[goal.id];
                  return (
                    <li
                      key={goal.id}
                      className={`${INSET_CLASS} px-3 py-2.5`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="min-w-0 font-body text-[14px] text-on-surface">{goal.title}</p>
                        <p className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                          {goal.target_date ? formatDateShort(goal.target_date) : 'No target date'}
                        </p>
                      </div>
                      <p className="mt-1 font-mono text-[11px] tabular-nums text-on-surface-muted">
                        {doneCount}/{milestones.length} milestones
                      </p>
                      {hasTarget ? (
                        <div
                          role="progressbar"
                          aria-label={`${goal.title} progress`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(progress)}
                          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
                        >
                          <div
                            className="h-full rounded-full bg-on-surface"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                      ) : null}
                      <p className="mt-1.5 font-body text-[12px] text-on-surface-muted">
                        {quarterExecutionCopy(exec)}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <p className="border-t border-outline-subtle pt-3 font-body text-[12px] text-on-surface-muted">
            {activeGoals.length} active {activeGoals.length === 1 ? 'horizon' : 'horizons'} ·{' '}
            {formatMinutes(quarterFocusMinutes)} linked focus · Next milestone{' '}
            {nextMilestoneDate ? formatDateShort(nextMilestoneDate) : 'none'}
          </p>
        </div>
      ) : null}

      {view === 'list' && visibleGoals.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3">
          {visibleGoals.map((goal) => {
            const milestones = payload.goalMilestones.filter(
              (milestone) => milestone.goal_id === goal.id,
            );
            const hasTarget = goal.target_value != null && goal.target_value > 0;
            const progress = hasTarget
              ? clampPercent((Number(goal.current_value) / Number(goal.target_value)) * 100)
              : 0;
            const exec = execution[goal.id];
            const currentValue = Number(goal.current_value);
            const expanded = expandedGoalId === goal.id;
            const linkedTasks = payload.tasks.filter(
              (task) => task.goal_id === goal.id && task.status !== 'archived',
            );
            const openTasks = linkedTasks.filter((task) => task.status === 'todo');
            const recentDoneTasks = linkedTasks
              .filter((task) => task.status === 'done')
              .slice()
              .sort((a, b) => {
                const aDate = a.completed_day_date ?? '';
                const bDate = b.completed_day_date ?? '';
                return aDate < bDate ? 1 : aDate > bDate ? -1 : 0;
              })
              .slice(0, 5);
            const linkedVault = (payload.vaultItems ?? []).filter((item) => item.goal_id === goal.id);
            const linkedDecisions = (payload.decisions ?? []).filter(
              (decision) => decision.goal_id === goal.id,
            );
            return (
              <li
                key={goal.id}
                className={`${INSET_CLASS} p-3`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {editingGoalId === goal.id ? (
                      <div className="flex flex-col gap-2">
                        <input
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          onKeyDown={(event) => onGoalEditKey(event, goal)}
                          aria-label={`Rename ${goal.title}`}
                          maxLength={120}
                          autoFocus
                          className={INPUT_CLASS}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            value={editTarget}
                            onChange={(event) => setEditTarget(event.target.value)}
                            onKeyDown={(event) => onGoalEditKey(event, goal)}
                            aria-label={`Target value for ${goal.title}`}
                            inputMode="decimal"
                            placeholder="Target value"
                            className={INPUT_CLASS}
                          />
                          <input
                            value={editUnit}
                            onChange={(event) => setEditUnit(event.target.value)}
                            onKeyDown={(event) => onGoalEditKey(event, goal)}
                            aria-label={`Unit for ${goal.title}`}
                            maxLength={16}
                            placeholder="Unit"
                            className={INPUT_CLASS}
                          />
                        </div>
                        <input
                          type="date"
                          value={editDate}
                          onChange={(event) => setEditDate(event.target.value)}
                          aria-label={`Target date for ${goal.title}`}
                          className={INPUT_CLASS}
                        />
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void saveGoalEdit(goal)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => setEditingGoalId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          aria-expanded={expanded}
                          className={`inline-flex min-h-11 max-w-full items-center text-left font-body text-[15px] text-on-surface ${FOCUS_CLASS}`}
                          onClick={() => toggleExpanded(goal.id)}
                        >
                          {goal.title}
                        </button>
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
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`More actions for ${goal.title}`}
                    className={`${QUIET_PILL_CLASS} min-w-11`}
                    onClick={() => toggleExpanded(goal.id)}
                  >
                    ⋯
                  </button>
                </div>

                <p className={`mt-2 ${MONO_CLASS}`}>
                  {compoundingCopy(exec)}
                </p>

                {hasTarget ? (
                  <div className="mt-3">
                    <div
                      role="progressbar"
                      aria-label={`${goal.title} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(progress)}
                      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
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
                            disabled={currentValue <= 0}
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

                {expanded ? (
                  <div className="mt-3 flex flex-col">
                    <div className="border-t border-outline-subtle py-3">
                      <h3 className="flex items-baseline justify-between gap-2 font-body text-[12px] text-on-surface-muted">
                        <span>Milestones</span>
                        <span className={MONO_CLASS}>{milestones.length}</span>
                      </h3>
                      {milestones.length > 0 ? (
                        <ul className="mt-1 flex flex-col">
                          {milestones.map((milestone) => (
                            <li
                              key={milestone.id}
                              className="flex min-h-11 items-center gap-1 rounded-lg hover:bg-surface-container"
                            >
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
                                  void toggleGoalMilestone(
                                    milestone.id,
                                    !milestone.done,
                                    payload.todayDate,
                                  )
                                }
                              >
                                <CheckMark checked={milestone.done} />
                              </button>
                              {editingMilestoneId === milestone.id ? (
                                <input
                                  value={editMilestoneTitle}
                                  onChange={(event) => setEditMilestoneTitle(event.target.value)}
                                  onKeyDown={(event) => onMilestoneEditKey(event, milestone)}
                                  aria-label={`Rename ${milestone.title}`}
                                  maxLength={160}
                                  autoFocus
                                  className={INPUT_CLASS}
                                />
                              ) : (
                                <button
                                  type="button"
                                  className={`inline-flex min-h-11 min-w-0 flex-1 items-center truncate text-left font-body text-[13px] ${FOCUS_CLASS} ${
                                    milestone.done
                                      ? 'text-on-surface-muted line-through'
                                      : 'text-on-surface'
                                  }`}
                                  onClick={() => {
                                    setEditingMilestoneId(milestone.id);
                                    setEditMilestoneTitle(milestone.title);
                                  }}
                                >
                                  {milestone.title}
                                </button>
                              )}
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
                      ) : (
                        <p className="mt-1 font-body text-[13px] text-on-surface-muted">
                          No milestones yet.
                        </p>
                      )}
                      {goal.status === 'active' ? (
                        <div className="mt-2 flex gap-2">
                          <input
                            value={milestoneDrafts[goal.id] ?? ''}
                            onChange={(event) =>
                              setMilestoneDrafts((prev) => ({
                                ...prev,
                                [goal.id]: event.target.value,
                              }))
                            }
                            onKeyDown={(event) => onMilestoneEnter(event, goal.id)}
                            placeholder="+ Milestone"
                            aria-label={`Add milestone to ${goal.title}`}
                            maxLength={160}
                            className={INPUT_CLASS}
                          />
                        </div>
                      ) : null}
                    </div>

                    <div className="border-t border-outline-subtle py-3">
                      <h3 className="flex items-baseline justify-between gap-2 font-body text-[12px] text-on-surface-muted">
                        <span>Linked tasks</span>
                        <span className={MONO_CLASS}>{linkedTasks.length}</span>
                      </h3>
                      {openTasks.length === 0 && recentDoneTasks.length === 0 ? (
                        <p className="mt-1 font-body text-[13px] text-on-surface-muted">
                          No linked tasks.
                        </p>
                      ) : (
                        <ul className="mt-1 flex flex-col gap-1">
                          {openTasks.map((task) => (
                            <li
                              key={task.id}
                              className="truncate font-body text-[13px] text-on-surface"
                            >
                              {task.title}
                            </li>
                          ))}
                          {recentDoneTasks.map((task) => (
                            <li
                              key={task.id}
                              className="truncate font-body text-[13px] text-on-surface-muted line-through"
                            >
                              {task.title}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="border-t border-outline-subtle py-3">
                      <h3 className="flex items-baseline justify-between gap-2 font-body text-[12px] text-on-surface-muted">
                        <span>Saved Links</span>
                        <span className={MONO_CLASS}>{linkedVault.length}</span>
                      </h3>
                      {linkedVault.length === 0 ? (
                        <p className="mt-1 font-body text-[13px] text-on-surface-muted">
                          No saved links attached.
                        </p>
                      ) : (
                        <ul className="mt-1 flex flex-col gap-1">
                          {linkedVault.map((item) => (
                            <li
                              key={item.id}
                              className="truncate font-body text-[13px] text-on-surface"
                            >
                              {item.title}
                              <span className="ml-2 font-body text-[11px] text-on-surface-muted">
                                {item.status}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="border-t border-outline-subtle py-3">
                      <h3 className="flex items-baseline justify-between gap-2 font-body text-[12px] text-on-surface-muted">
                        <span>Decisions</span>
                        <span className={MONO_CLASS}>{linkedDecisions.length}</span>
                      </h3>
                      {linkedDecisions.length === 0 ? (
                        <p className="mt-1 font-body text-[13px] text-on-surface-muted">
                          No linked decisions.
                        </p>
                      ) : (
                        <ul className="mt-1 flex flex-col gap-1">
                          {linkedDecisions.map((decision) => (
                            <li
                              key={decision.id}
                              className="truncate font-body text-[13px] text-on-surface"
                            >
                              {decision.title}
                              <span className="ml-2 font-body text-[11px] text-on-surface-muted">
                                {decision.status === 'reviewed' ? 'Reviewed' : 'Open'}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <p className={`border-t border-outline-subtle py-3 ${MONO_CLASS}`}>
                      Focus · {formatMinutes(exec?.focusMinutes ?? 0)}
                      {exec?.focusSessions
                        ? ` · ${exec.focusSessions} ${exec.focusSessions === 1 ? 'session' : 'sessions'}`
                        : ''}
                    </p>

                    <div className="flex flex-wrap gap-1 border-t border-outline-subtle pt-3">
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => beginGoalEdit(goal)}
                      >
                        Edit
                      </button>
                      {goal.status === 'active' ? (
                        <>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void handlePause(goal)}
                          >
                            Pause
                          </button>
                          <button
                            type="button"
                            className={QUIET_PILL_CLASS}
                            onClick={() => void handleComplete(goal)}
                          >
                            Complete
                          </button>
                        </>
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
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
