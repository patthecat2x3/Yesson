import crypto from 'node:crypto';
import { createUuidV7 } from '@yesson/contracts';
import { type Kysely } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import type { Database } from '../../db/types.js';
import { decryptRagProviderApiKey, encryptRagProviderApiKey } from '../rag/crypto.js';
import { createCryptoKeyring } from './crypto-keyring.js';
import { rotateStoredSecrets } from './key-rotation.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const authSecret = 'rag-key-rotation-test-auth-secret-32-bytes-min';
const k1 = crypto.randomBytes(32);
const k2 = crypto.randomBytes(32);
const beforeRotation = createCryptoKeyring({ authSecret, encryptionKeys: { k1 }, activeKid: 'k1' });
const duringRotation = createCryptoKeyring({
  authSecret,
  encryptionKeys: { k1, k2 },
  activeKid: 'k2',
});
const afterRemovingK1 = createCryptoKeyring({
  authSecret,
  encryptionKeys: { k2 },
  activeKid: 'k2',
});

const KEYS = {
  embedding: 'sk-embedding-provider-key-123456',
  rerank: 'sk-rerank-provider-key-123456',
  vectorStore: 'qdrant-vector-store-key-123456',
};

describe('Key rotation of saved Search & RAG provider keys', () => {
  let db: Kysely<Database>;
  let workspaceId: string;
  let otherWorkspaceId: string;
  const createdWorkspaceIds: string[] = [];

  async function createWorkspaceWithKeys(): Promise<string> {
    const id = createUuidV7();
    await db
      .insertInto('workspace')
      .values({ id, name: 'RAG key rotation', slug: `rag-rot-${id}` })
      .execute();
    createdWorkspaceIds.push(id);

    const embedding = encryptRagProviderApiKey(beforeRotation, KEYS.embedding);
    const rerank = encryptRagProviderApiKey(beforeRotation, KEYS.rerank);
    const vectorStore = encryptRagProviderApiKey(beforeRotation, KEYS.vectorStore);
    await db
      .insertInto('rag_provider_config')
      .values({
        id: createUuidV7(),
        workspace_id: id,
        embedding_api_key_encrypted: embedding.encrypted,
        embedding_api_key_kid: embedding.kid,
        embedding_api_key_prefix: embedding.prefix,
        rerank_api_key_encrypted: rerank.encrypted,
        rerank_api_key_kid: rerank.kid,
        rerank_api_key_prefix: rerank.prefix,
        vector_store_api_key_encrypted: vectorStore.encrypted,
        vector_store_api_key_kid: vectorStore.kid,
        vector_store_api_key_prefix: vectorStore.prefix,
      })
      .execute();
    return id;
  }

  const storedConfig = (id: string) =>
    db
      .selectFrom('rag_provider_config')
      .selectAll()
      .where('workspace_id', '=', id)
      .executeTakeFirstOrThrow();

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
  });

  beforeEach(async () => {
    workspaceId = await createWorkspaceWithKeys();
    otherWorkspaceId = await createWorkspaceWithKeys();
  });

  afterAll(async () => {
    if (!db) return;
    if (createdWorkspaceIds.length > 0) {
      await db.deleteFrom('workspace').where('id', 'in', createdWorkspaceIds).execute();
    }
    await db.destroy();
  });

  it('makes every key readable without the old key version', async () => {
    const original = await storedConfig(workspaceId);
    expect(() =>
      decryptRagProviderApiKey(afterRemovingK1, original.embedding_api_key_encrypted!),
    ).toThrow('Unknown encryption key id "k1"');

    const result = await rotateStoredSecrets(db, duringRotation, { workspaceId });
    expect(result.rag_provider_keys).toEqual({ scanned: 3, rotated: 3, skipped: 0, failed: 0 });
    expect(result).toMatchObject({ total_scanned: 3, total_rotated: 3, total_failed: 0 });

    const row = await storedConfig(workspaceId);
    const read = (ciphertext: string | null) =>
      decryptRagProviderApiKey(afterRemovingK1, ciphertext!);
    expect(read(row.embedding_api_key_encrypted)).toBe(KEYS.embedding);
    expect(read(row.rerank_api_key_encrypted)).toBe(KEYS.rerank);
    expect(read(row.vector_store_api_key_encrypted)).toBe(KEYS.vectorStore);
    expect(row).toMatchObject({
      embedding_api_key_kid: 'k2',
      embedding_api_key_prefix: original.embedding_api_key_prefix,
      rerank_api_key_kid: 'k2',
      rerank_api_key_prefix: original.rerank_api_key_prefix,
      vector_store_api_key_kid: 'k2',
      vector_store_api_key_prefix: original.vector_store_api_key_prefix,
    });

    // A rotation limited to one workspace leaves the others alone.
    expect((await storedConfig(otherWorkspaceId)).embedding_api_key_kid).toBe('k1');

    // With the old version gone, a repeated run has nothing left to do.
    const repeated = await rotateStoredSecrets(db, afterRemovingK1, { workspaceId });
    expect(repeated.rag_provider_keys).toEqual({ scanned: 3, rotated: 0, skipped: 3, failed: 0 });
  });

  it('records the number of rotated keys in the audit event, without any key', async () => {
    await rotateStoredSecrets(db, duringRotation, { workspaceId });
    const events = await db
      .selectFrom('event_outbox')
      .select('payload')
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'security.keys_rotated')
      .execute();
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ target_kid: 'k2', rag_rotated: 3 });
    for (const key of Object.values(KEYS)) {
      expect(JSON.stringify(events)).not.toContain(key);
    }
  });

  it('changes nothing in a dry run', async () => {
    const original = await storedConfig(workspaceId);
    const result = await rotateStoredSecrets(db, duringRotation, { workspaceId, dryRun: true });
    expect(result.rag_provider_keys).toEqual({ scanned: 3, rotated: 3, skipped: 0, failed: 0 });
    expect(await storedConfig(workspaceId)).toEqual(original);
  });

  it('skips empty keys and still rotates the rest when one key is unreadable', async () => {
    await db
      .updateTable('rag_provider_config')
      .set({
        embedding_api_key_encrypted: 'damaged',
        rerank_api_key_encrypted: null,
        rerank_api_key_kid: null,
      })
      .where('workspace_id', '=', workspaceId)
      .execute();

    const result = await rotateStoredSecrets(db, duringRotation, { workspaceId });
    expect(result.rag_provider_keys).toEqual({ scanned: 2, rotated: 1, skipped: 0, failed: 1 });
    const row = await storedConfig(workspaceId);
    expect(result.errors).toEqual([
      {
        table: 'rag_provider_config',
        id: row.id,
        message: expect.stringMatching(/^embedding_api_key: /),
      },
    ]);
    expect(row).toMatchObject({
      embedding_api_key_encrypted: 'damaged',
      embedding_api_key_kid: 'k1',
      rerank_api_key_encrypted: null,
      vector_store_api_key_kid: 'k2',
    });
  });
});
