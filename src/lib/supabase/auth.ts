import { cache } from 'react';
import { createClient } from './server';

export function isAllowedOwnerEmail(email: string | undefined | null): boolean {
  const allowed = process.env.ALLOWED_OWNER_EMAIL?.trim().toLowerCase();
  if (!allowed) return process.env.NODE_ENV !== 'production';
  if (!email) return false;
  return email.trim().toLowerCase() === allowed;
}

export const getAuthenticatedOwner = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { supabase, user: null, forbidden: false };
  }

  if (!isAllowedOwnerEmail(user.email)) {
    await supabase.auth.signOut();
    return { supabase, user: null, forbidden: true };
  }

  return { supabase, user, forbidden: false };
});
