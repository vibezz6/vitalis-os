'use client';

import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { computeExperimentReport, shiftDayDate } from '@/lib/analytics/insights';
import {
  formatDateShort,
  formatMinutes,
  getRecoveryColorClass,
} from '@/lib/format';
import type {
  DesktopDayRollup,
  Experiment,
  ExperimentDay,
  ExperimentPhaseStats,
  ExperimentReport,
  ExperimentStatus,
  OSPayload,
} from '@/types/os';

const DURATION_PILLS = [7, 14, 21, 30] as const;
const BASELINE_DAYS = 7;
const WASHOUT_DAYS = 7;
const COMPUTE_MIN_PHASE_N = 3;
const DISPLAY_MIN_PHASE_N = 7;
const READY_PHASE_N = 14;

const PANEL = 'min-w-0 rounded-2xl border border-outline-subtle bg-surface shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]';
const INNER = 'rounded-lg border border-outline-subtle bg-surface-container';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const LABEL = 'font-body text-[12px] leading-4 text-on-surface-muted';
const METRIC = 'font-mono text-[13px] leading-5 tabular-nums';
const INPUT = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container px-3 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted focus:border-outline sm:text-[14px] ${FOCUS}`;
const PILL = `inline-flex min-h-11 items-center justify-center rounded-full border px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS}`;
const PRIMARY = `inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-3.5 font-body text-[13px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;
const QUIET = `inline-flex min-h-11 items-center justify-center rounded-full px-3 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

function isComposingKey(event: KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function signed(value: number, digits = 0, unit = ''): string {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return `${(0).toFixed(digits)}${unit}`;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(digits)}${unit}`;
}

function interventionEnd(experiment: Experiment): string {
  return shiftDayDate(experiment.start_date, experiment.duration_days - 1);
}

function phasePill(report: ExperimentReport, experiment: Experiment): string {
  if (report.phase === 'upcoming') return 'Upcoming';
  if (report.phase === 'washout') return 'Washout';
  if (report.phase === 'active') return `Day ${report.dayNumber}/${experiment.duration_days}`;
  return 'Finished';
}

function todayLog(
  days: ExperimentDay[],
  experimentId: string,
  dayDate: string,
): ExperimentDay | null {
  return days.find((day) => day.experiment_id === experimentId && day.day_date === dayDate) ?? null;
}

function inIntervention(experiment: Experiment, dayDate: string): boolean {
  return dayDate >= experiment.start_date && dayDate <= interventionEnd(experiment);
}

function displayReady(n: number): boolean {
  return n >= DISPLAY_MIN_PHASE_N;
}

function phaseHonesty(n: number): string {
  if (n < DISPLAY_MIN_PHASE_N) return `Need 7 days (n=${n})`;
  if (n < READY_PHASE_N) return 'Provisional';
  return 'Ready';
}

function gated(n: number, value: string): string {
  return n < DISPLAY_MIN_PHASE_N ? '—' : value;
}

function recoveryCell(stats: ExperimentPhaseStats): { text: string; tone: string } {
  if (stats.days < DISPLAY_MIN_PHASE_N || stats.avgRecovery == null) {
    return { text: '—', tone: 'text-on-surface-muted' };
  }
  return {
    text: `${Math.round(stats.avgRecovery)}%`,
    tone: getRecoveryColorClass(stats.avgRecovery),
  };
}

function protocolCell(stats: ExperimentPhaseStats): string {
  if (stats.days < DISPLAY_MIN_PHASE_N || stats.protocolRate == null) return '—';
  return `${Math.round(stats.protocolRate * 100)}%`;
}

function protocolDelta(report: ExperimentReport): string {
  if (
    report.baseline.days < DISPLAY_MIN_PHASE_N ||
    report.intervention.days < DISPLAY_MIN_PHASE_N ||
    report.baseline.protocolRate == null ||
    report.intervention.protocolRate == null
  ) {
    return '—';
  }
  return signed(
    (report.intervention.protocolRate - report.baseline.protocolRate) * 100,
    0,
    '%',
  );
}

function adherenceRatio(report: ExperimentReport, experiment: Experiment): string {
  const denom = Math.max(experiment.duration_days, report.intervention.days);
  if (denom <= 0) return '—';
  return `${report.intervention.adheredDays}/${denom}`;
}

export interface ExperimentMacPhaseStats {
  days: number;
  avgDeepWorkMin: number | null;
  avgLateNightMin: number | null;
}

export interface ExperimentMacComparison {
  hasMacTelemetry: boolean;
  baseline: ExperimentMacPhaseStats;
  intervention: ExperimentMacPhaseStats;
  deltaDeepWorkMin: number | null;
  deltaLateNightMin: number | null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function datesInWindow(startDate: string, endDate: string, todayDate: string): string[] {
  if (!startDate || !endDate || startDate > endDate) return [];
  const cappedEnd = endDate < todayDate ? endDate : todayDate;
  if (startDate > cappedEnd) return [];
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= cappedEnd) {
    dates.push(cursor);
    cursor = shiftDayDate(cursor, 1);
  }
  return dates;
}

function macPhaseStats(dates: string[], byDate: Map<string, DesktopDayRollup>): ExperimentMacPhaseStats {
  const days: DesktopDayRollup[] = [];
  for (const date of dates) {
    const rollup = byDate.get(date);
    if (rollup != null && rollup.blockCount > 0) days.push(rollup);
  }
  if (days.length === 0) {
    return { days: 0, avgDeepWorkMin: null, avgLateNightMin: null };
  }
  const deep = days.reduce((sum, day) => sum + day.deepWorkMin, 0) / days.length;
  const late = days.reduce((sum, day) => sum + day.lateNightScreenMin, 0) / days.length;
  return {
    days: days.length,
    avgDeepWorkMin: deep,
    avgLateNightMin: late,
  };
}

export function computeExperimentMacComparison(
  experiment: Experiment,
  experimentDays: ExperimentDay[],
  desktopDays: DesktopDayRollup[],
  todayDate: string,
): ExperimentMacComparison {
  const baselineStart = shiftDayDate(experiment.start_date, -experiment.baseline_days);
  const baselineEnd = shiftDayDate(experiment.start_date, -1);
  const end = interventionEnd(experiment);
  const baselineDates = datesInWindow(baselineStart, baselineEnd, todayDate);
  const interventionCalendarDays = datesInWindow(experiment.start_date, end, todayDate);

  const adheredDateSet = new Set(
    experimentDays
      .filter(
        (day) =>
          day.experiment_id === experiment.id &&
          day.adhered === true &&
          day.day_date >= experiment.start_date &&
          day.day_date <= end &&
          day.day_date <= todayDate,
      )
      .map((day) => day.day_date),
  );
  const adheredDays = adheredDateSet.size;
  const interventionSampleDays =
    adheredDays >= 7
      ? interventionCalendarDays.filter((day) => adheredDateSet.has(day))
      : interventionCalendarDays;

  const byDate = new Map<string, DesktopDayRollup>();
  for (const day of desktopDays) {
    if (!byDate.has(day.dayDate)) byDate.set(day.dayDate, day);
  }

  const baseline = macPhaseStats(baselineDates, byDate);
  const intervention = macPhaseStats(interventionSampleDays, byDate);
  const windowHasMac = [...baselineDates, ...interventionCalendarDays].some((date) => {
    const rollup = byDate.get(date);
    return rollup != null && rollup.blockCount > 0;
  });

  const bothPhasesReady = baseline.days >= COMPUTE_MIN_PHASE_N && intervention.days >= COMPUTE_MIN_PHASE_N;
  const deltaDeepWorkMin =
    bothPhasesReady && baseline.avgDeepWorkMin != null && intervention.avgDeepWorkMin != null
      ? round1(intervention.avgDeepWorkMin - baseline.avgDeepWorkMin)
      : null;
  const deltaLateNightMin =
    bothPhasesReady && baseline.avgLateNightMin != null && intervention.avgLateNightMin != null
      ? round1(intervention.avgLateNightMin - baseline.avgLateNightMin)
      : null;

  return {
    hasMacTelemetry: windowHasMac,
    baseline,
    intervention,
    deltaDeepWorkMin,
    deltaLateNightMin,
  };
}

function macMetricCell(days: number, value: number | null): string {
  if (days < DISPLAY_MIN_PHASE_N || value == null) return '—';
  return value.toFixed(1);
}

function macDeltaCell(daysA: number, daysB: number, delta: number | null): string {
  if (daysA < DISPLAY_MIN_PHASE_N || daysB < DISPLAY_MIN_PHASE_N || delta == null) return '—';
  return signed(delta, 1);
}

function MacComparisonRows({ comparison }: { comparison: ExperimentMacComparison }) {
  if (!comparison.hasMacTelemetry) return null;
  const rows = [
    {
      label: 'Mac deep work min',
      baseline: macMetricCell(comparison.baseline.days, comparison.baseline.avgDeepWorkMin),
      intervention: macMetricCell(comparison.intervention.days, comparison.intervention.avgDeepWorkMin),
      delta: macDeltaCell(
        comparison.baseline.days,
        comparison.intervention.days,
        comparison.deltaDeepWorkMin,
      ),
    },
    {
      label: 'Late-night screen min',
      baseline: macMetricCell(comparison.baseline.days, comparison.baseline.avgLateNightMin),
      intervention: macMetricCell(comparison.intervention.days, comparison.intervention.avgLateNightMin),
      delta: macDeltaCell(
        comparison.baseline.days,
        comparison.intervention.days,
        comparison.deltaLateNightMin,
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <p className={`${METRIC} text-on-surface-muted`}>
        Mac · {phaseHonesty(comparison.baseline.days)} baseline · {phaseHonesty(comparison.intervention.days)}{' '}
        intervention
      </p>
      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <li key={row.label} className={`${INNER} flex flex-col gap-2 p-3`}>
            <p className="font-body text-[13px] text-on-surface">{row.label}</p>
            <dl className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Baseline (n={comparison.baseline.days})</dt>
                <dd className={`${METRIC} text-on-surface`}>{row.baseline}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Intervention (n={comparison.intervention.days})</dt>
                <dd className={`${METRIC} text-on-surface`}>{row.intervention}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Delta</dt>
                <dd className={`${METRIC} text-on-surface-variant`}>{row.delta}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <div
        className="hidden overflow-x-auto rounded-lg border border-outline-subtle md:block"
        role="region"
        aria-label="Mac before and during comparison"
        tabIndex={0}
      >
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Mac deep work and late-night screen comparison</caption>
          <thead className="bg-surface-container">
            <tr className="border-b border-outline-subtle">
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Metric
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Baseline (n={comparison.baseline.days})
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Intervention (n={comparison.intervention.days})
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Delta
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-outline-subtle last:border-b-0">
                <th scope="row" className="px-3 py-2.5 font-body text-[13px] font-normal text-on-surface">
                  {row.label}
                </th>
                <td className={`px-3 py-2.5 ${METRIC} text-on-surface`}>{row.baseline}</td>
                <td className={`px-3 py-2.5 ${METRIC} text-on-surface`}>{row.intervention}</td>
                <td className={`px-3 py-2.5 ${METRIC} text-on-surface-variant`}>{row.delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface FormState {
  title: string;
  protocol: string;
  hypothesis: string;
  startDate: string;
  durationDays: number;
}

function emptyForm(todayDate: string): FormState {
  return {
    title: '',
    protocol: '',
    hypothesis: '',
    startDate: todayDate,
    durationDays: 14,
  };
}

export function ExperimentsPanel() {
  const { data } = useOSData();
  const { createExperiment, updateExperiment, logExperimentDay, deleteExperiment } = useOSActions();
  const uid = useId();
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(() => emptyForm(data?.todayDate ?? ''));
  const [formError, setFormError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  const experiments = data?.experiments;
  const experimentDays = data?.experimentDays ?? [];
  const active = useMemo(
    () => (experiments ?? []).filter((experiment) => experiment.status === 'active'),
    [experiments],
  );
  const past = useMemo(
    () =>
      (experiments ?? [])
        .filter((experiment) => experiment.status !== 'active')
        .sort((a, b) => (a.start_date < b.start_date ? 1 : -1)),
    [experiments],
  );

  if (!data) return null;
  const todayDate = data.todayDate;

  function handleFormKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (isComposingKey(event)) return;
    event.currentTarget.form?.requestSubmit();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = form.title.trim();
    if (!title) {
      setFormError('Enter an experiment title.');
      return;
    }
    const snapshot = form;
    const payload = {
      title,
      protocol: form.protocol.trim() || null,
      hypothesis: form.hypothesis.trim() || null,
      start_date: form.startDate || todayDate,
      duration_days: form.durationDays,
      baseline_days: BASELINE_DAYS,
      washout_days: WASHOUT_DAYS,
    };
    setForm(emptyForm(todayDate));
    setFormError(null);
    setStatus('Experiment started.');
    void createExperiment(payload).then((result) => {
      if (result.ok) {
        setFormOpen(false);
        return;
      }
      setForm(snapshot);
      setFormOpen(true);
      setStatus('');
      setFormError(result.error || 'Could not create experiment.');
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="font-headline text-[20px] leading-[26px] text-on-surface">N-of-1 Lab</h2>
          <p className="max-w-[65ch] font-body text-[14px] leading-5 text-pretty text-on-surface-muted">
            Personal log, not causal proof. Before, during, and after comparisons describe your own days.
          </p>
        </div>
        <button
          type="button"
          aria-expanded={formOpen}
          aria-controls={`${uid}-form`}
          onClick={() => {
            setFormOpen((open) => !open);
            setFormError(null);
            if (!form.startDate) setForm(emptyForm(todayDate));
          }}
          className={
            formOpen
              ? `${PILL} border-outline bg-surface-container text-on-surface hover:border-outline`
              : PRIMARY
          }
        >
          {formOpen ? 'Close' : '+ New experiment'}
        </button>
      </header>

      {formOpen ? (
        <form
          id={`${uid}-form`}
          onSubmit={handleSubmit}
          className={`${PANEL} flex flex-col gap-4 p-5 sm:p-6`}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor={`${uid}-title`} className={LABEL}>
                Title
              </label>
              <input
                id={`${uid}-title`}
                name="title"
                type="text"
                required
                maxLength={120}
                autoComplete="off"
                placeholder="Creatine 5g"
                value={form.title}
                onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
                onKeyDown={handleFormKeyDown}
                className={INPUT}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor={`${uid}-protocol`} className={LABEL}>
                Protocol
              </label>
              <input
                id={`${uid}-protocol`}
                name="protocol"
                type="text"
                maxLength={600}
                autoComplete="off"
                placeholder="No caffeine after 14:00"
                value={form.protocol}
                onChange={(event) => setForm((prev) => ({ ...prev, protocol: event.target.value }))}
                onKeyDown={handleFormKeyDown}
                className={INPUT}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor={`${uid}-hypothesis`} className={LABEL}>
                Hypothesis <span className="text-on-surface-muted">(optional)</span>
              </label>
              <input
                id={`${uid}-hypothesis`}
                name="hypothesis"
                type="text"
                maxLength={600}
                autoComplete="off"
                placeholder="Evening caffeine is lowering next-day HRV"
                value={form.hypothesis}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, hypothesis: event.target.value }))
                }
                onKeyDown={handleFormKeyDown}
                className={INPUT}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${uid}-start`} className={LABEL}>
                Start date
              </label>
              <input
                id={`${uid}-start`}
                name="start_date"
                type="date"
                value={form.startDate || todayDate}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, startDate: event.target.value }))
                }
                className={INPUT}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span id={`${uid}-duration`} className={LABEL}>
                Duration
              </span>
              <div
                role="group"
                aria-labelledby={`${uid}-duration`}
                className="flex flex-wrap gap-1.5"
              >
                {DURATION_PILLS.map((days) => {
                  const selected = form.durationDays === days;
                  return (
                    <button
                      key={days}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setForm((prev) => ({ ...prev, durationDays: days }))}
                      className={`${PILL} ${
                        selected
                          ? 'border-outline bg-surface-container-high text-on-surface'
                          : 'border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface'
                      }`}
                    >
                      {days}d
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <p className={`${METRIC} text-on-surface-muted`}>
            Baseline {BASELINE_DAYS}d (n={BASELINE_DAYS} baseline days) · Washout {WASHOUT_DAYS}d
          </p>

          {formError ? (
            <p role="alert" className="font-body text-[13px] text-on-surface-variant">
              {formError}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={!form.title.trim()}
            className={`${PRIMARY} self-start`}
          >
            Start experiment
          </button>
        </form>
      ) : null}

      <p role="status" className="sr-only">
        {status}
      </p>

      {(experiments ?? []).length === 0 ? (
        <p className={`${PANEL} px-5 py-8 text-center font-body text-[14px] leading-6 text-on-surface-muted`}>
          Start a personal N-of-1 log. MalexOS records WHOOP recovery, HRV, sleep, and focus around a
          protocol. This is a personal log, not causal proof.
        </p>
      ) : null}

      {active.length > 0 ? (
        <section aria-labelledby={`${uid}-active`} className="flex flex-col gap-4">
          <h3 id={`${uid}-active`} className="font-body text-[13px] font-medium text-on-surface">
            Active experiments
          </h3>
          {active.map((experiment) => (
            <ActiveExperimentCard
              key={experiment.id}
              experiment={experiment}
              data={data}
              experimentDays={experimentDays}
              onLog={logExperimentDay}
              onUpdate={updateExperiment}
              onDelete={deleteExperiment}
            />
          ))}
        </section>
      ) : null}

      {past.length > 0 ? (
        <section aria-labelledby={`${uid}-past`} className="flex flex-col gap-3">
          <h3 id={`${uid}-past`} className="font-body text-[13px] font-medium text-on-surface">
            Completed / past
          </h3>
          <ul className="flex flex-col gap-3">
            {past.map((experiment) => {
              const report = computeExperimentReport(experiment, experimentDays, data);
              const macComparison = computeExperimentMacComparison(
                experiment,
                experimentDays,
                data.desktopActivity?.days ?? [],
                data.todayDate,
              );
              return (
                <li key={experiment.id} className={`${PANEL} flex flex-col gap-2 p-5`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="font-body text-[16px] font-medium text-on-surface">
                      {experiment.title}
                    </h4>
                    <span className={`${METRIC} text-on-surface-muted`}>
                      {experiment.status === 'abandoned' ? 'Abandoned' : 'Completed'}
                    </span>
                  </div>
                  <p className={`${METRIC} text-on-surface-variant`}>
                    {formatDateShort(experiment.start_date)} –{' '}
                    {formatDateShort(interventionEnd(experiment))} · Adherence{' '}
                    {adherenceRatio(report, experiment)}
                  </p>
                  {experiment.conclusion ? (
                    <p className="font-body text-[14px] leading-6 text-on-surface-variant text-pretty">
                      {experiment.conclusion}
                    </p>
                  ) : (
                    <p className="font-body text-[13px] text-on-surface-muted">No conclusion recorded.</p>
                  )}
                  <p className={`${METRIC} text-on-surface-muted`}>
                    n={report.baseline.days} baseline days · n={report.intervention.days} intervention days
                    {' · '}
                    {phaseHonesty(Math.min(report.baseline.days, report.intervention.days))}
                    {' · '}
                    Recovery{' '}
                    {displayReady(report.baseline.days) &&
                    displayReady(report.intervention.days) &&
                    report.deltas.recovery != null
                      ? signed(report.deltas.recovery, 0, '%')
                      : '—'}
                    {' · '}
                    HRV{' '}
                    {displayReady(report.baseline.days) &&
                    displayReady(report.intervention.days) &&
                    report.deltas.hrv != null
                      ? signed(report.deltas.hrv, 1, ' ms')
                      : '—'}
                    {' · '}
                    Focus{' '}
                    {displayReady(report.baseline.days) &&
                    displayReady(report.intervention.days) &&
                    report.deltas.focusMin != null
                      ? signed(report.deltas.focusMin, 0, 'm')
                      : '—'}
                  </p>
                  <MacComparisonRows comparison={macComparison} />
                  <p className="font-body text-[12px] leading-4 text-on-surface-muted">
                    Personal log, not causal proof.
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ActiveExperimentCard({
  experiment,
  data,
  experimentDays,
  onLog,
  onUpdate,
  onDelete,
}: {
  experiment: Experiment;
  data: OSPayload;
  experimentDays: ExperimentDay[];
  onLog: (
    experimentId: string,
    dayDate: string,
    adhered: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdate: (
    id: string,
    patch: { status?: ExperimentStatus; conclusion?: string | null },
  ) => Promise<{ ok: boolean; error?: string }>;
  onDelete: (id: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const uid = useId();
  const report = computeExperimentReport(experiment, experimentDays, data);
  const macComparison = computeExperimentMacComparison(
    experiment,
    experimentDays,
    data.desktopActivity?.days ?? [],
    data.todayDate,
  );
  const log = todayLog(experimentDays, experiment.id, data.todayDate);
  const canLogToday = inIntervention(experiment, data.todayDate);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [conclusion, setConclusion] = useState(experiment.conclusion ?? '');
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function logToday(adhered: boolean) {
    if (busy) return;
    setBusy(adhered ? 'adhered' : 'skipped');
    setError(null);
    const result = await onLog(experiment.id, data.todayDate, adhered);
    setBusy(null);
    if (!result.ok) setError(result.error || 'Could not log today.');
  }

  async function complete() {
    if (busy) return;
    setBusy('complete');
    setError(null);
    const result = await onUpdate(experiment.id, {
      status: 'completed',
      conclusion: conclusion.trim() || null,
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error || 'Could not complete experiment.');
      return;
    }
    setCompleteOpen(false);
  }

  async function abandon() {
    if (busy) return;
    setBusy('abandon');
    setError(null);
    const result = await onUpdate(experiment.id, { status: 'abandoned' });
    setBusy(null);
    if (!result.ok) setError(result.error || 'Could not abandon experiment.');
  }

  async function remove() {
    if (busy) return;
    setBusy('delete');
    setError(null);
    const result = await onDelete(experiment.id);
    setBusy(null);
    if (!result.ok) setError(result.error || 'Could not delete experiment.');
  }

  const rows: Array<{
    label: string;
    baseline: { text: string; tone?: string };
    intervention: { text: string; tone?: string };
    washout: { text: string; tone?: string };
    delta: string;
  }> = [
    {
      label: 'Recovery %',
      baseline: recoveryCell(report.baseline),
      intervention: recoveryCell(report.intervention),
      washout: recoveryCell(report.washout),
      delta:
        displayReady(report.baseline.days) &&
        displayReady(report.intervention.days) &&
        report.deltas.recovery != null
          ? signed(report.deltas.recovery, 0, '%')
          : '—',
    },
    {
      label: 'HRV ms',
      baseline: {
        text: gated(
          report.baseline.days,
          report.baseline.avgHrv != null ? report.baseline.avgHrv.toFixed(1) : '—',
        ),
      },
      intervention: {
        text: gated(
          report.intervention.days,
          report.intervention.avgHrv != null ? report.intervention.avgHrv.toFixed(1) : '—',
        ),
      },
      washout: {
        text: gated(
          report.washout.days,
          report.washout.avgHrv != null ? report.washout.avgHrv.toFixed(1) : '—',
        ),
      },
      delta:
        displayReady(report.baseline.days) &&
        displayReady(report.intervention.days) &&
        report.deltas.hrv != null
          ? signed(report.deltas.hrv, 1)
          : '—',
    },
    {
      label: 'RHR bpm',
      baseline: {
        text: gated(
          report.baseline.days,
          report.baseline.avgRhr != null ? report.baseline.avgRhr.toFixed(1) : '—',
        ),
      },
      intervention: {
        text: gated(
          report.intervention.days,
          report.intervention.avgRhr != null ? report.intervention.avgRhr.toFixed(1) : '—',
        ),
      },
      washout: {
        text: gated(
          report.washout.days,
          report.washout.avgRhr != null ? report.washout.avgRhr.toFixed(1) : '—',
        ),
      },
      delta:
        displayReady(report.baseline.days) &&
        displayReady(report.intervention.days) &&
        report.deltas.rhr != null
          ? signed(report.deltas.rhr, 1)
          : '—',
    },
    {
      label: 'Sleep',
      baseline: {
        text: gated(
          report.baseline.days,
          report.baseline.avgSleepMin != null ? formatMinutes(report.baseline.avgSleepMin) : '—',
        ),
        tone: report.baseline.days >= DISPLAY_MIN_PHASE_N && report.baseline.avgSleepMin != null
          ? 'text-sleep-indigo'
          : 'text-on-surface-muted',
      },
      intervention: {
        text: gated(
          report.intervention.days,
          report.intervention.avgSleepMin != null
            ? formatMinutes(report.intervention.avgSleepMin)
            : '—',
        ),
        tone:
          report.intervention.days >= DISPLAY_MIN_PHASE_N && report.intervention.avgSleepMin != null
            ? 'text-sleep-indigo'
            : 'text-on-surface-muted',
      },
      washout: {
        text: gated(
          report.washout.days,
          report.washout.avgSleepMin != null ? formatMinutes(report.washout.avgSleepMin) : '—',
        ),
        tone:
          report.washout.days >= DISPLAY_MIN_PHASE_N && report.washout.avgSleepMin != null
            ? 'text-sleep-indigo'
            : 'text-on-surface-muted',
      },
      delta:
        displayReady(report.baseline.days) &&
        displayReady(report.intervention.days) &&
        report.deltas.sleepMin != null
          ? signed(report.deltas.sleepMin, 0, 'm')
          : '—',
    },
    {
      label: 'Focus min',
      baseline: {
        text: gated(
          report.baseline.days,
          report.baseline.avgFocusMin != null ? String(Math.round(report.baseline.avgFocusMin)) : '—',
        ),
      },
      intervention: {
        text: gated(
          report.intervention.days,
          report.intervention.avgFocusMin != null
            ? String(Math.round(report.intervention.avgFocusMin))
            : '—',
        ),
      },
      washout: {
        text: gated(
          report.washout.days,
          report.washout.avgFocusMin != null ? String(Math.round(report.washout.avgFocusMin)) : '—',
        ),
      },
      delta:
        displayReady(report.baseline.days) &&
        displayReady(report.intervention.days) &&
        report.deltas.focusMin != null
          ? signed(report.deltas.focusMin, 0)
          : '—',
    },
    {
      label: 'Protocol %',
      baseline: { text: protocolCell(report.baseline) },
      intervention: { text: protocolCell(report.intervention) },
      washout: { text: protocolCell(report.washout) },
      delta: protocolDelta(report),
    },
  ];

  return (
    <article className={`${PANEL} flex flex-col gap-4 p-5 sm:p-6`}>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex flex-col gap-1">
            <h4 className="font-headline text-[20px] leading-[26px] text-on-surface">
              {experiment.title}
            </h4>
            {experiment.protocol ? (
              <p className="font-body text-[14px] leading-5 text-on-surface-variant">
                {experiment.protocol}
              </p>
            ) : null}
            {experiment.hypothesis ? (
              <p className="font-body text-[13px] leading-5 text-on-surface-muted">
                {experiment.hypothesis}
              </p>
            ) : null}
            <p className={`${METRIC} max-w-[65ch] text-pretty text-on-surface-muted`}>
              Personal log, not causal proof. n={report.baseline.days} baseline days (
              {phaseHonesty(report.baseline.days)}) · n={report.intervention.days} intervention days (
              {phaseHonesty(report.intervention.days)}).
            </p>
          </div>
          <span className="inline-flex items-center rounded-full border border-outline px-2.5 py-1 font-mono text-[11px] leading-4 text-on-surface-variant tabular-nums">
            {phasePill(report, experiment)}
          </span>
        </div>

        {canLogToday ? (
          <div role="group" aria-label={`Adherence for ${experiment.title} today`} className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={log?.adhered === true}
              disabled={busy !== null}
              onClick={() => void logToday(true)}
              className={`${PILL} ${
                log?.adhered === true
                  ? 'border-outline bg-surface-container-high text-on-surface'
                  : 'border-outline-subtle bg-surface text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Adhered today
            </button>
            <button
              type="button"
              aria-pressed={log?.adhered === false}
              disabled={busy !== null}
              onClick={() => void logToday(false)}
              className={`${PILL} ${
                log?.adhered === false
                  ? 'border-outline bg-surface-container-high text-on-surface'
                  : 'border-outline-subtle bg-surface text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Skipped today
            </button>
          </div>
        ) : null}
      </header>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <li key={row.label} className={`${INNER} flex flex-col gap-2 p-3`}>
            <p className="font-body text-[13px] text-on-surface">{row.label}</p>
            <dl className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Baseline (n={report.baseline.days})</dt>
                <dd className={`${METRIC} ${row.baseline.tone ?? 'text-on-surface'}`}>{row.baseline.text}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Intervention (n={report.intervention.days})</dt>
                <dd className={`${METRIC} ${row.intervention.tone ?? 'text-on-surface'}`}>
                  {row.intervention.text}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Washout (n={report.washout.days})</dt>
                <dd className={`${METRIC} ${row.washout.tone ?? 'text-on-surface'}`}>{row.washout.text}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className={LABEL}>Delta</dt>
                <dd className={`${METRIC} text-on-surface-variant`}>{row.delta}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>

      <div
        className="hidden overflow-x-auto rounded-lg border border-outline-subtle md:block"
        role="region"
        aria-label={`${experiment.title} before, during, and washout comparison`}
        tabIndex={0}
      >
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">
            Baseline, intervention, washout, and delta for {experiment.title}
          </caption>
          <thead className="bg-surface-container">
            <tr className="border-b border-outline-subtle">
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Metric
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Baseline (n={report.baseline.days})
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Intervention (n={report.intervention.days})
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Washout (n={report.washout.days})
              </th>
              <th scope="col" className="px-3 py-2.5 font-body text-[12px] font-medium text-on-surface-muted">
                Delta
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-outline-subtle last:border-b-0">
                <th scope="row" className="px-3 py-2.5 font-body text-[13px] font-normal text-on-surface">
                  {row.label}
                </th>
                <td className={`px-3 py-2.5 ${METRIC} ${row.baseline.tone ?? 'text-on-surface'}`}>
                  {row.baseline.text}
                </td>
                <td className={`px-3 py-2.5 ${METRIC} ${row.intervention.tone ?? 'text-on-surface'}`}>
                  {row.intervention.text}
                </td>
                <td className={`px-3 py-2.5 ${METRIC} ${row.washout.tone ?? 'text-on-surface'}`}>
                  {row.washout.text}
                </td>
                <td className={`px-3 py-2.5 ${METRIC} text-on-surface-variant`}>{row.delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <MacComparisonRows comparison={macComparison} />

      {completeOpen ? (
        <div className={`${INNER} flex flex-col gap-3 p-4`}>
          <label htmlFor={`${uid}-conclusion`} className={LABEL}>
            Conclusion
          </label>
          <textarea
            id={`${uid}-conclusion`}
            rows={3}
            maxLength={2000}
            value={conclusion}
            onChange={(event) => setConclusion(event.target.value)}
            className={`${INPUT} min-h-[5.5rem] resize-y`}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void complete()}
              className={PRIMARY}
            >
              Mark completed
            </button>
            <button
              type="button"
              onClick={() => setCompleteOpen(false)}
              className={QUIET}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}

      <footer className="flex flex-wrap items-center gap-2">
        {!completeOpen ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => setCompleteOpen(true)}
            className={PRIMARY}
          >
            Complete
          </button>
        ) : null}
        <div className="relative">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-haspopup="true"
            aria-label={`More actions for ${experiment.title}`}
            disabled={busy !== null}
            onClick={() => {
              setMenuOpen((open) => !open);
              setConfirmDelete(false);
            }}
            className={`${PILL} min-w-11 border-outline-subtle bg-surface-container px-3 text-on-surface-muted hover:text-on-surface`}
          >
            ⋯
          </button>
          {menuOpen ? (
            <div className="absolute right-0 z-10 mt-2 flex min-w-[12rem] flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-2">
              {confirmDelete ? (
                <>
                  <p className="px-3 py-1 font-body text-[13px] text-on-surface-variant">
                    Delete this experiment?
                  </p>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void remove()}
                    className={`${PILL} border-outline bg-surface-container-high text-on-surface`}
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className={QUIET}
                  >
                    Keep
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void abandon()}
                    className={QUIET}
                  >
                    Abandon
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirmDelete(true)}
                    className={QUIET}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
      </footer>
    </article>
  );
}
