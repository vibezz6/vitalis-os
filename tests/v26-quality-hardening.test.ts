import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { noStoreJson } from '@/lib/api/http';
import { fetchMalexMathBridgeSummary } from '@/lib/integrations/malex-math';
import { DEFAULT_LOCK_IN_PRESETS } from '@/lib/lockin/presets';
import { searchOS } from '@/lib/os/search';
import { isDesktopAuthBypass } from '@/proxy';
import { FIXTURE_TODAY, FIXTURE_USER_ID, makeOsPayload } from './fixtures/os-payload';

const ROOT = path.resolve(__dirname, '..');

describe('MalexOS v2.6 quality, 24/7 stability & backend hardening', () => {
  const prevMathUrl = process.env.MALEX_MATH_SUPABASE_URL;
  const prevMathKey = process.env.MALEX_MATH_SUPABASE_SERVICE_KEY;
  const prevMathUser = process.env.MALEX_MATH_USER_ID;

  afterEach(() => {
    if (prevMathUrl === undefined) delete process.env.MALEX_MATH_SUPABASE_URL;
    else process.env.MALEX_MATH_SUPABASE_URL = prevMathUrl;
    if (prevMathKey === undefined) delete process.env.MALEX_MATH_SUPABASE_SERVICE_KEY;
    else process.env.MALEX_MATH_SUPABASE_SERVICE_KEY = prevMathKey;
    if (prevMathUser === undefined) delete process.env.MALEX_MATH_USER_ID;
    else process.env.MALEX_MATH_USER_ID = prevMathUser;
  });

  it('noStoreJson emits private, no-store for numeric status and init objects', async () => {
    const created = noStoreJson({ ok: true }, 201);
    expect(created.status).toBe(201);
    expect(created.headers.get('cache-control')).toBe('private, no-store');
    expect(await created.json()).toEqual({ ok: true });

    const withInit = noStoreJson({ error: 'conflict' }, { status: 409, headers: { 'X-Test': '1' } });
    expect(withInit.status).toBe(409);
    expect(withInit.headers.get('cache-control')).toBe('private, no-store');
    expect(withInit.headers.get('x-test')).toBe('1');
  });

  it('fetchMalexMathBridgeSummary enforces hard deadline timeout without throwing or hanging', async () => {
    process.env.MALEX_MATH_SUPABASE_URL = 'https://example.supabase.co';
    process.env.MALEX_MATH_SUPABASE_SERVICE_KEY = 'sb_secret_test';
    process.env.MALEX_MATH_USER_ID = FIXTURE_USER_ID;

    let aborted = false;
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        });
      });

    const started = Date.now();
    const summary = await fetchMalexMathBridgeSummary({
      recoveryScore: 80,
      timeoutMs: 120,
      fetchImpl: hangingFetch,
    });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(aborted).toBe(true);
    expect(summary.configured).toBe(true);
    expect(summary.connected).toBe(false);
    expect(summary.reason).toBe('timeout');
    expect(summary.guidance.suggestedBlockMin).toBeGreaterThan(0);
  });

  it('fetchMalexMathBridgeSummary degrades gracefully on upstream 5xx errors without throwing', async () => {
    process.env.MALEX_MATH_SUPABASE_URL = 'https://example.supabase.co';
    process.env.MALEX_MATH_SUPABASE_SERVICE_KEY = 'sb_secret_test';
    process.env.MALEX_MATH_USER_ID = FIXTURE_USER_ID;

    const failingFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'upstream unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });

    const summary = await fetchMalexMathBridgeSummary({
      recoveryScore: 42,
      timeoutMs: 1_000,
      fetchImpl: failingFetch,
    });
    expect(summary.configured).toBe(true);
    expect(summary.connected).toBe(false);
    expect(summary.reason).toBeTruthy();
  });

  it('searchOS routes saved links directly to /journal?tab=saved', () => {
    const payload = makeOsPayload({
      vaultItems: [
        {
          id: 'link-1',
          user_id: FIXTURE_USER_ID,
          title: 'Calculus Chain Rule Notes',
          url: 'https://malex-app.vercel.app',
          kind: 'reference',
          status: 'queued',
          notes: 'Review before exam',
          goal_id: null,
          sort_order: 0,
          next_review_date: null,
          review_stage: 0,
          started_at: null,
          completed_at: null,
          completed_day_date: null,
          deleted_at: null,
          takeaway: null,
          created_at: `${FIXTURE_TODAY}T10:00:00.000Z`,
          updated_at: `${FIXTURE_TODAY}T10:00:00.000Z`,
        },
      ],
    });

    const hits = searchOS(payload, 'Chain Rule');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.href).toBe('/journal?tab=saved');
  });

  it('enforces Cache-Control: private, no-store on all personal CRUD API routes', () => {
    const personalRoutes = [
      'benchmarks',
      'body-metrics',
      'commitments',
      'decisions',
      'exercises',
      'experiments',
      'focus',
      'goals',
      'habits',
      'habits/logs',
      'hydration',
      'journal',
      'profile',
      'reviews',
      'scratchpad',
      'sleep/sanctuary',
      'study',
      'tasks',
      'templates',
      'vault',
      'workouts',
    ];

    for (const route of personalRoutes) {
      const content = fs.readFileSync(path.join(ROOT, 'src/app/api', route, 'route.ts'), 'utf8');
      expect(content, `${route} must use noStoreJson or private, no-store`).toMatch(
        /noStoreJson|private,\s*no-store/,
      );
    }
  });

  it('keeps deleted dead legacy components absent from the repository', () => {
    const deleted = [
      'src/components/MacDayGlanceCard.tsx',
      'src/components/StudyQuickLogger.tsx',
      'src/components/TodayGlanceCard.tsx',
      'src/components/journal/MacWorkdayTimeline.tsx',
      'src/components/today/FocusBar.tsx',
      'src/components/today/VaultPanel.tsx',
      'desktop/MalexOS/Sources/MalexOSCore/HUD/FloatingFocusPillController.swift',
    ];
    for (const rel of deleted) {
      expect(fs.existsSync(path.join(ROOT, rel)), `${rel} should stay deleted`).toBe(false);
    }
  });

  it('has zero stale /today?view=vault outbound links in src/', () => {
    const checkFiles = [
      'src/app/capture/page.tsx',
      'src/app/settings/page.tsx',
      'src/components/QuickCapturePalette.tsx',
      'src/lib/os/search.ts',
    ];
    for (const rel of checkFiles) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content, `${rel} must link to /journal?tab=saved instead of /today?view=vault`).not.toContain(
        '/today?view=vault',
      );
    }
  });

  it('allows native Mac Bearer auth bypass in proxy.ts for /api/profile and /api/focus only with desktop token', () => {
    expect(isDesktopAuthBypass('/api/profile', 'PATCH', 'Bearer mlxd_live_token_123456')).toBe(true);
    expect(isDesktopAuthBypass('/api/focus', 'PUT', 'Bearer mlxd_live_token_123456')).toBe(true);
    expect(isDesktopAuthBypass('/api/profile', 'PATCH', null)).toBe(false);
    expect(isDesktopAuthBypass('/api/profile', 'PATCH', 'Bearer not-a-desktop-token')).toBe(false);
  });

  it('contains zero trading presets or references in default Lock-In presets', () => {
    for (const preset of DEFAULT_LOCK_IN_PRESETS) {
      expect(preset.key.toLowerCase()).not.toContain('trading');
      expect(preset.label.toLowerCase()).not.toContain('trading');
    }
    expect(DEFAULT_LOCK_IN_PRESETS.map((p) => p.key)).toEqual([
      'malex-math',
      'khan-academy',
      'ged-prep',
      'coding',
      'reading',
    ]);
  });
});
