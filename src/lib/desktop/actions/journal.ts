import { VAULT_ITEM_COLUMNS } from '@/lib/api/columns';
import { isUniqueViolation } from '@/lib/api/http';
import type { DesktopQuickAction } from '@/lib/desktop/schemas';
import {
  errorResult,
  okResult,
  resolveMutationId,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';

const SCRATCHPAD_CAS_ATTEMPTS = 3;

export type JournalAction = Extract<
  DesktopQuickAction,
  { action: 'capture_note' | 'journal_ocr' | 'vault_ocr' | 'append_scratchpad' }
>;

export function foldSourceAppIntoNotes(
  notes: string | null | undefined,
  sourceApp: string | undefined,
): string | null {
  const trimmedNotes = notes?.trim() ?? '';
  if (!sourceApp) return trimmedNotes || null;
  if (trimmedNotes.includes(sourceApp)) return trimmedNotes.slice(0, 4000) || null;
  const folded = trimmedNotes ? `${trimmedNotes} · ${sourceApp}` : sourceApp;
  return folded.slice(0, 4000);
}

export function journalTextWithSourceApp(text: string, sourceApp: string | undefined): string {
  if (!sourceApp) return text.slice(0, 600);
  const suffix = ` · ${sourceApp}`;
  if (text.endsWith(suffix) || text.includes(sourceApp)) return text.slice(0, 600);
  const maxBase = Math.max(0, 600 - suffix.length);
  return `${text.slice(0, maxBase)}${suffix}`.slice(0, 600);
}

export async function handleJournalAction(
  ctx: QuickActionContext,
  action: JournalAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'capture_note': {
      const bulletId =
        resolveMutationId({
          explicitId: action.id,
          idempotencyKey: ctx.idempotencyKey,
          userId: ctx.userId,
          scope: 'capture_note',
        }) ?? crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const { data, error } = await ctx.supabase.rpc('append_quick_note', {
        p_day_date: ctx.profile.todayDate,
        p_bullet_id: bulletId,
        p_text: action.text,
        p_created_at: nowIso,
      });
      if (error || !data) throw new Error(error?.message || 'Could not save note');
      return okResult({ entry: data, bulletId });
    }

    case 'journal_ocr': {
      const bulletId =
        resolveMutationId({
          explicitId: action.id,
          idempotencyKey: ctx.idempotencyKey,
          userId: ctx.userId,
          scope: 'journal_ocr',
        }) ?? crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const { data, error } = await ctx.supabase.rpc('append_quick_note', {
        p_day_date: action.day_date ?? ctx.profile.todayDate,
        p_bullet_id: bulletId,
        p_text: journalTextWithSourceApp(action.text, action.source_app),
        p_created_at: nowIso,
      });
      if (error || !data) throw new Error(error?.message || 'Could not save note');
      return okResult({ entry: data, bulletId });
    }

    case 'vault_ocr': {
      const kind = action.kind ?? (action.url ? 'article' : 'reference');
      const recordId = resolveMutationId({
        explicitId: action.id,
        idempotencyKey: ctx.idempotencyKey,
        userId: ctx.userId,
        scope: 'vault_ocr',
      });
      const { data, error } = await ctx.supabase
        .from('vault_items')
        .insert({
          ...(recordId ? { id: recordId } : {}),
          user_id: ctx.userId,
          title: action.title,
          notes: foldSourceAppIntoNotes(action.notes, action.source_app),
          url: action.url ?? null,
          kind,
        })
        .select(VAULT_ITEM_COLUMNS)
        .single();
      if (error && recordId && isUniqueViolation(error)) {
        const { data: existing } = await ctx.supabase
          .from('vault_items')
          .select(VAULT_ITEM_COLUMNS)
          .eq('id', recordId)
          .eq('user_id', ctx.userId)
          .maybeSingle();
        if (!existing) throw new Error(error.message || 'Could not save vault item');
        return okResult({ item: existing, deduplicated: true }, true);
      }
      if (error || !data) throw new Error(error?.message || 'Could not save vault item');
      return okResult({ item: data });
    }

    case 'append_scratchpad': {
      let saved: unknown = null;
      for (let attempt = 0; attempt < SCRATCHPAD_CAS_ATTEMPTS; attempt += 1) {
        const { data: existing, error: readError } = await ctx.supabase
          .from('scratchpad')
          .select('body, updated_at')
          .eq('user_id', ctx.userId)
          .maybeSingle();
        if (readError) throw new Error(readError.message);

        const currentBody = existing?.body ?? '';
        const nextBody = currentBody.trim()
          ? `${currentBody}\n- ${action.text}`
          : `- ${action.text}`;
        if (nextBody.length > 20000) {
          return errorResult(400, {
            error: 'Scratchpad is full (20,000 character limit).',
          });
        }

        const nowIso = new Date().toISOString();
        if (!existing) {
          const { data, error } = await ctx.supabase
            .from('scratchpad')
            .insert({ user_id: ctx.userId, body: nextBody, updated_at: nowIso })
            .select('*')
            .maybeSingle();
          if (error && isUniqueViolation(error)) continue;
          if (error || !data) throw new Error(error?.message || 'Could not append scratchpad');
          saved = data;
          break;
        }

        const { data, error } = await ctx.supabase
          .from('scratchpad')
          .update({ body: nextBody, updated_at: nowIso })
          .eq('user_id', ctx.userId)
          .eq('updated_at', existing.updated_at)
          .select('*')
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!data) continue;
        saved = data;
        break;
      }
      if (!saved) {
        return errorResult(409, {
          error: 'Scratchpad was updated concurrently. Please retry.',
        });
      }
      return okResult({ scratchpad: saved });
    }
  }
}
