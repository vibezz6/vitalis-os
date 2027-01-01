'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';
import { formatDateShort } from '@/lib/format';
import type { Benchmark, BenchmarkUnit, OSPayload } from '@/types/os';
import {
  BENCHMARK_UNITS,
  FOCUS_CLASS,
  inputClass,
  labelClass,
  primaryButtonClass,
  quietButtonClass,
  textButtonClass,
} from '@/features/workout/draftEngine';

function normalizeBenchmarkName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatBenchmarkMetric(value: number, unit: string): string {
  const n = Number(value);
  const shown = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return `${shown} ${unit}`;
}

function isBetterBenchmark(candidate: number, current: number, higherIsBetter: boolean): boolean {
  return higherIsBetter ? candidate > current : candidate < current;
}

interface BenchmarkGroup {
  key: string;
  name: string;
  unit: string;
  higherIsBetter: boolean;
  latest: Benchmark;
  best: Benchmark;
  entries: Benchmark[];
}

function groupBenchmarks(rows: Benchmark[]): BenchmarkGroup[] {
  const groups = new Map<string, Benchmark[]>();
  for (const row of rows) {
    const key = normalizeBenchmarkName(row.name);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  return Array.from(groups.entries())
    .map(([key, entries]) => {
      const sorted = [...entries].sort((a, b) => {
        if (a.day_date !== b.day_date) return a.day_date < b.day_date ? 1 : -1;
        return a.created_at < b.created_at ? 1 : -1;
      });
      const latest = sorted[0];
      const higherIsBetter = latest.higher_is_better !== false;
      let best = latest;
      for (const entry of sorted) {
        const value = Number(entry.metric_value);
        const bestValue = Number(best.metric_value);
        if (!Number.isFinite(value)) continue;
        if (!Number.isFinite(bestValue) || isBetterBenchmark(value, bestValue, higherIsBetter)) {
          best = entry;
        }
      }
      return {
        key,
        name: latest.name,
        unit: latest.unit,
        higherIsBetter,
        latest,
        best,
        entries: sorted,
      };
    })
    .sort((a, b) => (a.latest.day_date < b.latest.day_date ? 1 : -1));
}

export function BenchmarksPanel({ data }: { data: OSPayload }) {
  const { createBenchmark, deleteBenchmark } = useOSActions();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState<BenchmarkUnit>('reps');
  const [higherIsBetter, setHigherIsBetter] = useState(true);
  const [dayDate, setDayDate] = useState(data.todayDate);
  const [notes, setNotes] = useState('');

  const groups = useMemo(() => groupBenchmarks(data.benchmarks ?? []), [data.benchmarks]);

  function resetForm() {
    setName('');
    setValue('');
    setUnit('reps');
    setHigherIsBetter(true);
    setDayDate(data.todayDate);
    setNotes('');
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    const metric = Number(value);
    if (trimmed.length < 1 || trimmed.length > 80) {
      setError('Benchmark name must be between 1 and 80 characters.');
      return;
    }
    if (!Number.isFinite(metric) || metric <= 0 || metric > 100000) {
      setError('Enter a value greater than 0.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
      setError('Choose a valid date.');
      return;
    }
    const cleanNotes = notes.trim();
    if (cleanNotes.length > 400) {
      setError('Notes must be 400 characters or fewer.');
      return;
    }

    setBusy('save');
    setError(null);
    setStatus('');
    const result = await createBenchmark({
      name: trimmed,
      metric_value: metric,
      unit,
      higher_is_better: higherIsBetter,
      day_date: dayDate,
      notes: cleanNotes || null,
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error || 'Could not log this benchmark.');
      return;
    }
    resetForm();
    setFormOpen(false);
    setOpen(true);
    setStatus(`Logged ${trimmed}.`);
  }

  async function handleDelete(id: string, label: string) {
    if (busy) return;
    setBusy('delete');
    setError(null);
    setStatus('');
    const result = await deleteBenchmark(id);
    setBusy(null);
    setConfirmId(null);
    if (!result.ok) {
      setError(result.error || 'Could not delete this benchmark.');
      return;
    }
    setStatus(`Deleted ${label}.`);
  }

  return (
    <section
      aria-labelledby={`${uid}-heading`}
      className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${uid}-panel`}
          onClick={() => setOpen((current) => !current)}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full px-1 font-headline text-[20px] leading-7 text-on-surface ${FOCUS_CLASS}`}
        >
          <ChevronDown
            className={`h-4 w-4 text-on-surface-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
          <span id={`${uid}-heading`}>Benchmarks</span>
        </button>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">{groups.length}</span>
          <button
            type="button"
            className={quietButtonClass}
            onClick={() => {
              setOpen(true);
              setFormOpen(true);
              setDayDate(data.todayDate);
              setError(null);
            }}
          >
            + Log benchmark
          </button>
        </div>
      </div>

      <div id={`${uid}-panel`} hidden={!open} className="flex flex-col gap-4">
        <p role="status" className={status ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
          {status}
        </p>
        {error ? (
          <p role="alert" className="font-body text-xs text-on-surface">
            {error}
          </p>
        ) : null}

        {groups.length === 0 ? (
          <p className="font-body text-[13px] text-on-surface-muted">
            Log a first athletic benchmark to track latest vs best.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((group) => {
              const expanded = expandedKey === group.key;
              return (
                <li
                  key={group.key}
                  className="flex flex-col gap-2 rounded-xl border border-outline-subtle bg-surface-container-low p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h3 className="font-body text-sm font-medium text-on-surface">{group.name}</h3>
                      <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
                        Latest {formatBenchmarkMetric(Number(group.latest.metric_value), group.unit)} ·{' '}
                        {formatDateShort(group.latest.day_date)}
                      </p>
                      <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">
                        Best {formatBenchmarkMetric(Number(group.best.metric_value), group.unit)} ·{' '}
                        {formatDateShort(group.best.day_date)}
                        {group.higherIsBetter ? '' : ' · lower is better'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={textButtonClass}
                      aria-expanded={expanded}
                      onClick={() => setExpandedKey(expanded ? null : group.key)}
                    >
                      {expanded ? 'Hide logs' : 'Show logs'}
                    </button>
                  </div>
                  {expanded ? (
                    <ul className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle pt-2">
                      {group.entries.map((entry) => {
                        const confirming = confirmId === entry.id;
                        return (
                          <li
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                          >
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="font-mono text-[12px] tabular-nums text-on-surface">
                                {formatBenchmarkMetric(Number(entry.metric_value), entry.unit)} ·{' '}
                                {formatDateShort(entry.day_date)}
                              </span>
                              {entry.notes ? (
                                <span className="font-body text-xs text-on-surface-muted">{entry.notes}</span>
                              ) : null}
                            </div>
                            {confirming ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  className={quietButtonClass}
                                  disabled={busy !== null}
                                  onClick={() => void handleDelete(entry.id, group.name)}
                                >
                                  {busy === 'delete' ? 'Deleting…' : 'Confirm delete'}
                                </button>
                                <button
                                  type="button"
                                  className={textButtonClass}
                                  disabled={busy !== null}
                                  onClick={() => setConfirmId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className={textButtonClass}
                                disabled={busy !== null}
                                onClick={() => setConfirmId(entry.id)}
                              >
                                Delete
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {formOpen ? (
          <form
            onSubmit={(event) => void handleCreate(event)}
            className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className={labelClass}>Name</span>
                <input
                  type="text"
                  maxLength={80}
                  value={name}
                  placeholder="Max pull-ups, 1-mile run, Plank"
                  onChange={(e) => setName(e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Value</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, '').slice(0, 8))}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Unit</span>
                <select
                  value={unit}
                  onChange={(e) => {
                    const next = e.target.value as BenchmarkUnit;
                    setUnit(next);
                    if (next === 'sec' || next === 'min') setHigherIsBetter(false);
                    else setHigherIsBetter(true);
                  }}
                  className={inputClass}
                >
                  {BENCHMARK_UNITS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Date</span>
                <input
                  type="date"
                  value={dayDate}
                  onChange={(e) => setDayDate(e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex min-h-11 items-center gap-2 self-end">
                <input
                  type="checkbox"
                  checked={higherIsBetter}
                  onChange={(e) => setHigherIsBetter(e.target.checked)}
                  className="h-4 w-4"
                />
                <span className="font-body text-[13px] text-on-surface-variant">Higher is better</span>
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className={labelClass}>Notes (optional)</span>
                <input
                  type="text"
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className={inputClass}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className={primaryButtonClass} disabled={busy !== null}>
                {busy === 'save' ? 'Saving…' : 'Log benchmark'}
              </button>
              <button
                type="button"
                className={textButtonClass}
                disabled={busy !== null}
                onClick={() => {
                  setFormOpen(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}

