import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';
const HKDF_SALT = Buffer.from('malexos-whoop-tokens-v1', 'utf8');
const HKDF_INFO = Buffer.from('aes-256-gcm', 'utf8');

function dedicatedEncryptionKey(): string {
  return process.env.WHOOP_TOKEN_ENCRYPTION_KEY?.trim() ?? '';
}

function clientSecretKey(): string {
  return process.env.WHOOP_CLIENT_SECRET?.trim() ?? '';
}

function assertDedicatedKeyIfRequired(): void {
  if (
    process.env.WHOOP_REQUIRE_DEDICATED_ENCRYPTION_KEY === 'true' &&
    !dedicatedEncryptionKey()
  ) {
    throw new Error(
      'WHOOP_TOKEN_ENCRYPTION_KEY is required when WHOOP_REQUIRE_DEDICATED_ENCRYPTION_KEY is true.',
    );
  }
}

function deriveKeyFromSecret(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), HKDF_SALT, HKDF_INFO, 32));
}

function getPrimaryEncryptionSecret(): string {
  assertDedicatedKeyIfRequired();
  const secret = dedicatedEncryptionKey() || clientSecretKey();
  if (!secret) {
    throw new Error('WHOOP token encryption secret is not configured.');
  }
  return secret;
}

function getEncryptionKey(): Buffer {
  return deriveKeyFromSecret(getPrimaryEncryptionSecret());
}

function parseCiphertext(stored: string): { iv: Buffer; tag: Buffer; ciphertext: Buffer } {
  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('WHOOP token ciphertext is malformed.');
  }
  return {
    iv: Buffer.from(parts[0], 'base64url'),
    tag: Buffer.from(parts[1], 'base64url'),
    ciphertext: Buffer.from(parts[2], 'base64url'),
  };
}

function decryptWithSecret(stored: string, secret: string): string {
  const { iv, tag, ciphertext } = parseCiphertext(stored);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKeyFromSecret(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function getOAuthStateSecret(): string {
  const secret = clientSecretKey() || dedicatedEncryptionKey();
  if (!secret) {
    throw new Error('WHOOP OAuth state secret is not configured.');
  }
  return secret;
}

function hmacOAuthState(userId: string, nonce: string): string {
  return crypto
    .createHmac('sha256', getOAuthStateSecret())
    .update(`${userId}.${nonce}`)
    .digest('base64url');
}

function timingSafeEqualString(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, 'utf8');
  const rightBuf = Buffer.from(right, 'utf8');
  if (leftBuf.length !== rightBuf.length) return false;
  return crypto.timingSafeEqual(leftBuf, rightBuf);
}

export function isEncryptedWhoopToken(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export type WhoopEncryptionKeyMode = 'dedicated' | 'fallback' | 'unconfigured';

export function getWhoopEncryptionKeyMode(): WhoopEncryptionKeyMode {
  if (dedicatedEncryptionKey()) return 'dedicated';
  if (clientSecretKey()) return 'fallback';
  return 'unconfigured';
}

export function isUsingFallbackEncryptionKey(): boolean {
  return getWhoopEncryptionKeyMode() === 'fallback';
}

export function encryptWhoopToken(plaintext: string): string {
  if (isEncryptedWhoopToken(plaintext)) {
    return plaintext;
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptWhoopTokenDetailed(stored: string): {
  plaintext: string;
  needsReencrypt: boolean;
} {
  if (!isEncryptedWhoopToken(stored)) {
    return { plaintext: stored, needsReencrypt: true };
  }

  const primary = getPrimaryEncryptionSecret();
  try {
    return { plaintext: decryptWithSecret(stored, primary), needsReencrypt: false };
  } catch (err) {
    if (err instanceof Error && err.message === 'WHOOP token ciphertext is malformed.') {
      throw err;
    }

    const dedicated = dedicatedEncryptionKey();
    const legacy = clientSecretKey();
    if (dedicated && legacy && dedicated !== legacy) {
      try {
        return { plaintext: decryptWithSecret(stored, legacy), needsReencrypt: true };
      } catch (legacyErr) {
        if (legacyErr instanceof Error && legacyErr.message === 'WHOOP token ciphertext is malformed.') {
          throw legacyErr;
        }
      }
    }

    throw new Error('WHOOP token could not be decrypted.');
  }
}

export function decryptWhoopToken(stored: string): string {
  return decryptWhoopTokenDetailed(stored).plaintext;
}

export function createSignedOAuthState(userId: string): string {
  const nonce = crypto.randomBytes(24).toString('base64url');
  return `${nonce}.${hmacOAuthState(userId, nonce)}`;
}

export function verifySignedOAuthState(
  cookieValue: string,
  paramState: string,
  userId: string,
): boolean {
  if (!cookieValue || !paramState || !userId) return false;
  if (!timingSafeEqualString(cookieValue, paramState)) return false;

  const dot = cookieValue.lastIndexOf('.');
  if (dot <= 0 || dot === cookieValue.length - 1) return false;

  const nonce = cookieValue.slice(0, dot);
  const signature = cookieValue.slice(dot + 1);
  try {
    return timingSafeEqualString(signature, hmacOAuthState(userId, nonce));
  } catch {
    return false;
  }
}
