'use client';

import { formatLastSynced, getRecoveryBgClass } from '@/lib/format';
import { getRecoveryZone } from '@/lib/gym/catalog';
import type { RecoveryZone } from '@/types/os';

interface HologramMountProps {
  recoveryScore: number | null | undefined;
  lastSyncedAt: string | null;
  whoopConnected: boolean;
}

const AURA_CLASS: Record<RecoveryZone, string> = {
  green: 'recovery-aura-green',
  amber: 'recovery-aura-amber',
  red: 'recovery-aura-red',
  unknown: 'recovery-aura-neutral',
};

const ZONE_LABEL: Record<RecoveryZone, string> = {
  green: 'Primed',
  amber: 'Steady',
  red: 'Recover',
  unknown: 'Awaiting sync',
};

export function HologramMount({ recoveryScore, lastSyncedAt, whoopConnected }: HologramMountProps) {
  const zone = getRecoveryZone(recoveryScore);
  const zoneLabel = ZONE_LABEL[zone];
  const caption =
    recoveryScore != null
      ? `Recovery Aura · ${Math.round(recoveryScore)}% ${zoneLabel}`
      : 'Hologram Mount · Ready';

  return (
    <div className="flex w-full flex-col items-center justify-center gap-4 py-4">
      <div
        id="hologram-mount"
        data-recovery-zone={zone}
        data-whoop-connected={whoopConnected ? 'true' : 'false'}
        className={`${AURA_CLASS[zone]} relative flex aspect-[3/4] w-full max-w-sm items-center justify-center overflow-hidden rounded-2xl`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-4 rounded-xl border border-dashed border-outline-subtle/70"
        />
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 300 400"
          preserveAspectRatio="none"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          className="pointer-events-none absolute inset-0 h-full w-full text-outline"
        >
          <line x1="150" y1="40" x2="150" y2="184" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
          <line x1="150" y1="216" x2="150" y2="360" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
          <line x1="40" y1="200" x2="134" y2="200" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
          <line x1="166" y1="200" x2="260" y2="200" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
          <circle cx="150" cy="200" r="6" strokeOpacity="0.8" vectorEffect="non-scaling-stroke" />
          <path
            d="M28 44V28h16M256 28h16v16M272 356v16h-16M44 372H28v-16"
            strokeOpacity="0.9"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>

      <div className="flex flex-col items-center gap-1 text-center">
        <div className="flex items-center gap-2">
          <span
            className={`inline-block h-2 w-2 rounded-full ${getRecoveryBgClass(recoveryScore)}`}
            aria-hidden="true"
          />
          <p className="font-mono text-[12px] text-on-surface-variant tabular-nums">{caption}</p>
        </div>
        {lastSyncedAt ? (
          <p className="font-mono text-[11px] text-on-surface-muted tabular-nums">
            Last synced {formatLastSynced(lastSyncedAt)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export default HologramMount;
