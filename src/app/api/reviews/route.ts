import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import type { Json } from '@/types/database';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const UpsertReviewSchema = z.object({
  week_start_date: DateString,
  metrics: z.record(z.string(), z.unknown()),
  biggest_win: z.string().max(2000).nullable().optional(),
  friction: z.string().max(2000).nullable().optional(),
  next_focus: z.string().max(500).nullable().optional(),
});

function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  return 500;
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabase
    .from('weekly_reviews')
    .select('*')
    .eq('user_id', user.id)
    .order('week_start_date', { ascending: false })
    .limit(104);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ reviews: data ?? [] });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = UpsertReviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid weekly review fields' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('upsert_weekly_review', {
    p_week_start_date: parsed.data.week_start_date,
    p_metrics: parsed.data.metrics as Json,
    p_biggest_win: parsed.data.biggest_win ?? '',
    p_friction: parsed.data.friction ?? '',
    p_next_focus: parsed.data.next_focus ?? '',
  });

  if (error || !data) {
    metric('reviews.saved', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error?.message || 'Could not save weekly review' },
      { status: statusForDbError(error?.code) },
    );
  }

  metric('reviews.saved', 1, { outcome: 'success' });
  return NextResponse.json({ review: data }, { status: 200 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const weekStartDate = new URL(request.url).searchParams.get('week_start_date');
  if (!weekStartDate || !DateString.safeParse(weekStartDate).success) {
    return NextResponse.json({ error: 'Missing or invalid week_start_date' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('weekly_reviews')
    .delete()
    .eq('user_id', user.id)
    .eq('week_start_date', weekStartDate)
    .select('week_start_date')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Weekly review not found' }, { status: 404 });
  return NextResponse.json({ deleted: true, week_start_date: weekStartDate });
}
