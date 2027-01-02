import { z } from 'zod';
import { sanitizeAppName, sanitizeDomain } from '@/lib/desktop/schemas';
import type { Database } from '@/types/database';
import type { DesktopSnapItem, DesktopSnapOcrBox } from '@/types/os';

export const DESKTOP_SNAPS_BUCKET = 'desktop-snaps';
export const MAX_SNAP_BYTES = 4_500_000;

export const SNAP_ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type SnapMimeType = (typeof SNAP_ALLOWED_MIMES)[number];

export const SNAP_DESTINATIONS = [
  'journal',
  'vault',
  'task',
  'scratchpad',
  'localOnly',
  'web',
] as const;
export type SnapDestination = (typeof SNAP_DESTINATIONS)[number];

const REDACTED_APP_PATTERNS = [
  /1password/i,
  /keychain/i,
  /bitwarden/i,
  /lastpass/i,
  /dashlane/i,
  /keepass/i,
  /passwords/i,
];

const REDACTED_DOMAIN_PATTERNS = [
  /(^|\.)chase\.com$/i,
  /(^|\.)bankofamerica\.com$/i,
  /(^|\.)wellsfargo\.com$/i,
  /(^|\.)citi\.com$/i,
  /(^|\.)capitalone\.com$/i,
  /(^|\.)americanexpress\.com$/i,
  /(^|\.)1password\.com$/i,
  /(^|\.)bitwarden\.com$/i,
];

export function isRedactedSnapMetadata(
  sourceApp: string | null | undefined,
  domain: string | null | undefined,
): boolean {
  const app = (sourceApp ?? '').trim();
  const host = (domain ?? '').trim().toLowerCase();
  if (app && REDACTED_APP_PATTERNS.some((re) => re.test(app))) return true;
  if (host && REDACTED_DOMAIN_PATTERNS.some((re) => re.test(host))) return true;
  return false;
}

export function detectImageMimeFromBytes(bytes: Uint8Array): SnapMimeType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function extensionForSnapMime(mime: SnapMimeType): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

export function buildSnapStoragePath(input: {
  userId: string;
  dayDate: string;
  snapId: string;
  mimeType: SnapMimeType;
}): string {
  return `${input.userId}/${input.dayDate}/${input.snapId}.${extensionForSnapMime(input.mimeType)}`;
}

export const DesktopSnapJsonUploadSchema = z
  .object({
    id: z.string().uuid().optional(),
    dayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    capturedAt: z
      .string()
      .refine((v) => Number.isFinite(Date.parse(v)), { message: 'Invalid capturedAt timestamp' })
      .optional(),
    sourceApp: z.string().trim().max(64).optional(),
    domain: z.string().trim().max(253).nullable().optional(),
    note: z.string().trim().max(2000).optional().default(''),
    ocrExcerpt: z.string().trim().max(2000).nullable().optional(),
    destination: z.enum(SNAP_DESTINATIONS).optional().default('journal'),
    width: z.number().int().min(0).max(16_384).optional().default(0),
    height: z.number().int().min(0).max(16_384).optional().default(0),
    mimeType: z.enum(SNAP_ALLOWED_MIMES).optional(),
    imageBase64: z.string().min(16).max(7_000_000),
    ocrBoxes: z
      .array(
        z.object({
          t: z.string().max(400),
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          w: z.number().min(0).max(1),
          h: z.number().min(0).max(1),
        }),
      )
      .max(250)
      .nullable()
      .optional(),
    dhash: z.string().regex(/^[0-9a-fA-F]{16}$/).nullable().optional(),
    clusterId: z.string().trim().max(80).nullable().optional(),
  })
  .strict();

export const DesktopSnapPatchSchema = z
  .object({
    note: z.string().trim().max(2000),
  })
  .strict();

export function decodeBase64Image(raw: string): Buffer | null {
  const cleaned = raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 6_500_000) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) return null;
  try {
    const buf = Buffer.from(cleaned, 'base64');
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

export function normalizeSnapMetadata(input: {
  sourceApp?: string | null;
  domain?: string | null;
  note?: string | null;
  ocrExcerpt?: string | null;
}) {
  const sourceApp = sanitizeAppName(input.sourceApp ?? '') ?? 'Mac';
  const domain = sanitizeDomain(input.domain ?? null);
  const note = (input.note ?? '').trim().slice(0, 2000);
  const rawOcr = (input.ocrExcerpt ?? '').trim();
  const ocrExcerpt = rawOcr ? rawOcr.slice(0, 2000) : null;
  return { sourceApp, domain, note, ocrExcerpt };
}

type SnapRow = Database['public']['Tables']['desktop_snaps']['Row'];

export function toDesktopSnapItem(
  row: SnapRow & { ocr_boxes?: unknown; dhash?: string | null; cluster_id?: string | null },
): DesktopSnapItem {
  const ocrBoxes = Array.isArray(row.ocr_boxes)
    ? (row.ocr_boxes as unknown as DesktopSnapOcrBox[]).filter(
        (b) =>
          b &&
          typeof b.t === "string" &&
          typeof b.x === "number" &&
          typeof b.y === "number" &&
          typeof b.w === "number" &&
          typeof b.h === "number",
      )
    : null;
  return {
    id: row.id,
    dayDate: row.day_date,
    capturedAt: row.captured_at,
    sourceApp: row.source_app,
    domain: row.domain,
    note: row.note,
    ocrExcerpt: row.ocr_excerpt,
    destination: row.destination,
    mimeType: row.mime_type,
    width: row.width,
    height: row.height,
    byteSize: row.byte_size,
    imageUrl: `/api/desktop/snaps/${row.id}/image`,
    ocrBoxes,
    dhash: row.dhash ?? null,
    clusterId: row.cluster_id ?? null,
  };
}
