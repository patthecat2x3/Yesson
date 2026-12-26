import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptWebhookSecret, encryptWebhookSecret } from '../webhooks/crypto.js';
import {
  type KeyringPurpose,
  createCryptoKeyring,
  parseEncryptionKeysEnv,
} from './crypto-keyring.js';
import { decryptSsoSecret, encryptSsoSecret } from './sso-service.js';

const AUTH_SECRET = 'yesson-keyring-unit-test-auth-secret-32-bytes-minimum';
const KEY_1 = crypto.randomBytes(32);
const KEY_2 = crypto.randomBytes(32);

function makeLegacyV1Ciphertext(
  plaintext: string,
  authSecret: string,
  purpose: 'sso-secret' | 'webhook-secret',
): string {
  const prefix = purpose === 'sso-secret' ? 'yesson:sso-secret:' : 'yesson:webhook-secret:';
  const key = crypto.createHash('sha256').update(`${prefix}${authSecret}`, 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

describe('P-M13-02 — Unified CryptoKeyring (AES-256-GCM + HKDF-SHA256)', () => {
  it('encrypts in 5-part kid:v1:iv:tag:ct format and isolates every KeyringPurpose via HKDF + AAD', () => {
    const keyring = createCryptoKeyring({
      authSecret: AUTH_SECRET,
      encryptionKeys: { k1: KEY_1 },
      activeKid: 'k1',
    });

    const purposes: KeyringPurpose[] = [
      'sso-secret',
      'webhook-secret',
      'mfa-totp-secret',
      'rag-provider-key',
      'blob-signing',
    ];

    for (const purpose of purposes) {
      const plaintext = `secret-for-${purpose}-${crypto.randomBytes(6).toString('hex')}`;
      const ciphertext = keyring.encrypt(plaintext, purpose);
      const parts = ciphertext.split(':');
      expect(parts).toHaveLength(5);
      expect(parts[0]).toBe('k1');
      expect(parts[1]).toBe('v1');
      expect(keyring.decrypt(ciphertext, purpose)).toBe(plaintext);

      // Cross-purpose decryption MUST fail due to distinct HKDF info + AAD
      for (const wrongPurpose of purposes) {
        if (wrongPurpose === purpose) continue;
        expect(() => keyring.decrypt(ciphertext, wrongPurpose)).toThrow();
      }
    }
  });

  it('supports zero-downtime key rotation across multiple kids and re-encrypts old ciphertexts', () => {
    const kr1 = createCryptoKeyring({
      authSecret: AUTH_SECRET,
      encryptionKeys: { k1: KEY_1 },
      activeKid: 'k1',
    });

    const ctK1 = kr1.encrypt('oidc-client-secret-v1', 'sso-secret');
    expect(ctK1.startsWith('k1:v1:')).toBe(true);

    const kr2 = createCryptoKeyring({
      authSecret: AUTH_SECRET,
      encryptionKeys: { k1: KEY_1, k2: KEY_2 },
      activeKid: 'k2',
    });

    // Old k1 ciphertext still decrypts cleanly
    expect(kr2.decrypt(ctK1, 'sso-secret')).toBe('oidc-client-secret-v1');
    expect(kr2.needsRotation(ctK1)).toBe(true);

    // Rotation re-encrypts under k2
    const rotated = kr2.rotateCiphertext(ctK1, 'sso-secret');
    expect(rotated.rotated).toBe(true);
    expect(rotated.ciphertext.startsWith('k2:v1:')).toBe(true);
    expect(kr2.decrypt(rotated.ciphertext, 'sso-secret')).toBe('oidc-client-secret-v1');
    expect(kr2.needsRotation(rotated.ciphertext)).toBe(false);

    // Already on active kid -> no-op rotation
    const secondRotate = kr2.rotateCiphertext(rotated.ciphertext, 'sso-secret');
    expect(secondRotate.rotated).toBe(false);
    expect(secondRotate.ciphertext).toBe(rotated.ciphertext);

    // Unknown kid fails closed
    const kr2Only = createCryptoKeyring({
      authSecret: AUTH_SECRET,
      encryptionKeys: { k2: KEY_2 },
      activeKid: 'k2',
    });
    expect(() => kr2Only.decrypt(ctK1, 'sso-secret')).toThrow(/Unknown encryption key id/);
  });

  it('backward-compatibly decrypts legacy 4-part v1 SSO and webhook secrets and emits 5-part ciphertexts on new writes', () => {
    const keyring = createCryptoKeyring({
      authSecret: AUTH_SECRET,
      encryptionKeys: { k2: KEY_2 },
      activeKid: 'k2',
    });

    const legacySso = makeLegacyV1Ciphertext('legacy-oidc-secret', AUTH_SECRET, 'sso-secret');
    const legacyWebhook = makeLegacyV1Ciphertext('whsec_legacy123', AUTH_SECRET, 'webhook-secret');

    expect(legacySso.split(':')).toHaveLength(4);
    expect(legacyWebhook.split(':')).toHaveLength(4);

    // Direct keyring + module wrappers both decrypt legacy v1 records
    expect(keyring.decrypt(legacySso, 'sso-secret')).toBe('legacy-oidc-secret');
    expect(decryptSsoSecret(legacySso, keyring)).toBe('legacy-oidc-secret');
    expect(decryptSsoSecret(legacySso, AUTH_SECRET)).toBe('legacy-oidc-secret');

    expect(keyring.decrypt(legacyWebhook, 'webhook-secret')).toBe('whsec_legacy123');
    expect(decryptWebhookSecret(legacyWebhook, keyring)).toBe('whsec_legacy123');
    expect(decryptWebhookSecret(legacyWebhook, AUTH_SECRET)).toBe('whsec_legacy123');

    // Legacy v1 cannot be decrypted under the wrong purpose
    expect(() => keyring.decrypt(legacySso, 'webhook-secret')).toThrow();
    expect(() => keyring.decrypt(legacySso, 'mfa-totp-secret')).toThrow();

    // New encryptions always produce 5-part kid:v1:iv:tag:ct format
    const freshSso = encryptSsoSecret('new-oidc-secret', keyring);
    const freshWebhook = encryptWebhookSecret('whsec_fresh456', keyring);
    expect(freshSso.split(':')).toHaveLength(5);
    expect(freshSso.startsWith('k2:v1:')).toBe(true);
    expect(freshWebhook.split(':')).toHaveLength(5);
    expect(freshWebhook.startsWith('k2:v1:')).toBe(true);

    // Rotating legacy v1 upgrades it to activeKid
    const upgraded = keyring.rotateCiphertext(legacyWebhook, 'webhook-secret');
    expect(upgraded.rotated).toBe(true);
    expect(upgraded.ciphertext.startsWith('k2:v1:')).toBe(true);
    expect(keyring.decrypt(upgraded.ciphertext, 'webhook-secret')).toBe('whsec_legacy123');
  });

  it('rejects tampered ciphertexts and validates parseEncryptionKeysEnv', () => {
    const keyring = createCryptoKeyring({ authSecret: AUTH_SECRET });
    const ct = keyring.encrypt('top-secret', 'mfa-totp-secret');
    const parts = ct.split(':');
    const tamperedTag = Buffer.from(parts[3]!, 'base64url');
    tamperedTag[0] = tamperedTag[0]! ^ 0xff;
    const tampered = [
      parts[0],
      parts[1],
      parts[2],
      tamperedTag.toString('base64url'),
      parts[4],
    ].join(':');
    expect(() => keyring.decrypt(tampered, 'mfa-totp-secret')).toThrow();

    const parsed = parseEncryptionKeysEnv(
      `k1:hex:${KEY_1.toString('hex')}, k2:base64url:${KEY_2.toString('base64url')}`,
    );
    expect(parsed['k1']?.equals(KEY_1)).toBe(true);
    expect(parsed['k2']?.equals(KEY_2)).toBe(true);

    expect(() => parseEncryptionKeysEnv('v1:hex:' + KEY_1.toString('hex'))).toThrow(
      /Invalid key id/,
    );
    expect(() => parseEncryptionKeysEnv('k1:short')).toThrow(/at least 32 bytes/);
    expect(() =>
      parseEncryptionKeysEnv(`k1:hex:${KEY_1.toString('hex')},k1:hex:${KEY_2.toString('hex')}`),
    ).toThrow(/Duplicate key id/);
  });
});
