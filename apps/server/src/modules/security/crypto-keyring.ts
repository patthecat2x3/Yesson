import crypto from 'node:crypto';

export type KeyringPurpose =
  | 'sso-secret'
  | 'webhook-secret'
  | 'automation-secret'
  | 'mfa-totp-secret'
  | 'rag-provider-key'
  | 'translation-provider-key'
  | 'blob-signing'
  | 'host-storage-secret'
  | 'host-dr-secret'
  | 'host-gdrive-secret';

export interface CryptoKeyringOptions {
  authSecret: string;
  encryptionKeys?: Record<string, Buffer>;
  activeKid?: string;
}

export interface CryptoKeyring {
  readonly activeKid: string;
  readonly availableKids: readonly string[];
  encrypt(plaintext: string, purpose: KeyringPurpose): string;
  decrypt(ciphertext: string, purpose: KeyringPurpose): string;
  rotateCiphertext(
    ciphertext: string,
    purpose: KeyringPurpose,
  ): { ciphertext: string; rotated: boolean };
  needsRotation(ciphertext: string): boolean;
}

const KEYRING_FORMAT_VERSION = 'v1';
const HKDF_SALT = Buffer.from('yesson-keyring-v1', 'utf8');
const KID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const MIN_KEY_BYTES = 32;

function decodeKeyMaterial(rawMaterial: string, kid: string): Buffer {
  let decoded: Buffer;
  if (rawMaterial.startsWith('hex:')) {
    const hex = rawMaterial.slice(4);
    if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
      throw new Error(`ENCRYPTION_KEYS entry "${kid}" contains invalid hex material`);
    }
    decoded = Buffer.from(hex, 'hex');
  } else if (rawMaterial.startsWith('base64:')) {
    decoded = Buffer.from(rawMaterial.slice(7), 'base64');
  } else if (rawMaterial.startsWith('base64url:')) {
    decoded = Buffer.from(rawMaterial.slice(10), 'base64url');
  } else if (rawMaterial.startsWith('utf8:')) {
    decoded = Buffer.from(rawMaterial.slice(5), 'utf8');
  } else {
    // Default: try base64url / base64 when valid, otherwise treat as raw UTF-8
    const b64Candidate = Buffer.from(rawMaterial, 'base64');
    const b64Normalized = b64Candidate.toString('base64').replace(/=+$/, '');
    const rawNormalized = rawMaterial.replace(/=+$/, '');
    if (b64Candidate.length >= MIN_KEY_BYTES && b64Normalized === rawNormalized) {
      decoded = b64Candidate;
    } else {
      decoded = Buffer.from(rawMaterial, 'utf8');
    }
  }

  if (decoded.length < MIN_KEY_BYTES) {
    throw new Error(
      `ENCRYPTION_KEYS entry "${kid}" must decode to at least ${MIN_KEY_BYTES} bytes (got ${decoded.length})`,
    );
  }
  return decoded;
}

/**
 * Parses `ENCRYPTION_KEYS` formatted as comma-separated `kid:keyMaterial` pairs.
 * Supports optional material prefixes `hex:`, `base64:`, `base64url:`, `utf8:`.
 */
export function parseEncryptionKeysEnv(raw: string | undefined): Record<string, Buffer> {
  if (!raw || raw.trim().length === 0) {
    return {};
  }

  const keys: Record<string, Buffer> = {};
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  for (const entry of entries) {
    const colonIdx = entry.indexOf(':');
    if (colonIdx <= 0 || colonIdx === entry.length - 1) {
      throw new Error(`Invalid ENCRYPTION_KEYS entry "${entry}"; expected "kid:secret"`);
    }
    const kid = entry.slice(0, colonIdx).trim();
    const material = entry.slice(colonIdx + 1).trim();

    if (!KID_PATTERN.test(kid) || kid === KEYRING_FORMAT_VERSION) {
      throw new Error(
        `Invalid key id "${kid}" in ENCRYPTION_KEYS (must match ${KID_PATTERN.source} and not be "${KEYRING_FORMAT_VERSION}")`,
      );
    }
    if (keys[kid]) {
      throw new Error(`Duplicate key id "${kid}" in ENCRYPTION_KEYS`);
    }

    keys[kid] = decodeKeyMaterial(material, kid);
  }

  return keys;
}

function deriveDomainKey(masterKey: Buffer, kid: string, purpose: KeyringPurpose): Buffer {
  const info = Buffer.from(`purpose:${purpose}:kid:${kid}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', masterKey, HKDF_SALT, info, 32));
}

function deriveLegacyV1Key(authSecret: string, purpose: 'sso-secret' | 'webhook-secret'): Buffer {
  const prefix = purpose === 'sso-secret' ? 'yesson:sso-secret:' : 'yesson:webhook-secret:';
  return crypto.createHash('sha256').update(`${prefix}${authSecret}`, 'utf8').digest();
}

function buildAad(kid: string, purpose: KeyringPurpose): Buffer {
  return Buffer.from(`${kid}:${KEYRING_FORMAT_VERSION}:${purpose}`, 'utf8');
}

export function createCryptoKeyring(options: CryptoKeyringOptions): CryptoKeyring {
  if (!options.authSecret || Buffer.byteLength(options.authSecret, 'utf8') < MIN_KEY_BYTES) {
    throw new Error(`CryptoKeyring requires authSecret of at least ${MIN_KEY_BYTES} bytes`);
  }

  const keyMap = new Map<string, Buffer>();
  const providedKids: string[] = [];

  if (options.encryptionKeys) {
    for (const [kid, keyBuf] of Object.entries(options.encryptionKeys)) {
      if (!KID_PATTERN.test(kid) || kid === KEYRING_FORMAT_VERSION) {
        throw new Error(`Invalid encryption key id "${kid}"`);
      }
      if (!Buffer.isBuffer(keyBuf) || keyBuf.length < MIN_KEY_BYTES) {
        throw new Error(`Encryption key "${kid}" must be at least ${MIN_KEY_BYTES} bytes`);
      }
      keyMap.set(kid, keyBuf);
      providedKids.push(kid);
    }
  }

  // Always retain `'default'` derived from `authSecret` so deployments migrating from
  // single-secret mode to `ENCRYPTION_KEYS` can transparently decrypt existing records.
  if (!keyMap.has('default')) {
    keyMap.set('default', Buffer.from(options.authSecret, 'utf8'));
  }

  const activeKid = options.activeKid ?? (providedKids.length > 0 ? providedKids[0]! : 'default');

  if (!keyMap.has(activeKid)) {
    throw new Error(
      `ENCRYPTION_ACTIVE_KID "${activeKid}" does not exist in configured keyring (${Array.from(keyMap.keys()).join(', ')})`,
    );
  }

  const availableKids = Object.freeze(Array.from(keyMap.keys()));

  const encrypt = (plaintext: string, purpose: KeyringPurpose): string => {
    const masterKey = keyMap.get(activeKid)!;
    const derivedKey = deriveDomainKey(masterKey, activeKid, purpose);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
    cipher.setAAD(buildAad(activeKid, purpose));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${activeKid}:${KEYRING_FORMAT_VERSION}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
  };

  const decrypt = (ciphertext: string, purpose: KeyringPurpose): string => {
    const parts = ciphertext.split(':');

    if (parts.length === 5) {
      const [kid, version, ivStr, tagStr, ctStr] = parts;
      if (!kid || version !== KEYRING_FORMAT_VERSION || !ivStr || !tagStr || !ctStr) {
        throw new Error('Malformed keyring ciphertext payload');
      }
      const masterKey = keyMap.get(kid);
      if (!masterKey) {
        throw new Error(`Unknown encryption key id "${kid}"`);
      }
      const derivedKey = deriveDomainKey(masterKey, kid, purpose);
      const iv = Buffer.from(ivStr, 'base64url');
      const tag = Buffer.from(tagStr, 'base64url');
      const ct = Buffer.from(ctStr, 'base64url');
      if (iv.length !== 12 || tag.length !== 16) {
        throw new Error('Invalid AES-256-GCM IV or auth tag length');
      }
      const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
      decipher.setAAD(buildAad(kid, purpose));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    }

    // Backward-compatible decryption of legacy 4-part `v1:iv:tag:ct` ciphertexts
    // created before MS-13 Part 2 in `sso-service.ts` and `webhooks/crypto.ts`.
    if (
      parts.length === 4 &&
      parts[0] === KEYRING_FORMAT_VERSION &&
      (purpose === 'sso-secret' || purpose === 'webhook-secret')
    ) {
      const [, ivB64, tagB64, ctB64] = parts;
      if (!ivB64 || !tagB64 || !ctB64) {
        throw new Error('Malformed legacy v1 encrypted payload');
      }
      const key = deriveLegacyV1Key(options.authSecret, purpose);
      const iv = Buffer.from(ivB64, 'base64');
      const tag = Buffer.from(tagB64, 'base64');
      const ct = Buffer.from(ctB64, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    }

    throw new Error(`Unsupported or malformed encrypted payload for purpose "${purpose}"`);
  };

  const needsRotation = (ciphertext: string): boolean => {
    const parts = ciphertext.split(':');
    return !(parts.length === 5 && parts[0] === activeKid && parts[1] === KEYRING_FORMAT_VERSION);
  };

  const rotateCiphertext = (
    ciphertext: string,
    purpose: KeyringPurpose,
  ): { ciphertext: string; rotated: boolean } => {
    const plaintext = decrypt(ciphertext, purpose);
    if (!needsRotation(ciphertext)) {
      return { ciphertext, rotated: false };
    }
    return { ciphertext: encrypt(plaintext, purpose), rotated: true };
  };

  return {
    activeKid,
    availableKids,
    encrypt,
    decrypt,
    rotateCiphertext,
    needsRotation,
  };
}
