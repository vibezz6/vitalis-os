import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { DesktopQuickActionSchema } from '@/lib/desktop/schemas';
import { buildDesktopStatusPayload, focusTimeOfDay } from '@/lib/desktop/status';
import { parseActiveFocus } from '@/lib/analytics/insights';
import { formatDateInTimeZone, isValidTimeZone } from '@/lib/format';
import {
  removeUntouchedWeeklySpawn,
  spawnNextWeeklyTask,
} from '@/lib/tasks/weekly-recurrence';
import { syncWhoopDataForUser, WhoopSyncError } from '@/lib/whoop/client';
import type { Json } from '@/types/database';
import type { ActiveFocusSession } from '@/types/os';

export const maxDuration = 300;

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

const WHOOP_STATUS_BY_CODE: Record<string, number> = {
  reconnect_required: 401,
  rate_limited: 429,
  sync_in_progress: 409,
  upstream_unavailable: 502,
  save_failed: 500,
  unknown: 500,
};

type QuickActionSupabase = NonNullable<
  Extract<Awaited<ReturnType<typeof getDesktopOrSessionOwner>>, { user: { id: string } }>['supabase']
>;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === '23505';
}

function foldSourceAppIntoNotes(
  notes: string | null | undefined,
  sourceApp: string | undefined,
): string | null {
  const trimmedNotes = notes?.trim() ?? '';
  if (!sourceApp) return trimmedNotes || null;
  if (trimmedNotes.includes(sourceApp)) return trimmedNotes.slice(0, 4000) || null;
  const folded = trimmedNotes ? `${trimmedNotes} · ${sourceApp}` : sourceApp;
  return folded.slice(0, 4000);
}

function journalTextWithSourceApp(text: string, sourceApp: string | undefined): string {
  if (!sourceApp) return text.slice(0, 600);
  const suffix = ` · ${sourceApp}`;
  if (text.endsWith(suffix) || text.includes(sourceApp)) return text.slice(0, 600);
  const maxBase = Math.max(0, 600 - suffix.length);
  return `${text.slice(0, maxBase)}${suffix}`.slice(0, 600);
}

function elapsedFocusMs(session: ActiveFocusSession, now = Date.now()): number {
  if (session.pausedAt) return Math.max(0, session.accumulatedMs);
  const started = Date.parse(session.startedAt);
  const extra = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  return Math.max(0, session.accumulatedMs + extra);
}

async function loadProfileContext(supabase: QuickActionSupabase, userId: string) {
  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone, water_bottle_ml, active_focus')
    .eq('id', userId)
    .maybeSingle();
  const timezone = isValidTimeZone(profile?.timezone) ? profile.timezone : 'America/New_York';
  return {
    timezone,
    todayDate: formatDateInTimeZone(new Date(), timezone),
    bottleSizeMl: profile?.water_bottle_ml || 500,
    activeFocus: parseActiveFocus(profile?.active_focus ?? null),
  };
}

async function persistFocus(
  supabase: QuickActionSupabase,
  userId: string,
  activeFocus: ActiveFocusSession | null,
) {
  const { error } = await supabase
    .from('profiles')
    .update({
      active_focus: activeFocus as unknown as Json,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);
  if (error) throw new Error(error.message);
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const body = await request.json().catch(() => null);
  const parsed = DesktopQuickActionSchema.safeParse(body);
  if (!parsed.success) {
    metric('desktop.quick_action', 1, { outcome: 'invalid' });
    return json({ error: 'Invalid quick action payload' }, 400);
  }

  const action = parsed.data;
  const ctx = await loadProfileContext(auth.supabase, auth.user.id);

  try {
    let result: unknown = null;

    switch (action.action) {
      case 'hydrate_bottle':
      case 'hydrate_half': {
        const amount =
          action.action === 'hydrate_bottle'
            ? ctx.bottleSizeMl
            : Math.max(50, Math.round(ctx.bottleSizeMl / 2));
        const { data, error } = await auth.supabase
          .from('hydration_logs')
          .insert({
            ...(action.id ? { id: action.id } : {}),
            user_id: auth.user.id,
            day_date: ctx.todayDate,
            amount_ml: amount,
            drink_type: 'water',
          })
          .select('*')
          .single();
        if (error && action.id && isUniqueViolation(error)) {
          const { data: existing } = await auth.supabase
            .from('hydration_logs')
            .select('*')
            .eq('id', action.id)
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (!existing) throw new Error(error.message || 'Could not log hydration');
          result = { log: existing };
          break;
        }
        if (error || !data) throw new Error(error?.message || 'Could not log hydration');
        result = { log: data };
        break;
      }
      case 'hydrate_undo': {
        const { data: latest } = await auth.supabase
          .from('hydration_logs')
          .select('id')
          .eq('user_id', auth.user.id)
          .eq('day_date', ctx.todayDate)
          .order('logged_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!latest) {
          result = { deleted: false };
          break;
        }
        const { error } = await auth.supabase
          .from('hydration_logs')
          .delete()
          .eq('id', latest.id)
          .eq('user_id', auth.user.id);
        if (error) throw new Error(error.message);
        result = { deleted: true, id: latest.id };
        break;
      }
      case 'focus_start': {
        if (ctx.activeFocus) {
          return json(
            { error: 'A focus session is already running. Stop it before starting a new one.' },
            409,
          );
        }
        const session: ActiveFocusSession = {
          id: crypto.randomUUID(),
          startedAt: new Date().toISOString(),
          pausedAt: null,
          accumulatedMs: 0,
          mode: action.mode,
          plannedMin: action.plannedMin ?? null,
          kind: action.kind,
          subject: action.subject,
          taskId: action.taskId ?? null,
          goalId: action.goalId ?? null,
        };
        await persistFocus(auth.supabase, auth.user.id, session);
        result = { activeFocus: session };
        break;
      }
      case 'focus_pause': {
        if (!ctx.activeFocus) return json({ error: 'No active focus session.' }, 400);
        if (ctx.activeFocus.pausedAt) {
          result = { activeFocus: ctx.activeFocus };
          break;
        }
        const next: ActiveFocusSession = {
          ...ctx.activeFocus,
          accumulatedMs: elapsedFocusMs(ctx.activeFocus),
          pausedAt: new Date().toISOString(),
        };
        await persistFocus(auth.supabase, auth.user.id, next);
        result = { activeFocus: next };
        break;
      }
      case 'focus_resume': {
        if (!ctx.activeFocus) return json({ error: 'No active focus session.' }, 400);
        if (!ctx.activeFocus.pausedAt) {
          result = { activeFocus: ctx.activeFocus };
          break;
        }
        const next: ActiveFocusSession = {
          ...ctx.activeFocus,
          startedAt: new Date().toISOString(),
          pausedAt: null,
        };
        await persistFocus(auth.supabase, auth.user.id, next);
        result = { activeFocus: next };
        break;
      }
      case 'focus_stop': {
        if (!ctx.activeFocus) return json({ error: 'No active focus session.' }, 400);
        const current = ctx.activeFocus;
        const elapsedMs = elapsedFocusMs(current);
        const durationMin = Math.max(1, Math.min(720, Math.round(elapsedMs / 60_000)));
        const startedValid = Number.isFinite(Date.parse(current.startedAt));
        const sessionDayDate = startedValid
          ? formatDateInTimeZone(current.startedAt, ctx.timezone)
          : ctx.todayDate;
        const { data, error } = await auth.supabase
          .from('study_sessions')
          .insert({
            user_id: auth.user.id,
            day_date: sessionDayDate,
            subject: current.subject,
            duration_min: durationMin,
            started_at: new Date(Date.now() - elapsedMs).toISOString(),
            time_of_day: startedValid ? focusTimeOfDay(current.startedAt, ctx.timezone) : null,
            focus_rating: action.focusRating ?? null,
            notes: action.notes ?? null,
            kind: current.kind,
            task_id: current.taskId,
            goal_id: current.goalId ?? null,
            mode: current.mode,
            planned_min: current.plannedMin,
          })
          .select('*')
          .single();
        if (error || !data) throw new Error(error?.message || 'Could not save focus session');
        await persistFocus(auth.supabase, auth.user.id, null);
        result = { session: data };
        break;
      }
      case 'capture_note': {
        const bulletId = action.id ?? crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const { data, error } = await auth.supabase.rpc('append_quick_note', {
          p_day_date: ctx.todayDate,
          p_bullet_id: bulletId,
          p_text: action.text,
          p_created_at: nowIso,
        });
        if (error || !data) throw new Error(error?.message || 'Could not save note');
        result = { entry: data, bulletId };
        break;
      }
      case 'journal_ocr': {
        const bulletId = action.id ?? crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const { data, error } = await auth.supabase.rpc('append_quick_note', {
          p_day_date: action.day_date ?? ctx.todayDate,
          p_bullet_id: bulletId,
          p_text: journalTextWithSourceApp(action.text, action.source_app),
          p_created_at: nowIso,
        });
        if (error || !data) throw new Error(error?.message || 'Could not save note');
        result = { entry: data, bulletId };
        break;
      }
      case 'capture_task': {
        const { data, error } = await auth.supabase
          .from('tasks')
          .insert({
            ...(action.id ? { id: action.id } : {}),
            user_id: auth.user.id,
            title: action.title,
            scheduled_date: ctx.todayDate,
          })
          .select('*')
          .single();
        if (error && action.id && isUniqueViolation(error)) {
          const { data: existing } = await auth.supabase
            .from('tasks')
            .select('*')
            .eq('id', action.id)
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (!existing) throw new Error(error.message || 'Could not create task');
          result = { task: existing };
          break;
        }
        if (error || !data) throw new Error(error?.message || 'Could not create task');
        result = { task: data };
        break;
      }
      case 'vault_ocr': {
        const kind = action.kind ?? (action.url ? 'article' : 'reference');
        const { data, error } = await auth.supabase
          .from('vault_items')
          .insert({
            ...(action.id ? { id: action.id } : {}),
            user_id: auth.user.id,
            title: action.title,
            notes: foldSourceAppIntoNotes(action.notes, action.source_app),
            url: action.url ?? null,
            kind,
          })
          .select('*')
          .single();
        if (error && action.id && isUniqueViolation(error)) {
          const { data: existing } = await auth.supabase
            .from('vault_items')
            .select('*')
            .eq('id', action.id)
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (!existing) throw new Error(error.message || 'Could not save vault item');
          result = { item: existing };
          break;
        }
        if (error || !data) throw new Error(error?.message || 'Could not save vault item');
        result = { item: data };
        break;
      }
      case 'complete_task': {
        const { data, error } = await auth.supabase.rpc('complete_task', {
          p_task_id: action.taskId,
          p_done: action.done,
          p_completed_day_date: ctx.todayDate,
        });
        if (error) {
          if (error.code === 'P0002') return json({ error: 'Task not found' }, 404);
          throw new Error(error.message);
        }
        if (!data) return json({ error: 'Task not found' }, 404);
        let spawnedTask = null;
        let removedSpawnId: string | null = null;
        if (data.recur_rule === 'weekly') {
          if (action.done) {
            spawnedTask = await spawnNextWeeklyTask(auth.supabase, auth.user.id, data);
          } else {
            removedSpawnId = await removeUntouchedWeeklySpawn(
              auth.supabase,
              auth.user.id,
              data,
              ctx.todayDate,
            );
          }
        }
        result = { task: data, spawnedTask, removedSpawnId };
        break;
      }
      case 'toggle_habit': {
        const habitId = action.habitId ?? action.habit_id;
        if (!habitId) return json({ error: 'Invalid quick action payload' }, 400);
        const { data: habit } = await auth.supabase
          .from('habits')
          .select('id, archived')
          .eq('id', habitId)
          .eq('user_id', auth.user.id)
          .maybeSingle();
        if (!habit || habit.archived) return json({ error: 'Habit not found' }, 404);

        const { data: existing } = await auth.supabase
          .from('habit_logs')
          .select('id, completed')
          .eq('user_id', auth.user.id)
          .eq('habit_id', habitId)
          .eq('day_date', ctx.todayDate)
          .maybeSingle();

        const completed = action.completed ?? !(existing?.completed === true);
        const { data, error } = await auth.supabase.rpc('toggle_habit_log', {
          p_id: existing?.id ?? crypto.randomUUID(),
          p_habit_id: habitId,
          p_day_date: ctx.todayDate,
          p_completed: completed,
        });
        if (error || !data) throw new Error(error?.message || 'Could not toggle habit');
        result = { log: data };
        break;
      }
      case 'whoop_sync': {
        try {
          result = await syncWhoopDataForUser(auth.supabase, auth.user.id, 'incremental');
        } catch (err) {
          if (err instanceof WhoopSyncError) {
            metric('desktop.quick_action', 1, { outcome: err.code, action: action.action });
            return json(
              { ok: false, code: err.code, error: err.message },
              WHOOP_STATUS_BY_CODE[err.code] ?? 500,
            );
          }
          throw err;
        }
        break;
      }
      case 'pause_tracking': {
        const deviceId = action.deviceId ?? auth.deviceId;
        if (!deviceId) return json({ error: 'Device id is required to pause tracking.' }, 400);
        const { data, error } = await auth.supabase
          .from('desktop_devices')
          .update({
            tracking_paused: action.paused,
            updated_at: new Date().toISOString(),
          })
          .eq('id', deviceId)
          .eq('user_id', auth.user.id)
          .is('revoked_at', null)
          .select('id, tracking_paused')
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!data) return json({ error: 'Device revoked or unknown.' }, 401);
        result = { device: data };
        break;
      }
    }

    const status = await buildDesktopStatusPayload(auth.supabase, auth.user.id, auth.deviceId);
    metric('desktop.quick_action', 1, { outcome: 'success', action: action.action });
    metric('desktop.quick_action.duration_ms', performance.now() - startedAt);
    return json({ ok: true, action: action.action, result, status });
  } catch (err) {
    metric('desktop.quick_action', 1, { outcome: 'error', action: action.action });
    return json(
      { error: err instanceof Error ? err.message : 'Quick action failed' },
      500,
    );
  }
}
