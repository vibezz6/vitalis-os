'use client';

import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateShort } from '@/lib/format';
import type { Decision, Goal } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT =
  `min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const TEXTAREA =
  `min-h-[5.5rem] w-full resize-y rounded-lg border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[16px] leading-[1.65] text-pretty text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY =
  `inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-4 font-body text-[13px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET =
  `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3.5 font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-40 ${FOCUS_CLASS}`;
const PILL =
  'rounded-full bg-surface-container-high px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-variant';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';

type Filter = 'open' | 'due' | 'reviewed';
type Horizon = '30' | '90' | 'custom' | 'none';

const CONFIDENCE = [1, 2, 3, 4, 5] as const;
const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'due', label: 'Due for review' },
  { value: 'reviewed', label: 'Reviewed' },
];
const HORIZONS: ReadonlyArray<{ value: Horizon; label: string }> = [
  { value: '30', label: '+30d' },
  { value: '90', label: '+90d' },
  { value: 'custom', label: 'Custom date' },
  { value: 'none', label: 'None' },
];

function isImeComposing(event: KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function chipClass(active: boolean): string {
  return `inline-flex min-h-11 items-center justify-center rounded-full border px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS} ${
    active
      ? 'border-outline bg-surface-container-high text-on-surface'
      : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface'
  }`;
}

function isDue(decision: Decision, todayDate: string): boolean {
  return (
    decision.status === 'open' &&
    decision.review_date != null &&
    decision.review_date <= todayDate
  );
}

function goalTitle(goals: Goal[], goalId: string | null): string | null {
  if (!goalId) return null;
  return goals.find((goal) => goal.id === goalId)?.title ?? null;
}

function ScorePills({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (next: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {CONFIDENCE.map((n) => {
        const active = value === n;
        return (
          <button
            key={n}
            type="button"
            aria-pressed={active}
            aria-label={`${label} ${n} of 5`}
            onClick={() => onChange(n)}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border font-mono text-[13px] tabular-nums transition-colors duration-100 ${FOCUS_CLASS} ${
              active
                ? 'border-outline bg-surface-container-high text-on-surface'
                : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface'
            }`}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}

function DecisionCard({
  decision,
  todayDate,
  goals,
  updateDecision,
  deleteDecision,
}: {
  decision: Decision;
  todayDate: string;
  goals: Goal[];
  updateDecision: ReturnType<typeof useOSActions>['updateDecision'];
  deleteDecision: ReturnType<typeof useOSActions>['deleteDecision'];
}) {
  const uid = useId();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [actualOutcome, setActualOutcome] = useState(decision.actual_outcome ?? '');
  const [outcomeScore, setOutcomeScore] = useState<number | null>(decision.outcome_score);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const horizon = goalTitle(goals, decision.goal_id);
  const due = isDue(decision, todayDate);
  const reviewed = decision.status === 'reviewed';

  async function saveReview() {
    if (outcomeScore == null) {
      setError('Choose an outcome score from 1 to 5.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await updateDecision(decision.id, {
      status: 'reviewed',
      actual_outcome: actualOutcome.trim() ? actualOutcome.trim().slice(0, 2000) : null,
      outcome_score: outcomeScore,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error || 'Could not save this review.');
      return;
    }
    setReviewOpen(false);
  }

  async function reopen() {
    setBusy(true);
    setError(null);
    const result = await updateDecision(decision.id, { status: 'open' });
    setBusy(false);
    setMenuOpen(false);
    if (!result.ok) setError(result.error || 'Could not reopen this decision.');
  }

  async function confirmRemove() {
    setBusy(true);
    setError(null);
    const result = await deleteDecision(decision.id);
    setBusy(false);
    if (!result.ok) setError(result.error || 'Could not delete this decision.');
  }

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-headline text-[20px] leading-6 text-balance text-on-surface">{decision.title}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-on-surface-muted">
            <time dateTime={decision.decided_date}>{formatDateShort(decision.decided_date)}</time>
            <span>Confidence {decision.confidence}/5</span>
            {decision.review_date ? (
              <span>Review {formatDateShort(decision.review_date)}</span>
            ) : (
              <span>No review date</span>
            )}
          </p>
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={`More actions for ${decision.title}`}
            aria-expanded={menuOpen}
            aria-controls={`${uid}-menu`}
            onClick={() => {
              setMenuOpen((open) => !open);
              setConfirmDelete(false);
            }}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:bg-surface-container-low hover:text-on-surface ${FOCUS_CLASS}`}
          >
            <span aria-hidden="true">⋯</span>
          </button>
          {menuOpen ? (
            <div
              id={`${uid}-menu`}
              className="absolute right-0 z-10 mt-1 flex min-w-40 flex-col rounded-xl border border-outline-subtle bg-surface-container p-1"
            >
              {reviewed ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void reopen()}
                  className={`inline-flex min-h-11 items-center rounded-lg px-3 text-left font-body text-[13px] text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  Reopen
                </button>
              ) : null}
              {confirmDelete ? (
                <div className="flex flex-col gap-1 px-2 py-1">
                  <p className="font-body text-[12px] text-on-surface-variant">Delete this decision?</p>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void confirmRemove()}
                      className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 font-body text-[13px] text-on-surface hover:bg-surface-container-high ${FOCUS_CLASS}`}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 font-body text-[13px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className={`inline-flex min-h-11 items-center rounded-lg px-3 text-left font-body text-[13px] text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  Delete
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {due ? <span className={PILL}>Due for review</span> : null}
        {horizon ? <span className={PILL}>{horizon}</span> : null}
        {reviewed ? <span className={PILL}>Reviewed</span> : null}
      </div>

      <div className="flex flex-col gap-2">
        <p className="max-w-[65ch] font-body text-[15px] leading-[1.65] text-pretty text-on-surface">
          <span className={LABEL}>Choice </span>
          {decision.choice}
        </p>
        {decision.context ? (
          <p className="max-w-[65ch] font-body text-[15px] leading-[1.65] text-pretty text-on-surface-variant">
            {decision.context}
          </p>
        ) : null}
        {decision.expected_outcome ? (
          <p className="max-w-[65ch] font-body text-[15px] leading-[1.65] text-pretty text-on-surface-variant">
            <span className={LABEL}>Expected </span>
            {decision.expected_outcome}
          </p>
        ) : null}
      </div>

      {reviewed ? (
        <div className="flex flex-col gap-1.5 border-t border-outline-subtle pt-3">
          {decision.actual_outcome ? (
            <p className="max-w-[65ch] font-body text-[15px] leading-[1.65] text-pretty text-on-surface">
              <span className={LABEL}>Actual </span>
              {decision.actual_outcome}
            </p>
          ) : null}
          <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
            Confidence {decision.confidence}/5 → Outcome {decision.outcome_score ?? '—'}/5
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={reviewOpen}
            onClick={() => setReviewOpen((open) => !open)}
            className={`${QUIET} self-start`}
          >
            {reviewOpen ? 'Close review' : 'Review outcome'}
          </button>
          {reviewOpen ? (
            <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${uid}-actual`} className="font-body text-[13px] font-medium text-on-surface">
                  Actual outcome
                </label>
                <textarea
                  id={`${uid}-actual`}
                  maxLength={2000}
                  value={actualOutcome}
                  onChange={(event) => setActualOutcome(event.target.value)}
                  placeholder="What actually happened?"
                  className={TEXTAREA}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="font-body text-[13px] font-medium text-on-surface">Outcome score (1–5)</span>
                <ScorePills label="Outcome score" value={outcomeScore} onChange={setOutcomeScore} />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveReview()}
                className={`${PRIMARY} self-start`}
              >
                Save review
              </button>
            </div>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
    </article>
  );
}

export function DecisionsPanel() {
  const { data } = useOSData();
  const { createDecision, updateDecision, deleteDecision } = useOSActions();
  const uid = useId();
  const [filter, setFilter] = useState<Filter>('open');
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [choice, setChoice] = useState('');
  const [context, setContext] = useState('');
  const [expected, setExpected] = useState('');
  const [confidence, setConfidence] = useState(3);
  const [horizon, setHorizon] = useState<Horizon>('30');
  const [customDate, setCustomDate] = useState('');
  const [goalId, setGoalId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const todayDate = data?.todayDate ?? '';
  const decisions = data?.decisions;
  const goals = data?.goals;
  const activeGoals = useMemo(
    () => (goals ?? []).filter((goal) => goal.status === 'active'),
    [goals],
  );
  const dueCount = useMemo(
    () => (decisions ?? []).filter((decision) => isDue(decision, todayDate)).length,
    [decisions, todayDate],
  );

  const visible = useMemo(() => {
    const rows = (decisions ?? []).filter((decision) => {
      if (filter === 'reviewed') return decision.status === 'reviewed';
      if (filter === 'due') return isDue(decision, todayDate);
      return decision.status === 'open';
    });
    if (filter === 'due') {
      return [...rows].sort((a, b) => {
        const left = a.review_date ?? '';
        const right = b.review_date ?? '';
        return left < right ? -1 : left > right ? 1 : 0;
      });
    }
    return rows;
  }, [decisions, filter, todayDate]);

  if (!data) return null;

  const decisionRows = data.decisions ?? [];
  const goalRows = data.goals ?? [];

  function resetForm() {
    setTitle('');
    setChoice('');
    setContext('');
    setExpected('');
    setConfidence(3);
    setHorizon('30');
    setCustomDate('');
    setGoalId('');
    setError(null);
  }

  function reviewDateForHorizon(): string | null {
    if (horizon === 'none') return null;
    if (horizon === '90') return shiftDayDate(todayDate, 90);
    if (horizon === 'custom') return customDate || null;
    return shiftDayDate(todayDate, 30);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanTitle = title.trim();
    const cleanChoice = choice.trim();
    if (!cleanTitle) {
      setError('Enter a decision title.');
      return;
    }
    if (!cleanChoice) {
      setError('Enter the choice you made.');
      return;
    }
    if (horizon === 'custom' && !/^\d{4}-\d{2}-\d{2}$/.test(customDate)) {
      setError('Choose a custom review date.');
      return;
    }

    const payload = {
      decided_date: todayDate,
      title: cleanTitle.slice(0, 160),
      choice: cleanChoice.slice(0, 1000),
      context: context.trim() ? context.trim().slice(0, 2000) : null,
      expected_outcome: expected.trim() ? expected.trim().slice(0, 1000) : null,
      confidence,
      review_date: reviewDateForHorizon(),
      goal_id: goalId || null,
    };

    const snapshot = {
      title,
      choice,
      context,
      expected,
      confidence,
      horizon,
      customDate,
      goalId,
    };

    resetForm();
    setFormOpen(false);

    void createDecision(payload).then((result) => {
      if (!result.ok) {
        setTitle(snapshot.title);
        setChoice(snapshot.choice);
        setContext(snapshot.context);
        setExpected(snapshot.expected);
        setConfidence(snapshot.confidence);
        setHorizon(snapshot.horizon);
        setCustomDate(snapshot.customDate);
        setGoalId(snapshot.goalId);
        setFormOpen(true);
        setError(result.error || 'Could not log this decision.');
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-headline text-[20px] leading-6 text-on-surface">Decisions</h2>
            <p className="mt-1 font-body text-[13px] text-on-surface-muted">
              High-leverage choices, expected outcomes, and later calibration.
            </p>
          </div>
          <button
            type="button"
            aria-expanded={formOpen}
            aria-controls={`${uid}-form`}
            onClick={() => {
              setFormOpen((open) => !open);
              setError(null);
            }}
            className={PRIMARY}
          >
            {formOpen ? 'Close' : '+ Log decision'}
          </button>
        </div>

        <div role="group" aria-label="Decision filter" className="flex flex-wrap items-center gap-1.5">
          {FILTERS.map((item) => {
            const active = filter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.value)}
                className={chipClass(active)}
              >
                {item.label}
                {item.value === 'due' && dueCount > 0 ? (
                  <span className="ml-1.5 font-mono text-[11px] tabular-nums">{dueCount}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      {formOpen ? (
        <form
          id={`${uid}-form`}
          onSubmit={handleSubmit}
          className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-5"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-title`} className="font-body text-[13px] font-medium text-on-surface">
              Title
            </label>
            <input
              id={`${uid}-title`}
              type="text"
              required
              maxLength={160}
              autoComplete="off"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && isImeComposing(event)) event.preventDefault();
              }}
              placeholder="What did you decide?"
              className={INPUT}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-choice`} className="font-body text-[13px] font-medium text-on-surface">
              Choice made
            </label>
            <input
              id={`${uid}-choice`}
              type="text"
              required
              maxLength={1000}
              autoComplete="off"
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && isImeComposing(event)) event.preventDefault();
              }}
              placeholder="The path you took"
              className={INPUT}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-context`} className="font-body text-[13px] font-medium text-on-surface">
              Context
            </label>
            <textarea
              id={`${uid}-context`}
              maxLength={2000}
              value={context}
              onChange={(event) => setContext(event.target.value)}
              placeholder="Optional background"
              className={TEXTAREA}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-expected`} className="font-body text-[13px] font-medium text-on-surface">
              Expected outcome
            </label>
            <input
              id={`${uid}-expected`}
              type="text"
              maxLength={1000}
              autoComplete="off"
              value={expected}
              onChange={(event) => setExpected(event.target.value)}
              placeholder="What you expect to happen"
              className={INPUT}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-medium text-on-surface">Confidence 1–5</span>
            <ScorePills label="Confidence" value={confidence} onChange={setConfidence} />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-medium text-on-surface">Review horizon</span>
            <div role="group" aria-label="Review horizon" className="flex flex-wrap gap-1.5">
              {HORIZONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={horizon === item.value}
                  onClick={() => setHorizon(item.value)}
                  className={chipClass(horizon === item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {horizon === 'custom' ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${uid}-custom`} className={LABEL}>
                  Custom review date
                </label>
                <input
                  id={`${uid}-custom`}
                  type="date"
                  value={customDate}
                  onChange={(event) => setCustomDate(event.target.value)}
                  className={INPUT}
                />
              </div>
            ) : null}
          </div>

          {activeGoals.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${uid}-goal`} className="font-body text-[13px] font-medium text-on-surface">
                Horizon
              </label>
              <select
                id={`${uid}-goal`}
                value={goalId}
                onChange={(event) => setGoalId(event.target.value)}
                className={INPUT}
              >
                <option value="">No linked Horizon</option>
                {activeGoals.map((goal) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.title}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="font-body text-[12px] text-on-surface-variant">
              {error}
            </p>
          ) : null}

          <button type="submit" className={`${PRIMARY} self-start`}>
            Save decision
          </button>
        </form>
      ) : null}

      {visible.length === 0 ? (
        <p className="rounded-2xl border border-outline-subtle bg-surface px-5 py-8 font-body text-[14px] leading-6 text-on-surface-muted text-pretty">
          {decisionRows.length === 0
            ? 'Record high-leverage decisions, expected outcomes, and confidence — MalexOS resurfaces them in 30 or 90 days to sharpen judgment.'
            : filter === 'due'
              ? 'No decisions are due for review.'
              : filter === 'reviewed'
                ? 'No reviewed decisions yet.'
                : 'No open decisions.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((decision) => (
            <li key={decision.id}>
              <DecisionCard
                decision={decision}
                todayDate={todayDate}
                goals={goalRows}
                updateDecision={updateDecision}
                deleteDecision={deleteDecision}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
