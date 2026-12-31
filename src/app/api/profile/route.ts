import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { isValidTimeZone } from '@/lib/format';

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
  travel_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = ProfilePatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid profile settings' }, { status: 400 });
  }

  if (parsed.data.timezone && !isValidTimeZone(parsed.data.timezone)) {
    return NextResponse.json({ error: 'Invalid IANA timezone name' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {
    ...parsed.data,
    updated_at: new Date().toISOString(),
  };

  // Always keep daily_water_goal_ml derived cleanly from water_bottle_ml * daily_water_goal_bottles
  if (
    parsed.data.water_bottle_ml !== undefined ||
    parsed.data.daily_water_goal_bottles !== undefined
  ) {
    const { data: existing } = await supabase
      .from('profiles')
      .select('water_bottle_ml, daily_water_goal_bottles')
      .eq('id', user.id)
      .maybeSingle();

    const bottleMl = parsed.data.water_bottle_ml ?? existing?.water_bottle_ml ?? 500;
    const goalBottles = parsed.data.daily_water_goal_bottles ?? existing?.daily_water_goal_bottles ?? 7;
    patch.water_bottle_ml = bottleMl;
    patch.daily_water_goal_bottles = goalBottles;
    patch.daily_water_goal_ml = bottleMl * goalBottles;
  }

  const { data, error } = await supabase
    .from('profiles')
    .upsert({ id: user.id, ...patch } as never, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ profile: data });
}
