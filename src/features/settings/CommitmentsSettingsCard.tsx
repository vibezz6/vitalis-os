'use client';

import { useState, type SubmitEvent } from 'react';

import { useOSActions } from '@/components/OSProvider';
import { shiftDayDate } from '@/lib/analytics/insights';
import { formatDateShort } from '@/lib/format';
import type {
  Commitment,
  CommitmentCadence,
  CommitmentCategory,
  OSPayload,
} from '@/types/os';
import {
  BLOCK_TITLE,
  BTN_PRIMARY,
  BTN_QUIET,
  BTN_SECONDARY,
  CARD_DESC,
  CARD_TITLE,
  FOCUS,
  FeedbackLine,
  Field,
  INPUT,
  INPUT_NUM,
  LABEL,
  MONO,
  SECTION_CARD,
  type Feedback,
} from '@/features/settings/settingsShared';

const COMMITMENT_CADENCES: Array<{ value: CommitmentCadence; label: string; suffix: string }> = [
  { value: 'weekly', label: 'Weekly', suffix: 'wk' },
  { value: 'monthly', label: 'Monthly', suffix: 'mo' },
  { value: 'quarterly', label: 'Quarterly', suffix: 'qtr' },
  { value: 'yearly', label: 'Yearly', suffix: 'yr' },
];

const COMMITMENT_CATEGORIES: Array<{ value: CommitmentCategory; label: string }> = [
  { value: 'health', label: 'Health' },
  { value: 'tools', label: 'Tools' },
  { value: 'housing', label: 'Housing' },
  { value: 'learning', label: 'Learning' },
  { value: 'domains', label: 'Domains' },
  { value: 'life', label: 'Life' },
];

function isCommitmentCadence(value: string): value is CommitmentCadence {
  return COMMITMENT_CADENCES.some((item) => item.value === value);
}

function isCommitmentCategory(value: string): value is CommitmentCategory {
  return COMMITMENT_CATEGORIES.some((item) => item.value === value);
}

function formatUsdFromCents(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

function monthlyEquivalentCents(amountCents: number, cadence: string): number {
  if (cadence === 'weekly') return (amountCents * 52) / 12;
  if (cadence === 'quarterly') return amountCents / 3;
  if (cadence === 'yearly') return amountCents / 12;
  return amountCents;
}

function cadenceSuffix(cadence: string): string {
  return COMMITMENT_CADENCES.find((item) => item.value === cadence)?.suffix ?? cadence;
}

function categoryLabel(category: string): string {
  return COMMITMENT_CATEGORIES.find((item) => item.value === category)?.label ?? category;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function addCalendarMonths(dayDate: string, months: number): string {
  const [year, month, day] = dayDate.split('-').map(Number);
  if (!year || !month || !day) return dayDate;
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
  const clamped = Math.min(day, lastDay);
  return `${cursor.getUTCFullYear()}-${pad2(cursor.getUTCMonth() + 1)}-${pad2(clamped)}`;
}

function advanceDueDate(dayDate: string, cadence: string): string {
  if (cadence === 'weekly') return shiftDayDate(dayDate, 7);
  if (cadence === 'quarterly') return addCalendarMonths(dayDate, 3);
  if (cadence === 'yearly') return addCalendarMonths(dayDate, 12);
  return addCalendarMonths(dayDate, 1);
}

export function CommitmentsCard({ data }: { data: OSPayload }) {
  const { createCommitment, updateCommitment, deleteCommitment } = useOSActions();
  const [formOpen, setFormOpen] = useState(false);
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cadence, setCadence] = useState<CommitmentCadence>('monthly');
  const [category, setCategory] = useState<CommitmentCategory>('tools');
  const [nextDue, setNextDue] = useState(data.todayDate);
  const [notes, setNotes] = useState('');

  const commitments = data.commitments ?? [];
  const active = commitments.filter((row) => row.status === 'active');
  const inactive = commitments.filter((row) => row.status !== 'active');
  const monthlyBurnCents = active.reduce(
    (sum, row) => sum + monthlyEquivalentCents(row.amount_cents, row.cadence),
    0,
  );
  const dueHorizon = shiftDayDate(data.todayDate, 7);
  const dueIn7d = active.filter((row) => row.next_due_date <= dueHorizon).length;

  function resetForm() {
    setName('');
    setAmount('');
    setCadence('monthly');
    setCategory('tools');
    setNextDue(data.todayDate);
    setNotes('');
  }

  async function handleCreate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const trimmed = name.trim();
    const dollars = Number(amount);
    if (trimmed.length < 1 || trimmed.length > 120) {
      setFeedback({ ok: false, text: 'Commitment name must be between 1 and 120 characters.' });
      return;
    }
    if (!Number.isFinite(dollars) || dollars < 0) {
      setFeedback({ ok: false, text: 'Enter a valid amount in dollars.' });
      return;
    }
    const amountCents = Math.round(dollars * 100);
    if (amountCents > 100000000) {
      setFeedback({ ok: false, text: 'Amount is too large.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDue)) {
      setFeedback({ ok: false, text: 'Choose a valid next due date.' });
      return;
    }
    const cleanNotes = notes.trim();
    if (cleanNotes.length > 500) {
      setFeedback({ ok: false, text: 'Note must be 500 characters or fewer.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const result = await createCommitment({
      name: trimmed,
      amount_cents: amountCents,
      cadence,
      category,
      next_due_date: nextDue,
      notes: cleanNotes || null,
    });
    setSaving(false);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not add this commitment.' });
      return;
    }
    resetForm();
    setFormOpen(false);
    setFeedback({ ok: true, text: `Added ${trimmed}.` });
  }

  async function patchCommitment(row: Commitment, patch: Parameters<typeof updateCommitment>[1], okText: string) {
    setBusyId(row.id);
    setFeedback(null);
    setMenuId(null);
    const result = await updateCommitment(row.id, patch);
    setBusyId(null);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not update this commitment.' });
      return;
    }
    setFeedback({ ok: true, text: okText });
  }

  async function handleDelete(row: Commitment) {
    setBusyId(row.id);
    setFeedback(null);
    const result = await deleteCommitment(row.id);
    setBusyId(null);
    setConfirmDeleteId(null);
    setMenuId(null);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not delete this commitment.' });
      return;
    }
    setFeedback({ ok: true, text: `Deleted ${row.name}.` });
  }

  function renderRow(row: Commitment) {
    const monthly = monthlyEquivalentCents(row.amount_cents, row.cadence);
    const menuOpen = menuId === row.id;
    const confirming = confirmDeleteId === row.id;
    const busy = busyId === row.id;
    return (
      <li key={row.id} className="flex min-h-11 flex-col gap-2 px-3.5 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-body text-[14px] text-on-surface">{row.name}</span>
              <span className="rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                {categoryLabel(row.category)}
              </span>
              {row.status !== 'active' ? (
                <span className="font-body text-[11px] text-on-surface-muted">
                  {row.status === 'paused' ? 'Paused' : 'Canceled'}
                </span>
              ) : null}
            </div>
            <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {formatUsdFromCents(row.amount_cents)} / {cadenceSuffix(row.cadence)}
              {' · '}
              {formatUsdFromCents(Math.round(monthly))}/mo equiv
            </p>
            <p className={MONO}>Next due · {formatDateShort(row.next_due_date)}</p>
            {row.notes ? <p className="font-body text-[12px] text-on-surface-muted">{row.notes}</p> : null}
          </div>
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Actions for ${row.name}`}
              disabled={busyId != null}
              onClick={() => {
                setConfirmDeleteId(null);
                setMenuId((current) => (current === row.id ? null : row.id));
              }}
              className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
            >
              ⋯
            </button>
            {menuOpen ? (
              <div
                role="menu"
                className="absolute right-0 z-10 mt-1 flex min-w-[12.5rem] flex-col rounded-xl border border-outline-subtle bg-surface p-1.5"
              >
                {row.status === 'active' ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`${BTN_QUIET} justify-start`}
                    onClick={() =>
                      void patchCommitment(
                        row,
                        { next_due_date: advanceDueDate(row.next_due_date, row.cadence) },
                        `Marked ${row.name} paid.`,
                      )
                    }
                  >
                    Mark paid + advance date
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className={`${BTN_QUIET} justify-start`}
                  onClick={() =>
                    void patchCommitment(
                      row,
                      { status: row.status === 'paused' || row.status === 'canceled' ? 'active' : 'paused' },
                      row.status === 'paused' || row.status === 'canceled'
                        ? `Resumed ${row.name}.`
                        : `Paused ${row.name}.`,
                    )
                  }
                >
                  {row.status === 'paused' || row.status === 'canceled' ? 'Resume' : 'Pause'}
                </button>
                {row.status !== 'canceled' ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`${BTN_QUIET} justify-start`}
                    onClick={() => void patchCommitment(row, { status: 'canceled' }, `Canceled ${row.name}.`)}
                  >
                    Cancel
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className={`${BTN_QUIET} justify-start`}
                  onClick={() => {
                    setMenuId(null);
                    setConfirmDeleteId(row.id);
                  }}
                >
                  Delete
                </button>
              </div>
            ) : null}
          </div>
        </div>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={busy}
              onClick={() => void handleDelete(row)}
            >
              {busy ? 'Deleting…' : 'Confirm delete'}
            </button>
            <button type="button" className={BTN_QUIET} disabled={busy} onClick={() => setConfirmDeleteId(null)}>
              Keep
            </button>
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <section id="commitments" aria-labelledby="commitments-title" className={SECTION_CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="commitments-title" className={CARD_TITLE}>
          Commitments
        </h2>
        <p className={CARD_DESC}>Recurring spend, due dates, and monthly burn.</p>
      </header>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
          <dt className={LABEL}>Monthly burn</dt>
          <dd className="font-mono text-[20px] tabular-nums text-on-surface">
            {formatUsdFromCents(Math.round(monthlyBurnCents))}
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
          <dt className={LABEL}>Annualized burn</dt>
          <dd className="font-mono text-[20px] tabular-nums text-on-surface">
            {formatUsdFromCents(Math.round(monthlyBurnCents * 12))}
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
          <dt className={LABEL}>Due in 7d</dt>
          <dd className="font-mono text-[20px] tabular-nums text-on-surface">{dueIn7d}</dd>
        </div>
      </dl>

      {active.length === 0 ? (
        <p className={CARD_DESC}>No active commitments yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
          {active.map((row) => renderRow(row))}
        </ul>
      )}

      {inactive.length > 0 ? (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            className={`${BTN_QUIET} self-start`}
            aria-expanded={inactiveOpen}
            onClick={() => setInactiveOpen((current) => !current)}
          >
            {inactiveOpen ? 'Hide paused & canceled' : `Paused & canceled (${inactive.length})`}
          </button>
          {inactiveOpen ? (
            <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
              {inactive.map((row) => renderRow(row))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {formOpen ? (
        <form
          onSubmit={(event) => void handleCreate(event)}
          noValidate
          className="flex flex-col gap-4 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
        >
          <h3 className={BLOCK_TITLE}>Add commitment</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="commitment-name" label="Name">
              <input
                id="commitment-name"
                type="text"
                maxLength={120}
                placeholder="WHOOP Membership"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT}
              />
            </Field>
            <Field id="commitment-amount" label="Amount ($)">
              <input
                id="commitment-amount"
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))}
                className={INPUT_NUM}
              />
            </Field>
            <Field id="commitment-cadence" label="Cadence">
              <select
                id="commitment-cadence"
                value={cadence}
                onChange={(e) => {
                  if (isCommitmentCadence(e.target.value)) setCadence(e.target.value);
                }}
                className={INPUT}
              >
                {COMMITMENT_CADENCES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="commitment-category" label="Category">
              <select
                id="commitment-category"
                value={category}
                onChange={(e) => {
                  if (isCommitmentCategory(e.target.value)) setCategory(e.target.value);
                }}
                className={INPUT}
              >
                {COMMITMENT_CATEGORIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="commitment-due" label="Next due date">
              <input
                id="commitment-due"
                type="date"
                value={nextDue}
                onChange={(e) => setNextDue(e.target.value)}
                className={INPUT}
              />
            </Field>
            <Field id="commitment-notes" label="Note (optional)">
              <input
                id="commitment-notes"
                type="text"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={INPUT}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? 'Saving…' : 'Add commitment'}
            </button>
            <button
              type="button"
              className={BTN_QUIET}
              disabled={saving}
              onClick={() => {
                setFormOpen(false);
                setFeedback(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className={`${BTN_SECONDARY} self-start`}
          onClick={() => {
            setFormOpen(true);
            setNextDue(data.todayDate);
            setFeedback(null);
          }}
        >
          + Add commitment
        </button>
      )}

      <FeedbackLine feedback={feedback} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Exercises & Data                                                    */
/* ------------------------------------------------------------------ */
