import { handleSchedule } from '@vercel/schedules';
import { metric } from '@vercel/functions';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  reconcileUnsyncedWhoopWebhooks,
  syncWhoopDataForUser,
  WhoopSyncError,
} from '@/lib/whoop/client';

export const maxDuration = 60;

const STALE_SYNC_MS = 25 * 60_000;

export const POST = handleSchedule(async () => {
  const startedAt = performance.now();
  let outcome = 'success';

  try {
    const admin = createAdminClient();
    if (!admin) {
      console.warn('WHOOP reconcile skipped: SUPABASE_SECRET_KEY is not configured yet.');
      outcome = 'admin_key_not_configured';
      return;
    }

    await reconcileUnsyncedWhoopWebhooks(admin);

    const { data: connections, error: connErr } = await admin
      .from('whoop_connections')
      .select('user_id, last_synced_at, last_sync_error_code');

    if (connErr) {
      throw new Error(connErr.message);
    }

    const nowMs = Date.now();
    let failedUsers = 0;
    for (const row of connections ?? []) {
      if (row.last_sync_error_code === 'reconnect_required') {
        continue;
      }

      const lastSyncedMs = row.last_synced_at ? Date.parse(row.last_synced_at) : 0;
      const stale = !Number.isFinite(lastSyncedMs) || lastSyncedMs <= 0 || nowMs - lastSyncedMs > STALE_SYNC_MS;
      if (!stale) {
        continue;
      }

      try {
        await syncWhoopDataForUser(admin, row.user_id, 'incremental');
      } catch (err) {
        if (err instanceof WhoopSyncError && err.code === 'sync_in_progress') {
          continue;
        }
        failedUsers += 1;
        console.error(
          'WHOOP reconcile user sync failed:',
          err instanceof WhoopSyncError ? err.code : err instanceof Error ? err.message : 'unknown',
        );
      }
    }
    if (failedUsers > 0) {
      outcome = 'partial_error';
    }
  } catch (err) {
    outcome = 'error';
    console.error('WHOOP reconcile schedule failed:', err);
  } finally {
    metric('whoop.schedule.run', 1, { outcome });
    metric('whoop.schedule.duration_ms', performance.now() - startedAt);
  }
});
