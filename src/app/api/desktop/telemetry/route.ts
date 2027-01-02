import { safeApiError } from '@/lib/api/http';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { parseActiveFocus } from '@/lib/analytics/insights';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import {
  DesktopTelemetryError,
  DesktopTelemetrySchema,
  filterTelemetryBlocksForPauseState,
  hasForbiddenPrivacyKey,
  normalizeTelemetryBlocks,
} from '@/lib/desktop/schemas';
import {
  persistDesktopTimeZoneIfEmpty,
  readDesktopFallbackTimeZone,
  resolveDesktopTimeZone,
} from '@/lib/desktop/status';
import { formatDateInTimeZone } from '@/lib/format';
import type { Json } from '@/types/database';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const MAX_BODY_BYTES = 262144;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const contentLength = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    metric('desktop.telemetry', 1, { outcome: 'too_large' });
    return json({ error: 'Payload too large' }, 413);
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    metric('desktop.telemetry', 1, { outcome: 'too_large' });
    return json({ error: 'Payload too large' }, 413);
  }

  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const forbidden = hasForbiddenPrivacyKey(body);
  if (forbidden) {
    metric('desktop.telemetry', 1, { outcome: 'privacy' });
    return json({ error: `Privacy-forbidden key: ${forbidden}` }, 400);
  }

  const parsed = DesktopTelemetrySchema.safeParse(body);
  if (!parsed.success) {
    metric('desktop.telemetry', 1, { outcome: 'invalid' });
    return json({ error: 'Invalid telemetry payload' }, 400);
  }

  const { data: profile, error: profileError } = await auth.supabase
    .from('profiles')
    .select('timezone, active_focus')
    .eq('id', auth.user.id)
    .maybeSingle();
  if (profileError) {
    metric('desktop.telemetry', 1, { outcome: 'error' });
    return json({ error: 'Failed to load profile timezone' }, 500);
  }

  const activeFocus = parseActiveFocus(profile?.active_focus ?? null);
  const pauseDecision = filterTelemetryBlocksForPauseState({
    blocks: parsed.data.blocks,
    trackingPaused: auth.mode === 'desktop' && auth.trackingPaused,
    requestIsLockIn: parsed.data.isLockIn,
    activeLockInSession: activeFocus,
  });

  if (pauseDecision.rejectPaused) {
    metric('desktop.telemetry', 1, { outcome: 'paused' });
    return json({ error: 'Tracking is paused for this device.' }, 423);
  }

  const fallbackTimeZone = readDesktopFallbackTimeZone(request);
  await persistDesktopTimeZoneIfEmpty(
    auth.supabase,
    auth.user.id,
    profile?.timezone,
    fallbackTimeZone,
  );
  const timezone = resolveDesktopTimeZone(profile?.timezone, fallbackTimeZone);
  const todayDate = formatDateInTimeZone(new Date(), timezone);

  let blocks;
  try {
    blocks = normalizeTelemetryBlocks(pauseDecision.allowed, timezone, new Date(), {
      requestIsLockIn: parsed.data.isLockIn,
    });
  } catch (err) {
    const message = err instanceof DesktopTelemetryError ? err.message : 'Invalid telemetry blocks';
    metric('desktop.telemetry', 1, { outcome: 'invalid' });
    return json({ error: message }, 400);
  }

  let deviceId = auth.deviceId;
  if (parsed.data.deviceId) {
    if (deviceId && parsed.data.deviceId !== deviceId) {
      return json({ error: 'Device id mismatch' }, 400);
    }
    const { data: device } = await auth.supabase
      .from('desktop_devices')
      .select('id, revoked_at')
      .eq('id', parsed.data.deviceId)
      .eq('user_id', auth.user.id)
      .maybeSingle();
    if (!device || device.revoked_at !== null) {
      return json({ error: 'Device revoked or unknown.' }, 401);
    }
    deviceId = device.id;
  }

  const { data: upserted, error } = await auth.supabase.rpc('upsert_desktop_activity_blocks', {
    p_blocks: blocks as unknown as Json,
    p_device_id: deviceId ?? undefined,
  });

  if (error) {
    metric('desktop.telemetry', 1, { outcome: 'error' });
    const status = error.code === '22023' ? 400 : 500;
    return safeApiError(
      error,
      status === 400 ? 'Invalid telemetry payload.' : 'Could not store telemetry blocks.',
      { status, context: 'desktop/telemetry' },
    );
  }

  const outcome = auth.mode === 'desktop' && auth.trackingPaused ? 'lock_in_while_paused' : 'success';
  const hasPrecision = blocks.some(
    (b) => b.engagement_mode != null || b.focus_quality != null || b.project_label != null || b.micro_glances > 0,
  );
  metric('desktop.telemetry', 1, { outcome });
  metric('desktop.telemetry.precision', 1, { mode: hasPrecision ? 'v31' : 'legacy' });
  metric('desktop.telemetry.duration_ms', performance.now() - startedAt);
  return json({
    ok: true,
    upserted: upserted ?? blocks.length,
    todayDate,
    ...(pauseDecision.skippedPassive > 0 ? { skippedPassive: pauseDecision.skippedPassive } : {}),
  });
}
