import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeNapDurationMin, computeWakeDayDate } from '@/lib/whoop/client';
import {
  createSignedOAuthState,
  decryptWhoopTokenDetailed,
  encryptWhoopToken,
  verifySignedOAuthState,
} from '@/lib/whoop/crypto';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const LEGACY_SECRET = 'legacy-whoop-client-secret';
const DEDICATED_KEY = 'dedicated-whoop-token-encryption-key';

describe('computeNapDurationMin', () => {
  it('prefers scored asleep stages and falls back to start/end across midnight', () => {
    expect(
      computeNapDurationMin({
        start: '2026-12-30T18:00:00.000Z',
        end: '2026-12-30T18:50:00.000Z',
        score: {
          stage_summary: {
            total_light_sleep_time_milli: 20 * 60_000,
            total_slow_wave_sleep_time_milli: 10 * 60_000,
            total_rem_sleep_time_milli: 5 * 60_000,
            total_awake_time_milli: 4 * 60_000,
          },
        },
      }),
    ).toBe(35);

    expect(
      computeNapDurationMin({
        start: '2026-12-29T23:40:00.000Z',
        end: '2026-12-30T00:20:00.000Z',
      }),
    ).toBe(40);
  });
});

describe('computeWakeDayDate', () => {
  it('attributes the wake day from sleep end across midnight and timezone offsets', () => {
    expect(
      computeWakeDayDate(
        {
          start: '2026-12-29T04:10:00.000Z',
          end: '2026-12-30T12:00:00.000Z',
          timezone_offset: '-05:00',
        },
        { end: '2026-12-30T04:15:00.000Z', timezone_offset: '-05:00' },
      ),
    ).toBe('2026-12-29');

    expect(
      computeWakeDayDate(
        {
          start: '2026-12-29T05:00:00.000Z',
          timezone_offset: '-05:00',
        },
        { end: '2026-12-30T05:30:00.000Z', timezone_offset: '-05:00' },
      ),
    ).toBe('2026-12-30');

    expect(
      computeWakeDayDate(
        {
          start: '2026-12-29T22:00:00.000Z',
          end: '2026-12-30T07:10:00.000Z',
          timezone_offset: '+01:00',
          score_state: 'SCORED',
          score: { strain: 8.4 },
        },
        null,
        {
          score_state: 'SCORED',
          created_at: '2026-12-30T07:12:00.000Z',
          score: { recovery_score: 68, hrv_rmssd_milli: 54 },
        },
      ),
    ).toBe('2026-12-30');
  });
});

describe('WHOOP token re-encrypt fallback', () => {
  const originalEncryptionKey = process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
  const originalClientSecret = process.env.WHOOP_CLIENT_SECRET;

  afterEach(() => {
    if (originalEncryptionKey === undefined) {
      delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.WHOOP_TOKEN_ENCRYPTION_KEY = originalEncryptionKey;
    }
    if (originalClientSecret === undefined) {
      delete process.env.WHOOP_CLIENT_SECRET;
    } else {
      process.env.WHOOP_CLIENT_SECRET = originalClientSecret;
    }
  });

  it('decrypts a legacy WHOOP_CLIENT_SECRET token and flags needsReencrypt once a dedicated key exists', () => {
    delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
    process.env.WHOOP_CLIENT_SECRET = LEGACY_SECRET;
    const cipher = encryptWhoopToken('legacy-refresh-token');

    process.env.WHOOP_TOKEN_ENCRYPTION_KEY = DEDICATED_KEY;
    const detailed = decryptWhoopTokenDetailed(cipher);
    expect(detailed.plaintext).toBe('legacy-refresh-token');
    expect(detailed.needsReencrypt).toBe(true);
  });
});

describe('signed WHOOP OAuth state', () => {
  const originalEncryptionKey = process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
  const originalClientSecret = process.env.WHOOP_CLIENT_SECRET;

  beforeEach(() => {
    process.env.WHOOP_CLIENT_SECRET = LEGACY_SECRET;
    delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
  });

  afterEach(() => {
    if (originalEncryptionKey === undefined) {
      delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.WHOOP_TOKEN_ENCRYPTION_KEY = originalEncryptionKey;
    }
    if (originalClientSecret === undefined) {
      delete process.env.WHOOP_CLIENT_SECRET;
    } else {
      process.env.WHOOP_CLIENT_SECRET = originalClientSecret;
    }
  });

  it('accepts a matching userId and rejects a different user or tampered nonce/signature', () => {
    const state = createSignedOAuthState(USER_A);
    expect(verifySignedOAuthState(state, state, USER_A)).toBe(true);
    expect(verifySignedOAuthState(state, state, USER_B)).toBe(false);

    const dot = state.lastIndexOf('.');
    const nonce = state.slice(0, dot);
    const signature = state.slice(dot + 1);
    const tamperedNonce = `${nonce.slice(0, -1)}${nonce.endsWith('A') ? 'B' : 'A'}.${signature}`;
    const tamperedSignature = `${nonce}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;

    expect(verifySignedOAuthState(tamperedNonce, tamperedNonce, USER_A)).toBe(false);
    expect(verifySignedOAuthState(tamperedSignature, tamperedSignature, USER_A)).toBe(false);
    expect(verifySignedOAuthState(state, tamperedNonce, USER_A)).toBe(false);
  });
});
