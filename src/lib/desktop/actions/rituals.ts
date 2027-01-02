import { TASK_COLUMNS } from '@/lib/api/columns';
import { isUniqueViolation } from '@/lib/api/http';
import { SAVE_DAY_CHECKIN_COLUMNS, type DesktopQuickAction } from '@/lib/desktop/schemas';
import type { Json } from '@/types/database';
import {
  errorResult,
  nextOpenMitSlot,
  normalizeMitDrafts,
  okResult,
  summarizeOpenTodayTasks,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';

const PROMOTE_DRAFT_MAX_ATTEMPTS = 4;

export type RitualsAction = Extract<
  DesktopQuickAction,
  { action: 'toggle_habit' | 'save_ritual' | 'save_day_checkin' }
>;

export async function handleRitualsAction(
  ctx: QuickActionContext,
  action: RitualsAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'toggle_habit': {
      const habitId = action.habitId ?? action.habit_id;
      if (!habitId) return errorResult(400, { error: 'Invalid quick action payload' });
      const { data: habit } = await ctx.supabase
        .from('habits')
        .select('id, archived')
        .eq('id', habitId)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (!habit || habit.archived) return errorResult(404, { error: 'Habit not found' });

      const { data: existing } = await ctx.supabase
        .from('habit_logs')
        .select('id, completed')
        .eq('user_id', ctx.userId)
        .eq('habit_id', habitId)
        .eq('day_date', ctx.profile.todayDate)
        .maybeSingle();

      const completed = action.completed ?? !(existing?.completed === true);
      const { data, error } = await ctx.supabase.rpc('toggle_habit_log', {
        p_id: existing?.id ?? crypto.randomUUID(),
        p_habit_id: habitId,
        p_day_date: ctx.profile.todayDate,
        p_completed: completed,
      });
      if (error || !data) throw new Error(error?.message || 'Could not toggle habit');
      return okResult({ log: data });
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
      } = { p_day_date: ctx.profile.todayDate };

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

      const { data, error } = await ctx.supabase.rpc('save_daily_ritual', rpcArgs);
      if (error || !data) throw new Error(error?.message || 'Could not save daily ritual');

      const promotedTasks: unknown[] = [];
      if (action.phase === 'morning' && action.promoteYesterdayDrafts === true) {
        const [
          { data: yesterdayEntry, error: yesterdayError },
          { data: todayTasks, error: tasksError },
        ] = await Promise.all([
          ctx.supabase
            .from('daily_entries')
            .select('tomorrow_mit_drafts')
            .eq('user_id', ctx.userId)
            .eq('day_date', ctx.profile.yesterdayDate)
            .is('deleted_at', null)
            .maybeSingle(),
          ctx.supabase
            .from('tasks')
            .select('id, title, status, is_priority, scheduled_date, priority_slot')
            .eq('user_id', ctx.userId)
            .eq('scheduled_date', ctx.profile.todayDate)
            .in('status', ['todo', 'done']),
        ]);
        if (yesterdayError) throw new Error(yesterdayError.message);
        if (tasksError) throw new Error(tasksError.message);

        const drafts = normalizeMitDrafts(yesterdayEntry?.tomorrow_mit_drafts);
        let { openTitles, occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
          todayTasks ?? [],
          ctx.profile.todayDate,
        );

        const refreshOpenTodayTasks = async () => {
          const { data: refreshed, error: refreshError } = await ctx.supabase
            .from('tasks')
            .select('id, title, status, is_priority, scheduled_date, priority_slot')
            .eq('user_id', ctx.userId)
            .eq('scheduled_date', ctx.profile.todayDate)
            .in('status', ['todo', 'done']);
          if (refreshError) throw new Error(refreshError.message);
          ({ openTitles, occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
            refreshed ?? [],
            ctx.profile.todayDate,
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
            const { data: inserted, error: insertError } = await ctx.supabase
              .from('tasks')
              .insert({
                user_id: ctx.userId,
                title: draft,
                is_priority: true,
                priority_slot: slot,
                scheduled_date: ctx.profile.todayDate,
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

      return okResult({ entry: data, promotedTasks });
    }

    case 'save_day_checkin': {
      if (
        action.dayRating === undefined &&
        action.energyLevel === undefined &&
        action.mood === undefined
      ) {
        return errorResult(400, { error: 'Provide dayRating, energyLevel, or mood.' });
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
      const { data, error } = await ctx.supabase.rpc('save_daily_entry_checked', {
        p_day_date: ctx.profile.todayDate,
        p_fields: fieldsJson as Json,
        p_expected_revision: null as unknown as number,
      });
      if (error || !data) throw new Error(error?.message || 'Could not save day check-in');
      return okResult({ entry: data });
    }
  }
}
