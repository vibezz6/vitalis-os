import { getRecoveryZone } from '@/lib/gym/catalog';
import type { MuscleGroup, MuscleRecency, OSPayload } from '@/types/os';

const BALANCE_GROUPS: Array<{ group: MuscleGroup; label: string }> = [
  { group: 'chest', label: 'Chest' },
  { group: 'back', label: 'Back' },
  { group: 'shoulders', label: 'Shoulders' },
  { group: 'arms', label: 'Arms' },
  { group: 'core', label: 'Core' },
  { group: 'legs', label: 'Legs' },
];

function recencyFor(
  recency: Record<MuscleGroup, MuscleRecency>,
  group: MuscleGroup,
): MuscleRecency | undefined {
  return recency[group];
}

function isRestedGroup(entry: MuscleRecency | undefined): boolean {
  const recentSets7d = entry?.recentSets7d ?? 0;
  const daysSinceTrained = entry?.daysSinceTrained ?? null;
  return recentSets7d === 0 || (daysSinceTrained != null && daysSinceTrained >= 3);
}

function formatRecency(days: number | null | undefined): string {
  if (days == null || !Number.isFinite(days)) return '—';
  if (days <= 0) return 'Today';
  return `${days}d ago`;
}

function freshnessFill(days: number | null): string {
  if (days == null) return 'bg-outline-subtle';
  if (days <= 0) return 'bg-on-surface';
  if (days === 1) return 'bg-on-surface/80';
  if (days === 2) return 'bg-on-surface/55';
  return 'bg-on-surface/35';
}

export function muscleBalanceHint(
  recency: Record<MuscleGroup, MuscleRecency>,
  recoveryScore: number | null,
): string | null {
  const allEmpty = BALANCE_GROUPS.every(({ group }) => (recencyFor(recency, group)?.recentSets7d ?? 0) === 0);
  if (allEmpty) return 'No working sets in the last 7 days.';

  const zone = getRecoveryZone(recoveryScore);
  if (zone === 'unknown') return null;
  if (zone === 'amber') return 'Amber recovery — keep volume even; no extra sets.';
  if (zone === 'red') return 'Red recovery — favor rested groups; skip extra volume.';

  const rested = BALANCE_GROUPS.filter(({ group }) => isRestedGroup(recencyFor(recency, group))).map(
    ({ label }) => label,
  );
  if (rested.length === 0) return 'Green recovery — volume balanced across groups.';
  return `Green recovery — ${rested.slice(0, 3).join(', ')} ready for stimulus.`;
}

function recoveryScoreFrom(data: OSPayload): number | null {
  const raw = data.currentVitals.primary?.recovery_score;
  if (raw == null) return null;
  const score = Number(raw);
  return Number.isFinite(score) ? score : null;
}

export function MuscleBalanceStrip({ data }: { data: OSPayload }) {
  const recency = data.muscleRecency;
  const hint = muscleBalanceHint(recency, recoveryScoreFrom(data));
  const maxSets = Math.max(
    0,
    ...BALANCE_GROUPS.map(({ group }) => recencyFor(recency, group)?.recentSets7d ?? 0),
  );

  return (
    <section aria-label="Muscle recency and 7-day volume" className="mt-4 flex flex-col gap-3">
      {!data.whoop.connected ? (
        <p className="font-body text-[13px] text-on-surface-muted">WHOOP not connected</p>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {BALANCE_GROUPS.map(({ group, label }) => {
          const entry = recencyFor(recency, group);
          const sets7d = entry?.recentSets7d ?? 0;
          const days = entry?.daysSinceTrained ?? null;
          const rested = isRestedGroup(entry);
          const fill = freshnessFill(days);
          const widthPct = maxSets > 0 ? Math.round((sets7d / maxSets) * 1000) / 10 : 0;
          return (
            <div
              key={group}
              className={`flex min-h-11 min-w-0 flex-col gap-1.5 rounded-xl border px-3 py-2.5 ${
                rested ? 'border-outline bg-surface-container-low' : 'border-outline-subtle bg-surface'
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-body text-[13px] text-on-surface">{label}</span>
                <span className="font-mono text-[11px] tabular-nums text-on-surface-muted">
                  {formatRecency(days)}
                </span>
              </div>
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
              >
                <div className={`h-full rounded-full ${fill}`} style={{ width: `${widthPct}%` }} />
              </div>
              <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
                {sets7d} {sets7d === 1 ? 'set' : 'sets'}
                {rested ? ' · ready' : ''}
              </span>
            </div>
          );
        })}
      </div>
      {hint ? (
        <p className="max-w-[65ch] font-body text-[13px] text-pretty text-on-surface-variant">{hint}</p>
      ) : null}
    </section>
  );
}
