import { describe, expect, it } from 'vitest';
import { isDesktopBearerAuthHeader } from '@/lib/supabase/desktop-auth';
import {
  DesktopQuickActionSchema,
  DesktopTelemetrySchema,
  hasForbiddenPrivacyKey,
  normalizeTelemetryBlocks,
  sanitizeDomain,
} from '@/lib/desktop/schemas';
import { suggestedWindDownAt, zonedLocalToUtc } from '@/lib/desktop/status';
import { formatDateInTimeZone, getHourInTimeZone } from '@/lib/format';
import { DESKTOP_BEARER_PATHS, isDesktopAuthBypass } from '@/proxy';

const SAMPLE_UUID = '11111111-1111-4111-8111-111111111111';
const HABIT_UUID = '22222222-2222-4222-8222-222222222222';

const VALID_TOKEN = 'a'.repeat(24);
const VALID_BEARER = `Bearer ${VALID_TOKEN}`;

function sampleBlock(overrides: Record<string, unknown> = {}) {
  return {
    started_at: '2026-12-31T15:00:00.000Z',
    ended_at: '2026-12-31T15:05:00.000Z',
    category: 'deep_work',
    app_name: 'Cursor',
    domain: 'github.com',
    context_switches: 2,
    ...overrides,
  };
}

describe('isDesktopBearerAuthHeader', () => {
  it('accepts a compact Bearer JWT-shaped token', () => {
    expect(isDesktopBearerAuthHeader(VALID_BEARER)).toBe(true);
    expect(
      isDesktopBearerAuthHeader(
        'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature',
      ),
    ).toBe(true);
  });

  it('rejects missing, spaced, short, or illegal tokens', () => {
    expect(isDesktopBearerAuthHeader(null)).toBe(false);
    expect(isDesktopBearerAuthHeader('')).toBe(false);
    expect(isDesktopBearerAuthHeader(`Bearer  ${VALID_TOKEN}`)).toBe(false);
    expect(isDesktopBearerAuthHeader(`bearer ${VALID_TOKEN}`)).toBe(false);
    expect(isDesktopBearerAuthHeader('Bearer short')).toBe(false);
    expect(isDesktopBearerAuthHeader(`Bearer ${VALID_TOKEN} extra`)).toBe(false);
    expect(isDesktopBearerAuthHeader(`Bearer ${'a'.repeat(19)}`)).toBe(false);
    expect(isDesktopBearerAuthHeader(`Token ${VALID_TOKEN}`)).toBe(false);
  });
});

describe('privacy-forbidden telemetry keys', () => {
  it('rejects screenshot, window_title, url, and ocr anywhere in the payload', () => {
    expect(hasForbiddenPrivacyKey({ blocks: [{ screenshot: 'nope' }] })).toBe('screenshot');
    expect(hasForbiddenPrivacyKey({ nested: { window_title: 'Inbox' } })).toBe('window_title');
    expect(hasForbiddenPrivacyKey({ blocks: [{ url: 'https://example.com' }] })).toBe('url');
    expect(hasForbiddenPrivacyKey({ ocr: 'secret text' })).toBe('ocr');
    expect(hasForbiddenPrivacyKey({ blocks: [sampleBlock()] })).toBeNull();
  });
});

describe('sanitizeDomain', () => {
  it('keeps a lowercased hostname and strips www, path, query, and port', () => {
    expect(sanitizeDomain('https://www.GitHub.com/clawbot/malex?tab=1')).toBe('github.com');
    expect(sanitizeDomain('WWW.Example.COM:443/path')).toBe('example.com');
    expect(sanitizeDomain('docs.google.com')).toBe('docs.google.com');
  });

  it('rejects whitespace, empty, and invalid hosts', () => {
    expect(sanitizeDomain('not a host')).toBeNull();
    expect(sanitizeDomain('')).toBeNull();
    expect(sanitizeDomain('localhost')).toBeNull();
    expect(sanitizeDomain(null)).toBeNull();
  });
});

describe('normalizeTelemetryBlocks', () => {
  const now = new Date('2026-12-31T16:00:00.000Z');

  it('computes day_date, clamps duration, and flags late night in America/New_York', () => {
    const [block] = normalizeTelemetryBlocks(
      [
        sampleBlock({
          started_at: '2026-12-31T03:30:00.000Z',
          ended_at: '2026-12-31T03:40:00.000Z',
        }),
      ],
      'America/New_York',
      now,
    );

    expect(block?.day_date).toBe('2026-12-30');
    expect(block?.duration_sec).toBe(300);
    expect(block?.is_late_night).toBe(true);
  });

  it('deduplicates by started_at with last write wins and redacts private blocks', () => {
    const blocks = normalizeTelemetryBlocks(
      [
        sampleBlock({ app_name: 'Safari', domain: 'news.ycombinator.com' }),
        sampleBlock({
          app_name: '1Password',
          domain: 'secret.example',
          category: 'private',
        }),
      ],
      'America/New_York',
      now,
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.category).toBe('private');
    expect(blocks[0]?.app_name).toBe('Private');
    expect(blocks[0]?.domain).toBeNull();
  });

  it('rejects 289 blocks at the schema boundary', () => {
    const blocks = Array.from({ length: 289 }, (_, index) =>
      sampleBlock({
        started_at: new Date(Date.parse('2026-12-31T12:00:00.000Z') + index * 1000).toISOString(),
        ended_at: new Date(Date.parse('2026-12-31T12:04:00.000Z') + index * 1000).toISOString(),
      }),
    );
    const parsed = DesktopTelemetrySchema.safeParse({ blocks });
    expect(parsed.success).toBe(false);
  });
});

describe('DesktopQuickActionSchema', () => {
  it('accepts every supported action and rejects unknown or extra fields', () => {
    expect(DesktopQuickActionSchema.safeParse({ action: 'hydrate_bottle' }).success).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'hydrate_half' }).success).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'hydrate_undo' }).success).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'focus_start',
        subject: 'Wave 13',
        kind: 'building',
      }).success,
    ).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_pause' }).success).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_resume' }).success).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_stop' }).success).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'capture_note', text: 'Ship desktop auth' }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'capture_task', title: 'Pair the Mac' }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'vault_ocr', title: 'Whiteboard' }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'journal_ocr', text: 'OCR journal line' }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'toggle_habit',
        habitId: SAMPLE_UUID,
      }).success,
    ).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'whoop_sync' }).success).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'pause_tracking', paused: true }).success,
    ).toBe(true);

    expect(DesktopQuickActionSchema.safeParse({ action: 'screenshot' }).success).toBe(false);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'hydrate_bottle', amount_ml: 500 }).success,
    ).toBe(false);
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_start' }).success).toBe(false);
  });

  it('accepts hydrate_bottle with an optional client id', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'hydrate_bottle',
      id: SAMPLE_UUID,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.action).toBe('hydrate_bottle');
      if (parsed.data.action === 'hydrate_bottle') {
        expect(parsed.data.id).toBe(SAMPLE_UUID);
      }
    }
  });

  it('accepts vault_ocr with url and source_app', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'vault_ocr',
      title: 'Wave notes',
      url: 'https://example.com/notes',
      source_app: 'Safari',
      kind: 'article',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.action === 'vault_ocr') {
      expect(parsed.data.url).toBe('https://example.com/notes');
      expect(parsed.data.source_app).toBe('Safari');
    }
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'vault_ocr',
        title: 'Bad url',
        url: 'javascript:alert(1)',
      }).success,
    ).toBe(false);
  });

  it('accepts journal_ocr with source_app', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'journal_ocr',
      text: 'OCR journal line',
      source_app: 'Preview',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.action === 'journal_ocr') {
      expect(parsed.data.source_app).toBe('Preview');
    }
  });

  it('accepts toggle_habit with habitId', () => {
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'toggle_habit',
        habitId: HABIT_UUID,
      }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'toggle_habit',
        habit_id: HABIT_UUID,
      }).success,
    ).toBe(true);
    expect(DesktopQuickActionSchema.safeParse({ action: 'toggle_habit' }).success).toBe(false);
  });
});

describe('zonedLocalToUtc DST convergence', () => {
  it('lands on 04:00 America/New_York across spring-forward and fall-back', () => {
    const spring = zonedLocalToUtc('2026-03-08', 4, 0, 'America/New_York');
    expect(spring.toISOString()).toBe('2026-03-08T08:00:00.000Z');
    expect(formatDateInTimeZone(spring, 'America/New_York')).toBe('2026-03-08');
    expect(getHourInTimeZone(spring, 'America/New_York')).toBe(4);

    const fall = zonedLocalToUtc('2026-11-01', 4, 0, 'America/New_York');
    expect(fall.toISOString()).toBe('2026-11-01T09:00:00.000Z');
    expect(formatDateInTimeZone(fall, 'America/New_York')).toBe('2026-11-01');
    expect(getHourInTimeZone(fall, 'America/New_York')).toBe(4);
  });
});

describe('suggestedWindDownAt', () => {
  it('projects last night wind-down clock onto todayDate and never emits yesterday', () => {
    const todayDate = '2026-12-31';
    const timezone = 'America/New_York';
    const lastSleepStart = '2026-12-31T04:15:00.000Z';
    const yesterdayStamp = new Date(Date.parse(lastSleepStart) - 90 * 60_000).toISOString();

    const projected = suggestedWindDownAt(lastSleepStart, 480, todayDate, timezone);
    expect(projected).toBeTruthy();
    expect(projected).not.toBe(yesterdayStamp);
    expect(formatDateInTimeZone(projected!, timezone)).toBe(todayDate);
    expect(getHourInTimeZone(projected!, timezone)).toBe(21);

    const fallback = suggestedWindDownAt(null, 480, todayDate, timezone);
    expect(fallback).toBe(zonedLocalToUtc(todayDate, 21, 30, timezone).toISOString());
    expect(formatDateInTimeZone(fallback!, timezone)).toBe(todayDate);
  });
});

describe('proxy desktop allowlist', () => {
  it('bypasses cookie auth only for exact bearer paths and POST refresh', () => {
    expect(DESKTOP_BEARER_PATHS).toEqual([
      '/api/desktop/status',
      '/api/desktop/health',
      '/api/desktop/telemetry',
      '/api/desktop/quick-action',
      '/api/desktop/sync-whoop',
      '/api/desktop/day-markdown',
      '/api/desktop/search',
      '/api/desktop/snaps',
      '/api/v3/autopilot',
      '/api/sleep/sanctuary',
      '/api/integrations/malex-math',
      '/api/profile',
      '/api/focus',
    ]);

    expect(isDesktopAuthBypass('/api/desktop/status', 'GET', VALID_BEARER)).toBe(true);
    expect(isDesktopAuthBypass('/api/desktop/telemetry', 'POST', VALID_BEARER)).toBe(true);
    expect(isDesktopAuthBypass('/api/desktop/search', 'GET', VALID_BEARER)).toBe(true);
    expect(isDesktopAuthBypass('/api/desktop/search', 'GET', null)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/status', 'GET', null)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/refresh', 'POST', null)).toBe(true);
    expect(isDesktopAuthBypass('/api/desktop/refresh', 'GET', VALID_BEARER)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/devices', 'GET', VALID_BEARER)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/pair', 'POST', VALID_BEARER)).toBe(false);
    expect(isDesktopAuthBypass('/api/os', 'GET', VALID_BEARER)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/status/extra', 'GET', VALID_BEARER)).toBe(false);
  });

  it('accepts whoop_sync with optional incremental mode and rejects backfill', () => {
    expect(DesktopQuickActionSchema.safeParse({ action: 'whoop_sync' }).success).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'whoop_sync', mode: 'incremental' }).success,
    ).toBe(true);
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'whoop_sync', mode: 'backfill' }).success,
    ).toBe(false);
  });
});
