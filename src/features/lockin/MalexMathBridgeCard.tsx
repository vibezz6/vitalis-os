'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, BookOpenCheck, Flame } from 'lucide-react';
import { computeLockInRecoveryGuidance } from '@/lib/lockin/presets';
import type { MalexMathSummary } from '@/lib/integrations/malex-math';
import { FOCUS_CLASS, INSET_CLASS, METRIC_TILE_CLASS, TITLE_CLASS } from '@/components/ui/tokens';

interface MalexMathBridgeCardProps {
  recoveryScore: number | null;
}

function unconfiguredMessage(reason: string | undefined): string {
  if (!reason || reason === 'env_not_configured') {
    return 'Connect Malex Math to see mastery, due reviews, and streaks here.';
  }
  return 'Could not reach Malex Math right now. You can still open it directly.';
}

export function MalexMathBridgeCard({ recoveryScore }: MalexMathBridgeCardProps) {
  const [summary, setSummary] = useState<MalexMathSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/integrations/malex-math', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: MalexMathSummary | null) => {
        if (!controller.signal.aborted && data) setSummary(data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, []);

  const guidance =
    summary?.guidance ?? computeLockInRecoveryGuidance(recoveryScore, summary?.dueReviewsCount ?? 0);
  const zoneDot =
    guidance.zone === 'green'
      ? 'bg-recovery-green'
      : guidance.zone === 'amber'
        ? 'bg-recovery-amber'
        : guidance.zone === 'red'
          ? 'bg-recovery-red'
          : 'bg-outline';

  const masteryPct =
    summary && summary.totalNodes > 0
      ? Math.round((summary.masteredNodes / summary.totalNodes) * 100)
      : null;

  return (
    <section
      aria-label="Malex Math"
      className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpenCheck className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
          <h2 className={`${TITLE_CLASS} text-balance`}>Malex Math</h2>
        </div>
        <a
          href={summary?.launchUrl ?? 'https://malex-app.vercel.app'}
          target="_blank"
          rel="noreferrer"
          aria-label="Open Malex Math in a new tab"
          className={`inline-flex min-h-9 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] text-on-surface-variant transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
        >
          <span>Open</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </header>

      {loading ? (
        <div className="grid grid-cols-3 gap-2">
          <div className="h-16 animate-pulse rounded-xl bg-surface-container-low" />
          <div className="h-16 animate-pulse rounded-xl bg-surface-container-low" />
          <div className="h-16 animate-pulse rounded-xl bg-surface-container-low" />
        </div>
      ) : summary?.configured && summary.connected ? (
        <div className="grid grid-cols-3 gap-2">
          <div className={METRIC_TILE_CLASS}>
            <span className="font-body text-[11px] text-on-surface-muted">Mastery</span>
            <span className="font-headline text-[20px] leading-6 text-on-surface tabular-nums">
              {masteryPct != null ? `${masteryPct}%` : '—'}
            </span>
          </div>
          <div className={METRIC_TILE_CLASS}>
            <span className="font-body text-[11px] text-on-surface-muted">Due</span>
            <span className="font-headline text-[20px] leading-6 text-on-surface tabular-nums">
              {summary.dueReviewsCount}
            </span>
          </div>
          <div className={METRIC_TILE_CLASS}>
            <span className="inline-flex items-center gap-1 font-body text-[11px] text-on-surface-muted">
              <Flame className="h-3 w-3" aria-hidden="true" />
              Streak
            </span>
            <span className="font-headline text-[20px] leading-6 text-on-surface tabular-nums">
              {summary.streakDays}d
            </span>
          </div>
        </div>
      ) : (
        <div className={`${INSET_CLASS} px-3.5 py-3`}>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted text-pretty">
            {unconfiguredMessage(summary?.reason)}
          </p>
        </div>
      )}

      <div className={`${INSET_CLASS} flex items-start gap-2.5 px-3.5 py-3`}>
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${zoneDot}`} aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-body text-[13px] leading-5 text-on-surface text-pretty">
            {recoveryScore != null ? (
              <span className="font-mono text-[12px] text-on-surface-variant tabular-nums">
                {Math.round(recoveryScore)}% recovery ·{' '}
              </span>
            ) : null}
            {guidance.headline}
          </p>
          <p className="mt-1 font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums">
            Best pace: {guidance.suggestedBlockMin}m blocks
          </p>
        </div>
      </div>

      {summary?.configured && summary.connected && summary.recentEvents.length > 0 ? (
        <div className="flex items-center justify-between font-mono text-[11px] text-on-surface-muted tabular-nums">
          <span>
            {summary.todayXp} XP today · {summary.weekXp} XP this week
          </span>
          <span>
            {summary.accuracy7dPct != null
              ? `${summary.accuracy7dPct}% accuracy`
              : `${summary.masteredNodes} of ${summary.totalNodes} mastered`}
          </span>
        </div>
      ) : null}
    </section>
  );
}
