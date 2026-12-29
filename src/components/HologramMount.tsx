'use client';

import { getRecoveryZone } from '@/lib/gym/catalog';
import type { RecoveryZone } from '@/types/os';

interface HologramMountProps {
  recoveryScore: number | null | undefined;
  whoopConnected: boolean;
}

const AURA_CLASS: Record<RecoveryZone, string> = {
  green: 'recovery-aura-green',
  amber: 'recovery-aura-amber',
  red: 'recovery-aura-red',
  unknown: 'recovery-aura-neutral',
};

/**
 * Quiet, decoupled mount slot on desktop Home for a future custom hologram canvas.
 * Intentionally minimal—no crosshairs, frames, or redundant telemetry text.
 */
export function HologramMount({ recoveryScore, whoopConnected }: HologramMountProps) {
  const zone = getRecoveryZone(recoveryScore);

  return (
    <div
      id="hologram-mount"
      data-recovery-zone={zone}
      data-whoop-connected={whoopConnected ? 'true' : 'false'}
      aria-hidden="true"
      className={`${AURA_CLASS[zone]} relative hidden aspect-[3/4] w-full max-w-sm items-center justify-center overflow-hidden rounded-2xl lg:flex`}
    />
  );
}

export default HologramMount;
