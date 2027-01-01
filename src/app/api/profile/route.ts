import { PROFILE_COLUMNS } from '@/lib/api/columns';
import { noStoreJson, safeApiError } from '@/lib/api/http';
import { metric } from '@vercel/functions';
import { z } from 'zod';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';

const DayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const ProfilePatchSchema = z.object({
  display_name: z.string().trim().min(1).max(60).optional(),
  water_bottle_ml: z.number().int().min(100).max(2000).optional(),
  daily_water_goal_bottles: z.number().int().min(1).max(20).optional(),
  daily_water_goal_ml: z.number().int().min(100).max(40000).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  weight_lb: z.number().min(50).max(600).nullable().optional(),
  height_in: z.number().min(36).max(96).nullable().optional(),
  max_hr: z.number().int().min(120).max(230).optional(),
  manifesto: z.string().trim().max(280).optional(),
  travel_from: DayString.nullable().optional(),
  travel_until: DayString.nullable().optional(),
  simple_mode: z.boolean().optional(),
  sleep_default_wake_hhmm: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  sleep_keep_open_apps: z.array(z.string().trim().min(1).max(120)).max(32).optional(),
});

export async function PATCH(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) return noStoreJson({ error: auth.error }, { status: auth.status });
  const { supabase, user, mode } = auth;

  try {
    const body = await request.json().catch(() => null);
    const parsed = ProfilePatchSchema.safeParse(body);
    if (!parsed.success) {
      metric('profile.update', 1, { outcome: 'invalid', mode });
      return noStoreJson({ error: 'Invalid profile settings' }, { status: 400 });
    }

    if (parsed.data.timezone && !isValidTimeZone(parsed.data.timezone)) {
      metric('profile.update', 1, { outcome: 'invalid_tz', mode });
      return noStoreJson({ error: 'Invalid IANA timezone name' }, { status: 400 });
    }

    const patch: Record<string, unknown> = {
      ...parsed.data,
      updated_at: new Date().toISOString(),
    };

    const needsExistingProfile =
      parsed.data.water_bottle_ml !== undefined ||
      parsed.data.daily_water_goal_bottles !== undefined ||
      parsed.data.travel_until !== undefined ||
      parsed.data.travel_from !== undefined;

    const { data: existing } = needsExistingProfile
      ? await supabase
          .from('profiles')
          .select('water_bottle_ml, daily_water_goal_bottles, timezone, travel_from, travel_until')
          .eq('id', user.id)
          .maybeSingle()
      : { data: null };

    // Always keep daily_water_goal_ml derived cleanly from water_bottle_ml * daily_water_goal_bottles
    if (
      parsed.data.water_bottle_ml !== undefined ||
      parsed.data.daily_water_goal_bottles !== undefined
    ) {
      const bottleMl = parsed.data.water_bottle_ml ?? existing?.water_bottle_ml ?? 500;
      const goalBottles = parsed.data.daily_water_goal_bottles ?? existing?.daily_water_goal_bottles ?? 7;
      patch.water_bottle_ml = bottleMl;
      patch.daily_water_goal_bottles = goalBottles;
      patch.daily_water_goal_ml = bottleMl * goalBottles;
    }

    if (parsed.data.travel_until === null) {
      patch.travel_until = null;
      patch.travel_from = null;
    } else if (parsed.data.travel_until) {
      const travelFromProvided = parsed.data.travel_from !== undefined;
      if (!travelFromProvided) {
        const tz = isValidTimeZone(parsed.data.timezone)
          ? parsed.data.timezone
          : isValidTimeZone(existing?.timezone)
            ? existing.timezone
            : 'America/New_York';
        const localToday = formatDateInTimeZone(new Date(), tz);
        const hasActiveExistingRange =
          Boolean(existing?.travel_from) &&
          Boolean(existing?.travel_until) &&
          (existing?.travel_until ?? '') >= localToday &&
          (existing?.travel_from ?? '') <= parsed.data.travel_until;
        if (!hasActiveExistingRange) {
          patch.travel_from = localToday;
        }
      }
    }

    const { data, error } = await supabase
      .from('profiles')
      .upsert({ id: user.id, ...patch } as never, { onConflict: 'id' })
      .select(PROFILE_COLUMNS)
      .single();

    if (error) {
      metric('profile.update', 1, { outcome: 'error', mode });
      return safeApiError(error, 'Could not update profile.', { context: 'profile:PATCH' });
    }
    metric('profile.update', 1, { outcome: 'success', mode });
    return noStoreJson({ profile: data });
  } finally {
    metric('profile.update.duration_ms', performance.now() - startedAt, { mode });
  }
}
