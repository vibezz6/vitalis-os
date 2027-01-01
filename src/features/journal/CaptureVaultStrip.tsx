'use client';

import Link from 'next/link';
import { Camera, FolderCheck, Layers } from 'lucide-react';
import { FOCUS_CLASS, SECONDARY_PILL_CLASS } from '@/components/ui/tokens';
import { isMalexDesktopApp, postDesktopBridgeMessage } from '@/lib/desktop/bridge';

interface CaptureVaultStripProps {
  openVaultCount: number;
}

export function CaptureVaultStrip({ openVaultCount }: CaptureVaultStripProps) {
  const isDesktop = isMalexDesktopApp();

  function triggerSnap() {
    if (isDesktop) {
      postDesktopBridgeMessage('openSnap', { source: 'journal' });
    } else {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    }
  }

  return (
    <section
      aria-label="Capture and Obsidian Mirror"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={triggerSnap}
          className={`${SECONDARY_PILL_CLASS} min-h-9 px-3.5 text-[12px]`}
        >
          <Camera className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isDesktop ? 'Snap + Vision OCR (⌘⇧R)' : 'Quick Capture (⌘K)'}</span>
        </button>

        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-on-surface-muted">
          <FolderCheck className="h-3.5 w-3.5 text-recovery-green" aria-hidden="true" />
          <span>
            Local PNGs stay on Mac · 1-Way Obsidian Mirror ready
          </span>
        </span>
      </div>

      <Link
        href="/today?view=vault"
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-mono text-[11px] text-on-surface-variant transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
      >
        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Vault · {openVaultCount} open</span>
      </Link>
    </section>
  );
}
