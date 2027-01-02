import { metric } from '@vercel/functions';
import { noStoreJson as json, safeApiError } from '@/lib/api/http';
import {
  DESKTOP_SNAPS_BUCKET,
  DesktopSnapPatchSchema,
  toDesktopSnapItem,
} from '@/lib/desktop/snaps';
import { getDesktopOrSessionOwner, isUuid } from '@/lib/supabase/desktop-auth';

const SNAP_COLUMNS =
  'id, user_id, day_date, captured_at, source_app, domain, note, ocr_excerpt, ocr_boxes, dhash, cluster_id, destination, storage_path, mime_type, width, height, byte_size, created_at, updated_at';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const { id } = await context.params;
  if (!isUuid(id)) {
    return json({ error: 'Invalid snap id' }, 400);
  }

  const body = await request.json().catch(() => null);
  const parsed = DesktopSnapPatchSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: 'Invalid caption update' }, 400);
  }

  const { data, error } = await auth.supabase
    .from('desktop_snaps')
    .update({
      note: parsed.data.note,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', auth.user.id)
    .select(SNAP_COLUMNS)
    .maybeSingle();

  if (error) {
    return safeApiError(error, 'Could not update screenshot caption.', {
      status: 500,
      context: 'desktop/snaps:PATCH',
    });
  }
  if (!data) {
    return json({ error: 'Screenshot not found' }, 404);
  }
  return json({ ok: true, snap: toDesktopSnapItem(data) });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const { id } = await context.params;
  if (!isUuid(id)) {
    return json({ error: 'Invalid snap id' }, 400);
  }

  const { data: existing, error: findError } = await auth.supabase
    .from('desktop_snaps')
    .select('id, storage_path')
    .eq('id', id)
    .eq('user_id', auth.user.id)
    .maybeSingle();

  if (findError) {
    metric('desktop.snaps.delete', 1, { outcome: 'error' });
    return safeApiError(findError, 'Could not delete screenshot.', {
      status: 500,
      context: 'desktop/snaps:DELETE',
    });
  }
  if (!existing) {
    return json({ ok: true, deleted: false, id });
  }

  const { error: deleteError } = await auth.supabase
    .from('desktop_snaps')
    .delete()
    .eq('id', id)
    .eq('user_id', auth.user.id);

  if (deleteError) {
    metric('desktop.snaps.delete', 1, { outcome: 'error' });
    return safeApiError(deleteError, 'Could not delete screenshot.', {
      status: 500,
      context: 'desktop/snaps:DELETE',
    });
  }

  await auth.supabase.storage
    .from(DESKTOP_SNAPS_BUCKET)
    .remove([existing.storage_path])
    .catch(() => {});

  metric('desktop.snaps.delete', 1, { outcome: 'success' });
  return json({ ok: true, deleted: true, id });
}
