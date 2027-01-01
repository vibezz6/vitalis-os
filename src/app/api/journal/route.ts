import { DAILY_ENTRY_COLUMNS } from '@/lib/api/columns';
import crypto from 'node:crypto';
import { noStoreJson, safeApiError } from '@/lib/api/http';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';
import { normalizeDailyEntry, normalizeQuickNotes } from '@/lib/analytics/insights';
import { formatTime24, isValidTimeZone } from '@/lib/format';
import type { Json } from '@/types/database';
import type { DailyEntryRow, QuickNoteItem } from '@/types/os';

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
  expected_revision: z.number().int().min(0).optional(),
});

const TimestampString = z.iso.datetime({ offset: true });

const SaveRitualSchema = z.object({
  action: z.literal('save_ritual'),
  day_date: DateString,
  ritual_morning_done_at: TimestampString.nullable().optional(),
  ritual_evening_done_at: TimestampString.nullable().optional(),
  evening_wins: z.string().max(1000).nullable().optional(),
  evening_open_loops: z.string().max(1000).nullable().optional(),
  tomorrow_mit_drafts: z.array(z.string().max(160)).max(3).optional(),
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
    journal_markdown: z.string().max(40000).optional(),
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
    expected_revision: z.number().int().min(0).optional(),
  }),
]);

function stripBulletPrefix(raw: string): string {
  return raw.replace(/^\s*[-•*]\s+/, '').trim();
}

function providedJournalFields(fields: object): Record<string, unknown> {
  const provided: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'action' || key === 'day_date' || key === 'expected_revision') continue;
    if (value !== undefined) provided[key] = value;
  }
  return provided;
}

async function journalConflictResponse(
  supabase: Awaited<ReturnType<typeof getAuthenticatedOwner>>['supabase'],
  userId: string,
  dayDate: string,
) {
  const { data: current } = await supabase
    .from('daily_entries')
    .select(DAILY_ENTRY_COLUMNS)
    .eq('user_id', userId)
    .eq('day_date', dayDate)
    .is('deleted_at', null)
    .maybeSingle();

  metric('journal.conflict', 1);
  return noStoreJson(
    {
      error: 'This journal day was updated in another tab or device.',
      conflict: true,
      entry: current ? normalizeDailyEntry(current) : null,
    },
    { status: 409 },
  );
}

export async function GET(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const dayDate = params.get('date') ?? params.get('day_date');
  if (dayDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
      return noStoreJson({ error: 'Invalid day_date' }, { status: 400 });
    }
    const { data, error } = await supabase
      .from('daily_entries')
      .select(DAILY_ENTRY_COLUMNS)
      .eq('user_id', user.id)
      .eq('day_date', dayDate)
      .is('deleted_at', null)
      .maybeSingle();

    if (error) return safeApiError(error, 'Could not load journal entry.', { context: 'journal:GET:day' });
    return noStoreJson({ entry: data ? normalizeDailyEntry(data) : null });
  }

  const { data, error } = await supabase
    .from('daily_entries')
    .select(DAILY_ENTRY_COLUMNS)
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .order('day_date', { ascending: false })
    .limit(200);

  if (error) return safeApiError(error, 'Could not load journal entries.', { context: 'journal:GET' });
  return noStoreJson({ entries: (data ?? []).map(normalizeDailyEntry) });
}

export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const nowIso = new Date().toISOString();

  const bulletParsed = AppendBulletSchema.safeParse(body);
  if (bulletParsed.success) {
    const cleanText = stripBulletPrefix(bulletParsed.data.text);
    if (!cleanText) {
      return noStoreJson({ error: 'Enter a note before saving.' }, { status: 400 });
    }

    const desiredId = bulletParsed.data.bullet_id || crypto.randomUUID();
    const { data, error } = await supabase.rpc('append_quick_note', {
      p_day_date: bulletParsed.data.day_date,
      p_bullet_id: desiredId,
      p_text: cleanText,
      p_created_at: nowIso,
    });

    if (error || !data) {
      metric('journal.bullet_added', 1, { outcome: 'error' });
      return safeApiError(error, 'Could not save quick note.', { context: 'journal:POST:bullet' });
    }

    const entry = normalizeDailyEntry(data);
    const savedBullet = entry.quick_notes.find((b) => b.id === desiredId) ?? {
      id: desiredId,
      text: cleanText,
      created_at: nowIso,
    };

    metric('journal.bullet_added', 1, { outcome: 'success' });
    return noStoreJson({ entry, bullet: savedBullet }, { status: 201 });
  }

  if (body && typeof body === 'object' && 'action' in body && body.action === 'save_ritual') {
    const ritualParsed = SaveRitualSchema.safeParse(body);
    if (!ritualParsed.success) {
      metric('journal.ritual.saved', 1, { outcome: 'error' });
      return noStoreJson({ error: 'Invalid ritual payload' }, { status: 400 });
    }

    const ritual = ritualParsed.data;
    const rpcArgs: {
      p_day_date: string;
      p_ritual_morning_done_at?: string;
      p_ritual_evening_done_at?: string;
      p_evening_wins?: string;
      p_evening_open_loops?: string;
      p_tomorrow_mit_drafts?: Json;
    } = { p_day_date: ritual.day_date };

    if (ritual.ritual_morning_done_at) {
      rpcArgs.p_ritual_morning_done_at = ritual.ritual_morning_done_at;
    }
    if (ritual.ritual_evening_done_at) {
      rpcArgs.p_ritual_evening_done_at = ritual.ritual_evening_done_at;
    }
    if (ritual.evening_wins !== undefined) {
      rpcArgs.p_evening_wins = ritual.evening_wins ?? '';
    }
    if (ritual.evening_open_loops !== undefined) {
      rpcArgs.p_evening_open_loops = ritual.evening_open_loops ?? '';
    }
    if (ritual.tomorrow_mit_drafts !== undefined) {
      rpcArgs.p_tomorrow_mit_drafts = ritual.tomorrow_mit_drafts
        .map((draft) => draft.trim())
        .filter((draft) => draft.length > 0)
        .slice(0, 3);
    }

    const { data, error } = await supabase.rpc('save_daily_ritual', rpcArgs);
    if (error || !data) {
      metric('journal.ritual.saved', 1, { outcome: 'error' });
      return safeApiError(error, 'Could not save daily ritual.', { context: 'journal:POST:ritual' });
    }

    metric('journal.ritual.saved', 1, { outcome: 'success' });
    return noStoreJson({ entry: normalizeDailyEntry(data) });
  }

  const dayParsed = UpsertDayEntrySchema.safeParse(body);
  if (!dayParsed.success) {
    return noStoreJson({ error: 'Invalid journal payload' }, { status: 400 });
  }

  const { expected_revision, day_date } = dayParsed.data;
  const fieldsJson = providedJournalFields(dayParsed.data);

  const { data, error } = await supabase.rpc('save_daily_entry_checked', {
    p_day_date: day_date,
    p_fields: fieldsJson as Json,
    p_expected_revision: expected_revision ?? (null as unknown as number),
  });

  if (error?.code === '40001') {
    return journalConflictResponse(supabase, user.id, day_date);
  }

  if (error || !data) {
    metric('journal.saved', 1, { outcome: 'error' });
    return safeApiError(error, 'Could not save journal day.', { context: 'journal:POST:day' });
  }

  metric('journal.saved', 1, { outcome: 'success' });
  return noStoreJson({ entry: normalizeDailyEntry(data) });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = PatchJournalSchema.safeParse(body);
  if (!parsed.success) {
    return noStoreJson({ error: 'Invalid journal patch payload' }, { status: 400 });
  }

  const payload = parsed.data;

  if (payload.action === 'update_day') {
    const fieldsJson = providedJournalFields(payload);
    const { data, error } = await supabase.rpc('save_daily_entry_checked', {
      p_day_date: payload.day_date,
      p_fields: fieldsJson as Json,
      p_expected_revision: payload.expected_revision ?? (null as unknown as number),
    });

    if (error?.code === '40001') {
      return journalConflictResponse(supabase, user.id, payload.day_date);
    }

    if (error || !data) {
      return safeApiError(error, 'Could not save journal day.', { context: 'journal:PATCH:day' });
    }
    return noStoreJson({ entry: normalizeDailyEntry(data) });
  }

  if (payload.action === 'delete_bullet') {
    const { data, error } = await supabase.rpc('delete_quick_note', {
      p_day_date: payload.day_date,
      p_bullet_id: payload.bullet_id,
    });
    if (error) {
      const status = error.code === 'P0002' ? 404 : 500;
      return safeApiError(error, status === 404 ? 'Quick note not found.' : 'Could not delete quick note.', { status, context: 'journal:PATCH:delete_bullet' });
    }
    return noStoreJson({ entry: normalizeDailyEntry(data) });
  }

  if (payload.action === 'update_bullet') {
    const cleanText = stripBulletPrefix(payload.text);
    if (!cleanText) {
      return noStoreJson({ error: 'A quick note cannot be empty.' }, { status: 400 });
    }
    const { data, error } = await supabase.rpc('update_quick_note', {
      p_day_date: payload.day_date,
      p_bullet_id: payload.bullet_id,
      p_text: cleanText,
    });
    if (error) {
      const status = error.code === 'P0002' ? 404 : 500;
      return safeApiError(error, status === 404 ? 'Quick note not found.' : 'Could not update quick note.', { status, context: 'journal:PATCH:update_bullet' });
    }
    return noStoreJson({ entry: normalizeDailyEntry(data) });
  }

  if (payload.action === 'restore_bullet') {
    const { data, error } = await supabase.rpc('restore_quick_note', {
      p_day_date: payload.day_date,
      p_bullet_id: payload.bullet.id,
      p_text: payload.bullet.text,
      p_created_at: payload.bullet.created_at,
      p_journal_markdown: payload.journal_markdown ?? (null as unknown as string),
    });
    if (error) {
      const status = error.code === 'P0002' ? 404 : 500;
      return safeApiError(error, status === 404 ? 'Journal entry not found.' : 'Could not restore quick note.', { status, context: 'journal:PATCH:restore_bullet' });
    }
    return noStoreJson({ entry: normalizeDailyEntry(data) });
  }

  // promote_bullet -> atomic row-locked RPC
  const { data: existingEntry } = await supabase
    .from('daily_entries')
    .select('quick_notes')
    .eq('user_id', user.id)
    .eq('day_date', payload.day_date)
    .is('deleted_at', null)
    .maybeSingle();

  const targetBullet = normalizeQuickNotes(existingEntry?.quick_notes).find(
    (b) => b.id === payload.bullet_id,
  );
  if (!targetBullet) {
    return noStoreJson({ error: 'Quick note not found' }, { status: 404 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', user.id)
    .maybeSingle();
  const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  const stamp = formatTime24(targetBullet.created_at, tz);

  const { data, error } = await supabase.rpc('promote_quick_note', {
    p_day_date: payload.day_date,
    p_bullet_id: payload.bullet_id,
    p_stamp: stamp,
    p_remove_after: payload.remove_after,
  });

  if (error || !data || typeof data !== 'object') {
    const status = error?.code === 'P0002' ? 404 : 500;
    return safeApiError(error, status === 404 ? 'Quick note not found.' : 'Could not expand note.', { status, context: 'journal:PATCH:promote_bullet' });
  }

  const resObj = data as unknown as {
    entry: DailyEntryRow;
    promotedBullet?: QuickNoteItem;
    previousMarkdown?: string;
  };

  return noStoreJson({
    entry: normalizeDailyEntry(resObj.entry),
    promotedBullet: resObj.promotedBullet ?? targetBullet,
    previousMarkdown: resObj.previousMarkdown ?? '',
  });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getAuthenticatedOwner();
  if (!user) return noStoreJson({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const dayDate = url.searchParams.get('day_date');
  const bulletId = url.searchParams.get('bullet_id');

  if (!dayDate || !/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
    return noStoreJson({ error: 'Missing or invalid day_date' }, { status: 400 });
  }

  if (bulletId) {
    const { data, error } = await supabase.rpc('delete_quick_note', {
      p_day_date: dayDate,
      p_bullet_id: bulletId,
    });
    if (error) {
      if (error.code === 'P0002') return noStoreJson({ deleted: false });
      return safeApiError(error, 'Could not delete quick note.', { context: 'journal:DELETE:bullet' });
    }
    return noStoreJson({ deleted: true, entry: normalizeDailyEntry(data) });
  }

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from('daily_entries')
    .update({ deleted_at: nowIso, updated_at: nowIso })
    .eq('user_id', user.id)
    .eq('day_date', dayDate)
    .is('deleted_at', null);

  if (error) return safeApiError(error, 'Could not delete journal entry.', { context: 'journal:DELETE' });
  return noStoreJson({ deleted: true, day_date: dayDate });
}
