import { metric } from '@vercel/functions';
import { noStoreJson as json, safeApiError } from '@/lib/api/http';
import { readDesktopFallbackTimeZone } from '@/lib/desktop/status';
import { loadOSPayloadForUser } from '@/lib/os/load-os';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { computeActivityIntelligence, computeAutopilotBriefing } from '@/lib/v3/autopilot';

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }
  const source = auth.mode === 'desktop' ? 'desktop' : 'web';

  try {
    const url = new URL(request.url);
    const tzParam = url.searchParams.get('tz') ?? readDesktopFallbackTimeZone(request);
    const payload = await loadOSPayloadForUser(auth.supabase, auth.user, tzParam);
    const briefing = computeAutopilotBriefing(payload);
    const activity = computeActivityIntelligence(payload);

    metric('v3.autopilot.fetch', 1, { outcome: 'success', source });
    return json({
      ok: true,
      todayDate: payload.todayDate,
      timezone: payload.timezone,
      briefing,
      activity,
    });
  } catch (err) {
    metric('v3.autopilot.fetch', 1, { outcome: 'error', source });
    return safeApiError(err, 'Could not compute autopilot briefing.', {
      status: 500,
      context: 'v3/autopilot:GET',
    });
  } finally {
    metric('v3.autopilot.duration_ms', performance.now() - startedAt);
  }
}
