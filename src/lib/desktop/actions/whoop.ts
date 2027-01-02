import type { DesktopQuickAction } from '@/lib/desktop/schemas';
import { syncWhoopDataForUser, WhoopSyncError } from '@/lib/whoop/client';
import {
  errorResult,
  okResult,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';

const WHOOP_STATUS_BY_CODE: Record<string, number> = {
  reconnect_required: 401,
  rate_limited: 429,
  sync_in_progress: 409,
  upstream_unavailable: 502,
  save_failed: 500,
  unknown: 500,
};

export type WhoopOrDeviceAction = Extract<
  DesktopQuickAction,
  { action: 'whoop_sync' | 'pause_tracking' }
>;

export async function handleWhoopAction(
  ctx: QuickActionContext,
  action: WhoopOrDeviceAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'whoop_sync': {
      try {
        const result = await syncWhoopDataForUser(ctx.supabase, ctx.userId, 'incremental');
        return okResult(result);
      } catch (err) {
        if (err instanceof WhoopSyncError) {
          return errorResult(
            WHOOP_STATUS_BY_CODE[err.code] ?? 500,
            { ok: false, code: err.code, error: err.message },
            err.code,
          );
        }
        throw err;
      }
    }

    case 'pause_tracking': {
      const deviceId = action.deviceId ?? ctx.deviceId;
      if (!deviceId) {
        return errorResult(400, { error: 'Device id is required to pause tracking.' });
      }
      const { data, error } = await ctx.supabase
        .from('desktop_devices')
        .update({
          tracking_paused: action.paused,
          updated_at: new Date().toISOString(),
        })
        .eq('id', deviceId)
        .eq('user_id', ctx.userId)
        .is('revoked_at', null)
        .select('id, tracking_paused')
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return errorResult(401, { error: 'Device revoked or unknown.' });
      return okResult({ device: data });
    }
  }
}
