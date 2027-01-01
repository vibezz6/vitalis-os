import crypto from 'node:crypto';
import { after, NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  reconcileUnsyncedWhoopWebhooks,
  syncWhoopDataForUser,
  verifyWhoopWebhookSignature,
  WhoopSyncError,
} from '@/lib/whoop/client';

export const maxDuration = 60;

const WEBHOOK_RETRY_DELAY_MS = 12_000;

function truncateWebhookError(message: string): string {
  return message.slice(0, 400);
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const rawBody = await request.text();
  const signature = request.headers.get('x-whoop-signature');
  const timestamp = request.headers.get('x-whoop-signature-timestamp');

  const valid = verifyWhoopWebhookSignature(rawBody, timestamp, signature);
  if (!valid) {
    metric('whoop.webhook.received', 1, { outcome: 'invalid_signature' });
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let eventType = 'unknown';
  let whoopUserId: string | number | null = null;
  let traceId: string | null = null;
  let eventId: string | null = null;

  try {
    const parsed = JSON.parse(rawBody) as {
      type?: unknown;
      user_id?: unknown;
      trace_id?: unknown;
      id?: unknown;
    };
    if (typeof parsed.type === 'string') {
      eventType = parsed.type.slice(0, 48);
    }
    if (typeof parsed.user_id === 'string' || typeof parsed.user_id === 'number') {
      whoopUserId = parsed.user_id;
    }
    if (typeof parsed.trace_id === 'string' && parsed.trace_id.trim()) {
      traceId = parsed.trace_id.trim();
    }
    if (typeof parsed.id === 'string' || typeof parsed.id === 'number') {
      eventId = String(parsed.id);
    }
  } catch {
    // Non-JSON payload still verified
  }

  const eventKey =
    traceId || eventId
      ? `${eventType}:${traceId || eventId}`
      : crypto.createHash('sha256').update(`${timestamp ?? ''}:${rawBody}`).digest('hex');

  try {
    const admin = createAdminClient();
    if (!admin) {
      metric('whoop.webhook.received', 1, {
        outcome: 'verified_no_admin_key',
        event_type: eventType,
      });
      return NextResponse.json(
        {
          received: false,
          synced: false,
          reason: 'admin_key_not_configured',
        },
        { status: 503, headers: { 'Retry-After': '300' } },
      );
    }

    const { error: insertErr } = await admin.from('whoop_webhook_events').insert({
      event_key: eventKey,
      event_type: eventType,
      whoop_user_id: whoopUserId != null ? String(whoopUserId) : null,
      synced: false,
    });

    if (insertErr?.code === '23505') {
      metric('whoop.webhook.received', 1, { outcome: 'duplicate', event_type: eventType });
      const { data: existingEvent } = await admin
        .from('whoop_webhook_events')
        .select('synced, whoop_user_id')
        .eq('event_key', eventKey)
        .maybeSingle();

      if (existingEvent && existingEvent.synced === false) {
        const whoopId =
          existingEvent.whoop_user_id || (whoopUserId != null ? String(whoopUserId) : null);
        after(async () => {
          try {
            if (whoopId) {
              const { data: conn } = await admin
                .from('whoop_connections')
                .select('user_id')
                .eq('whoop_user_id', whoopId)
                .maybeSingle();
              if (conn) {
                await reconcileUnsyncedWhoopWebhooks(admin, { userId: conn.user_id });
                return;
              }
            }
            await reconcileUnsyncedWhoopWebhooks(admin);
          } catch {
            // Unsynced duplicates self-heal on the next reconcile pass.
          }
        });
      }

      return NextResponse.json({ received: true, eventType, duplicate: true });
    }

    if (insertErr) {
      metric('whoop.webhook.received', 1, { outcome: 'insert_failed', event_type: eventType });
      return NextResponse.json(
        { received: false, eventType, synced: false },
        { status: 500 },
      );
    }

    metric('whoop.webhook.received', 1, { outcome: 'verified', event_type: eventType });

    if (whoopUserId == null) {
      return NextResponse.json({ received: true, eventType, synced: false });
    }

    const { data: conn } = await admin
      .from('whoop_connections')
      .select('user_id')
      .eq('whoop_user_id', String(whoopUserId))
      .maybeSingle();

    if (!conn) {
      return NextResponse.json({ received: true, eventType, synced: false });
    }

    await admin
      .from('whoop_connections')
      .update({ last_webhook_at: new Date().toISOString() })
      .eq('user_id', conn.user_id);

    try {
      const result = await syncWhoopDataForUser(admin, conn.user_id, 'incremental');
      const nowIso = new Date().toISOString();
      await admin
        .from('whoop_webhook_events')
        .update({
          synced: true,
          synced_at: nowIso,
          processed_at: nowIso,
          last_error: null,
        })
        .eq('event_key', eventKey);
      metric('whoop.webhook.synced', 1, { outcome: 'success', event_type: eventType });
      return NextResponse.json({
        received: true,
        eventType,
        synced: true,
        syncedDays: result.syncedDays,
        syncedWorkouts: result.syncedWorkouts,
      });
    } catch (err) {
      const nowIso = new Date().toISOString();
      const lastError =
        err instanceof WhoopSyncError
          ? truncateWebhookError(err.code)
          : truncateWebhookError(err instanceof Error ? err.message : 'unknown');

      await admin
        .from('whoop_webhook_events')
        .update({
          attempts: 1,
          processed_at: nowIso,
          last_error: lastError,
        })
        .eq('event_key', eventKey);

      if (err instanceof WhoopSyncError) {
        if (err.code === 'sync_in_progress') {
          after(async () => {
            await new Promise((resolve) => setTimeout(resolve, WEBHOOK_RETRY_DELAY_MS));
            try {
              await reconcileUnsyncedWhoopWebhooks(admin, { userId: conn.user_id });
            } catch {
              // Overlapping webhook bursts self-heal on the next reconcile pass.
            }
          });
          metric('whoop.webhook.synced', 1, {
            outcome: 'sync_in_progress',
            event_type: eventType,
          });
          return NextResponse.json({
            received: true,
            eventType,
            synced: false,
            reason: 'sync_in_progress',
          });
        }

        metric('whoop.webhook.synced', 1, { outcome: err.code, event_type: eventType });
        return NextResponse.json({
          received: true,
          eventType,
          synced: false,
          code: err.code,
        });
      }

      metric('whoop.webhook.synced', 1, { outcome: 'error', event_type: eventType });
      return NextResponse.json({ received: true, eventType, synced: false, code: 'unknown' });
    }
  } finally {
    metric('whoop.webhook.duration_ms', performance.now() - startedAt);
  }
}
