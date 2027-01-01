'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CalendarClock,
  RefreshCw,
  X,
} from 'lucide-react';
import { useOSActions, useOSMeta } from '@/components/OSProvider';

import { formatLastSynced } from '@/lib/format';
import type { OSPayload, WhoopErrorCode } from '@/types/os';
import {
  ALERT_BOX,
  BTN_PRIMARY,
  BTN_QUIET,
  BTN_SECONDARY,
  CARD_DESC,
  CARD_TITLE,
  FOCUS,
  FeedbackLine,
  LABEL,
  SECTION_CARD,
  plural,
  whoopUsesFallbackEncryptionKey,
  type Feedback,
} from '@/features/settings/settingsShared';

const OAUTH_MESSAGES: Record<string, Feedback> = {
  connected: { ok: true, text: 'WHOOP connected. Your recent cycles and workouts have been synced.' },
  denied: { ok: false, text: 'WHOOP authorization was cancelled or denied. Try connecting again.' },
  error: { ok: false, text: 'WHOOP connection failed during setup. Try connecting again.' },
  invalid_state: {
    ok: false,
    text: 'The WHOOP authorization session expired or could not be verified. Start the connection again.',
  },
};

const SYNC_ERROR_MESSAGES: Record<WhoopErrorCode, string> = {
  reconnect_required: 'Your WHOOP connection needs to be renewed. Reconnect WHOOP to keep syncing.',
  rate_limited: 'WHOOP is limiting requests right now. Wait a minute, then retry the sync.',
  upstream_unavailable: 'WHOOP could not be reached. Check your connection and retry in a moment.',
  save_failed: 'MalexOS could not save the latest WHOOP data. Retry the sync.',
  sync_in_progress: 'A WHOOP sync is already running. Give it a moment to finish.',
  truncated: 'WHOOP returned more records than one sync window. Run Backfill 90 Days to catch up.',
  unknown: 'The last WHOOP sync did not finish. Retry the sync.',
};

function syncErrorMessage(code: WhoopErrorCode | null | undefined, raw: string): string {
  if (code && code !== 'unknown' && Object.prototype.hasOwnProperty.call(SYNC_ERROR_MESSAGES, code)) {
    return SYNC_ERROR_MESSAGES[code];
  }
  const trimmed = raw.trim();
  const looksTechnical = /[{}<>]|\(\d{3}\)|failed to fetch|undefined|null|exception/i.test(trimmed);
  return trimmed && trimmed.length <= 160 && !looksTechnical ? trimmed : SYNC_ERROR_MESSAGES.unknown;
}

export function WhoopCard({ data, whoopParam }: { data: OSPayload; whoopParam: string | null }) {
  const router = useRouter();
  const { syncing, syncMode } = useOSMeta();
  const { syncWhoop, disconnectWhoop } = useOSActions();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [localSyncError, setLocalSyncError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const { connected, lastSyncedAt, lastWebhookAt, lastSyncError, lastSyncErrorCode } = data.whoop;
  const usingFallbackEncryptionKey = whoopUsesFallbackEncryptionKey(data.whoop);
  const syncHealthStatus =
    lastSyncErrorCode === 'truncated'
      ? 'Truncated'
      : lastSyncError
        ? 'Sync issue'
        : 'Healthy';
  const oauth =
    whoopParam && Object.prototype.hasOwnProperty.call(OAUTH_MESSAGES, whoopParam)
      ? OAUTH_MESSAGES[whoopParam]
      : null;

  async function handleSync(mode: 'incremental' | 'backfill') {
    setFeedback(null);
    setLocalSyncError(null);
    const result = await syncWhoop(mode);
    if (result.ok) {
      const days = result.syncedDays ?? 0;
      const workouts = result.syncedWorkouts ?? 0;
      setFeedback({
        ok: true,
        text: `Synced ${days} ${plural(days, 'day', 'days')} and ${workouts} ${plural(workouts, 'workout', 'workouts')}.${result.truncated ? ' Some older pages hit the sync window cap — run Backfill 90 Days.' : ''}`,
      });
      return;
    }
    setLocalSyncError(syncErrorMessage(result.code, result.error || ''));
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setFeedback(null);
    setLocalSyncError(null);
    const result = await disconnectWhoop();
    setDisconnecting(false);
    if (result.ok) {
      setConfirmDisconnect(false);
      setFeedback({ ok: true, text: 'WHOOP disconnected. Your synced history is still here.' });
    } else {
      setFeedback({ ok: false, text: result.error || 'Could not disconnect WHOOP.' });
    }
  }

  const incrementalBusy = syncing && syncMode === 'incremental';
  const backfillBusy = syncing && syncMode === 'backfill';
  const busy = syncing || disconnecting;
  const needsReconnect = lastSyncErrorCode === 'reconnect_required' || !connected;

  const status = lastSyncError
    ? { label: 'Sync issue', dot: 'bg-outline' }
    : connected
      ? { label: 'Connected', dot: 'bg-on-surface' }
      : { label: 'Disconnected', dot: 'bg-outline' };

  return (
    <section id="whoop-sync" aria-labelledby="whoop-sync-title" className={SECTION_CARD}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="whoop-sync-title" className={CARD_TITLE}>
            WHOOP Cloud Sync
          </h2>
          <p className={CARD_DESC}>Recovery, sleep, strain, and workouts from your WHOOP account.</p>
        </div>
        <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] leading-4 font-medium text-on-surface">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${status.dot}`} />
          {status.label}
        </span>
      </header>

      {oauth ? (
        <div role={oauth.ok ? 'status' : 'alert'} className={`${ALERT_BOX} flex items-start justify-between gap-3`}>
          <p className="font-body text-[13px] leading-5 text-on-surface">{oauth.text}</p>
          <button
            type="button"
            onClick={() => router.replace('/settings', { scroll: false })}
            aria-label="Dismiss WHOOP connection message"
            className={`rounded-full p-1 text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {lastSyncError ? (
        <div role="alert" className={`${ALERT_BOX} flex flex-col gap-3`}>
          <p className="flex items-start gap-2.5 font-body text-[13px] leading-5 text-on-surface">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-on-surface-variant" aria-hidden="true" />
            <span>{syncErrorMessage(lastSyncErrorCode, lastSyncError)}</span>
          </p>
          <div>
            {needsReconnect ? (
              <a href="/api/whoop/connect" className={BTN_SECONDARY}>
                Reconnect WHOOP
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void handleSync('incremental')}
                disabled={busy}
                className={BTN_SECONDARY}
              >
                {syncing ? 'Retrying…' : 'Retry sync'}
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-4 border-t border-outline-subtle pt-4">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <dt className={LABEL}>Last synced</dt>
            <dd className="font-mono text-[14px] tabular-nums text-on-surface">
              {formatLastSynced(lastSyncedAt, data.timezone)}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>Last webhook</dt>
            <dd className="font-mono text-[14px] tabular-nums text-on-surface">
              {lastWebhookAt ? formatLastSynced(lastWebhookAt, data.timezone) : 'None yet'}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>Health</dt>
            <dd className="font-mono text-[14px] tabular-nums text-on-surface">{syncHealthStatus}</dd>
          </div>
        </dl>
        {usingFallbackEncryptionKey ? (
          <span className="font-body text-[12px] leading-4 text-on-surface-muted">
            Using client-secret fallback key — set WHOOP_TOKEN_ENCRYPTION_KEY for rotation safety
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => void handleSync('incremental')}
          disabled={busy || !connected}
          className={`${BTN_PRIMARY} self-start`}
        >
          <RefreshCw className={`h-4 w-4 ${incrementalBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
          {incrementalBusy ? 'Syncing…' : 'Sync now'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <a href="/api/whoop/connect" className={BTN_SECONDARY}>
          {connected ? 'Reconnect WHOOP' : 'Connect WHOOP'}
        </a>
        <button
          type="button"
          onClick={() => void handleSync('backfill')}
          disabled={busy || !connected}
          title="Pull the last 90 days of WHOOP history"
          className={BTN_QUIET}
        >
          {backfillBusy ? (
            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
          )}
          {backfillBusy ? 'Backfilling…' : 'Backfill 90 days'}
        </button>
        {connected && !confirmDisconnect ? (
          <button
            type="button"
            onClick={() => setConfirmDisconnect(true)}
            disabled={busy}
            className={`${BTN_QUIET} sm:ml-auto`}
          >
            Disconnect
          </button>
        ) : null}
      </div>

      {connected && confirmDisconnect ? (
        <div
          role="group"
          aria-label="Confirm WHOOP disconnect"
          className={`${ALERT_BOX} flex flex-wrap items-center justify-between gap-3`}
        >
          <p className="min-w-0 flex-1 font-body text-[13px] leading-5 text-on-surface-variant">
            Disconnect WHOOP? Your synced history in MalexOS will be kept.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDisconnect(false)}
              disabled={disconnecting}
              className={BTN_QUIET}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              disabled={disconnecting}
              className={BTN_SECONDARY}
            >
              {disconnecting ? 'Disconnecting…' : 'Confirm disconnect'}
            </button>
          </div>
        </div>
      ) : null}

      <FeedbackLine
        feedback={feedback ?? (!lastSyncError && localSyncError ? { ok: false, text: localSyncError } : null)}
      />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Hydration & Profile                                                 */
/* ------------------------------------------------------------------ */

