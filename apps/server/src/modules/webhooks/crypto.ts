import crypto from 'node:crypto';
import { type CryptoKeyring, createCryptoKeyring } from '../security/crypto-keyring.js';

function resolveWebhookKeyring(secretOrKeyring: string | CryptoKeyring): CryptoKeyring {
  return typeof secretOrKeyring === 'string'
    ? createCryptoKeyring({ authSecret: secretOrKeyring })
    : secretOrKeyring;
}

export function generateWebhookSecret(): { secret: string; prefix: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const secret = `whsec_${token}`;
  return {
    secret,
    prefix: secret.slice(0, 12),
  };
}

export function encryptWebhookSecret(
  plainSecret: string,
  authSecretOrKeyring: string | CryptoKeyring,
): string {
  return resolveWebhookKeyring(authSecretOrKeyring).encrypt(plainSecret, 'webhook-secret');
}

export function decryptWebhookSecret(
  encryptedPayload: string,
  authSecretOrKeyring: string | CryptoKeyring,
): string {
  return resolveWebhookKeyring(authSecretOrKeyring).decrypt(encryptedPayload, 'webhook-secret');
}
