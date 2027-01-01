import { noStoreJson, safeApiError } from '@/lib/api/http';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const CreateExerciseSchema = z.object({
  name: z.string().trim().min(2).max(100),
  equipment: z.enum(['pullup-station', 'dip-station', 'dumbbells', 'weighted-squat', 'bodyweight']),
  primary_muscle: z.enum(['chest', 'back', 'shoulders', 'arms', 'core', 'legs']),
  default_sets: z.number().int().min(1).max(20).default(3),
  default_reps: z.string().trim().min(1).max(24).default('8-12'),
  weighted: z.boolean().default(true),
  cue: z.string().trim().max(240).default(''),
});

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('custom_exercises')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });

  if (error) return safeApiError(error, 'Could not load exercises.', { context: 'exercises:GET' });
  return noStoreJson({ exercises: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateExerciseSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid exercise fields' }, { status: 400 });
  }

  const baseSlug = parsed.data.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48);
  const slug = `custom-${baseSlug || 'move'}-${Date.now().toString(36).slice(-4)}`;

  const { data, error } = await supabase
    .from('custom_exercises')
    .insert({
      user_id: user.id,
      slug,
      ...parsed.data,
    })
    .select('*')
    .single();

  if (error) {
    metric('exercises.created', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not create exercise.', { context: 'exercises:POST' });
  }

  metric('exercises.created', 1, { outcome: 'success' });
  return noStoreJson({ exercise: data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return noStoreJson({ error: 'Missing id' }, { status: 400 });

  const { error } = await supabase
    .from('custom_exercises')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return safeApiError(error, 'Could not delete exercise.', { context: 'exercises:DELETE' });
  return noStoreJson({ deleted: true, id });
}
