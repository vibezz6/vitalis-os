import { connection } from 'next/server';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { loadOSPayloadForUser } from '@/lib/os/load-os';
import { OSHydrator } from '@/components/OSHydrator';
import type { OSPayload } from '@/types/os';

export async function OSServerBootstrap() {
  await connection();
  const { supabase, user } = await getAuthenticatedOwner();
  let initialData: OSPayload | null = null;

  if (user) {
    try {
      initialData = await loadOSPayloadForUser(supabase, user);
    } catch (err) {
      console.error('SSR OS preload failed (client will fall back to /api/os):', err);
    }
  }

  return <OSHydrator initialData={initialData} />;
}
