import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decryptWhoopToken,
  encryptWhoopToken,
  isEncryptedWhoopToken,
} from '@/lib/whoop/crypto';

const TEST_KEY = 'wave10-whoop-token-encryption-key';

describe('WHOOP token crypto', () => {
  const originalEncryptionKey = process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
  const originalClientSecret = process.env.WHOOP_CLIENT_SECRET;

  beforeEach(() => {
    process.env.WHOOP_TOKEN_ENCRYPTION_KEY = TEST_KEY;
    delete process.env.WHOOP_CLIENT_SECRET;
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

  it('round-trips encryptWhoopToken → decryptWhoopToken with WHOOP_TOKEN_ENCRYPTION_KEY', () => {
    const plaintext = 'whoop-access-token-live-value';
    const cipher = encryptWhoopToken(plaintext);

    expect(isEncryptedWhoopToken(cipher)).toBe(true);
    expect(cipher.startsWith('enc:v1:')).toBe(true);
    expect(cipher).not.toBe(plaintext);
    expect(decryptWhoopToken(cipher)).toBe(plaintext);
  });

  it('is idempotent when encrypting an already encrypted token', () => {
    const cipher = encryptWhoopToken('refresh-token-value');
    expect(encryptWhoopToken(cipher)).toBe(cipher);
  });

  it('rejects tampered ciphertext and auth tags', () => {
    const flipFirstByte = (b64url: string) => {
      const buf = Buffer.from(b64url, 'base64url');
      buf[0] ^= 0xff;
      return buf.toString('base64url');
    };

    const cipher = encryptWhoopToken('token-to-tamper');
    const parts = cipher.split(':');
    expect(parts).toHaveLength(5);

    const tamperedTag = [...parts];
    tamperedTag[3] = flipFirstByte(tamperedTag[3] ?? '');
    expect(() => decryptWhoopToken(tamperedTag.join(':'))).toThrow(
      'WHOOP token could not be decrypted.',
    );

    const tamperedCiphertext = [...parts];
    tamperedCiphertext[4] = flipFirstByte(tamperedCiphertext[4] ?? '');
    expect(() => decryptWhoopToken(tamperedCiphertext.join(':'))).toThrow(
      'WHOOP token could not be decrypted.',
    );
  });

  it('passes legacy unencrypted strings through decryptWhoopToken', () => {
    expect(decryptWhoopToken('legacy-plain-access-token')).toBe('legacy-plain-access-token');
    expect(isEncryptedWhoopToken('legacy-plain-access-token')).toBe(false);
  });

  it('throws a descriptive error when the encryption secret is missing', () => {
    delete process.env.WHOOP_TOKEN_ENCRYPTION_KEY;
    delete process.env.WHOOP_CLIENT_SECRET;

    expect(() => encryptWhoopToken('needs-a-secret')).toThrow(
      'WHOOP token encryption secret is not configured.',
    );
    expect(() => decryptWhoopToken('enc:v1:aaa:bbb:ccc')).toThrow(
      'WHOOP token encryption secret is not configured.',
    );
  });
});
