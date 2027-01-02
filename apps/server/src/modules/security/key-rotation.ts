import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import { parseJsonArray } from '../automation/engine.js';
import { rotateHostSecretFiles } from '../hosting/secret-rotation.js';
import { rotateRagProviderApiKey } from '../rag/crypto.js';
import type { CryptoKeyring } from './crypto-keyring.js';

export interface TableRotationStats {
  scanned: number;
  rotated: number;
  skipped: number;
  failed: number;
}

export interface KeyRotationResult {
  target_kid: string;
  available_kids: readonly string[];
  dry_run: boolean;
  workspace_id: string | null;
  sso_providers: TableRotationStats;
  webhook_subscriptions: TableRotationStats;
  mfa_totp_factors: TableRotationStats;
  translation_configs: TableRotationStats;
  /** Counts stored keys, not rows: one config row holds up to three. */
  rag_provider_keys: TableRotationStats;
  /** Counts stored secrets and headers, not rules. */
  automation_secrets: TableRotationStats;
  host_secrets: TableRotationStats;
  /** Folder whose hosting secrets were checked, or `null` if they were left out. */
  host_data_dir: string | null;
  total_scanned: number;
  total_rotated: number;
  total_skipped: number;
  total_failed: number;
  errors: Array<{ table: string; id: string; message: string }>;
}

export interface RotateStoredSecretsOptions {
  workspaceId?: string | undefined;
  dryRun?: boolean | undefined;
  batchSize?: number | undefined;
  /** Folder with the hosting settings files. Ignored when `workspaceId` is set. */
  hostDataDir?: string | undefined;
}

type StoredWebhookSecrets = Record<string, unknown> & {
  headers_encrypted?: Record<string, unknown>;
};

function createEmptyStats(): TableRotationStats {
  return { scanned: 0, rotated: 0, skipped: 0, failed: 0 };
}

/**
 * Zero-downtime online re-encryption of stored SSO OIDC client secrets, outbound
 * webhook signing secrets, MFA TOTP secrets, translation service API keys,
 * Search & RAG provider API keys, automation webhook secrets and hosting secrets
 * under `keyring.activeKid`.
 *
 * Uses bounded transactional batches with `FOR UPDATE` row locks so live traffic
 * reading or writing secrets experiences zero downtime while both old and new
 * keys remain present in `ENCRYPTION_KEYS`.
 */
export async function rotateStoredSecrets(
  db: Kysely<Database>,
  keyring: CryptoKeyring,
  options: RotateStoredSecretsOptions = {},
): Promise<KeyRotationResult> {
  const dryRun = Boolean(options.dryRun);
  const workspaceId = options.workspaceId ?? null;
  const batchSize = Math.max(1, Math.min(1_000, Math.floor(options.batchSize ?? 100)));

  const ssoStats = createEmptyStats();
  const webhookStats = createEmptyStats();
  const mfaStats = createEmptyStats();
  const translationStats = createEmptyStats();
  const ragStats = createEmptyStats();
  const automationStats = createEmptyStats();
  const errors: Array<{ table: string; id: string; message: string }> = [];
  type RotatedCounts = {
    sso: number;
    webhooks: number;
    mfa: number;
    translation: number;
    rag: number;
    automation: number;
  };
  const rotatedByWorkspace = new Map<string, RotatedCounts>();

  const bumpWorkspace = (wsId: string, field: keyof RotatedCounts, count = 1) => {
    const entry = rotatedByWorkspace.get(wsId) ?? {
      sso: 0,
      webhooks: 0,
      mfa: 0,
      translation: 0,
      rag: 0,
      automation: 0,
    };
    entry[field] += count;
    rotatedByWorkspace.set(wsId, entry);
  };

  // ---------------------------------------------------------------------------
  // 1. SSO Providers (`sso_provider.oidc_client_secret_encrypted`)
  // ---------------------------------------------------------------------------
  let ssoCursorId: string | null = null;
  while (true) {
    const batch = await db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('sso_provider')
        .select(['id', 'workspace_id', 'oidc_client_secret_encrypted', 'oidc_client_secret_kid'])
        .where('oidc_client_secret_encrypted', 'is not', null);

      if (workspaceId) {
        query = query.where('workspace_id', '=', workspaceId);
      }
      if (ssoCursorId) {
        query = query.where('id', '>', ssoCursorId);
      }

      const rows = await query.orderBy('id', 'asc').limit(batchSize).forUpdate().execute();

      for (const row of rows) {
        ssoStats.scanned += 1;
        const ct = row.oidc_client_secret_encrypted;
        if (!ct) {
          ssoStats.skipped += 1;
          continue;
        }
        try {
          const { ciphertext, rotated } = keyring.rotateCiphertext(ct, 'sso-secret');
          const kidMismatch = row.oidc_client_secret_kid !== keyring.activeKid;
          if (!rotated && !kidMismatch) {
            ssoStats.skipped += 1;
            continue;
          }
          if (!dryRun) {
            await trx
              .updateTable('sso_provider')
              .set({
                oidc_client_secret_encrypted: ciphertext,
                oidc_client_secret_kid: keyring.activeKid,
                updated_at: new Date(),
              })
              .where('id', '=', row.id)
              .where('workspace_id', '=', row.workspace_id)
              .execute();
          }
          ssoStats.rotated += 1;
          bumpWorkspace(row.workspace_id, 'sso');
        } catch (err) {
          ssoStats.failed += 1;
          errors.push({
            table: 'sso_provider',
            id: row.id,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return rows;
    });

    if (batch.length < batchSize) break;
    ssoCursorId = batch[batch.length - 1]!.id;
  }

  // ---------------------------------------------------------------------------
  // 2. Outbound Webhooks (`webhook_subscription.secret_encrypted`)
  // ---------------------------------------------------------------------------
  let webhookCursorId: string | null = null;
  while (true) {
    const batch = await db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('webhook_subscription')
        .select(['id', 'workspace_id', 'secret_encrypted', 'secret_kid']);

      if (workspaceId) {
        query = query.where('workspace_id', '=', workspaceId);
      }
      if (webhookCursorId) {
        query = query.where('id', '>', webhookCursorId);
      }

      const rows = await query.orderBy('id', 'asc').limit(batchSize).forUpdate().execute();

      for (const row of rows) {
        webhookStats.scanned += 1;
        try {
          const { ciphertext, rotated } = keyring.rotateCiphertext(
            row.secret_encrypted,
            'webhook-secret',
          );
          const kidMismatch = row.secret_kid !== keyring.activeKid;
          if (!rotated && !kidMismatch) {
            webhookStats.skipped += 1;
            continue;
          }
          if (!dryRun) {
            await trx
              .updateTable('webhook_subscription')
              .set({
                secret_encrypted: ciphertext,
                secret_kid: keyring.activeKid,
                updated_at: new Date(),
              })
              .where('id', '=', row.id)
              .where('workspace_id', '=', row.workspace_id)
              .execute();
          }
          webhookStats.rotated += 1;
          bumpWorkspace(row.workspace_id, 'webhooks');
        } catch (err) {
          webhookStats.failed += 1;
          errors.push({
            table: 'webhook_subscription',
            id: row.id,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return rows;
    });

    if (batch.length < batchSize) break;
    webhookCursorId = batch[batch.length - 1]!.id;
  }

  // ---------------------------------------------------------------------------
  // 3. MFA TOTP Factors (`auth_totp_factor.secret_encrypted`)
  // ---------------------------------------------------------------------------
  let mfaCursorId: string | null = null;
  const rotatedMfaUserIds: string[] = [];

  while (true) {
    const batch = await db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('auth_totp_factor')
        .select(['id', 'user_id', 'secret_encrypted', 'secret_kid']);

      if (workspaceId) {
        query = query.where(
          sql<boolean>`user_id IN (SELECT user_id FROM workspace_member WHERE workspace_id = ${workspaceId}::uuid)`,
        );
      }
      if (mfaCursorId) {
        query = query.where('id', '>', mfaCursorId);
      }

      const rows = await query.orderBy('id', 'asc').limit(batchSize).forUpdate().execute();

      for (const row of rows) {
        mfaStats.scanned += 1;
        try {
          const { ciphertext, rotated } = keyring.rotateCiphertext(
            row.secret_encrypted,
            'mfa-totp-secret',
          );
          const kidMismatch = row.secret_kid !== keyring.activeKid;
          if (!rotated && !kidMismatch) {
            mfaStats.skipped += 1;
            continue;
          }
          if (!dryRun) {
            await trx
              .updateTable('auth_totp_factor')
              .set({
                secret_encrypted: ciphertext,
                secret_kid: keyring.activeKid,
                updated_at: new Date(),
              })
              .where('id', '=', row.id)
              .execute();
          }
          mfaStats.rotated += 1;
          rotatedMfaUserIds.push(row.user_id);
        } catch (err) {
          mfaStats.failed += 1;
          errors.push({
            table: 'auth_totp_factor',
            id: row.id,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return rows;
    });

    if (batch.length < batchSize) break;
    mfaCursorId = batch[batch.length - 1]!.id;
  }

  // ---------------------------------------------------------------------------
  // 4. Translation service API keys (`workspace_translation_configs.encrypted_api_key`)
  // ---------------------------------------------------------------------------
  let translationCursorId: string | null = null;

  while (true) {
    const batch = await db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('workspace_translation_configs')
        .select(['id', 'workspace_id', 'encrypted_api_key'])
        .where('encrypted_api_key', 'is not', null);
      if (workspaceId) query = query.where('workspace_id', '=', workspaceId);
      if (translationCursorId) query = query.where('id', '>', translationCursorId);
      const rows = await query.orderBy('id', 'asc').limit(batchSize).forUpdate().execute();

      for (const row of rows) {
        translationStats.scanned += 1;
        try {
          const { ciphertext, rotated } = keyring.rotateCiphertext(
            row.encrypted_api_key!,
            'translation-provider-key',
          );
          if (!rotated) {
            translationStats.skipped += 1;
            continue;
          }
          if (!dryRun) {
            await trx
              .updateTable('workspace_translation_configs')
              .set({ encrypted_api_key: ciphertext })
              .where('id', '=', row.id)
              .execute();
          }
          translationStats.rotated += 1;
          bumpWorkspace(row.workspace_id, 'translation');
        } catch (err) {
          translationStats.failed += 1;
          errors.push({
            table: 'workspace_translation_configs',
            id: row.id,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return rows;
    });

    if (batch.length < batchSize) break;
    translationCursorId = batch[batch.length - 1]!.id;
  }

  // ---------------------------------------------------------------------------
  // 5. Search & RAG provider API keys (`rag_provider_config.*_api_key_encrypted`)
  // ---------------------------------------------------------------------------
  const ragKeyColumns = ['embedding_api_key', 'rerank_api_key', 'vector_store_api_key'] as const;
  let ragCursorId: string | null = null;

  while (true) {
    const batch = await db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('rag_provider_config')
        .select([
          'id',
          'workspace_id',
          'embedding_api_key_encrypted',
          'embedding_api_key_kid',
          'rerank_api_key_encrypted',
          'rerank_api_key_kid',
          'vector_store_api_key_encrypted',
          'vector_store_api_key_kid',
        ])
        .where((eb) =>
          eb.or(ragKeyColumns.map((column) => eb(`${column}_encrypted`, 'is not', null))),
        );
      if (workspaceId) query = query.where('workspace_id', '=', workspaceId);
      if (ragCursorId) query = query.where('id', '>', ragCursorId);
      const rows = await query.orderBy('id', 'asc').limit(batchSize).forUpdate().execute();

      for (const row of rows) {
        // Each key is handled on its own, so one unreadable key does not hold back the others.
        for (const column of ragKeyColumns) {
          const stored = row[`${column}_encrypted`];
          if (!stored) continue;
          ragStats.scanned += 1;
          try {
            const { encrypted, kid, rotated } = rotateRagProviderApiKey(keyring, stored);
            if (!rotated && row[`${column}_kid`] === kid) {
              ragStats.skipped += 1;
              continue;
            }
            if (!dryRun) {
              await trx
                .updateTable('rag_provider_config')
                .set({
                  [`${column}_encrypted`]: encrypted,
                  [`${column}_kid`]: kid,
                  updated_at: new Date(),
                })
                .where('id', '=', row.id)
                .where('workspace_id', '=', row.workspace_id)
                .execute();
            }
            ragStats.rotated += 1;
            bumpWorkspace(row.workspace_id, 'rag');
          } catch (err) {
            ragStats.failed += 1;
            errors.push({
              table: 'rag_provider_config',
              id: row.id,
              message: `${column}: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        }
      }

      return rows;
    });

    if (batch.length < batchSize) break;
    ragCursorId = batch[batch.length - 1]!.id;
  }

  // ---------------------------------------------------------------------------
  // 6. Automation webhook secrets and headers (inside `automation_rule.actions`)
  // ---------------------------------------------------------------------------
  let automationCursorId: string | null = null;

  while (true) {
    const batch = await db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('automation_rule')
        .select(['id', 'workspace_id', 'actions'])
        .where(sql<boolean>`actions::text LIKE '%_encrypted%'`);
      if (workspaceId) query = query.where('workspace_id', '=', workspaceId);
      if (automationCursorId) query = query.where('id', '>', automationCursorId);
      const rows = await query.orderBy('id', 'asc').limit(batchSize).forUpdate().execute();

      for (const row of rows) {
        const actions = parseJsonArray<StoredWebhookSecrets>(row.actions);
        let changed = 0;

        const rotateIn = (holder: Record<string, unknown>, key: string, label: string) => {
          const stored = holder[key];
          if (typeof stored !== 'string' || stored.length === 0) return;
          automationStats.scanned += 1;
          try {
            const { ciphertext, rotated } = keyring.rotateCiphertext(stored, 'automation-secret');
            if (!rotated) {
              automationStats.skipped += 1;
              return;
            }
            holder[key] = ciphertext;
            changed += 1;
          } catch (err) {
            automationStats.failed += 1;
            errors.push({
              table: 'automation_rule',
              id: row.id,
              message: `${label}: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        };

        actions.forEach((action, index) => {
          rotateIn(action, 'secret_encrypted', `action ${index + 1} secret`);
          const headers = action.headers_encrypted ?? {};
          for (const name of Object.keys(headers)) {
            rotateIn(headers, name, `action ${index + 1} header ${name}`);
          }
        });

        if (changed === 0) continue;
        if (!dryRun) {
          await trx
            .updateTable('automation_rule')
            .set({ actions: JSON.stringify(actions), updated_at: new Date() })
            .where('id', '=', row.id)
            .where('workspace_id', '=', row.workspace_id)
            .execute();
        }
        automationStats.rotated += changed;
        bumpWorkspace(row.workspace_id, 'automation', changed);
      }

      return rows;
    });

    if (batch.length < batchSize) break;
    automationCursorId = batch[batch.length - 1]!.id;
  }

  // ---------------------------------------------------------------------------
  // 7. Hosting secrets kept in files on the server (not tied to a workspace)
  // ---------------------------------------------------------------------------
  const hostDataDir = workspaceId ? null : (options.hostDataDir ?? null);
  const hostStats = createEmptyStats();
  if (hostDataDir) {
    const { errors: hostErrors, ...stats } = await rotateHostSecretFiles(
      hostDataDir,
      keyring,
      dryRun,
    );
    Object.assign(hostStats, stats);
    errors.push(...hostErrors);
  }

  // Map rotated MFA users to their workspaces for non-sensitive audit recording
  if (!dryRun && rotatedMfaUserIds.length > 0) {
    if (workspaceId) {
      for (let i = 0; i < rotatedMfaUserIds.length; i += 1) {
        bumpWorkspace(workspaceId, 'mfa');
      }
    } else {
      const memberships = await db
        .selectFrom('workspace_member')
        .select(['workspace_id', 'user_id'])
        .where('user_id', 'in', Array.from(new Set(rotatedMfaUserIds)))
        .execute();
      for (const m of memberships) {
        bumpWorkspace(m.workspace_id, 'mfa');
      }
    }
  }

  // Emit non-sensitive `security.keys_rotated` audit events into event_outbox
  if (!dryRun && rotatedByWorkspace.size > 0) {
    const now = new Date();
    for (const [wsId, counts] of rotatedByWorkspace.entries()) {
      await db
        .insertInto('event_outbox')
        .values({
          workspace_id: wsId,
          event_type: 'security.keys_rotated',
          actor_id: null,
          payload: JSON.stringify({
            workspace_id: wsId,
            target_kid: keyring.activeKid,
            sso_rotated: counts.sso,
            webhooks_rotated: counts.webhooks,
            mfa_rotated: counts.mfa,
            translation_rotated: counts.translation,
            rag_rotated: counts.rag,
            automation_rotated: counts.automation,
          }),
          created_at: now,
        })
        .execute();
    }
  }

  return {
    target_kid: keyring.activeKid,
    available_kids: keyring.availableKids,
    dry_run: dryRun,
    workspace_id: workspaceId,
    sso_providers: ssoStats,
    webhook_subscriptions: webhookStats,
    mfa_totp_factors: mfaStats,
    translation_configs: translationStats,
    rag_provider_keys: ragStats,
    automation_secrets: automationStats,
    host_secrets: hostStats,
    host_data_dir: hostDataDir,
    total_scanned:
      ssoStats.scanned +
      webhookStats.scanned +
      mfaStats.scanned +
      translationStats.scanned +
      ragStats.scanned +
      automationStats.scanned +
      hostStats.scanned,
    total_rotated:
      ssoStats.rotated +
      webhookStats.rotated +
      mfaStats.rotated +
      translationStats.rotated +
      ragStats.rotated +
      automationStats.rotated +
      hostStats.rotated,
    total_skipped:
      ssoStats.skipped +
      webhookStats.skipped +
      mfaStats.skipped +
      translationStats.skipped +
      ragStats.skipped +
      automationStats.skipped +
      hostStats.skipped,
    total_failed:
      ssoStats.failed +
      webhookStats.failed +
      mfaStats.failed +
      translationStats.failed +
      ragStats.failed +
      automationStats.failed +
      hostStats.failed,
    errors,
  };
}
