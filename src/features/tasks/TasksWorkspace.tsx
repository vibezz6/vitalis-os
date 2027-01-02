'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ArrowRight, Play, RotateCcw, Zap } from 'lucide-react';
import { useOSActions, useOSFocus } from '@/components/OSProvider';
import { TodayTasksPanel } from '@/components/today/TodayTasksPanel';
import { useToast } from '@/components/ui/ToastProvider';
import {
  CARD_CLASS,
  PRIMARY_PILL_CLASS,
  SECONDARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { formatDateLong, formatMinutes } from '@/lib/format';
import { computeAutopilotBriefing, computeCapacityBudget } from '@/lib/v3/autopilot';
import type { OSPayload, Task } from '@/types/os';

export function TasksWorkspace({ data }: { data: OSPayload }) {
  const router = useRouter();
  const { startFocus } = useOSFocus();
  const { rolloverOpenTasks } = useOSActions();
  const { showToast } = useToast();
  const [rolling, setRolling] = useState(false);
  const [lowBatteryOnly, setLowBatteryOnly] = useState(false);

  const briefing = useMemo(() => computeAutopilotBriefing(data), [data]);
  const pacing = briefing.pacingPlan;
  const todayDate = data.todayDate;

  const openTodayTasks = useMemo(() => {
    return data.tasks.filter(
      (t: Task) =>
        t.status === 'todo' &&
        (t.scheduled_date == null || t.scheduled_date === todayDate),
    );
  }, [data.tasks, todayDate]);

  const budget = useMemo(
    () => computeCapacityBudget(openTodayTasks, briefing.dailyTargetMin),
    [briefing.dailyTargetMin, openTodayTasks],
  );

  const nextQueuedTask = useMemo<Task | null>(() => {
    if (briefing.openMits.length > 0) return briefing.openMits[0];
    const sorted = [...openTodayTasks].sort((a, b) => {
      if (a.due_date && b.due_date && a.due_date !== b.due_date) {
        return a.due_date < b.due_date ? -1 : 1;
      }
      if (a.due_date && !b.due_date) return -1;
      if (!a.due_date && b.due_date) return 1;
      return a.sort_order - b.sort_order;
    });
    return sorted[0] ?? null;
  }, [briefing.openMits, openTodayTasks]);

  function handleStartNextTask() {
    if (!nextQueuedTask) {
      router.push('/today');
      return;
    }
    const mins =
      nextQueuedTask.estimate_min && nextQueuedTask.estimate_min >= 15 && nextQueuedTask.estimate_min <= 90
        ? nextQueuedTask.estimate_min
        : briefing.suggestedBlockMin;
    startFocus({
      subject: nextQueuedTask.title,
      kind: 'deep_work',
      mode: 'countdown',
      plannedMin: mins,
      taskId: nextQueuedTask.id,
      goalId: nextQueuedTask.goal_id,
      isLockIn: true,
    });
    showToast({ message: `Locked in ${mins}m · ${nextQueuedTask.title}` });
    router.push('/today');
  }

  async function handleRollover() {
    if (rolling) return;
    setRolling(true);
    try {
      const res = await rolloverOpenTasks(todayDate);
      if (res.ok) showToast({ message: 'Moved carryover tasks to today' });
      else if (res.error) showToast({ message: res.error });
    } finally {
      setRolling(false);
    }
  }

  const barWidth = Math.min(100, Math.round(budget.ratio * 100));
  const barTone =
    budget.status === 'stretched'
      ? 'bg-recovery-amber'
      : budget.status === 'balanced'
        ? 'bg-recovery-green'
        : 'bg-on-surface';

  return (
    <div className="flex flex-col gap-6 pt-1">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-outline-subtle pb-4">
        <div>
          <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">
            Tasks &amp; MITs
          </h1>
          <p className="mt-1 font-body text-[13px] text-on-surface-muted">
            {formatDateLong(todayDate)} · {briefing.completedMitCount}/3 MITs done · {briefing.openTaskCount} open
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {briefing.overdueTaskCount > 0 ? (
            <button
              type="button"
              disabled={rolling}
              onClick={() => void handleRollover()}
              className={SECONDARY_PILL_CLASS}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {rolling ? 'Moving…' : `Pull ${briefing.overdueTaskCount} carryover`}
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleStartNextTask}
            className={PRIMARY_PILL_CLASS}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {nextQueuedTask ? `Focus Next · ${nextQueuedTask.title.slice(0, 26)}` : 'Open Lock-In'}
            </span>
          </button>
        </div>
      </header>

      {/* Recovery-Paced Capacity Bar + Auto-Next Queue */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className={`${CARD_CLASS} lg:col-span-7`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={TITLE_CLASS}>Daily Time Budget</h2>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                budget.status === 'stretched' ? 'text-recovery-amber' : 'text-on-surface-muted'
              }`}
            >
              {formatMinutes(budget.plannedEstimateMin)} / {formatMinutes(budget.dailyCapacityMin)} capacity
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-container-high">
            <div
              className={`h-full rounded-full transition-[width] duration-200 ${barTone}`}
              style={{ width: `${barWidth}%` }}
            />
          </div>
          <p className="font-body text-[12px] text-on-surface-muted">{budget.summary}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-subtle/60 pt-2">
            <span className="font-mono text-[11px] text-on-surface-variant">
              {pacing.headline}
              {pacing.caffeineCutoffHint ? ` · ${pacing.caffeineCutoffHint}` : ''}
            </span>
            <button
              type="button"
              aria-pressed={lowBatteryOnly}
              onClick={() => setLowBatteryOnly((v) => !v)}
              className={`inline-flex min-h-7 items-center rounded-full border px-2.5 font-mono text-[11px] transition-colors ${
                lowBatteryOnly
                  ? 'border-outline bg-surface-container-high text-on-surface'
                  : pacing.lowBatteryModeSuggested
                    ? 'border-recovery-amber/50 bg-recovery-amber/10 text-recovery-amber hover:border-recovery-amber'
                    : 'border-outline-subtle bg-surface-container-low text-on-surface-muted hover:text-on-surface'
              }`}
            >
              {lowBatteryOnly ? 'Low-Battery Filter: On (≤20m ^shallow)' : 'Low-Battery Filter'}
            </button>
          </div>
        </div>

        <div className={`${CARD_CLASS} justify-between lg:col-span-5`}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] text-on-surface-muted">
              <Zap className="h-3.5 w-3.5 text-recovery-green" aria-hidden="true" />
              Up Next in Queue
            </span>
            <span className="font-mono text-[11px] text-on-surface-muted">
              {briefing.suggestedBlockMin}m block
            </span>
          </div>
          {nextQueuedTask ? (
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate font-body text-[14px] font-medium text-on-surface">
                {nextQueuedTask.title}
              </p>
              <button
                type="button"
                onClick={handleStartNextTask}
                className={SECONDARY_PILL_CLASS}
              >
                Start
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <p className="font-body text-[13px] text-on-surface-muted">
              Queue clear — add your top priorities below.
            </p>
          )}
        </div>
      </section>

      <TodayTasksPanel lowBatteryOnly={lowBatteryOnly} />
    </div>
  );
}
