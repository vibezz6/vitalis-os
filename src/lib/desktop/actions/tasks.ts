import { TASK_COLUMNS } from '@/lib/api/columns';
import { isUniqueViolation } from '@/lib/api/http';
import type { DesktopQuickAction } from '@/lib/desktop/schemas';
import {
  removeUntouchedWeeklySpawn,
  spawnNextWeeklyTask,
} from '@/lib/tasks/weekly-recurrence';
import {
  compareMitOrder,
  errorResult,
  nextOpenMitSlot,
  okResult,
  resolveMutationId,
  summarizeOpenTodayTasks,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';

const PROMOTE_DRAFT_MAX_ATTEMPTS = 4;

export type TasksAction = Extract<
  DesktopQuickAction,
  {
    action:
      | 'capture_task'
      | 'complete_task'
      | 'promote_task_mit'
      | 'delete_task'
      | 'trim_mits_to_slot_1';
  }
>;

export async function handleTasksAction(
  ctx: QuickActionContext,
  action: TasksAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'capture_task': {
      const recordId = resolveMutationId({
        explicitId: action.id,
        idempotencyKey: ctx.idempotencyKey,
        userId: ctx.userId,
        scope: 'capture_task',
      });

      if (action.isPriority !== true) {
        const { data, error } = await ctx.supabase
          .from('tasks')
          .insert({
            ...(recordId ? { id: recordId } : {}),
            user_id: ctx.userId,
            title: action.title,
            scheduled_date: ctx.profile.todayDate,
          })
          .select(TASK_COLUMNS)
          .single();
        if (error && recordId && isUniqueViolation(error)) {
          const { data: existing } = await ctx.supabase
            .from('tasks')
            .select(TASK_COLUMNS)
            .eq('id', recordId)
            .eq('user_id', ctx.userId)
            .maybeSingle();
          if (!existing) throw new Error(error.message || 'Could not create task');
          return okResult({ task: existing, deduplicated: true }, true);
        }
        if (error || !data) throw new Error(error?.message || 'Could not create task');
        return okResult({ task: data });
      }

      if (recordId) {
        const { data: existing } = await ctx.supabase
          .from('tasks')
          .select(TASK_COLUMNS)
          .eq('id', recordId)
          .eq('user_id', ctx.userId)
          .maybeSingle();
        if (existing) {
          return okResult({ task: existing, deduplicated: true }, true);
        }
      }

      const loadTodayMitTasks = async () => {
        const { data: todayTasks, error: tasksError } = await ctx.supabase
          .from('tasks')
          .select('id, title, status, is_priority, scheduled_date, priority_slot')
          .eq('user_id', ctx.userId)
          .eq('scheduled_date', ctx.profile.todayDate)
          .in('status', ['todo', 'done']);
        if (tasksError) throw new Error(tasksError.message);
        return todayTasks ?? [];
      };

      const mitSlotsFull = () =>
        errorResult(409, {
          ok: false,
          error: 'All 3 MIT slots are taken for today.',
          code: 'mit_slots_full',
        });

      let todayTasks = await loadTodayMitTasks();
      let { occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
        todayTasks,
        ctx.profile.todayDate,
      );
      if (openMitCount >= 3 || nextOpenMitSlot(occupiedSlots) == null) {
        return mitSlotsFull();
      }

      let created: unknown = null;
      let deduplicated = false;
      for (let attempt = 0; attempt < PROMOTE_DRAFT_MAX_ATTEMPTS; attempt += 1) {
        const slot = nextOpenMitSlot(occupiedSlots);
        if (slot == null || openMitCount >= 3) {
          return mitSlotsFull();
        }
        const { data, error } = await ctx.supabase
          .from('tasks')
          .insert({
            ...(recordId ? { id: recordId } : {}),
            user_id: ctx.userId,
            title: action.title,
            is_priority: true,
            priority_slot: slot,
            scheduled_date: ctx.profile.todayDate,
          })
          .select(TASK_COLUMNS)
          .single();
        if (!error && data) {
          created = data;
          break;
        }
        if (error && recordId && isUniqueViolation(error)) {
          const { data: existing } = await ctx.supabase
            .from('tasks')
            .select(TASK_COLUMNS)
            .eq('id', recordId)
            .eq('user_id', ctx.userId)
            .maybeSingle();
          if (existing) {
            created = existing;
            deduplicated = true;
            break;
          }
        }
        if (!isUniqueViolation(error)) {
          throw new Error(error?.message || 'Could not create task');
        }
        todayTasks = await loadTodayMitTasks();
        ({ occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
          todayTasks,
          ctx.profile.todayDate,
        ));
      }

      if (!created) {
        if (openMitCount >= 3 || nextOpenMitSlot(occupiedSlots) == null) {
          return mitSlotsFull();
        }
        throw new Error('Could not create task');
      }
      return okResult(
        deduplicated ? { task: created, deduplicated: true } : { task: created },
        deduplicated,
      );
    }

    case 'complete_task': {
      const { data, error } = await ctx.supabase.rpc('complete_task', {
        p_task_id: action.taskId,
        p_done: action.done,
        p_completed_day_date: ctx.profile.todayDate,
      });
      if (error) {
        if (error.code === 'P0002') return errorResult(404, { error: 'Task not found' });
        throw new Error(error.message);
      }
      if (!data) return errorResult(404, { error: 'Task not found' });
      let spawnedTask = null;
      let removedSpawnId: string | null = null;
      if (data.recur_rule === 'weekly') {
        if (action.done) {
          spawnedTask = await spawnNextWeeklyTask(ctx.supabase, ctx.userId, data);
        } else {
          removedSpawnId = await removeUntouchedWeeklySpawn(
            ctx.supabase,
            ctx.userId,
            data,
            ctx.profile.todayDate,
          );
        }
      }
      return okResult({ task: data, spawnedTask, removedSpawnId });
    }

    case 'trim_mits_to_slot_1': {
      const { data: openMits, error } = await ctx.supabase
        .from('tasks')
        .select('id, priority_slot, created_at')
        .eq('user_id', ctx.userId)
        .eq('status', 'todo')
        .eq('is_priority', true)
        .eq('scheduled_date', ctx.profile.todayDate);
      if (error) throw new Error(error.message);
      const ranked = [...(openMits ?? [])].sort(compareMitOrder);
      const kept = ranked[0] ?? null;
      const demoted = ranked.slice(1);
      const demotedIds = demoted.map((task) => task.id);
      if (demotedIds.length > 0) {
        const { error: updateError } = await ctx.supabase
          .from('tasks')
          .update({ is_priority: false, priority_slot: null })
          .eq('user_id', ctx.userId)
          .in('id', demotedIds);
        if (updateError) throw new Error(updateError.message);
      }
      if (kept && kept.priority_slot !== 1) {
        const { error: keepError } = await ctx.supabase
          .from('tasks')
          .update({ is_priority: true, priority_slot: 1 })
          .eq('id', kept.id)
          .eq('user_id', ctx.userId);
        if (keepError) throw new Error(keepError.message);
      }
      return okResult({ keptId: kept?.id ?? null, demotedIds });
    }

    case 'promote_task_mit': {
      const { data: existing, error: fetchError } = await ctx.supabase
        .from('tasks')
        .select('id, title, status, is_priority, scheduled_date, priority_slot')
        .eq('id', action.taskId)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (fetchError) throw new Error(fetchError.message);
      if (!existing || existing.status === 'archived') {
        return errorResult(404, { error: 'Task not found' });
      }

      if (!action.isPriority) {
        const { data: updated, error: updateError } = await ctx.supabase
          .from('tasks')
          .update({ is_priority: false, priority_slot: null })
          .eq('id', action.taskId)
          .eq('user_id', ctx.userId)
          .select(TASK_COLUMNS)
          .single();
        if (updateError || !updated) {
          throw new Error(updateError?.message || 'Could not update task');
        }
        return okResult({ task: updated });
      }

      if (existing.is_priority === true && existing.scheduled_date === ctx.profile.todayDate) {
        const { data: current } = await ctx.supabase
          .from('tasks')
          .select(TASK_COLUMNS)
          .eq('id', action.taskId)
          .eq('user_id', ctx.userId)
          .maybeSingle();
        return okResult({ task: current ?? existing });
      }

      const loadTodayMitTasks = async () => {
        const { data: todayTasks, error: tasksError } = await ctx.supabase
          .from('tasks')
          .select('id, title, status, is_priority, scheduled_date, priority_slot')
          .eq('user_id', ctx.userId)
          .eq('scheduled_date', ctx.profile.todayDate)
          .in('status', ['todo', 'done']);
        if (tasksError) throw new Error(tasksError.message);
        return todayTasks ?? [];
      };

      const mitSlotsFull = () =>
        errorResult(409, {
          ok: false,
          error: 'All 3 MIT slots are taken for today.',
          code: 'mit_slots_full',
        });

      for (let attempt = 0; attempt < PROMOTE_DRAFT_MAX_ATTEMPTS; attempt += 1) {
        const todayTasks = await loadTodayMitTasks();
        const { occupiedSlots, openMitCount } = summarizeOpenTodayTasks(
          todayTasks,
          ctx.profile.todayDate,
        );
        const slot = nextOpenMitSlot(occupiedSlots);
        if (openMitCount >= 3 || slot == null) {
          return mitSlotsFull();
        }
        const { data: updated, error: updateError } = await ctx.supabase
          .from('tasks')
          .update({
            is_priority: true,
            priority_slot: slot,
            scheduled_date: ctx.profile.todayDate,
          })
          .eq('id', action.taskId)
          .eq('user_id', ctx.userId)
          .select(TASK_COLUMNS)
          .single();
        if (!updateError && updated) {
          return okResult({ task: updated });
        }
        if (!isUniqueViolation(updateError)) {
          throw new Error(updateError?.message || 'Could not promote task to MIT');
        }
      }
      return mitSlotsFull();
    }

    case 'delete_task': {
      const { data: archived, error: archiveError } = await ctx.supabase
        .from('tasks')
        .update({
          status: 'archived',
          is_priority: false,
          priority_slot: null,
        })
        .eq('id', action.taskId)
        .eq('user_id', ctx.userId)
        .select('id, status')
        .maybeSingle();
      if (archiveError) throw new Error(archiveError.message);
      if (!archived) {
        return errorResult(404, { error: 'Task not found' });
      }
      return okResult({ deleted: true, id: archived.id });
    }
  }
}
