import { STUDY_SESSION_COLUMNS } from '@/lib/api/columns';
import { isUniqueViolation, isUuid } from '@/lib/api/http';
import { focusTimeOfDay } from '@/lib/desktop/status';
import type { DesktopQuickAction } from '@/lib/desktop/schemas';
import { elapsedFocusMs } from '@/lib/focus/clock';
import { formatDateInTimeZone } from '@/lib/format';
import type { Json } from '@/types/database';
import type { ActiveFocusSession } from '@/types/os';
import {
  errorResult,
  okResult,
  persistFocus,
  resolveMutationId,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';

export type FocusAction = Extract<
  DesktopQuickAction,
  {
    action:
      | 'focus_start'
      | 'focus_pause'
      | 'focus_resume'
      | 'focus_extend'
      | 'focus_stop'
      | 'log_untracked_focus';
  }
>;

async function findExistingStudySession(
  ctx: QuickActionContext,
  sessionId: string,
) {
  const { data } = await ctx.supabase
    .from('study_sessions')
    .select(STUDY_SESSION_COLUMNS)
    .eq('id', sessionId)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  return data;
}

export async function handleFocusAction(
  ctx: QuickActionContext,
  action: FocusAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'focus_start': {
      const derivedId = resolveMutationId({
        idempotencyKey: ctx.idempotencyKey,
        userId: ctx.userId,
        scope: 'focus_start',
      });
      if (ctx.profile.activeFocus) {
        if (derivedId && ctx.profile.activeFocus.id === derivedId) {
          return okResult({ activeFocus: ctx.profile.activeFocus, deduplicated: true }, true);
        }
        return errorResult(409, {
          error: 'A focus session is already running. Stop it before starting a new one.',
        });
      }
      const session: ActiveFocusSession = {
        id: derivedId ?? crypto.randomUUID(),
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
      await persistFocus(ctx.supabase, ctx.userId, session);
      return okResult({ activeFocus: session });
    }

    case 'focus_pause': {
      if (!ctx.profile.activeFocus) {
        return errorResult(400, { error: 'No active focus session.' });
      }
      if (ctx.profile.activeFocus.pausedAt) {
        return okResult({ activeFocus: ctx.profile.activeFocus });
      }
      const next: ActiveFocusSession = {
        ...ctx.profile.activeFocus,
        accumulatedMs: elapsedFocusMs(ctx.profile.activeFocus),
        pausedAt: new Date().toISOString(),
      };
      await persistFocus(ctx.supabase, ctx.userId, next);
      return okResult({ activeFocus: next });
    }

    case 'focus_resume': {
      if (!ctx.profile.activeFocus) {
        return errorResult(400, { error: 'No active focus session.' });
      }
      if (!ctx.profile.activeFocus.pausedAt) {
        return okResult({ activeFocus: ctx.profile.activeFocus });
      }
      const next: ActiveFocusSession = {
        ...ctx.profile.activeFocus,
        startedAt: new Date().toISOString(),
        pausedAt: null,
      };
      await persistFocus(ctx.supabase, ctx.userId, next);
      return okResult({ activeFocus: next });
    }

    case 'focus_extend': {
      if (!ctx.profile.activeFocus) {
        return errorResult(400, { error: 'No active focus session.' });
      }
      if (
        ctx.profile.activeFocus.mode === 'stopwatch' ||
        ctx.profile.activeFocus.plannedMin == null
      ) {
        return errorResult(400, {
          error: 'Only countdown and pomodoro sessions can be extended.',
        });
      }
      if (ctx.profile.activeFocus.plannedMin + action.minutes > 720) {
        return errorResult(400, { error: 'Focus cannot exceed 720 minutes.' });
      }
      const next: ActiveFocusSession = {
        ...ctx.profile.activeFocus,
        plannedMin: ctx.profile.activeFocus.plannedMin + action.minutes,
      };
      await persistFocus(ctx.supabase, ctx.userId, next);
      return okResult({ activeFocus: next });
    }

    case 'focus_stop': {
      const idempotentSessionId = resolveMutationId({
        idempotencyKey: ctx.idempotencyKey,
        userId: ctx.userId,
        scope: 'focus_stop',
      });

      if (idempotentSessionId) {
        const existing = await findExistingStudySession(ctx, idempotentSessionId);
        if (existing) {
          if (ctx.profile.activeFocus?.id === idempotentSessionId) {
            await persistFocus(ctx.supabase, ctx.userId, null);
          }
          return okResult({ session: existing, deduplicated: true }, true);
        }
      }

      if (!ctx.profile.activeFocus) {
        if (ctx.idempotencyKey && isUuid(ctx.idempotencyKey)) {
          const existingByRawKey = await findExistingStudySession(ctx, ctx.idempotencyKey);
          if (existingByRawKey) {
            return okResult({ session: existingByRawKey, deduplicated: true }, true);
          }
        }
        return errorResult(400, { error: 'No active focus session.' });
      }

      const current = ctx.profile.activeFocus;
      const elapsedMs =
        action.verifiedSec != null ? action.verifiedSec * 1000 : elapsedFocusMs(current);
      const durationMin = Math.max(1, Math.min(720, Math.round(elapsedMs / 60_000)));
      const startedValid = Number.isFinite(Date.parse(current.startedAt));
      const sessionDayDate = startedValid
        ? formatDateInTimeZone(current.startedAt, ctx.profile.timezone)
        : ctx.profile.todayDate;
      const targetSessionId = idempotentSessionId ?? (isUuid(current.id) ? current.id : undefined);

      const { data, error } = await ctx.supabase
        .from('study_sessions')
        .insert({
          ...(targetSessionId ? { id: targetSessionId } : {}),
          user_id: ctx.userId,
          day_date: sessionDayDate,
          subject: current.subject,
          duration_min: durationMin,
          started_at: new Date(Date.now() - elapsedMs).toISOString(),
          time_of_day: startedValid ? focusTimeOfDay(current.startedAt, ctx.profile.timezone) : null,
          focus_rating: action.focusRating ?? null,
          notes: action.notes ?? null,
          kind: current.kind,
          task_id: current.taskId,
          goal_id: current.goalId ?? null,
          mode: current.mode,
          planned_min: current.plannedMin,
          is_lock_in: action.isLockIn ?? current.isLockIn ?? false,
          verified_sec:
            action.verifiedSec ??
            (action.isLockIn || current.isLockIn ? Math.round(elapsedMs / 1000) : null),
          trimmed_idle_sec: action.trimmedIdleSec ?? 0,
          idle_pauses: action.idlePauses ?? 0,
          preset_key: action.presetKey ?? current.presetKey ?? null,
          app_breakdown: (action.appBreakdown ?? null) as unknown as Json,
        })
        .select(STUDY_SESSION_COLUMNS)
        .single();

      if (error && isUniqueViolation(error)) {
        if (!targetSessionId) throw new Error(error.message || 'Could not save focus session');
        const existing = await findExistingStudySession(ctx, targetSessionId);
        if (!existing) throw new Error(error.message || 'Could not save focus session');
        await persistFocus(ctx.supabase, ctx.userId, null);
        return okResult({ session: existing, deduplicated: true }, true);
      }
      if (error || !data) throw new Error(error?.message || 'Could not save focus session');
      await persistFocus(ctx.supabase, ctx.userId, null);
      return okResult({ session: data });
    }

    case 'log_untracked_focus': {
      const nowIso = new Date().toISOString();
      const recordId = resolveMutationId({
        explicitId: action.id,
        idempotencyKey: ctx.idempotencyKey,
        userId: ctx.userId,
        scope: 'log_untracked_focus',
      });
      const { data, error } = await ctx.supabase
        .from('study_sessions')
        .insert({
          ...(recordId ? { id: recordId } : {}),
          user_id: ctx.userId,
          day_date: ctx.profile.todayDate,
          subject: action.subject,
          duration_min: action.durationMin,
          started_at: new Date(Date.now() - action.durationMin * 60_000).toISOString(),
          time_of_day: focusTimeOfDay(nowIso, ctx.profile.timezone),
          kind: 'deep_work',
          mode: 'stopwatch',
          notes: action.notes ?? 'Harvested from Mac deep work',
        })
        .select(STUDY_SESSION_COLUMNS)
        .single();
      if (error && recordId && isUniqueViolation(error)) {
        const existing = await findExistingStudySession(ctx, recordId);
        if (!existing) throw new Error(error.message || 'Could not log untracked focus');
        return okResult({ session: existing, deduplicated: true }, true);
      }
      if (error || !data) throw new Error(error?.message || 'Could not log untracked focus');
      return okResult({ session: data });
    }
  }
}
