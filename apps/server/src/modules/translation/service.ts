import {
  type TestTranslationConnectionRequest,
  type TestTranslationConnectionResponse,
  type TranslateContentRequest,
  type TranslateContentResponse,
  type TranslationProviderType,
  type UpdateWorkspaceTranslationConfigRequest,
  type WorkspaceTranslationConfig,
  createDefaultTranslationConfig,
  createUuidV7,
} from '@yesson/contracts';
import type { Insertable, Kysely, Selectable, Transaction } from 'kysely';
import type { Database, WorkspaceTranslationConfigsTable } from '../../db/types.js';
import { toIso } from '../../lib/helpers.js';
import { HttpError } from '../blocks/errors.js';
import type { FetchLike } from '../media/ssrf.js';
import type { PermissionsService } from '../permissions/service.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import { createTranslationAdapter } from './adapters/index.js';
import { type TranslationAdapter, TranslationProviderError } from './adapters/types.js';
import {
  type TranslationEgressContext,
  createGuardedTranslationFetch,
  validateTranslationEndpoint,
} from './endpoint-guard.js';

type ConfigRow = Selectable<WorkspaceTranslationConfigsTable>;
type Executor = Kysely<Database> | Transaction<Database>;

const KEY_PURPOSE = 'translation-provider-key' as const;
const TRANSLATE_TIMEOUT_MS = 90_000;
const TEST_TIMEOUT_MS = 20_000;
/** Sent by the connection test in place of workspace content. */
const TEST_SENTENCE = 'Good morning. This is a connection test.';

export interface TranslationServiceOptions {
  keyring: CryptoKeyring;
  egress: TranslationEgressContext;
  /** Replaces the network in tests. Addresses are validated either way. */
  fetchImpl?: FetchLike | undefined;
}

function toPublicConfig(row: ConfigRow): WorkspaceTranslationConfig {
  return {
    workspace_id: row.workspace_id,
    enabled: row.enabled,
    provider_type: row.provider_type,
    endpoint_url: row.endpoint_url,
    model_name: row.model_name,
    has_api_key: row.encrypted_api_key !== null,
    default_target_locale: row.default_target_locale,
    updated_at: toIso(row.updated_at),
  };
}

const originOf = (url: string): string => new URL(url).origin;

/**
 * Opt-in content translation. Nothing leaves the server unless an administrator turned it on and
 * a member then asks for a translation of a page they can read.
 */
export class TranslationService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
    private readonly securityPolicyService: SecurityPolicyService,
    private readonly options: TranslationServiceOptions,
  ) {}

  async getConfig(
    workspaceId: string,
    actorId: string | null,
  ): Promise<WorkspaceTranslationConfig> {
    await this.securityPolicyService.assertWorkspaceMember(workspaceId, actorId, {
      allowGuest: false,
    });
    const row = await this.readRow(this.db, workspaceId);
    return row ? toPublicConfig(row) : createDefaultTranslationConfig(workspaceId);
  }

  async updateConfig(
    workspaceId: string,
    input: UpdateWorkspaceTranslationConfigRequest,
    actorId: string | null,
  ): Promise<WorkspaceTranslationConfig> {
    const before = await this.readRow(this.db, workspaceId);
    // Turning translation off must work even when the saved address is no longer allowed.
    if (input.enabled || before?.endpoint_url !== input.endpoint_url) {
      await validateTranslationEndpoint(input.endpoint_url, this.options.egress);
    }

    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('workspace_translation_configs')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .forUpdate()
        .executeTakeFirst();
      const values = {
        enabled: input.enabled,
        provider_type: input.provider_type,
        endpoint_url: input.endpoint_url,
        model_name: input.model_name ?? null,
        encrypted_api_key: input.api_key
          ? this.options.keyring.encrypt(input.api_key, KEY_PURPOSE)
          : this.storedKeyFor(existing, input),
        default_target_locale: input.default_target_locale,
        updated_by: actorId,
        updated_at: new Date(),
      } satisfies Partial<Insertable<WorkspaceTranslationConfigsTable>>;

      const row = await trx
        .insertInto('workspace_translation_configs')
        .values({ id: createUuidV7(), workspace_id: workspaceId, ...values })
        .onConflict((oc) => oc.column('workspace_id').doUpdateSet(values))
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.recordEvent(trx, workspaceId, actorId, 'translation.config_updated', {
        enabled: row.enabled,
        provider_type: row.provider_type,
        provider_host: new URL(row.endpoint_url).host,
        has_api_key: row.encrypted_api_key !== null,
        api_key_changed: row.encrypted_api_key !== (existing?.encrypted_api_key ?? null),
        default_target_locale: row.default_target_locale,
      });
      return toPublicConfig(row);
    });
  }

  /** Sends one fixed sentence, so settings can be checked before they are saved or turned on. */
  async testConnection(
    workspaceId: string,
    input: TestTranslationConnectionRequest,
    actorId: string | null,
  ): Promise<TestTranslationConnectionResponse> {
    await validateTranslationEndpoint(input.endpoint_url, this.options.egress);
    const stored = await this.readRow(this.db, workspaceId);
    const adapter = this.createAdapter(
      input.provider_type,
      input.endpoint_url,
      input.model_name ?? null,
      input.api_key ?? this.decryptKey(this.storedKeyFor(stored, input)),
    );
    await this.recordEvent(this.db, workspaceId, actorId, 'translation.connection_tested', {
      provider_type: input.provider_type,
      provider_host: new URL(input.endpoint_url).host,
    });

    const startedAt = Date.now();
    try {
      const [sample] = await adapter.translate({
        texts: [TEST_SENTENCE],
        targetLocale:
          input.target_locale ??
          stored?.default_target_locale ??
          createDefaultTranslationConfig(workspaceId).default_target_locale,
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      });
      return {
        ok: true,
        latency_ms: Date.now() - startedAt,
        sample: sample!.slice(0, 500),
        reason: null,
      };
    } catch (err) {
      if (!(err instanceof TranslationProviderError)) throw err;
      return {
        ok: false,
        latency_ms: Date.now() - startedAt,
        sample: null,
        reason: err.reason,
      };
    }
  }

  async translate(
    workspaceId: string,
    input: TranslateContentRequest,
    actorId: string | null,
    clientSignal?: AbortSignal,
  ): Promise<TranslateContentResponse> {
    const config = await this.readRow(this.db, workspaceId);
    if (!config?.enabled) {
      throw new HttpError(403, 'forbidden', 'Translation is turned off for this workspace', {
        reason: 'translation_disabled',
      });
    }
    await this.permissionsService.assertCan(workspaceId, input.page_id, actorId, 'read');
    await validateTranslationEndpoint(config.endpoint_url, this.options.egress);

    const targetLocale = input.target_locale ?? config.default_target_locale;
    const adapter = this.createAdapter(
      config.provider_type,
      config.endpoint_url,
      config.model_name,
      this.decryptKey(config.encrypted_api_key),
    );
    // Recorded first, so the trail also covers text that was sent but never came back.
    await this.recordEvent(this.db, workspaceId, actorId, 'translation.content_sent', {
      page_id: input.page_id,
      provider_type: config.provider_type,
      provider_host: new URL(config.endpoint_url).host,
      target_locale: targetLocale,
      text_count: input.texts.length,
      character_count: input.texts.reduce((sum, text) => sum + text.length, 0),
    });
    const timeout = AbortSignal.timeout(TRANSLATE_TIMEOUT_MS);
    const translations = await adapter.translate({
      texts: input.texts,
      targetLocale,
      signal: clientSignal ? AbortSignal.any([timeout, clientSignal]) : timeout,
    });
    return { translations, target_locale: targetLocale };
  }

  private createAdapter(
    providerType: TranslationProviderType,
    endpointUrl: string,
    modelName: string | null,
    apiKey: string | null,
  ): TranslationAdapter {
    return createTranslationAdapter(providerType, {
      endpointUrl,
      modelName,
      apiKey,
      fetch: createGuardedTranslationFetch(this.options.egress, this.options.fetchImpl),
    });
  }

  private readRow(db: Executor, workspaceId: string): Promise<ConfigRow | undefined> {
    return db
      .selectFrom('workspace_translation_configs')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
  }

  /**
   * The stored key, when the request keeps it. A key is only ever sent to the address it was
   * entered for; otherwise an administrator could read it by pointing the endpoint elsewhere.
   */
  private storedKeyFor(
    stored: ConfigRow | undefined,
    input: { endpoint_url: string; api_key?: string | null | undefined },
  ): string | null {
    if (input.api_key === null || !stored?.encrypted_api_key) return null;
    if (originOf(stored.endpoint_url) !== originOf(input.endpoint_url)) {
      throw new HttpError(
        400,
        'validation_error',
        'Enter the API key again for the new endpoint address, or remove it',
        { reason: 'api_key_reentry_required' },
      );
    }
    return stored.encrypted_api_key;
  }

  private decryptKey(ciphertext: string | null): string | null {
    if (ciphertext === null) return null;
    try {
      return this.options.keyring.decrypt(ciphertext, KEY_PURPOSE);
    } catch {
      throw new HttpError(
        409,
        'conflict',
        'The saved API key can no longer be read. An administrator has to enter it again.',
        { reason: 'api_key_unreadable' },
      );
    }
  }

  private async recordEvent(
    db: Executor,
    workspaceId: string,
    actorId: string | null,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: eventType,
        actor_id: actorId,
        payload: JSON.stringify({ workspace_id: workspaceId, ...payload }),
      })
      .execute();
  }
}
