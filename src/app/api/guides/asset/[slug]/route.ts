import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { isGuideAssetSlug } from '@/lib/guides/content';
import { getAuthenticatedOwner } from '@/lib/supabase/auth';

const PRIVATE_NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const ASSETS_DIR = path.join(process.cwd(), 'src', 'assets', 'guides');

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const startedAt = performance.now();

  try {
    const { user } = await getAuthenticatedOwner();
    if (!user) {
      metric('guides.asset_served', 1, { outcome: 'unauthorized' });
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: PRIVATE_NO_STORE },
      );
    }

    const { slug } = await context.params;
    if (!slug || !isGuideAssetSlug(slug)) {
      metric('guides.asset_served', 1, { outcome: 'not_found' });
      return NextResponse.json(
        { error: 'Guide asset not found' },
        { status: 404, headers: PRIVATE_NO_STORE },
      );
    }

    const filePath = path.join(ASSETS_DIR, `${slug}.webp`);
    const bytes = await readFile(filePath);
    metric('guides.asset_served', 1, { outcome: 'success' });

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('Guide asset GET error:', err);
    metric('guides.asset_served', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: 'Failed to load guide asset' },
      { status: 500, headers: PRIVATE_NO_STORE },
    );
  } finally {
    metric('guides.asset_duration_ms', performance.now() - startedAt);
  }
}
