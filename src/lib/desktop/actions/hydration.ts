import { HYDRATION_LOG_COLUMNS } from '@/lib/api/columns';
import { isUniqueViolation } from '@/lib/api/http';
import type { DesktopQuickAction } from '@/lib/desktop/schemas';
import {
  okResult,
  resolveMutationId,
  type QuickActionContext,
  type QuickActionOutcome,
} from '@/lib/desktop/actions/types';

export type HydrationAction = Extract<
  DesktopQuickAction,
  { action: 'hydrate_bottle' | 'hydrate_half' | 'hydrate_undo' }
>;

export async function handleHydrationAction(
  ctx: QuickActionContext,
  action: HydrationAction,
): Promise<QuickActionOutcome> {
  switch (action.action) {
    case 'hydrate_bottle':
    case 'hydrate_half': {
      const amount =
        action.action === 'hydrate_bottle'
          ? ctx.profile.bottleSizeMl
          : Math.max(50, Math.round(ctx.profile.bottleSizeMl / 2));
      const recordId = resolveMutationId({
        explicitId: action.id,
        idempotencyKey: ctx.idempotencyKey,
        userId: ctx.userId,
        scope: action.action,
      });
      const { data, error } = await ctx.supabase
        .from('hydration_logs')
        .insert({
          ...(recordId ? { id: recordId } : {}),
          user_id: ctx.userId,
          day_date: ctx.profile.todayDate,
          amount_ml: amount,
          drink_type: 'water',
        })
        .select(HYDRATION_LOG_COLUMNS)
        .single();
      if (error && recordId && isUniqueViolation(error)) {
        const { data: existing } = await ctx.supabase
          .from('hydration_logs')
          .select(HYDRATION_LOG_COLUMNS)
          .eq('id', recordId)
          .eq('user_id', ctx.userId)
          .maybeSingle();
        if (!existing) throw new Error(error.message || 'Could not log hydration');
        return okResult({ log: existing, deduplicated: true }, true);
      }
      if (error || !data) throw new Error(error?.message || 'Could not log hydration');
      return okResult({ log: data });
    }
    case 'hydrate_undo': {
      const { data: latest } = await ctx.supabase
        .from('hydration_logs')
        .select('id')
        .eq('user_id', ctx.userId)
        .eq('day_date', ctx.profile.todayDate)
        .order('logged_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!latest) {
        return okResult({ deleted: false });
      }
      const { error } = await ctx.supabase
        .from('hydration_logs')
        .delete()
        .eq('id', latest.id)
        .eq('user_id', ctx.userId);
      if (error) throw new Error(error.message);
      return okResult({ deleted: true, id: latest.id });
    }
  }
}
