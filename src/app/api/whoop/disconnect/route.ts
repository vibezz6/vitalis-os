import { noStoreJson, safeApiError } from '@/lib/api/http';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { disconnectWhoopForUser } from '@/lib/whoop/client';

export async function POST() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) {
    return noStoreJson({ error: 'Unauthorized' }, 401);
  }

  try {
    await disconnectWhoopForUser(supabase, user.id);
    metric('whoop.disconnected', 1, { outcome: 'success' });
    return noStoreJson({ ok: true, disconnected: true });
  } catch (err) {
    metric('whoop.disconnected', 1, { outcome: 'error' });
    return safeApiError(err, 'Could not disconnect WHOOP.', {
      status: 500,
      context: 'whoop/disconnect',
      extra: { ok: false },
    });
  }
}
