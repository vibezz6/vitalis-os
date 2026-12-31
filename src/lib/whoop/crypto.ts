import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

function getEncryptionKey(): Buffer {
  const secret =
    process.env.WHOOP_TOKEN_ENCRYPTION_KEY?.trim() || process.env.WHOOP_CLIENT_SECRET?.trim();
  if (!secret) {
    throw new Error('WHOOP token encryption secret is not configured.');
  }

  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(secret, 'utf8'),
      Buffer.from('malexos-whoop-tokens-v1', 'utf8'),
      Buffer.from('aes-256-gcm', 'utf8'),
      32,
    ),
  );
}

export function isEncryptedWhoopToken(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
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

export function decryptWhoopToken(stored: string): string {
  if (!isEncryptedWhoopToken(stored)) {
    return stored;
  }

  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('WHOOP token ciphertext is malformed.');
  }

  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (err) {
    if (err instanceof Error && err.message === 'WHOOP token encryption secret is not configured.') {
      throw err;
    }
    throw new Error('WHOOP token could not be decrypted.');
  }
}
