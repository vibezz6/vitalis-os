import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { loadOSPayloadForUser } from '@/lib/os/load-os';
import { OSHydrator } from '@/components/OSHydrator';
import { isValidTimeZone } from '@/lib/format';
import type { OSPayload } from '@/types/os';

export async function OSServerBootstrap() {
  await connection();
  const { supabase, user } = await getAuthenticatedOwner();
  let initialData: OSPayload | null = null;

  if (user) {
    try {
      const cookieStore = await cookies();
      const rawTz = cookieStore.get('malexos_tz')?.value;
      const decodedTz = rawTz ? decodeURIComponent(rawTz) : undefined;
      const clientTz = isValidTimeZone(decodedTz) ? decodedTz : undefined;
      initialData = await loadOSPayloadForUser(supabase, user, clientTz);
    } catch (err) {
      console.error('SSR OS preload failed (client will fall back to /api/os):', err);
    }
  }

  return <OSHydrator initialData={initialData} />;
}
