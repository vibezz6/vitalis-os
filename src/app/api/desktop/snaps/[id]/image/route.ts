import { NextResponse } from 'next/server';
import { DESKTOP_SNAPS_BUCKET } from '@/lib/desktop/snaps';
import { getDesktopOrSessionOwner, isUuid } from '@/lib/supabase/desktop-auth';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: 'Invalid snap id' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const { data: snap, error: rowError } = await auth.supabase
    .from('desktop_snaps')
    .select('storage_path, mime_type')
    .eq('id', id)
    .eq('user_id', auth.user.id)
    .maybeSingle();

  if (rowError || !snap) {
    return NextResponse.json(
      { error: 'Screenshot not found' },
      { status: 404, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const { data: blob, error: downloadError } = await auth.supabase.storage
    .from(DESKTOP_SNAPS_BUCKET)
    .download(snap.storage_path);

  if (downloadError || !blob) {
    return NextResponse.json(
      { error: 'Screenshot image unavailable' },
      { status: 404, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const bytes = await blob.arrayBuffer();
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      'Content-Type': snap.mime_type || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
