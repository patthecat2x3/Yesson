import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CryptoKeyring, KeyringPurpose } from '../security/crypto-keyring.js';
import { DR_CONFIG_FILENAME } from './dr-manager.js';
import { GDRIVE_CONFIG_FILENAME } from './gdrive-manager.js';
import { ACTIVE_STORAGE_CONFIG_FILENAME } from './storage-migration.js';

interface SecretRecord {
  id?: unknown;
  secrets_encrypted?: unknown;
}

interface HostSecretFile {
  filename: string;
  purpose: KeyringPurpose;
  records: (config: Record<string, unknown>) => SecretRecord[];
}

const HOST_SECRET_FILES: readonly HostSecretFile[] = [
  {
    filename: ACTIVE_STORAGE_CONFIG_FILENAME,
    purpose: 'host-storage-secret',
    records: (config) => [config],
  },
  {
    filename: DR_CONFIG_FILENAME,
    purpose: 'host-dr-secret',
    records: (config) => (Array.isArray(config['remotes']) ? config['remotes'] : []),
  },
  {
    filename: GDRIVE_CONFIG_FILENAME,
    purpose: 'host-gdrive-secret',
    records: (config) => [config],
  },
];

export interface HostSecretRotationResult {
  scanned: number;
  rotated: number;
  skipped: number;
  failed: number;
  errors: Array<{ table: string; id: string; message: string }>;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Replaces the file in one step, unless the running server saved it since `original` was read. */
async function replaceFile(filePath: string, original: string, next: string): Promise<void> {
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    await fs.promises.writeFile(tmpPath, next, { encoding: 'utf8', mode: 0o600 });
    // Run as root, the new file would otherwise be unreadable for the server's own user.
    if (process.getuid?.() === 0) {
      const { uid, gid } = await fs.promises.stat(filePath);
      await fs.promises.chown(tmpPath, uid, gid);
    }
    if ((await fs.promises.readFile(filePath, 'utf8')) !== original) {
      throw new Error('The file changed during the rotation; run it again');
    }
    await fs.promises.rename(tmpPath, filePath);
  } finally {
    await fs.promises.rm(tmpPath, { force: true });
  }
}

/**
 * Re-encrypts the storage, backup remote and Google Drive secrets that the hosting
 * settings keep in files under `dataDir`. Every other setting in the files is kept as is.
 */
export async function rotateHostSecretFiles(
  dataDir: string,
  keyring: CryptoKeyring,
  dryRun: boolean,
): Promise<HostSecretRotationResult> {
  const result: HostSecretRotationResult = {
    scanned: 0,
    rotated: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };

  for (const { filename, purpose, records } of HOST_SECRET_FILES) {
    const filePath = path.join(dataDir, filename);
    const fail = (id: string, message: string, count = 1) => {
      result.failed += count;
      result.errors.push({ table: filename, id, message });
    };

    let original: string;
    try {
      original = await fs.promises.readFile(filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') fail(filename, errorMessage(err));
      continue;
    }

    let config: unknown;
    try {
      config = JSON.parse(original);
    } catch {
      config = null;
    }
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      fail(filename, 'The file does not contain valid settings');
      continue;
    }

    let changed = 0;
    for (const record of records(config as Record<string, unknown>)) {
      const stored = record?.secrets_encrypted;
      if (typeof stored !== 'string' || stored.length === 0) continue;
      result.scanned += 1;
      try {
        const { ciphertext, rotated } = keyring.rotateCiphertext(stored, purpose);
        if (rotated) {
          record.secrets_encrypted = ciphertext;
          changed += 1;
        } else {
          result.skipped += 1;
        }
      } catch (err) {
        fail(typeof record.id === 'string' ? record.id : filename, errorMessage(err));
      }
    }

    if (changed === 0) continue;
    try {
      if (!dryRun) await replaceFile(filePath, original, `${JSON.stringify(config, null, 2)}\n`);
      result.rotated += changed;
    } catch (err) {
      fail(filename, errorMessage(err), changed);
    }
  }

  return result;
}
