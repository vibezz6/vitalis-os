import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const ProfilePatchSchema = z.object({
  display_name: z.string().trim().min(1).max(60).optional(),
  daily_water_goal_ml: z.number().int().min(1000).max(10000).optional(),
  weight_lb: z.number().min(50).max(600).nullable().optional(),
  height_in: z.number().min(36).max(96).nullable().optional(),
  max_hr: z.number().int().min(120).max(230).optional(),
  demo_mode: z.boolean().optional(),
  rest_target_pct: z.number().int().min(50).max(85).optional(),
  voice_coach_enabled: z.boolean().optional(),
  audio_chime_enabled: z.boolean().optional(),
  manifesto: z.string().trim().max(280).optional(),
});

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = ProfilePatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid profile settings' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('profiles')
    .upsert(
      { id: user.id, ...parsed.data, updated_at: new Date().toISOString() },
      { onConflict: 'id' },
    )
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ profile: data });
}
