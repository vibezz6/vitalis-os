import crypto from 'node:crypto';
import { metric } from '@vercel/functions';
import { noStoreJson as json, safeApiError } from '@/lib/api/http';
import { shiftDayDate } from '@/lib/analytics/insights';
import {
  buildSnapStoragePath,
  decodeBase64Image,
  DESKTOP_SNAPS_BUCKET,
  DesktopSnapJsonUploadSchema,
  detectImageMimeFromBytes,
  isRedactedSnapMetadata,
  MAX_SNAP_BYTES,
  normalizeSnapMetadata,
  SNAP_DESTINATIONS,
  toDesktopSnapItem,
  type SnapDestination,
} from '@/lib/desktop/snaps';
import { readDesktopFallbackTimeZone, resolveDesktopTimeZone } from '@/lib/desktop/status';
import { formatDateInTimeZone } from '@/lib/format';
import { getDesktopOrSessionOwner, isUuid } from '@/lib/supabase/desktop-auth';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SNAP_COLUMNS =
  'id, user_id, day_date, captured_at, source_app, domain, note, ocr_excerpt, ocr_boxes, dhash, cluster_id, destination, storage_path, mime_type, width, height, byte_size, created_at, updated_at';

function parseDestination(raw: unknown): SnapDestination {
  if (typeof raw === 'string' && (SNAP_DESTINATIONS as readonly string[]).includes(raw)) {
    return raw as SnapDestination;
  }
  return 'web';
}

export async function GET(request: Request) {
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  try {
    const url = new URL(request.url);
    const dateParam = url.searchParams.get('date')?.trim() ?? '';
    const daysParam = Number(url.searchParams.get('days') ?? '');
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? '';
    const rawLimit = Number(url.searchParams.get('limit') ?? '40');
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.round(rawLimit))) : 40;

    let query = auth.supabase
      .from('desktop_snaps')
      .select(SNAP_COLUMNS)
      .eq('user_id', auth.user.id)
      .order('captured_at', { ascending: false })
      .limit(limit);

    if (dateParam) {
      if (!DATE_RE.test(dateParam)) {
        return json({ error: 'Invalid date parameter (expected YYYY-MM-DD)' }, 400);
      }
      query = query.eq('day_date', dateParam);
    } else if (Number.isFinite(daysParam) && daysParam > 0) {
      const clampedDays = Math.min(90, Math.max(1, Math.round(daysParam)));
      const { data: profile } = await auth.supabase
        .from('profiles')
        .select('timezone')
        .eq('id', auth.user.id)
        .maybeSingle();
      const tz = resolveDesktopTimeZone(profile?.timezone, readDesktopFallbackTimeZone(request));
      const todayDate = formatDateInTimeZone(new Date(), tz);
      const startDate = shiftDayDate(todayDate, -(clampedDays - 1));
      query = query.gte('day_date', startDate);
    }

    const { data, error } = await query;
    if (error) {
      return safeApiError(error, 'Could not load snaps.', { status: 500, context: 'desktop/snaps:GET' });
    }

    let items = (data ?? []).map(toDesktopSnapItem);
    if (q) {
      items = items.filter((item) => {
        const hay = `${item.note} ${item.ocrExcerpt ?? ''} ${item.sourceApp} ${item.domain ?? ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    return json({ ok: true, snaps: items });
  } catch (err) {
    return safeApiError(err, 'Could not load snaps.', { status: 500, context: 'desktop/snaps:GET' });
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const source = auth.mode === 'desktop' ? 'desktop' : 'web';

  try {
    const contentType = request.headers.get('content-type') ?? '';
    let snapId: string | undefined;
    let dayDateInput: string | undefined;
    let capturedAtInput: string | undefined;
    let sourceAppInput: string | null | undefined;
    let domainInput: string | null | undefined;
    let noteInput: string | null | undefined;
    let ocrExcerptInput: string | null | undefined;
    let ocrBoxesInput: Array<{ t: string; x: number; y: number; w: number; h: number }> | null = null;
    let dhashInput: string | null = null;
    let clusterIdInput: string | null = null;
    let destination: SnapDestination = source === 'desktop' ? 'journal' : 'web';
    let width = 0;
    let height = 0;
    let imageBuffer: Buffer | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        metric('desktop.snaps.upload', 1, { outcome: 'invalid', source });
        return json({ error: 'Image file is required.' }, 400);
      }
      if (file.size <= 0 || file.size > MAX_SNAP_BYTES) {
        metric('desktop.snaps.upload', 1, { outcome: 'too_large', source });
        return json({ error: 'Screenshot exceeds the 4.5 MB limit.' }, 413);
      }
      imageBuffer = Buffer.from(await file.arrayBuffer());

      const rawId = form.get('id');
      if (typeof rawId === 'string' && rawId.trim()) {
        if (!isUuid(rawId.trim())) {
          return json({ error: 'Invalid snap id.' }, 400);
        }
        snapId = rawId.trim();
      }
      const rawDayDate = form.get('dayDate');
      if (typeof rawDayDate === 'string' && DATE_RE.test(rawDayDate.trim())) {
        dayDateInput = rawDayDate.trim();
      }
      const rawCaptured = form.get('capturedAt');
      if (typeof rawCaptured === 'string' && Number.isFinite(Date.parse(rawCaptured.trim()))) {
        capturedAtInput = rawCaptured.trim();
      }
      sourceAppInput = typeof form.get('sourceApp') === 'string' ? String(form.get('sourceApp')) : 'Web';
      domainInput = typeof form.get('domain') === 'string' ? String(form.get('domain')) : null;
      noteInput = typeof form.get('note') === 'string' ? String(form.get('note')) : '';
      ocrExcerptInput = typeof form.get('ocrExcerpt') === 'string' ? String(form.get('ocrExcerpt')) : null;
      destination = parseDestination(form.get('destination'));
      const rawW = Number(form.get('width') ?? 0);
      const rawH = Number(form.get('height') ?? 0);
      width = Number.isFinite(rawW) && rawW >= 0 ? Math.min(16_384, Math.round(rawW)) : 0;
      height = Number.isFinite(rawH) && rawH >= 0 ? Math.min(16_384, Math.round(rawH)) : 0;
    } else {
      const body = await request.json().catch(() => null);
      const parsed = DesktopSnapJsonUploadSchema.safeParse(body);
      if (!parsed.success) {
        metric('desktop.snaps.upload', 1, { outcome: 'invalid', source });
        return json({ error: 'Invalid screenshot payload.' }, 400);
      }
      const data = parsed.data;
      snapId = data.id;
      dayDateInput = data.dayDate;
      capturedAtInput = data.capturedAt;
      sourceAppInput = data.sourceApp;
      domainInput = data.domain;
      noteInput = data.note;
      ocrExcerptInput = data.ocrExcerpt;
      ocrBoxesInput = data.ocrBoxes ?? null;
      dhashInput = data.dhash ?? null;
      clusterIdInput = data.clusterId ?? null;
      destination = data.destination;
      width = data.width;
      height = data.height;
      imageBuffer = decodeBase64Image(data.imageBase64);
    }

    if (!imageBuffer || imageBuffer.length === 0) {
      metric('desktop.snaps.upload', 1, { outcome: 'invalid', source });
      return json({ error: 'Invalid image data.' }, 400);
    }
    if (imageBuffer.length > MAX_SNAP_BYTES) {
      metric('desktop.snaps.upload', 1, { outcome: 'too_large', source });
      return json({ error: 'Screenshot exceeds the 4.5 MB limit.' }, 413);
    }

    const detectedMime = detectImageMimeFromBytes(imageBuffer);
    if (!detectedMime) {
      metric('desktop.snaps.upload', 1, { outcome: 'invalid', source });
      return json({ error: 'Only JPEG, PNG, and WebP screenshots are supported.' }, 400);
    }

    const meta = normalizeSnapMetadata({
      sourceApp: sourceAppInput,
      domain: domainInput,
      note: noteInput,
      ocrExcerpt: ocrExcerptInput,
    });
    if (isRedactedSnapMetadata(meta.sourceApp, meta.domain)) {
      metric('desktop.snaps.upload', 1, { outcome: 'privacy', source });
      return json({ error: 'Private or password-manager screenshots cannot be synced.' }, 400);
    }

    const { data: profile } = await auth.supabase
      .from('profiles')
      .select('timezone')
      .eq('id', auth.user.id)
      .maybeSingle();
    const tz = resolveDesktopTimeZone(profile?.timezone, readDesktopFallbackTimeZone(request));
    const capturedAt = capturedAtInput ?? new Date().toISOString();
    const dayDate = dayDateInput ?? formatDateInTimeZone(new Date(capturedAt), tz);
    const id = snapId ?? crypto.randomUUID();
    const storagePath = buildSnapStoragePath({
      userId: auth.user.id,
      dayDate,
      snapId: id,
      mimeType: detectedMime,
    });

    const { error: uploadError } = await auth.supabase.storage
      .from(DESKTOP_SNAPS_BUCKET)
      .upload(storagePath, imageBuffer, {
        contentType: detectedMime,
        upsert: true,
        cacheControl: '3600',
      });
    if (uploadError) {
      metric('desktop.snaps.upload', 1, { outcome: 'storage_error', source });
      return safeApiError(uploadError, 'Could not upload screenshot to storage.', {
        status: 500,
        context: 'desktop/snaps:upload',
      });
    }

    const nowIso = new Date().toISOString();
    const { data: saved, error: dbError } = await auth.supabase
      .from('desktop_snaps')
      .upsert(
        {
          id,
          user_id: auth.user.id,
          day_date: dayDate,
          captured_at: capturedAt,
          source_app: meta.sourceApp,
          domain: meta.domain,
          note: meta.note,
          ocr_excerpt: meta.ocrExcerpt,
          ocr_boxes: ocrBoxesInput,
          dhash: dhashInput,
          cluster_id: clusterIdInput,
          destination,
          storage_path: storagePath,
          mime_type: detectedMime,
          width,
          height,
          byte_size: imageBuffer.length,
          updated_at: nowIso,
        },
        { onConflict: 'id' },
      )
      .select(SNAP_COLUMNS)
      .single();

    if (dbError || !saved) {
      await auth.supabase.storage.from(DESKTOP_SNAPS_BUCKET).remove([storagePath]).catch(() => {});
      metric('desktop.snaps.upload', 1, { outcome: 'db_error', source });
      return safeApiError(dbError, 'Could not save screenshot metadata.', {
        status: 500,
        context: 'desktop/snaps:upsert',
      });
    }

    metric('desktop.snaps.upload', 1, { outcome: 'success', source });
    return json({ ok: true, snap: toDesktopSnapItem(saved) }, 201);
  } catch (err) {
    metric('desktop.snaps.upload', 1, { outcome: 'error', source });
    return safeApiError(err, 'Could not save screenshot.', { status: 500, context: 'desktop/snaps:POST' });
  } finally {
    metric('desktop.snaps.duration_ms', performance.now() - startedAt);
  }
}
