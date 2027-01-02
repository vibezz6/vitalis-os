import { metric } from '@vercel/functions';
import { noStoreJson, safeApiError } from '@/lib/api/http';
import { buildDesktopHealthPayload, resolveRequestOrigin } from '@/lib/desktop/health';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return noStoreJson({ error: auth.error }, auth.status);
  }

  try {
    const payload = await buildDesktopHealthPayload({
      supabase: auth.supabase,
      user: auth.user,
      authMode: auth.mode,
      activeDeviceId: auth.deviceId,
      requestOrigin: resolveRequestOrigin(request),
    });
    metric('desktop.health.check', 1, {
      outcome: 'success',
      math_status: payload.malexMath.status,
      whoop_key_mode: payload.whoop.encryptionKeyMode,
    });
    return noStoreJson(payload);
  } catch (err) {
    metric('desktop.health.check', 1, { outcome: 'error' });
    return safeApiError(err, 'Could not collect desktop health diagnostics.', {
      status: 500,
      context: 'desktop/health',
    });
  } finally {
    metric('desktop.health.duration_ms', performance.now() - startedAt);
  }
}
