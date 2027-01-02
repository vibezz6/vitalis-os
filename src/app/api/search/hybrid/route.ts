import { noStoreJson as json, safeApiError } from '@/lib/api/http';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';

/**
 * Tier-2 Server Hybrid Archive Search (`tsvector` + `pg_trgm` RRF via SECURITY INVOKER RPC).
 * Invoked from ⌘K when the user presses Enter for deep archive recall beyond client MiniSearch.
 */
export async function GET(request: Request) {
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  try {
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 160);
    const rawLimit = Number(url.searchParams.get('limit') ?? '20');
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.round(rawLimit))) : 20;

    if (!q) {
      return json({ ok: true, results: [] });
    }

    const { data, error } = await (auth.supabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
    }).rpc('hybrid_search_archive', { p_query: q, p_limit: limit });

    if (error) {
      return safeApiError(error, 'Archive search unavailable.', {
        status: 500,
        context: 'search/hybrid:GET',
      });
    }

    return json({ ok: true, results: Array.isArray(data) ? data : [] });
  } catch (err) {
    return safeApiError(err, 'Archive search failed.', {
      status: 500,
      context: 'search/hybrid:GET',
    });
  }
}
