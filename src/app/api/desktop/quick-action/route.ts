import { metric } from '@vercel/functions';
import { noStoreJson as json, safeApiError } from '@/lib/api/http';
import { handleFocusAction } from '@/lib/desktop/actions/focus';
import { handleHydrationAction } from '@/lib/desktop/actions/hydration';
import { handleJournalAction } from '@/lib/desktop/actions/journal';
import { handleRitualsAction } from '@/lib/desktop/actions/rituals';
import { handleTasksAction } from '@/lib/desktop/actions/tasks';
import {
  loadProfileContext,
  readIdempotencyKeyHeader,
  resolveIdempotencyKey,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';
import { handleWhoopAction } from '@/lib/desktop/actions/whoop';
import { DesktopQuickActionSchema, type DesktopQuickAction } from '@/lib/desktop/schemas';
import { buildDesktopStatusPayload, readDesktopFallbackTimeZone } from '@/lib/desktop/status';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';

export const maxDuration = 300;

async function dispatchQuickAction(
  ctx: QuickActionContext,
  action: DesktopQuickAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'hydrate_bottle':
    case 'hydrate_half':
    case 'hydrate_undo':
      return handleHydrationAction(ctx, action);
    case 'focus_start':
    case 'focus_pause':
    case 'focus_resume':
    case 'focus_extend':
    case 'focus_stop':
    case 'log_untracked_focus':
      return handleFocusAction(ctx, action);
    case 'capture_task':
    case 'complete_task':
    case 'promote_task_mit':
    case 'delete_task':
    case 'trim_mits_to_slot_1':
      return handleTasksAction(ctx, action);
    case 'capture_note':
    case 'journal_ocr':
    case 'vault_ocr':
    case 'append_scratchpad':
      return handleJournalAction(ctx, action);
    case 'toggle_habit':
    case 'save_ritual':
    case 'save_day_checkin':
      return handleRitualsAction(ctx, action);
    case 'whoop_sync':
    case 'pause_tracking':
      return handleWhoopAction(ctx, action);
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const body = await request.json().catch(() => null);
  const parsed = DesktopQuickActionSchema.safeParse(body);
  if (!parsed.success) {
    metric('desktop.quick_action', 1, { outcome: 'invalid' });
    return json({ error: 'Invalid quick action payload' }, 400);
  }

  const action = parsed.data;
  const fallbackTimeZone = readDesktopFallbackTimeZone(request);
  const idempotencyKey = resolveIdempotencyKey(
    action.idempotencyKey,
    readIdempotencyKeyHeader(request),
  );

  try {
    const profile = await loadProfileContext(auth.supabase, auth.user.id, fallbackTimeZone);
    const ctx: QuickActionContext = {
      supabase: auth.supabase,
      userId: auth.user.id,
      deviceId: auth.deviceId,
      profile,
      idempotencyKey,
    };

    const outcome = await dispatchQuickAction(ctx, action);
    if (!outcome.ok) {
      if (outcome.metricOutcome) {
        metric('desktop.quick_action', 1, {
          outcome: outcome.metricOutcome,
          action: action.action,
        });
      }
      return json(outcome.body, outcome.status);
    }

    const status = await buildDesktopStatusPayload(
      auth.supabase,
      auth.user.id,
      auth.deviceId,
      fallbackTimeZone,
    );
    metric('desktop.quick_action', 1, {
      outcome: outcome.deduplicated ? 'deduplicated' : 'success',
      action: action.action,
    });
    metric('desktop.quick_action.duration_ms', performance.now() - startedAt);
    return json({
      ok: true,
      action: action.action,
      result: outcome.result,
      ...(outcome.deduplicated ? { deduplicated: true } : {}),
      status,
    });
  } catch (err) {
    metric('desktop.quick_action', 1, { outcome: 'error', action: action.action });
    return safeApiError(err, 'Quick action failed.', { context: 'desktop/quick-action' });
  }
}
