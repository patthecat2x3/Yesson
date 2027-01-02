import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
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
}

function createEmptyStats(): TableRotationStats {
  return { scanned: 0, rotated: 0, skipped: 0, failed: 0 };
}

/**
 * Zero-downtime online re-encryption of stored SSO OIDC client secrets, outbound
 * webhook signing secrets, MFA TOTP secrets and translation service API keys under
 * `keyring.activeKid`.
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
  const errors: Array<{ table: string; id: string; message: string }> = [];
  type RotatedCounts = { sso: number; webhooks: number; mfa: number; translation: number };
  const rotatedByWorkspace = new Map<string, RotatedCounts>();

  const bumpWorkspace = (wsId: string, field: keyof RotatedCounts) => {
    const entry = rotatedByWorkspace.get(wsId) ?? {
      sso: 0,
      webhooks: 0,
      mfa: 0,
      translation: 0,
    };
    entry[field] += 1;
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
    total_scanned:
      ssoStats.scanned + webhookStats.scanned + mfaStats.scanned + translationStats.scanned,
    total_rotated:
      ssoStats.rotated + webhookStats.rotated + mfaStats.rotated + translationStats.rotated,
    total_skipped:
      ssoStats.skipped + webhookStats.skipped + mfaStats.skipped + translationStats.skipped,
    total_failed: ssoStats.failed + webhookStats.failed + mfaStats.failed + translationStats.failed,
    errors,
  };
}
