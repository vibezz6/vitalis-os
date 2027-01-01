import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GUIDE_ASSET_SLUGS,
  GUIDE_CHAPTERS,
  KEYBOARD_SHORTCUTS,
  guideAssetUrl,
  isGuideAssetSlug,
} from '@/lib/guides/content';

const { mockGetAuthenticatedOwner } = vi.hoisted(() => ({
  mockGetAuthenticatedOwner: vi.fn(),
}));

vi.mock('@/lib/supabase/auth', () => ({
  getAuthenticatedOwner: mockGetAuthenticatedOwner,
}));

vi.mock('@vercel/functions', () => ({
  metric: vi.fn(),
}));

import { GET as getGuideAsset } from '@/app/api/guides/asset/[slug]/route';

const REPO_ROOT = process.cwd();
const ASSETS_DIR = path.join(REPO_ROOT, 'src', 'assets', 'guides');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

describe('v2.11 — Guides Manifest, Privacy & Authenticated Asset Route', () => {
  beforeEach(() => {
    mockGetAuthenticatedOwner.mockReset();
  });

  it('has every manifest asset on disk in src/assets/guides and zero leaks in public/', () => {
    expect(GUIDE_ASSET_SLUGS.length).toBeGreaterThanOrEqual(20);

    for (const slug of GUIDE_ASSET_SLUGS) {
      const filePath = path.join(ASSETS_DIR, `${slug}.webp`);
      expect(existsSync(filePath), `Missing guide asset: ${filePath}`).toBe(true);
      expect(guideAssetUrl(slug)).toBe(`/api/guides/asset/${slug}`);
      expect(guideAssetUrl(slug)).not.toMatch(/\.(webp|png|jpg|jpeg)$/i);
    }

    const publicEntries = existsSync(PUBLIC_DIR) ? readdirSync(PUBLIC_DIR) : [];
    for (const slug of GUIDE_ASSET_SLUGS) {
      expect(publicEntries).not.toContain(`${slug}.webp`);
      expect(publicEntries).not.toContain(`${slug}.png`);
    }
    expect(existsSync(path.join(PUBLIC_DIR, 'guides'))).toBe(false);
  });

  it('references only allowlisted asset slugs across all 6 chapters and respects product invariants', () => {
    expect(GUIDE_CHAPTERS.length).toBe(6);
    expect(KEYBOARD_SHORTCUTS.length).toBeGreaterThanOrEqual(8);

    const referenced = new Set<string>();
    for (const chapter of GUIDE_CHAPTERS) {
      for (const figure of chapter.figures) {
        expect(isGuideAssetSlug(figure.slug)).toBe(true);
        referenced.add(figure.slug);
      }
    }
    expect(referenced.size).toBe(GUIDE_ASSET_SLUGS.length);

    const contentSource = readFileSync(
      path.join(REPO_ROOT, 'src/lib/guides/content.ts'),
      'utf8',
    );
    expect(contentSource).not.toMatch(/\bBose\b/i);
    expect(contentSource).not.toMatch(/Room-Gym/i);
    expect(contentSource).not.toMatch(/\bTrading\b/i);
  });

  it('returns 401 with private, no-store when unauthenticated', async () => {
    mockGetAuthenticatedOwner.mockResolvedValue({ supabase: {}, user: null });

    const res = await getGuideAsset(new Request('http://localhost/api/guides/asset/home'), {
      params: Promise.resolve({ slug: 'home' }),
    });

    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rejects traversal and unknown slugs with 404 when authenticated', async () => {
    mockGetAuthenticatedOwner.mockResolvedValue({
      supabase: {},
      user: { id: 'owner-1', email: 'alex@example.com' },
    });

    for (const badSlug of ['../package.json', 'home.webp', 'nonexistent', '../../.env']) {
      const res = await getGuideAsset(
        new Request(`http://localhost/api/guides/asset/${encodeURIComponent(badSlug)}`),
        { params: Promise.resolve({ slug: badSlug }) },
      );
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it('serves authenticated WebP bytes with private caching headers for valid slugs', async () => {
    mockGetAuthenticatedOwner.mockResolvedValue({
      supabase: {},
      user: { id: 'owner-1', email: 'alex@example.com' },
    });

    const res = await getGuideAsset(new Request('http://localhost/api/guides/asset/home'), {
      params: Promise.resolve({ slug: 'home' }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
  });

  it('wires "See Guides" into Settings for both Standard and Simple Mode', () => {
    const sharedSrc = readFileSync(
      path.join(REPO_ROOT, 'src/features/settings/settingsShared.tsx'),
      'utf8',
    );
    const cardSrc = readFileSync(
      path.join(REPO_ROOT, 'src/features/settings/GuidesSettingsCard.tsx'),
      'utf8',
    );
    const pageSrc = readFileSync(
      path.join(REPO_ROOT, 'src/app/settings/page.tsx'),
      'utf8',
    );

    expect(sharedSrc).toContain("{ id: 'guides', label: 'Guides' }");
    expect(cardSrc).toContain('See Guides');
    expect(cardSrc).toContain('href="/guides"');
    expect(pageSrc).toContain('<GuidesSettingsCard />');
    // Mounted before the simpleMode conditional branch so both modes see it
    expect(pageSrc.indexOf('<GuidesSettingsCard />')).toBeLessThan(
      pageSrc.indexOf('{simpleMode ? ('),
    );
  });
});
