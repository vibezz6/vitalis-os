import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { normalizeDailyEntry, normalizeQuickNotes } from '@/lib/analytics/insights';
import { formatTime24, isValidTimeZone } from '@/lib/format';
import type { Json } from '@/types/database';
import type { QuickNoteItem } from '@/types/os';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const QuickNoteSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().trim().min(1).max(600),
  created_at: z.string().min(1),
});

const AppendBulletSchema = z.object({
  action: z.literal('append_bullet'),
  day_date: DateString,
  text: z.string().trim().min(1).max(600),
  bullet_id: z.string().uuid().optional(),
});

const UpsertDayEntrySchema = z.object({
  action: z.literal('upsert_day').optional(),
  day_date: DateString,
  quick_notes: z.array(QuickNoteSchema).max(100).optional(),
  journal_markdown: z.string().max(40000).optional(),
  day_rating: z.number().int().min(1).max(5).nullable().optional(),
  mood: z.string().trim().max(32).nullable().optional(),
  energy_level: z.number().int().min(1).max(5).nullable().optional(),
  focus_level: z.number().int().min(1).max(5).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
  pinned: z.boolean().optional(),
});

const PatchJournalSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('promote_bullet'),
    day_date: DateString,
    bullet_id: z.string().min(1),
    remove_after: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal('restore_bullet'),
    day_date: DateString,
    bullet: QuickNoteSchema,
    journal_markdown: z.string().max(40000),
  }),
  z.object({
    action: z.literal('update_bullet'),
    day_date: DateString,
    bullet_id: z.string().min(1),
    text: z.string().trim().min(1).max(600),
  }),
  z.object({
    action: z.literal('delete_bullet'),
    day_date: DateString,
    bullet_id: z.string().min(1),
  }),
  z.object({
    action: z.literal('update_day'),
    day_date: DateString,
    quick_notes: z.array(QuickNoteSchema).max(100).optional(),
    journal_markdown: z.string().max(40000).optional(),
    day_rating: z.number().int().min(1).max(5).nullable().optional(),
    mood: z.string().trim().max(32).nullable().optional(),
    energy_level: z.number().int().min(1).max(5).nullable().optional(),
    focus_level: z.number().int().min(1).max(5).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
    pinned: z.boolean().optional(),
  }),
]);

function stripBulletPrefix(raw: string): string {
  return raw.replace(/^\s*[-•*]\s+/, '').trim();
}

export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dayDate = new URL(request.url).searchParams.get('day_date');
  if (dayDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
      return NextResponse.json({ error: 'Invalid day_date' }, { status: 400 });
    }
    const { data, error } = await supabase
      .from('daily_entries')
      .select('*')
      .eq('user_id', user.id)
      .eq('day_date', dayDate)
      .maybeSingle();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ entry: data ? normalizeDailyEntry(data) : null });
  }

  const { data, error } = await supabase
    .from('daily_entries')
    .select('*')
    .eq('user_id', user.id)
    .order('day_date', { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ entries: (data ?? []).map(normalizeDailyEntry) });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const nowIso = new Date().toISOString();

  const bulletParsed = AppendBulletSchema.safeParse(body);
  if (bulletParsed.success) {
    const cleanText = stripBulletPrefix(bulletParsed.data.text);
    if (!cleanText) {
      return NextResponse.json({ error: 'Enter a note before saving.' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('daily_entries')
      .select('*')
      .eq('user_id', user.id)
      .eq('day_date', bulletParsed.data.day_date)
      .maybeSingle();

    const prevBullets = normalizeQuickNotes(existing?.quick_notes);
    const desiredId = bulletParsed.data.bullet_id || crypto.randomUUID();
    const alreadyExists = prevBullets.find((b) => b.id === desiredId);
    if (alreadyExists && existing) {
      return NextResponse.json(
        { entry: normalizeDailyEntry(existing), bullet: alreadyExists },
        { status: 200 },
      );
    }

    const newItem: QuickNoteItem = {
      id: desiredId,
      text: cleanText,
      created_at: nowIso,
    };
    const nextBullets = [...prevBullets, newItem];
    const nextRevision = (existing?.revision ?? 0) + 1;

    const { data, error } = await supabase
      .from('daily_entries')
      .upsert(
        {
          user_id: user.id,
          day_date: bulletParsed.data.day_date,
          quick_notes: nextBullets as unknown as NonNullable<Json>,
          revision: nextRevision,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,day_date' },
      )
      .select('*')
      .single();

    if (error) {
      metric('journal.bullet_added', 1, { outcome: 'error' });
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    metric('journal.bullet_added', 1, { outcome: 'success' });
    return NextResponse.json(
      { entry: normalizeDailyEntry(data), bullet: newItem },
      { status: 201 },
    );
  }

  const dayParsed = UpsertDayEntrySchema.safeParse(body);
  if (!dayParsed.success) {
    return NextResponse.json({ error: 'Invalid journal payload' }, { status: 400 });
  }

  const { action: _action, quick_notes, ...fields } = dayParsed.data;
  void _action;

  const { data: existing } = await supabase
    .from('daily_entries')
    .select('revision')
    .eq('user_id', user.id)
    .eq('day_date', fields.day_date)
    .maybeSingle();

  const upsertPayload: Record<string, unknown> = {
    user_id: user.id,
    ...fields,
    revision: (existing?.revision ?? 0) + 1,
    updated_at: nowIso,
  };
  if (quick_notes !== undefined) {
    upsertPayload.quick_notes = quick_notes as unknown as NonNullable<Json>;
  }

  const { data, error } = await supabase
    .from('daily_entries')
    .upsert(upsertPayload as never, { onConflict: 'user_id,day_date' })
    .select('*')
    .single();

  if (error) {
    metric('journal.saved', 1, { outcome: 'error' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  metric('journal.saved', 1, { outcome: 'success' });
  return NextResponse.json({ entry: normalizeDailyEntry(data) });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchJournalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid journal patch payload' }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const payload = parsed.data;

  if (payload.action === 'update_day') {
    const { action: _a, quick_notes, ...rest } = payload;
    void _a;
    const { data: existing } = await supabase
      .from('daily_entries')
      .select('revision')
      .eq('user_id', user.id)
      .eq('day_date', rest.day_date)
      .maybeSingle();

    const upsertRow: Record<string, unknown> = {
      user_id: user.id,
      ...rest,
      revision: (existing?.revision ?? 0) + 1,
      updated_at: nowIso,
    };
    if (quick_notes !== undefined) {
      upsertRow.quick_notes = quick_notes as unknown as NonNullable<Json>;
    }

    const { data, error } = await supabase
      .from('daily_entries')
      .upsert(upsertRow as never, { onConflict: 'user_id,day_date' })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ entry: normalizeDailyEntry(data) });
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('daily_entries')
    .select('*')
    .eq('user_id', user.id)
    .eq('day_date', payload.day_date)
    .maybeSingle();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Daily entry not found' }, { status: 404 });
  }

  const bullets = normalizeQuickNotes(existing.quick_notes);
  const nextRevision = (existing.revision ?? 1) + 1;

  if (payload.action === 'restore_bullet') {
    const existsAlready = bullets.some((b) => b.id === payload.bullet.id);
    const nextBullets = existsAlready ? bullets : [...bullets, payload.bullet];
    const { data, error } = await supabase
      .from('daily_entries')
      .update({
        quick_notes: nextBullets as unknown as NonNullable<Json>,
        journal_markdown: payload.journal_markdown,
        revision: nextRevision,
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ entry: normalizeDailyEntry(data) });
  }

  if (payload.action === 'delete_bullet') {
    const nextBullets = bullets.filter((b) => b.id !== payload.bullet_id);
    const { data, error } = await supabase
      .from('daily_entries')
      .update({
        quick_notes: nextBullets as unknown as NonNullable<Json>,
        revision: nextRevision,
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ entry: normalizeDailyEntry(data) });
  }

  if (payload.action === 'update_bullet') {
    const cleanText = stripBulletPrefix(payload.text);
    const nextBullets = bullets.map((b) =>
      b.id === payload.bullet_id ? { ...b, text: cleanText } : b,
    );
    const { data, error } = await supabase
      .from('daily_entries')
      .update({
        quick_notes: nextBullets as unknown as NonNullable<Json>,
        revision: nextRevision,
        updated_at: nowIso,
      })
      .eq('id', existing.id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ entry: normalizeDailyEntry(data) });
  }

  // promote_bullet -> expand quick bullet into a timestamped prose heading + fresh line
  const target = bullets.find((b) => b.id === payload.bullet_id);
  if (!target) {
    return NextResponse.json({ error: 'Quick note not found' }, { status: 404 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', user.id)
    .maybeSingle();
  const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  const stamp = formatTime24(target.created_at, tz);
  const block = `### ${stamp}\n${target.text}\n`;

  const previousMarkdown = existing.journal_markdown;
  const existingMd = previousMarkdown.trimEnd();
  const nextMd = existingMd ? `${existingMd}\n\n${block}` : block;
  const nextBullets = payload.remove_after
    ? bullets.filter((b) => b.id !== payload.bullet_id)
    : bullets;

  const { data, error } = await supabase
    .from('daily_entries')
    .update({
      journal_markdown: nextMd,
      quick_notes: nextBullets as unknown as NonNullable<Json>,
      revision: nextRevision,
      updated_at: nowIso,
    })
    .eq('id', existing.id)
    .eq('user_id', user.id)
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    entry: normalizeDailyEntry(data),
    promotedBullet: target,
    previousMarkdown,
  });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const dayDate = url.searchParams.get('day_date');
  const bulletId = url.searchParams.get('bullet_id');

  if (!dayDate || !/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
    return NextResponse.json({ error: 'Missing or invalid day_date' }, { status: 400 });
  }

  if (bulletId) {
    const { data: existing } = await supabase
      .from('daily_entries')
      .select('*')
      .eq('user_id', user.id)
      .eq('day_date', dayDate)
      .maybeSingle();

    if (!existing) return NextResponse.json({ deleted: false });

    const nextBullets = normalizeQuickNotes(existing.quick_notes).filter((b) => b.id !== bulletId);
    const { data, error } = await supabase
      .from('daily_entries')
      .update({
        quick_notes: nextBullets as unknown as NonNullable<Json>,
        revision: (existing.revision ?? 1) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ deleted: true, entry: normalizeDailyEntry(data) });
  }

  const { error } = await supabase
    .from('daily_entries')
    .delete()
    .eq('user_id', user.id)
    .eq('day_date', dayDate);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: true, day_date: dayDate });
}
