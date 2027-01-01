import { noStoreJson, safeApiError } from '@/lib/api/http';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const TemplateExerciseSchema = z.object({
  slug: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  equipment: z.enum(['pullup-station', 'dip-station', 'dumbbells', 'weighted-squat', 'bodyweight']),
  muscle_group: z.enum(['chest', 'back', 'shoulders', 'arms', 'core', 'legs']),
  load_type: z.enum(['bodyweight', 'added', 'per_hand', 'total']).optional(),
  unit: z.enum(['reps', 'sec']).optional(),
  target_sets: z.number().int().min(1).max(20).default(3),
  target_reps: z.number().int().min(1).max(500).default(10),
  target_weight_lb: z.number().min(0).max(2000).default(0),
  rest_seconds: z.number().int().min(15).max(600).default(90),
});

const CreateTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(400).optional().nullable(),
  focus: z.string().trim().max(120).optional().nullable(),
  exercises: z.array(TemplateExerciseSchema).min(1).max(30),
});

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('workout_templates')
    .select('*')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false });

  if (error) return safeApiError(error, 'Could not load workout templates.', { context: 'templates:GET' });
  return noStoreJson({ templates: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = CreateTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid workout template payload' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('workout_templates')
    .insert({
      user_id: user.id,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      focus: parsed.data.focus ?? null,
      exercises: parsed.data.exercises,
    })
    .select('*')
    .single();

  if (error) {
    metric('templates.created', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not create workout template.', { context: 'templates:POST' });
  }

  metric('templates.created', 1, { outcome: 'success' });
  return noStoreJson({ template: data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return noStoreJson({ error: 'Missing id' }, { status: 400 });

  const { error } = await supabase
    .from('workout_templates')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return safeApiError(error, 'Could not delete workout template.', { context: 'templates:DELETE' });
  return noStoreJson({ deleted: true, id });
}
