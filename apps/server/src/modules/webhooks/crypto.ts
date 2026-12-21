import crypto from 'node:crypto';

const CIPHER_VERSION = 'v1';

function deriveEncryptionKey(authSecret: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`yesson:webhook-secret:${authSecret}`, 'utf8')
    .digest();
}

export function generateWebhookSecret(): { secret: string; prefix: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const secret = `whsec_${token}`;
  return {
    secret,
    prefix: secret.slice(0, 12),
  };
}

export function encryptWebhookSecret(plainSecret: string, authSecret: string): string {
  const key = deriveEncryptionKey(authSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainSecret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CIPHER_VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptWebhookSecret(encryptedPayload: string, authSecret: string): string {
  const parts = encryptedPayload.split(':');
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new Error('Invalid encrypted webhook secret payload');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || !ctB64) {
    throw new Error('Malformed encrypted webhook secret payload');
  }
  const key = deriveEncryptionKey(authSecret);
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
