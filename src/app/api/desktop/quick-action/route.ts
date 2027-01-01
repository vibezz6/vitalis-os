import { HYDRATION_LOG_COLUMNS, STUDY_SESSION_COLUMNS, TASK_COLUMNS, VAULT_ITEM_COLUMNS } from '@/lib/api/columns';
import { metric } from '@vercel/functions';
import { isUniqueViolation, noStoreJson as json, safeApiError } from '@/lib/api/http';
import { elapsedFocusMs } from '@/lib/focus/clock';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';
import { DesktopQuickActionSchema, SAVE_DAY_CHECKIN_COLUMNS } from '@/lib/desktop/schemas';
import {
  buildDesktopStatusPayload,
  countOccupiedMitSlots,
  focusTimeOfDay,
  persistDesktopTimeZoneIfEmpty,
  readDesktopFallbackTimeZone,
  resolveDesktopTimeZone,
} from '@/lib/desktop/status';
import { parseActiveFocus, shiftDayDate } from '@/lib/analytics/insights';
import { formatDateInTimeZone } from '@/lib/format';
import {
  removeUntouchedWeeklySpawn,
  spawnNextWeeklyTask,
} from '@/lib/tasks/weekly-recurrence';
import { syncWhoopDataForUser, WhoopSyncError } from '@/lib/whoop/client';
import type { Json } from '@/types/database';
import type { ActiveFocusSession } from '@/types/os';

export const maxDuration = 300;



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



async function loadProfileContext(
  supabase: QuickActionSupabase,
  userId: string,
  fallbackTimeZone?: string | null,
) {
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('timezone, water_bottle_ml, active_focus')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) {
    throw new Error(`Profile lookup failed: ${profileError.message}`);
  }
  await persistDesktopTimeZoneIfEmpty(supabase, userId, profile?.timezone, fallbackTimeZone);
  const timezone = resolveDesktopTimeZone(profile?.timezone, fallbackTimeZone);
  const todayDate = formatDateInTimeZone(new Date(), timezone);
  return {
    timezone,
    todayDate,
    yesterdayDate: shiftDayDate(todayDate, -1),
    bottleSizeMl: profile?.water_bottle_ml || 500,
    activeFocus: parseActiveFocus(profile?.active_focus ?? null),
  };
}

function normalizeMitDrafts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const drafts: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const title = item.trim();
    if (!title) continue;
    drafts.push(title.slice(0, 160));
    if (drafts.length >= 3) break;
  }
  return drafts;
}

function nextOpenMitSlot(occupied: Set<number>): 1 | 2 | 3 | null {
  if (!occupied.has(1)) return 1;
  if (!occupied.has(2)) return 2;
  if (!occupied.has(3)) return 3;
  return null;
}

type OpenTodayTask = {
  id: string;
  title: string;
  status: string;
  is_priority: boolean | null;
  scheduled_date: string | null;
  priority_slot: number | null;
};

function summarizeOpenTodayTasks(todayTasks: OpenTodayTask[], todayDate: string) {
  const openTitles = new Set(
    todayTasks.map((task) => task.title.trim().toLowerCase()).filter(Boolean),
  );
  const occupiedMits = todayTasks.filter(
    (task) =>
      task.is_priority === true && (task.status === 'todo' || task.status === 'done'),
  );
  const occupiedSlots = new Set(
    occupiedMits
      .map((task) => task.priority_slot)
      .filter((slot): slot is number => slot != null),
  );
  return {
    openTitles,
    occupiedSlots,
    openMitCount: countOccupiedMitSlots(todayTasks, todayDate),
  };
}

const PROMOTE_DRAFT_MAX_ATTEMPTS = 4;
const SCRATCHPAD_CAS_ATTEMPTS = 3;

function compareMitOrder(
  a: { priority_slot: number | null; created_at: string },
  b: { priority_slot: number | null; created_at: string },
): number {
  const slotA = a.priority_slot;
  const slotB = b.priority_slot;
  if (slotA == null && slotB == null) return a.created_at.localeCompare(b.created_at);
  if (slotA == null) return 1;
  if (slotB == null) return -1;
  if (slotA !== slotB) return slotA - slotB;
  return a.created_at.localeCompare(b.created_at);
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
  const fallbackTimeZone = readDesktopFallbackTimeZone(request);

  try {
    const ctx = await loadProfileContext(auth.supabase, auth.user.id, fallbackTimeZone);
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
          .select(HYDRATION_LOG_COLUMNS)
          .single();
        if (error && action.id && isUniqueViolation(error)) {
          const { data: existing } = await auth.supabase
            .from('hydration_logs')
            .select(HYDRATION_LOG_COLUMNS)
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
          .order('id', { ascending: false })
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
          ...(action.isLockIn !== undefined ? { isLockIn: action.isLockIn } : {}),
          ...(action.presetKey !== undefined ? { presetKey: action.presetKey } : {}),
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
      case 'focus_extend': {
        if (!ctx.activeFocus) return json({ error: 'No active focus session.' }, 400);
        if (ctx.activeFocus.mode === 'stopwatch' || ctx.activeFocus.plannedMin == null) {
          return json({ error: 'Only countdown and pomodoro sessions can be extended.' }, 400);
        }
        if (ctx.activeFocus.plannedMin + action.minutes > 720) {
          return json({ error: 'Focus cannot exceed 720 minutes.' }, 400);
        }
        const next: ActiveFocusSession = {
          ...ctx.activeFocus,
          plannedMin: ctx.activeFocus.plannedMin + action.minutes,
        };
        await persistFocus(auth.supabase, auth.user.id, next);
        result = { activeFocus: next };
        break;
      }
      case 'focus_stop': {
        if (!ctx.activeFocus) return json({ error: 'No active focus session.' }, 400);
        const current = ctx.activeFocus;
        const elapsedMs =
          action.verifiedSec != null ? action.verifiedSec * 1000 : elapsedFocusMs(current);
        const durationMin = Math.max(1, Math.min(720, Math.round(elapsedMs / 60_000)));
        const startedValid = Number.isFinite(Date.parse(current.startedAt));
        const sessionDayDate = startedValid
          ? formatDateInTimeZone(current.startedAt, ctx.timezone)
          : ctx.todayDate;
        const currentIdIsUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(current.id);
        const { data, error } = await auth.supabase
          .from('study_sessions')
          .insert({
            ...(currentIdIsUuid ? { id: current.id } : {}),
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
            is_lock_in: action.isLockIn ?? current.isLockIn ?? false,
            verified_sec:
              action.verifiedSec ?? (action.isLockIn || current.isLockIn ? Math.round(elapsedMs / 1000) : null),
            trimmed_idle_sec: action.trimmedIdleSec ?? 0,
            idle_pauses: action.idlePauses ?? 0,
            preset_key: action.presetKey ?? current.presetKey ?? null,
            app_breakdown: (action.appBreakdown ?? null) as unknown as Json,
          })
          .select(STUDY_SESSION_COLUMNS)
          .single();
        if (error && isUniqueViolation(error)) {
          if (!currentIdIsUuid) throw new Error(error.message || 'Could not save focus session');
          const { data: existing } = await auth.supabase
            .from('study_sessions')
            .select(STUDY_SESSION_COLUMNS)
            .eq('id', current.id)
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (!existing) throw new Error(error.message || 'Could not save focus session');
          await persistFocus(auth.supabase, auth.user.id, null);
          result = { session: existing };
          break;
        }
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
        if (action.isPriority !== true) {
          const { data, error } = await auth.supabase
            .from('tasks')
            .insert({
              ...(action.id ? { id: action.id } : {}),
              user_id: auth.user.id,
              title: action.title,
              scheduled_date: ctx.todayDate,
            })
            .select(TASK_COLUMNS)
            .single();
          if (error && action.id && isUniqueViolation(error)) {
            const { data: existing } = await auth.supabase
              .from('tasks')
              .select(TASK_COLUMNS)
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

        if (action.id) {
          const { data: existing } = await auth.supabase
            .from('tasks')
            .select(TASK_COLUMNS)
            .eq('id', action.id)
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (existing) {
            result = { task: existing };
            break;
          }
        }

        const loadTodayMitTasks = async () => {
          const { data: todayTasks, error: tasksError } = await auth.supabase
            .from('tasks')
            .select('id, title, status, is_priority, scheduled_date, priority_slot')
            .eq('user_id', auth.user.id)
            .eq('scheduled_date', ctx.todayDate)
            .in('status', ['todo', 'done']);
          if (tasksError) throw new Error(tasksError.message);
          return todayTasks ?? [];
        };

        const mitSlotsFull = () =>
          json(
            { ok: false, error: 'All 3 MIT slots are taken for today.', code: 'mit_slots_full' },
            409,
          );

        let todayTasks = await loadTodayMitTasks();
        let { occupiedSlots, openMitCount } = summarizeOpenTodayTasks(todayTasks, ctx.todayDate);
        if (openMitCount >= 3 || nextOpenMitSlot(occupiedSlots) == null) {
          return mitSlotsFull();
        }

        let created: unknown = null;
        for (let attempt = 0; attempt < PROMOTE_DRAFT_MAX_ATTEMPTS; attempt += 1) {
          const slot = nextOpenMitSlot(occupiedSlots);
          if (slot == null || openMitCount >= 3) {
            return mitSlotsFull();
          }
          const { data, error } = await auth.supabase
            .from('tasks')
            .insert({
              ...(action.id ? { id: action.id } : {}),
              user_id: auth.user.id,
              title: action.title,
              is_priority: true,
              priority_slot: slot,
              scheduled_date: ctx.todayDate,
            })
            .select(TASK_COLUMNS)
            .single();
          if (!error && data) {
            created = data;
            break;
          }
          if (error && action.id && isUniqueViolation(error)) {
            const { data: existing } = await auth.supabase
              .from('tasks')
              .select(TASK_COLUMNS)
              .eq('id', action.id)
              .eq('user_id', auth.user.id)
              .maybeSingle();
            if (existing) {
              created = existing;
              break;
            }
          }
          if (!isUniqueViolation(error)) {
            throw new Error(error?.message || 'Could not create task');
          }
          todayTasks = await loadTodayMitTasks();
          ({ occupiedSlots, openMitCount } = summarizeOpenTodayTasks(todayTasks, ctx.todayDate));
        }

        if (!created) {
          if (openMitCount >= 3 || nextOpenMitSlot(occupiedSlots) == null) {
            return mitSlotsFull();
          }
          throw new Error('Could not create task');
        }
        result = { task: created };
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
          .select(VAULT_ITEM_COLUMNS)
          .single();
        if (error && action.id && isUniqueViolation(error)) {
          const { data: existing } = await auth.supabase
            .from('vault_items')
            .select(VAULT_ITEM_COLUMNS)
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
      case 'save_ritual': {
        const nowIso = new Date().toISOString();
        const rpcArgs: {
          p_day_date: string;
          p_ritual_morning_done_at?: string;
          p_ritual_evening_done_at?: string;
          p_evening_wins?: string;
          p_evening_open_loops?: string;
          p_tomorrow_mit_drafts?: Json;
        } = { p_day_date: ctx.todayDate };

        if (action.phase === 'morning') {
          rpcArgs.p_ritual_morning_done_at = nowIso;
        } else {
          rpcArgs.p_ritual_evening_done_at = nowIso;
        }
        if (action.eveningWins !== undefined) {
          rpcArgs.p_evening_wins = action.eveningWins ?? '';
        }
        if (action.eveningOpenLoops !== undefined) {
          rpcArgs.p_evening_open_loops = action.eveningOpenLoops ?? '';
        }
        if (action.tomorrowMitDrafts !== undefined) {
          rpcArgs.p_tomorrow_mit_drafts = action.tomorrowMitDrafts
            .map((draft) => draft.trim())
            .filter((draft) => draft.length > 0)
            .slice(0, 3);
        }

        const { data, error } = await auth.supabase.rpc('save_daily_ritual', rpcArgs);
        if (error || !data) throw new Error(error?.message || 'Could not save daily ritual');

        const promotedTasks: unknown[] = [];
        if (action.phase === 'morning' && action.promoteYesterdayDrafts === true) {
          const [{ data: yesterdayEntry, error: yesterdayError }, { data: todayTasks, error: tasksError }] =
            await Promise.all([
              auth.supabase
                .from('daily_entries')
                .select('tomorrow_mit_drafts')
                .eq('user_id', auth.user.id)
                .eq('day_date', ctx.yesterdayDate)
                .is('deleted_at', null)
                .maybeSingle(),
              auth.supabase
                .from('tasks')
                .select('id, title, status, is_priority, scheduled_date, priority_slot')
                .eq('user_id', auth.user.id)
                .eq('scheduled_date', ctx.todayDate)
                .in('status', ['todo', 'done']),
            ]);
          if (yesterdayError) throw new Error(yesterdayError.message);
          if (tasksError) throw new Error(tasksError.message);

          const drafts = normalizeMitDrafts(yesterdayEntry?.tomorrow_mit_drafts);
          let { openTitles, occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
            todayTasks ?? [],
            ctx.todayDate,
          );

          const refreshOpenTodayTasks = async () => {
            const { data: refreshed, error: refreshError } = await auth.supabase
              .from('tasks')
              .select('id, title, status, is_priority, scheduled_date, priority_slot')
              .eq('user_id', auth.user.id)
              .eq('scheduled_date', ctx.todayDate)
              .in('status', ['todo', 'done']);
            if (refreshError) throw new Error(refreshError.message);
            ({ openTitles, occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
              refreshed ?? [],
              ctx.todayDate,
            ));
          };

          for (const draft of drafts) {
            if (openMitCount >= 3) break;
            const draftKey = draft.toLowerCase();
            if (openTitles.has(draftKey)) continue;

            let created: { id: string; priority_slot: number | null } | null = null;
            for (let attempt = 0; attempt < PROMOTE_DRAFT_MAX_ATTEMPTS; attempt += 1) {
              const slot = nextOpenMitSlot(occupiedSlots);
              if (slot == null) break;
              const { data: inserted, error: insertError } = await auth.supabase
                .from('tasks')
                .insert({
                  user_id: auth.user.id,
                  title: draft,
                  is_priority: true,
                  priority_slot: slot,
                  scheduled_date: ctx.todayDate,
                })
                .select(TASK_COLUMNS)
                .single();
              if (!insertError && inserted) {
                created = inserted;
                occupiedSlots.add(slot);
                break;
              }
              if (!isUniqueViolation(insertError)) {
                throw new Error(insertError?.message || 'Could not promote MIT draft');
              }
              await refreshOpenTodayTasks();
              if (openTitles.has(draftKey)) break;
              if (openMitCount >= 3 || nextOpenMitSlot(occupiedSlots) == null) break;
            }

            if (!created) {
              if (openMitCount >= 3) break;
              continue;
            }
            promotedTasks.push(created);
            openTitles.add(draftKey);
            openMitCount += 1;
          }
        }

        result = { entry: data, promotedTasks };
        break;
      }
      case 'save_day_checkin': {
        if (
          action.dayRating === undefined &&
          action.energyLevel === undefined &&
          action.mood === undefined
        ) {
          return json({ error: 'Provide dayRating, energyLevel, or mood.' }, 400);
        }
        const fieldsJson: Record<string, unknown> = {};
        if (action.dayRating !== undefined) {
          fieldsJson[SAVE_DAY_CHECKIN_COLUMNS.dayRating] = action.dayRating;
        }
        if (action.energyLevel !== undefined) {
          fieldsJson[SAVE_DAY_CHECKIN_COLUMNS.energyLevel] = action.energyLevel;
        }
        if (action.mood !== undefined) {
          fieldsJson[SAVE_DAY_CHECKIN_COLUMNS.mood] = action.mood;
        }
        const { data, error } = await auth.supabase.rpc('save_daily_entry_checked', {
          p_day_date: ctx.todayDate,
          p_fields: fieldsJson as Json,
          p_expected_revision: null as unknown as number,
        });
        if (error || !data) throw new Error(error?.message || 'Could not save day check-in');
        result = { entry: data };
        break;
      }
      case 'append_scratchpad': {
        let saved: unknown = null;
        for (let attempt = 0; attempt < SCRATCHPAD_CAS_ATTEMPTS; attempt += 1) {
          const { data: existing, error: readError } = await auth.supabase
            .from('scratchpad')
            .select('body, updated_at')
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (readError) throw new Error(readError.message);

          const currentBody = existing?.body ?? '';
          const nextBody = currentBody.trim()
            ? `${currentBody}\n- ${action.text}`
            : `- ${action.text}`;
          if (nextBody.length > 20000) {
            return json({ error: 'Scratchpad is full (20,000 character limit).' }, 400);
          }

          const nowIso = new Date().toISOString();
          if (!existing) {
            const { data, error } = await auth.supabase
              .from('scratchpad')
              .insert({ user_id: auth.user.id, body: nextBody, updated_at: nowIso })
              .select('*')
              .maybeSingle();
            if (error && isUniqueViolation(error)) continue;
            if (error || !data) throw new Error(error?.message || 'Could not append scratchpad');
            saved = data;
            break;
          }

          const { data, error } = await auth.supabase
            .from('scratchpad')
            .update({ body: nextBody, updated_at: nowIso })
            .eq('user_id', auth.user.id)
            .eq('updated_at', existing.updated_at)
            .select('*')
            .maybeSingle();
          if (error) throw new Error(error.message);
          if (!data) continue;
          saved = data;
          break;
        }
        if (!saved) {
          return json({ error: 'Scratchpad was updated concurrently. Please retry.' }, 409);
        }
        result = { scratchpad: saved };
        break;
      }
      case 'log_untracked_focus': {
        const nowIso = new Date().toISOString();
        const { data, error } = await auth.supabase
          .from('study_sessions')
          .insert({
            ...(action.id ? { id: action.id } : {}),
            user_id: auth.user.id,
            day_date: ctx.todayDate,
            subject: action.subject,
            duration_min: action.durationMin,
            started_at: new Date(Date.now() - action.durationMin * 60_000).toISOString(),
            time_of_day: focusTimeOfDay(nowIso, ctx.timezone),
            kind: 'deep_work',
            mode: 'stopwatch',
            notes: action.notes ?? 'Harvested from Mac deep work',
          })
          .select(STUDY_SESSION_COLUMNS)
          .single();
        if (error && action.id && isUniqueViolation(error)) {
          const { data: existing } = await auth.supabase
            .from('study_sessions')
            .select(STUDY_SESSION_COLUMNS)
            .eq('id', action.id)
            .eq('user_id', auth.user.id)
            .maybeSingle();
          if (!existing) throw new Error(error.message || 'Could not log untracked focus');
          result = { session: existing };
          break;
        }
        if (error || !data) throw new Error(error?.message || 'Could not log untracked focus');
        result = { session: data };
        break;
      }
      case 'trim_mits_to_slot_1': {
        const { data: openMits, error } = await auth.supabase
          .from('tasks')
          .select('id, priority_slot, created_at')
          .eq('user_id', auth.user.id)
          .eq('status', 'todo')
          .eq('is_priority', true)
          .eq('scheduled_date', ctx.todayDate);
        if (error) throw new Error(error.message);
        const ranked = [...(openMits ?? [])].sort(compareMitOrder);
        const kept = ranked[0] ?? null;
        const demoted = ranked.slice(1);
        const demotedIds = demoted.map((task) => task.id);
        if (demotedIds.length > 0) {
          const { error: updateError } = await auth.supabase
            .from('tasks')
            .update({ is_priority: false, priority_slot: null })
            .eq('user_id', auth.user.id)
            .in('id', demotedIds);
          if (updateError) throw new Error(updateError.message);
        }
        if (kept && kept.priority_slot !== 1) {
          const { error: keepError } = await auth.supabase
            .from('tasks')
            .update({ is_priority: true, priority_slot: 1 })
            .eq('id', kept.id)
            .eq('user_id', auth.user.id);
          if (keepError) throw new Error(keepError.message);
        }
        result = { keptId: kept?.id ?? null, demotedIds };
        break;
      }
    }

    const status = await buildDesktopStatusPayload(
      auth.supabase,
      auth.user.id,
      auth.deviceId,
      fallbackTimeZone,
    );
    metric('desktop.quick_action', 1, { outcome: 'success', action: action.action });
    metric('desktop.quick_action.duration_ms', performance.now() - startedAt);
    return json({ ok: true, action: action.action, result, status });
  } catch (err) {
    metric('desktop.quick_action', 1, { outcome: 'error', action: action.action });
    return safeApiError(err, 'Quick action failed.', { context: 'desktop/quick-action' });
  }
}
