import { metric } from '@vercel/functions';
import { noStoreJson, safeApiError } from '@/lib/api/http';
import { fetchMalexMathBridgeSummary } from '@/lib/integrations/malex-math';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { toNum } from '@/lib/math';

export async function GET(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, auth.status);

  try {
    const { data: latestWhoop } = await auth.supabase
      .from('whoop_daily_metrics')
      .select('recovery_score')
      .eq('user_id', auth.user.id)
      .not('recovery_score', 'is', null)
      .order('day_date', { ascending: false })
      .limit(1)
      .maybeSingle();

    const recoveryScore = toNum(latestWhoop?.recovery_score);
    const summary = await fetchMalexMathBridgeSummary({
      ownerEmail: auth.user.email,
      recoveryScore,
    });

    metric('malex_math.bridge.fetch', 1, {
      outcome: summary.connected ? 'connected' : summary.configured ? 'unmatched' : 'unconfigured',
    });
    return noStoreJson({ ok: true, ...summary });
  } catch (err) {
    metric('malex_math.bridge.fetch', 1, { outcome: 'error' });
    return safeApiError(err, 'Malex Math bridge unavailable.', {
      status: 500,
      context: 'integrations/malex-math',
      extra: { ok: false },
    });
  } finally {
    metric('malex_math.bridge.duration_ms', performance.now() - startedAt);
  }
}
