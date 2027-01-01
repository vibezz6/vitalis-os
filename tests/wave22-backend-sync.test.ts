import { describe, expect, it } from 'vitest';
import { countOccupiedMitSlots, resolveDesktopTimeZone } from '@/lib/desktop/status';
import { shouldWriteDesktopLastSeen } from '@/lib/supabase/desktop-auth';
import {
  existingWhoopRowsCutoffDate,
  resolvePreservedRefreshToken,
  resolveWhoopSyncPersistence,
} from '@/lib/whoop/client';

describe('shouldWriteDesktopLastSeen', () => {
  const nowMs = Date.parse('2026-12-31T18:00:00.000Z');

  it('skips the write when last_seen_at is within 90s and app_version is unchanged', () => {
    expect(
      shouldWriteDesktopLastSeen({
        lastSeenAt: '2026-12-31T17:59:00.000Z',
        storedAppVersion: '1.4.0',
        incomingAppVersion: '1.4.0',
        nowMs,
      }),
    ).toBe(false);
  });

  it('writes after more than 90s even when app_version is unchanged', () => {
    expect(
      shouldWriteDesktopLastSeen({
        lastSeenAt: '2026-12-31T17:58:29.000Z',
        storedAppVersion: '1.4.0',
        incomingAppVersion: '1.4.0',
        nowMs,
      }),
    ).toBe(true);
  });

  it('writes immediately when the desktop app version changes', () => {
    expect(
      shouldWriteDesktopLastSeen({
        lastSeenAt: '2026-12-31T17:59:30.000Z',
        storedAppVersion: '1.4.0',
        incomingAppVersion: '1.4.1',
        nowMs,
      }),
    ).toBe(true);
  });
});

describe('resolveWhoopSyncPersistence', () => {
  const previousLastSyncedAt = '2026-12-31T12:00:00.000Z';
  const nowIso = '2026-12-31T18:00:00.000Z';

  it('preserves last_synced_at and sets partial_sync when recovery fails', () => {
    expect(
      resolveWhoopSyncPersistence({
        previousLastSyncedAt,
        nowIso,
        failedEndpoints: ['recovery'],
        truncated: false,
        truncatedMessage: 'truncated',
        partialSyncSummary: 'Partial sync: recovery unavailable',
      }),
    ).toEqual({
      last_synced_at: previousLastSyncedAt,
      last_sync_error: 'Partial sync: recovery unavailable',
      last_sync_error_code: 'partial_sync',
    });
  });

  it('preserves last_synced_at and sets partial_sync when sleep fails', () => {
    expect(
      resolveWhoopSyncPersistence({
        previousLastSyncedAt,
        nowIso,
        failedEndpoints: ['sleep'],
        truncated: false,
        truncatedMessage: 'truncated',
        partialSyncSummary: 'Partial sync: sleep unavailable',
      }),
    ).toEqual({
      last_synced_at: previousLastSyncedAt,
      last_sync_error: 'Partial sync: sleep unavailable',
      last_sync_error_code: 'partial_sync',
    });
  });

  it('stamps now for a complete sync and keeps truncated ahead of partial_sync', () => {
    expect(
      resolveWhoopSyncPersistence({
        previousLastSyncedAt,
        nowIso,
        failedEndpoints: [],
        truncated: false,
        truncatedMessage: 'truncated',
        partialSyncSummary: null,
      }),
    ).toEqual({
      last_synced_at: nowIso,
      last_sync_error: null,
      last_sync_error_code: null,
    });

    expect(
      resolveWhoopSyncPersistence({
        previousLastSyncedAt,
        nowIso,
        failedEndpoints: ['workout'],
        truncated: true,
        truncatedMessage: 'WHOOP returned more records than one sync window.',
        partialSyncSummary: 'Partial sync: workout unavailable',
      }),
    ).toEqual({
      last_synced_at: nowIso,
      last_sync_error: 'WHOOP returned more records than one sync window.',
      last_sync_error_code: 'truncated',
    });
  });
});

describe('resolvePreservedRefreshToken', () => {
  it('preserves the existing encrypted refresh token when the callback omits a new one', () => {
    expect(resolvePreservedRefreshToken(undefined, 'enc:v1:existing-refresh')).toBe(
      'enc:v1:existing-refresh',
    );
    expect(resolvePreservedRefreshToken('', 'enc:v1:existing-refresh')).toBe(
      'enc:v1:existing-refresh',
    );
    expect(resolvePreservedRefreshToken(null, 'enc:v1:existing-refresh')).toBe(
      'enc:v1:existing-refresh',
    );
  });

  it('returns the incoming refresh token when WHOOP provides one', () => {
    expect(resolvePreservedRefreshToken('fresh-refresh-token', 'enc:v1:existing-refresh')).toBe(
      'fresh-refresh-token',
    );
  });
});

describe('countOccupiedMitSlots', () => {
  const todayDate = '2026-12-31';

  it('counts both todo and done MIT slots so morning draft promotion never exceeds 3', () => {
    expect(
      countOccupiedMitSlots(
        [
          {
            status: 'done',
            is_priority: true,
            scheduled_date: todayDate,
          },
          {
            status: 'todo',
            is_priority: true,
            scheduled_date: todayDate,
          },
          {
            status: 'done',
            is_priority: true,
            scheduled_date: todayDate,
          },
          {
            status: 'todo',
            is_priority: false,
            scheduled_date: todayDate,
          },
          {
            status: 'archived',
            is_priority: true,
            scheduled_date: todayDate,
          },
        ],
        todayDate,
      ),
    ).toBe(3);
  });

  it('ignores MITs scheduled on a different day', () => {
    expect(
      countOccupiedMitSlots(
        [
          {
            status: 'todo',
            is_priority: true,
            scheduled_date: '2026-12-30',
          },
        ],
        todayDate,
      ),
    ).toBe(0);
  });
});

describe('desktop timezone fallback', () => {
  it('uses a validated client timezone only when the profile timezone is empty', () => {
    expect(resolveDesktopTimeZone(null, 'America/Los_Angeles')).toBe('America/Los_Angeles');
    expect(resolveDesktopTimeZone('America/Chicago', 'America/Los_Angeles')).toBe(
      'America/Chicago',
    );
    expect(resolveDesktopTimeZone('', 'Not/A_Zone')).toBe('America/New_York');
  });
});

describe('existingWhoopRowsCutoffDate', () => {
  it('pads the cutoff with the profile IANA timezone instead of a raw UTC date', () => {
    const now = new Date('2027-01-01T04:30:00.000Z');
    expect(existingWhoopRowsCutoffDate(now, 'America/Los_Angeles', 5)).toBe('2026-12-23');
    expect(existingWhoopRowsCutoffDate(now, 'Pacific/Auckland', 5)).toBe('2026-12-24');
  });
});
