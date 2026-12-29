import {
  type AutomationAction,
  type AutomationPropertyAssignment,
  type AutomationPropertyCondition,
  type AutomationRule,
  type AutomationRunLog,
  type AutomationRunStatus,
  type AutomationStepResult,
  type AutomationTrigger,
  type AutomationVisitedPair,
  type ButtonAction,
  type ButtonExecutionResponse,
  ButtonPropertyConfigSchema,
  type CreateAutomationRuleRequest,
  type DatabaseFilter,
  type DeleteDatabaseResourceResponse,
  MAX_AUTOMATION_CHAIN_DEPTH,
  type ProcessAutomationsResponse,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
  type UpdateAutomationRuleRequest,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import { formatFormulaValue } from '@yesson/formula';
import { type Kysely, type Transaction, sql } from 'kysely';
import type {
  AutomationRuleRow,
  AutomationRunLogRow,
  BlockRow,
  Database,
  PropertyDefRow,
} from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { AutomationEventContext, DatabasesService } from '../databases/service.js';
import type { PermissionsService } from '../permissions/service.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import { REDACT_CENSOR } from '../security/log-redaction.js';
import {
  type AutomationEvalContext,
  evaluateAutomationFormula,
  interpolateAutomationText,
  resolveAutomationValueSpec,
} from './formula-eval.js';
import { type WebhookDeliveryOptions, sendSignedWebhook } from './webhook.js';

export const AUTOMATIONS_WORKER_NAME = 'automations';

const SENSITIVE_WEBHOOK_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-csrf-token',
  'x-bootstrap-token',
  'x-host-admin-token',
  'x-yesson-signature-256',
]);

const SENSITIVE_HEADER_KEY_PATTERN = /(secret|token|key|password|auth|credential)/i;

function isSensitiveWebhookHeaderName(headerName: string): boolean {
  const normalized = headerName.trim().toLowerCase();
  if (!normalized) return false;
  return (
    SENSITIVE_WEBHOOK_HEADER_NAMES.has(normalized) || SENSITIVE_HEADER_KEY_PATTERN.test(normalized)
  );
}

function computeSecretPrefix(secret: string): string {
  if (secret.length <= 6) {
    return '****';
  }
  const visibleLen = Math.min(10, secret.length - 4);
  return secret.slice(0, visibleLen);
}

interface StoredWebhookActionFields {
  secret?: string | null;
  secret_encrypted?: string | null;
  secret_prefix?: string | null;
  has_secret?: boolean;
  headers?: Record<string, string>;
  headers_encrypted?: Record<string, string>;
  redacted_header_keys?: string[];
}

type StoredAction = (AutomationAction | ButtonAction) & StoredWebhookActionFields;

function encryptActionForStorage(
  action: AutomationAction,
  keyring: CryptoKeyring | undefined,
  previousAction?: StoredAction,
): StoredAction {
  if (action.type !== 'send_webhook') {
    return action;
  }

  const prevWebhook = previousAction?.type === 'send_webhook' ? previousAction : undefined;
  const rawSecret = action.secret;
  let secretEncrypted: string | null = null;
  let secretPrefix: string | null = null;

  if (rawSecret === undefined || rawSecret === REDACT_CENSOR) {
    if (action.has_secret !== false && prevWebhook?.secret_encrypted) {
      secretEncrypted = prevWebhook.secret_encrypted;
      secretPrefix = prevWebhook.secret_prefix ?? null;
    } else if (action.has_secret !== false && prevWebhook?.secret && keyring) {
      secretEncrypted = keyring.encrypt(prevWebhook.secret, 'automation-secret');
      secretPrefix = computeSecretPrefix(prevWebhook.secret);
    }
  } else if (rawSecret !== null && rawSecret.trim().length > 0) {
    const trimmed = rawSecret.trim();
    if (!keyring) {
      throw new HttpError(
        500,
        'internal_error',
        'CryptoKeyring is required to persist automation webhook secrets',
      );
    }
    secretEncrypted = keyring.encrypt(trimmed, 'automation-secret');
    secretPrefix = computeSecretPrefix(trimmed);
  }

  const plainHeaders: Record<string, string> = {};
  const encryptedHeaders: Record<string, string> = {};
  const prevEncryptedHeaders = prevWebhook?.headers_encrypted ?? {};

  for (const [k, v] of Object.entries(action.headers ?? {})) {
    const trimmedKey = k.trim();
    if (!trimmedKey) continue;
    if (isSensitiveWebhookHeaderName(trimmedKey)) {
      if (v === REDACT_CENSOR) {
        const existingEnc = prevEncryptedHeaders[trimmedKey];
        if (existingEnc) {
          encryptedHeaders[trimmedKey] = existingEnc;
        }
      } else if (v.length > 0) {
        if (!keyring) {
          throw new HttpError(
            500,
            'internal_error',
            'CryptoKeyring is required to persist sensitive automation webhook headers',
          );
        }
        encryptedHeaders[trimmedKey] = keyring.encrypt(v, 'automation-secret');
      }
    } else {
      plainHeaders[trimmedKey] = v;
    }
  }

  const {
    secret: _omitSecret,
    has_secret: _omitHasSecret,
    secret_prefix: _omitPrefix,
    redacted_header_keys: _omitRedactedKeys,
    ...rest
  } = action;

  return {
    ...rest,
    headers: plainHeaders,
    ...(secretEncrypted ? { secret_encrypted: secretEncrypted } : {}),
    ...(secretPrefix ? { secret_prefix: secretPrefix } : {}),
    ...(Object.keys(encryptedHeaders).length > 0 ? { headers_encrypted: encryptedHeaders } : {}),
  };
}

function redactActionForApi(action: StoredAction): AutomationAction {
  if (action.type !== 'send_webhook') {
    return action as AutomationAction;
  }

  const hasLegacyPlainSecret =
    typeof action.secret === 'string' &&
    action.secret.trim().length > 0 &&
    action.secret !== REDACT_CENSOR;
  const hasSecret = Boolean(action.secret_encrypted || hasLegacyPlainSecret);
  const secretPrefix =
    action.secret_prefix ??
    (hasLegacyPlainSecret && action.secret ? computeSecretPrefix(action.secret.trim()) : null);

  const safeHeaders: Record<string, string> = {};
  const redactedKeys: string[] = [];

  for (const [k, v] of Object.entries(action.headers ?? {})) {
    if (isSensitiveWebhookHeaderName(k)) {
      safeHeaders[k] = REDACT_CENSOR;
      redactedKeys.push(k);
    } else {
      safeHeaders[k] = v;
    }
  }
  for (const k of Object.keys(action.headers_encrypted ?? {})) {
    safeHeaders[k] = REDACT_CENSOR;
    if (!redactedKeys.includes(k)) {
      redactedKeys.push(k);
    }
  }

  return {
    type: 'send_webhook',
    url: action.url,
    method: action.method ?? 'POST',
    secret: null,
    has_secret: hasSecret,
    secret_prefix: secretPrefix,
    headers: safeHeaders,
    ...(redactedKeys.length > 0 ? { redacted_header_keys: redactedKeys } : {}),
    include_row_properties: action.include_row_properties ?? true,
    custom_payload: action.custom_payload ?? {},
  };
}

function decryptWebhookSecretsForRuntime(
  action: StoredAction,
  keyring: CryptoKeyring | undefined,
): { secret: string | null; headers: Record<string, string> } {
  let secret: string | null = null;
  if (action.secret_encrypted) {
    if (!keyring) {
      throw new HttpError(
        500,
        'internal_error',
        'CryptoKeyring is required to decrypt automation webhook secret',
      );
    }
    secret = keyring.decrypt(action.secret_encrypted, 'automation-secret');
  } else if (
    typeof action.secret === 'string' &&
    action.secret.trim().length > 0 &&
    action.secret !== REDACT_CENSOR
  ) {
    secret = action.secret.trim();
  }

  const headers: Record<string, string> = { ...(action.headers ?? {}) };
  for (const [k, encVal] of Object.entries(action.headers_encrypted ?? {})) {
    if (!keyring) {
      throw new HttpError(
        500,
        'internal_error',
        'CryptoKeyring is required to decrypt automation webhook headers',
      );
    }
    headers[k] = keyring.decrypt(encVal, 'automation-secret');
  }

  return { secret, headers };
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function parseJsonRecord(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) {
    return raw as T[];
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {
      return [];
    }
  }
  return [];
}

function serializeRule(row: AutomationRuleRow): AutomationRule {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    collection_id: row.collection_id,
    name: row.name,
    description: row.description ?? '',
    enabled: Boolean(row.enabled),
    trigger: parseJsonRecord(row.trigger) as AutomationTrigger,
    actions: parseJsonArray<StoredAction>(row.actions).map(redactActionForApi),
    created_by: row.created_by ?? null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function serializeRunLog(row: AutomationRunLogRow): AutomationRunLog {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    rule_id: row.rule_id ?? null,
    collection_id: row.collection_id,
    trigger_event_seq:
      row.trigger_event_seq !== null && row.trigger_event_seq !== undefined
        ? String(row.trigger_event_seq)
        : null,
    trigger_block_id: row.trigger_block_id ?? null,
    source: row.source,
    status: row.status,
    chain_depth: Number(row.chain_depth ?? 0),
    visited_pairs: parseJsonArray<AutomationVisitedPair>(row.visited_pairs),
    steps: parseJsonArray<AutomationStepResult>(row.steps),
    error_message: row.error_message ?? null,
    actor_id: row.actor_id ?? null,
    started_at: toIso(row.started_at),
    completed_at: row.completed_at ? toIso(row.completed_at) : null,
  };
}

function findPropertyDef(
  propertyDefs: readonly PropertyDefRow[],
  key: string,
): PropertyDefRow | undefined {
  return (
    propertyDefs.find((p) => p.id === key) ??
    propertyDefs.find((p) => p.name.toLowerCase() === key.toLowerCase())
  );
}

function resolveOptionLabelOrId(
  propDef: PropertyDefRow,
  raw: unknown,
): { id: string | null; name: string | null } {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { id: null, name: null };
  }
  const cfg =
    propDef.type === 'status'
      ? StatusPropertyConfigSchema.safeParse(propDef.config ?? {})
      : propDef.type === 'select'
        ? SelectPropertyConfigSchema.safeParse(propDef.config ?? {})
        : null;
  if (cfg?.success) {
    const match = cfg.data.options.find(
      (o) => o.id === raw || o.name.toLowerCase() === raw.toLowerCase(),
    );
    if (match) return { id: match.id, name: match.name };
  }
  return { id: raw, name: raw };
}

function getStatusGroupForValue(
  propDef: PropertyDefRow,
  raw: unknown,
): 'to_do' | 'in_progress' | 'complete' | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const cfg = StatusPropertyConfigSchema.safeParse(propDef.config ?? {});
  if (!cfg.success) return null;
  const opt = cfg.data.options.find(
    (o) => o.id === raw || o.name.toLowerCase() === raw.toLowerCase(),
  );
  if (!opt) return null;
  const group = cfg.data.groups.find((g) => g.option_ids.includes(opt.id));
  return group ? group.key : null;
}

function isValueEmpty(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') return val.trim().length === 0;
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

function extractComparableString(propDef: PropertyDefRow, raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (propDef.type === 'select' || propDef.type === 'status') {
    const resolved = resolveOptionLabelOrId(propDef, raw);
    return (resolved.name ?? resolved.id ?? '').toLowerCase();
  }
  if (typeof raw === 'string') return raw.toLowerCase();
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw).toLowerCase();
  if (typeof raw === 'object' && raw !== null && 'start' in raw) {
    return String((raw as { start?: unknown }).start ?? '').toLowerCase();
  }
  return JSON.stringify(raw).toLowerCase();
}

function matchesCondition(
  propDef: PropertyDefRow,
  value: unknown,
  condition: AutomationPropertyCondition | undefined,
): boolean {
  if (!condition || condition.operator === 'any') return true;
  const op = condition.operator;

  if (op === 'is_empty') return isValueEmpty(value);
  if (op === 'is_not_empty') return !isValueEmpty(value);

  if (op === 'status_group_is') {
    const group = getStatusGroupForValue(propDef, value);
    return group !== null && group === condition.value;
  }

  if (op === 'equals' || op === 'not_equals') {
    let isEqual = false;
    if (propDef.type === 'select' || propDef.type === 'status') {
      const actual = resolveOptionLabelOrId(propDef, value);
      const expected = resolveOptionLabelOrId(propDef, condition.value);
      isEqual =
        (actual.id !== null && actual.id === expected.id) ||
        (actual.name !== null &&
          expected.name !== null &&
          actual.name.toLowerCase() === expected.name.toLowerCase());
    } else if (propDef.type === 'checkbox') {
      isEqual = Boolean(value) === Boolean(condition.value);
    } else if (propDef.type === 'number') {
      isEqual = Number(value) === Number(condition.value);
    } else {
      isEqual =
        extractComparableString(propDef, value) ===
        extractComparableString(propDef, condition.value);
    }
    return op === 'equals' ? isEqual : !isEqual;
  }

  if (op === 'contains') {
    const needle = String(condition.value ?? '').toLowerCase();
    return extractComparableString(propDef, value).includes(needle);
  }

  if (op === 'gt' || op === 'lt' || op === 'gte' || op === 'lte') {
    const a = Number(value);
    const b = Number(condition.value);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (op === 'gt') return a > b;
    if (op === 'lt') return a < b;
    if (op === 'gte') return a >= b;
    return a <= b;
  }

  return false;
}

export interface AutomationServiceOptions {
  webhookOptions?: WebhookDeliveryOptions;
  now?: () => Date;
  permissionsService?: PermissionsService;
  keyring?: CryptoKeyring;
}

export class AutomationService {
  private readonly webhookOptions: WebhookDeliveryOptions;
  private readonly nowFn: () => Date;
  private readonly permissionsService: PermissionsService | undefined;
  private readonly keyring: CryptoKeyring | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly databasesService: DatabasesService,
    options: AutomationServiceOptions = {},
  ) {
    this.webhookOptions = options.webhookOptions ?? {};
    this.nowFn = options.now ?? (() => new Date());
    this.permissionsService = options.permissionsService;
    this.keyring = options.keyring;
  }

  /**
   * Verifies that `actorId` (and optionally `ruleAuthorId`) has `edit_content` permission
   * on a target collection before creating/editing rows there. Throws uniform `403` on missing
   * or unauthorized target collections to prevent cross-collection IDOR and existence leaks.
   */
  private async assertTargetCollectionEditAccess(
    workspaceId: string,
    targetCollectionId: string,
    actorId: string | null,
    ruleAuthorId?: string | null,
  ): Promise<void> {
    if (!this.permissionsService) return;
    const col = await this.db
      .selectFrom('collection')
      .select(['id', 'block_id'])
      .where('id', '=', targetCollectionId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    if (!col) {
      throw new HttpError(
        403,
        'forbidden',
        `Insufficient permission to target database ${targetCollectionId}`,
      );
    }
    const canActor = await this.permissionsService.can(
      workspaceId,
      col.block_id,
      actorId,
      'edit_content',
    );
    if (!canActor) {
      throw new HttpError(
        403,
        'forbidden',
        `Insufficient permission to target database ${targetCollectionId}`,
      );
    }
    if (ruleAuthorId && ruleAuthorId !== actorId) {
      const canAuthor = await this.permissionsService.can(
        workspaceId,
        col.block_id,
        ruleAuthorId,
        'edit_content',
      );
      if (!canAuthor) {
        throw new HttpError(
          403,
          'forbidden',
          `Automation author lacks edit_content permission on target database ${targetCollectionId}`,
        );
      }
    }
  }

  /**
   * Pre-validates that `actorId` has `edit_content` permission on every `target_collection_id`
   * referenced by `add_page` or `edit_pages` actions.
   */
  async assertActionsTargetCollectionAccess(
    workspaceId: string,
    actions: readonly (AutomationAction | ButtonAction)[],
    actorId: string | null,
    ruleAuthorId?: string | null,
  ): Promise<void> {
    if (!this.permissionsService) return;
    const targetIds = new Set<string>();
    for (const action of actions) {
      if (
        (action.type === 'add_page' || action.type === 'edit_pages') &&
        action.target_collection_id
      ) {
        targetIds.add(action.target_collection_id);
      }
    }
    for (const targetCollectionId of targetIds) {
      await this.assertTargetCollectionEditAccess(
        workspaceId,
        targetCollectionId,
        actorId,
        ruleAuthorId,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Rule CRUD (Unlimited per R1)
  // -------------------------------------------------------------------------

  async listRules(workspaceId: string, collectionId: string): Promise<AutomationRule[]> {
    const rows = await this.db
      .selectFrom('automation_rule')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .execute();

    return rows.map(serializeRule);
  }

  async createRule(
    collectionId: string,
    input: CreateAutomationRuleRequest,
  ): Promise<AutomationRule> {
    const collection = await this.db
      .selectFrom('collection')
      .select(['id', 'is_locked'])
      .where('id', '=', collectionId)
      .where('workspace_id', '=', input.workspace_id)
      .executeTakeFirst();

    if (!collection) {
      throw new HttpError(404, 'not_found', `Database ${collectionId} not found`);
    }
    if (collection.is_locked) {
      throw new HttpError(423, 'locked', 'Database is locked; unlock it to manage automations');
    }

    const id = createUuidV7();
    const storedActions = input.actions.map((action) =>
      encryptActionForStorage(action, this.keyring),
    );
    const inserted = await this.db
      .insertInto('automation_rule')
      .values({
        id,
        workspace_id: input.workspace_id,
        collection_id: collectionId,
        name: input.name,
        description: input.description ?? '',
        enabled: input.enabled ?? true,
        trigger: JSON.stringify(input.trigger),
        actions: JSON.stringify(storedActions),
        created_by: input.actor_id ?? null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeRule(inserted);
  }

  async updateRule(
    collectionId: string,
    ruleId: string,
    input: UpdateAutomationRuleRequest,
  ): Promise<AutomationRule> {
    const collection = await this.db
      .selectFrom('collection')
      .select(['id', 'is_locked'])
      .where('id', '=', collectionId)
      .where('workspace_id', '=', input.workspace_id)
      .executeTakeFirst();

    if (!collection) {
      throw new HttpError(404, 'not_found', `Database ${collectionId} not found`);
    }
    if (collection.is_locked) {
      throw new HttpError(423, 'locked', 'Database is locked; unlock it to manage automations');
    }

    const existing = await this.db
      .selectFrom('automation_rule')
      .selectAll()
      .where('id', '=', ruleId)
      .where('workspace_id', '=', input.workspace_id)
      .where('collection_id', '=', collectionId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Automation rule ${ruleId} not found`);
    }

    const existingActions = parseJsonArray<StoredAction>(existing.actions);
    const storedActions =
      input.actions !== undefined
        ? input.actions.map((action, idx) =>
            encryptActionForStorage(action, this.keyring, existingActions[idx]),
          )
        : undefined;

    const updated = await this.db
      .updateTable('automation_rule')
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.trigger !== undefined ? { trigger: JSON.stringify(input.trigger) } : {}),
        ...(storedActions !== undefined ? { actions: JSON.stringify(storedActions) } : {}),
        updated_at: new Date(),
      })
      .where('id', '=', ruleId)
      .where('workspace_id', '=', input.workspace_id)
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeRule(updated);
  }

  async deleteRule(
    workspaceId: string,
    collectionId: string,
    ruleId: string,
  ): Promise<DeleteDatabaseResourceResponse> {
    const collection = await this.db
      .selectFrom('collection')
      .select(['id', 'is_locked'])
      .where('id', '=', collectionId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (!collection) {
      throw new HttpError(404, 'not_found', `Database ${collectionId} not found`);
    }
    if (collection.is_locked) {
      throw new HttpError(423, 'locked', 'Database is locked; unlock it to manage automations');
    }

    const deleted = await this.db
      .deleteFrom('automation_rule')
      .where('id', '=', ruleId)
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .returning('id')
      .executeTakeFirst();

    if (!deleted) {
      throw new HttpError(404, 'not_found', `Automation rule ${ruleId} not found`);
    }

    return { deleted: true, id: deleted.id };
  }

  // -------------------------------------------------------------------------
  // Run Logs
  // -------------------------------------------------------------------------

  async listRunLogs(
    workspaceId: string,
    collectionId: string,
    options: {
      ruleId?: string | undefined;
      status?: AutomationRunStatus | undefined;
      limit?: number | undefined;
    } = {},
  ): Promise<AutomationRunLog[]> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    let query = this.db
      .selectFrom('automation_run_log')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId);

    if (options.ruleId) {
      query = query.where('rule_id', '=', options.ruleId);
    }
    if (options.status) {
      query = query.where('status', '=', options.status);
    }

    const rows = await query
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute();

    return rows.map(serializeRunLog);
  }

  // -------------------------------------------------------------------------
  // Event Outbox Consumer with Loop & Recursion Guard
  // -------------------------------------------------------------------------

  private async acquireWorkspaceLock(
    trx: Transaction<Database>,
    workspaceId: string,
  ): Promise<void> {
    const lockKey = `yesson:${AUTOMATIONS_WORKER_NAME}:${workspaceId}`;
    await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  }

  /**
   * Consumes pending `event_outbox` rows for `database.row.created` and `database.row.updated`
   * across up to `maxPasses` chained passes (so multi-hop rule chains and cycle guards resolve
   * deterministically).
   */
  async processPendingEvents(
    workspaceId?: string,
    maxPasses = 15,
  ): Promise<ProcessAutomationsResponse> {
    let totalEvents = 0;
    let runsExecuted = 0;
    let runsSucceeded = 0;
    let runsFailed = 0;
    let runsCycleStopped = 0;

    const workspaces = workspaceId
      ? [{ id: workspaceId }]
      : await this.db.selectFrom('workspace').select(['id']).execute();

    for (let pass = 0; pass < maxPasses; pass++) {
      let passEvents = 0;

      for (const ws of workspaces) {
        const claimed = await this.db.transaction().execute(async (trx) => {
          await this.acquireWorkspaceLock(trx, ws.id);

          const cursorRow = await trx
            .selectFrom('projection_cursor')
            .select(['last_seq'])
            .where('worker_name', '=', AUTOMATIONS_WORKER_NAME)
            .where('workspace_id', '=', ws.id)
            .executeTakeFirst();

          const lastSeq = cursorRow ? BigInt(cursorRow.last_seq) : 0n;

          const events = await trx
            .selectFrom('event_outbox')
            .selectAll()
            .where('workspace_id', '=', ws.id)
            .where(sql<boolean>`seq > ${lastSeq.toString()}::bigint`)
            .orderBy('seq', 'asc')
            .limit(200)
            .execute();

          if (events.length === 0) {
            return [];
          }

          const maxSeq = events.reduce((acc, ev) => {
            const s = BigInt(ev.seq);
            return s > acc ? s : acc;
          }, lastSeq);

          await trx
            .insertInto('projection_cursor')
            .values({
              worker_name: AUTOMATIONS_WORKER_NAME,
              workspace_id: ws.id,
              last_seq: maxSeq.toString(),
              updated_at: new Date(),
            })
            .onConflict((oc) =>
              oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
                last_seq: maxSeq.toString(),
                updated_at: new Date(),
              }),
            )
            .execute();

          return events;
        });

        if (claimed.length === 0) continue;
        passEvents += claimed.length;
        totalEvents += claimed.length;

        for (const ev of claimed) {
          if (
            ev.event_type !== 'database.row.created' &&
            ev.event_type !== 'database.row.updated'
          ) {
            continue;
          }

          const payload = parseJsonRecord(ev.payload);
          const collectionId =
            typeof payload['collection_id'] === 'string' ? payload['collection_id'] : null;
          const rowId = typeof payload['row_id'] === 'string' ? payload['row_id'] : null;
          if (!collectionId || !rowId || !isUuidV7(collectionId) || !isUuidV7(rowId)) {
            continue;
          }

          const rules = await this.db
            .selectFrom('automation_rule')
            .selectAll()
            .where('workspace_id', '=', ws.id)
            .where('collection_id', '=', collectionId)
            .where('enabled', '=', true)
            .orderBy('created_at', 'asc')
            .orderBy('id', 'asc')
            .execute();

          if (rules.length === 0) continue;

          const propertyDefs = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', ws.id)
            .where('collection_id', '=', collectionId)
            .orderBy(sql`sort_key COLLATE "C"`, 'asc')
            .execute();

          const chainDepth =
            typeof payload['automation_chain_depth'] === 'number' &&
            Number.isFinite(payload['automation_chain_depth'])
              ? Math.max(0, Math.floor(payload['automation_chain_depth']))
              : 0;
          const visitedPairs = parseJsonArray<AutomationVisitedPair>(payload['automation_visited']);

          for (const ruleRow of rules) {
            const rule = serializeRule(ruleRow);
            const rawStoredActions = parseJsonArray<StoredAction>(ruleRow.actions);
            if (!this.matchesTrigger(rule.trigger, ev.event_type, payload, propertyDefs)) {
              continue;
            }

            runsExecuted++;

            // Loop & Recursion Guard: hard-stop at depth >= 10 OR already-visited (rule_id, block_id)
            const alreadyVisited = visitedPairs.some(
              (pair) => pair.rule_id === rule.id && pair.block_id === rowId,
            );
            if (chainDepth >= MAX_AUTOMATION_CHAIN_DEPTH || alreadyVisited) {
              const warning =
                chainDepth >= MAX_AUTOMATION_CHAIN_DEPTH
                  ? `Cycle/recursion guard triggered: automation_chain_depth (${chainDepth}) reached hard limit (>= ${MAX_AUTOMATION_CHAIN_DEPTH}) for rule "${rule.name}" (${rule.id}) on block ${rowId}.`
                  : `Cycle guard triggered: visited pair (rule_id=${rule.id}, block_id=${rowId}) already executed in this automation chain (depth=${chainDepth}) for rule "${rule.name}".`;

              await this.db
                .insertInto('automation_run_log')
                .values({
                  id: createUuidV7(),
                  workspace_id: ws.id,
                  rule_id: rule.id,
                  collection_id: collectionId,
                  trigger_event_seq: String(ev.seq),
                  trigger_block_id: rowId,
                  source: 'rule',
                  status: 'cycle_stopped',
                  chain_depth: chainDepth,
                  visited_pairs: JSON.stringify(visitedPairs),
                  steps: JSON.stringify([]),
                  error_message: warning,
                  actor_id: ev.actor_id ?? null,
                  started_at: this.nowFn(),
                  completed_at: this.nowFn(),
                })
                .execute();

              runsCycleStopped++;
              continue;
            }

            const runStatus = await this.executeRuleRun({
              workspaceId: ws.id,
              rule,
              storedActions: rawStoredActions,
              collectionId,
              rowId,
              triggerEventSeq: String(ev.seq),
              actorId: ev.actor_id ?? null,
              chainDepth,
              visitedPairs,
            });

            if (runStatus === 'succeeded') {
              runsSucceeded++;
            } else if (runStatus === 'cycle_stopped') {
              runsCycleStopped++;
            } else {
              runsFailed++;
            }
          }
        }
      }

      if (passEvents === 0) {
        break;
      }
    }

    return {
      events_processed: totalEvents,
      runs_executed: runsExecuted,
      runs_succeeded: runsSucceeded,
      runs_failed: runsFailed,
      runs_cycle_stopped: runsCycleStopped,
    };
  }

  private matchesTrigger(
    trigger: AutomationTrigger,
    eventType: string,
    payload: Record<string, unknown>,
    propertyDefs: readonly PropertyDefRow[],
  ): boolean {
    if (trigger.type === 'page_added') {
      return eventType === 'database.row.created';
    }

    if (eventType !== 'database.row.updated') {
      return false;
    }

    const changedIds = parseJsonArray<string>(payload['changed_property_ids']);
    const prevProps = parseJsonRecord(payload['previous_properties']);
    const nextProps = parseJsonRecord(payload['next_properties']);
    const nextTitle = typeof payload['next_title'] === 'string' ? payload['next_title'] : '';

    if (trigger.type === 'property_edited') {
      if (trigger.property_id) {
        const propDef = findPropertyDef(propertyDefs, trigger.property_id);
        if (!propDef) return false;
        if (!changedIds.includes(propDef.id)) return false;
        const nextVal = propDef.is_primary ? nextTitle : nextProps[propDef.id];
        return matchesCondition(propDef, nextVal, trigger.condition);
      }
      // Any property edited
      if (changedIds.length === 0) return false;
      if (!trigger.condition || trigger.condition.operator === 'any') return true;
      return changedIds.some((id) => {
        const def = propertyDefs.find((p) => p.id === id);
        if (!def) return false;
        const nextVal = def.is_primary ? nextTitle : nextProps[def.id];
        return matchesCondition(def, nextVal, trigger.condition);
      });
    }

    if (trigger.type === 'status_changed') {
      const candidateStatusDefs = trigger.property_id
        ? [findPropertyDef(propertyDefs, trigger.property_id)].filter((d): d is PropertyDefRow =>
            Boolean(d && d.type === 'status'),
          )
        : propertyDefs.filter((p) => p.type === 'status');

      for (const statusDef of candidateStatusDefs) {
        if (!changedIds.includes(statusDef.id)) continue;
        const prevVal = prevProps[statusDef.id];
        const nextVal = nextProps[statusDef.id];

        if (trigger.from_value) {
          const prevResolved = resolveOptionLabelOrId(statusDef, prevVal);
          const expectedFrom = resolveOptionLabelOrId(statusDef, trigger.from_value);
          const matchedFrom =
            (prevResolved.id !== null && prevResolved.id === expectedFrom.id) ||
            (prevResolved.name !== null &&
              expectedFrom.name !== null &&
              prevResolved.name.toLowerCase() === expectedFrom.name.toLowerCase());
          if (!matchedFrom) continue;
        }

        if (trigger.to_value) {
          const nextResolved = resolveOptionLabelOrId(statusDef, nextVal);
          const expectedTo = resolveOptionLabelOrId(statusDef, trigger.to_value);
          const matchedTo =
            (nextResolved.id !== null && nextResolved.id === expectedTo.id) ||
            (nextResolved.name !== null &&
              expectedTo.name !== null &&
              nextResolved.name.toLowerCase() === expectedTo.name.toLowerCase());
          if (!matchedTo) continue;
        }

        if (trigger.to_group) {
          const nextGroup = getStatusGroupForValue(statusDef, nextVal);
          if (nextGroup !== trigger.to_group) continue;
        }

        return true;
      }

      return false;
    }

    return false;
  }

  private async executeRuleRun(params: {
    workspaceId: string;
    rule: AutomationRule;
    storedActions: readonly StoredAction[];
    collectionId: string;
    rowId: string;
    triggerEventSeq: string | null;
    actorId: string | null;
    chainDepth: number;
    visitedPairs: AutomationVisitedPair[];
  }): Promise<AutomationRunStatus> {
    const runId = createUuidV7();
    const startedAt = this.nowFn();
    const nextVisited: AutomationVisitedPair[] = [
      ...params.visitedPairs,
      { rule_id: params.rule.id, block_id: params.rowId },
    ];
    const nextAutomationCtx: AutomationEventContext = {
      chainDepth: params.chainDepth + 1,
      visitedPairs: nextVisited,
    };

    const effectiveAclActorId = params.actorId ?? params.rule.created_by ?? null;
    let enforceAcl = false;
    if (this.permissionsService) {
      const actorCtx = await this.permissionsService.resolveActor(
        params.workspaceId,
        effectiveAclActorId,
      );
      enforceAcl = !actorCtx.isLegacyOpenWorkspace;
    }

    await this.db
      .insertInto('automation_run_log')
      .values({
        id: runId,
        workspace_id: params.workspaceId,
        rule_id: params.rule.id,
        collection_id: params.collectionId,
        trigger_event_seq: params.triggerEventSeq,
        trigger_block_id: params.rowId,
        source: 'rule',
        status: 'running',
        chain_depth: params.chainDepth,
        visited_pairs: JSON.stringify(nextVisited),
        steps: JSON.stringify([]),
        error_message: null,
        actor_id: params.actorId,
        started_at: startedAt,
        completed_at: null,
      })
      .execute();

    const execResult = await this.executeActions({
      workspaceId: params.workspaceId,
      collectionId: params.collectionId,
      rowId: params.rowId,
      actions: params.storedActions,
      actorId: params.actorId,
      ruleAuthorId: params.rule.created_by,
      enforceAcl,
      runId,
      automationId: params.rule.id,
      automationContext: nextAutomationCtx,
    });

    await this.db
      .updateTable('automation_run_log')
      .set({
        status: execResult.status,
        steps: JSON.stringify(execResult.steps),
        error_message: execResult.error_message,
        completed_at: this.nowFn(),
      })
      .where('id', '=', runId)
      .execute();

    return execResult.status;
  }

  // -------------------------------------------------------------------------
  // Button Property & Button Block Execution
  // -------------------------------------------------------------------------

  async executeButtonProperty(
    workspaceId: string,
    collectionId: string,
    rowId: string,
    propertyId: string,
    actorId: string | null = null,
    options: { enforceAcl?: boolean } = {},
  ): Promise<ButtonExecutionResponse> {
    const propDef = await this.db
      .selectFrom('property_def')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .where('id', '=', propertyId)
      .executeTakeFirst();

    if (!propDef || propDef.type !== 'button') {
      throw new HttpError(404, 'not_found', `Button property ${propertyId} not found`);
    }

    const parsedCfg = ButtonPropertyConfigSchema.safeParse(propDef.config ?? {});
    if (!parsedCfg.success) {
      throw new HttpError(400, 'validation_error', 'Invalid button property configuration');
    }

    const enforceAcl = Boolean(options.enforceAcl && this.permissionsService);
    if (enforceAcl) {
      await this.assertActionsTargetCollectionAccess(workspaceId, parsedCfg.data.actions, actorId);
    }

    const runId = createUuidV7();
    const startedAt = this.nowFn();
    await this.db
      .insertInto('automation_run_log')
      .values({
        id: runId,
        workspace_id: workspaceId,
        rule_id: null,
        collection_id: collectionId,
        trigger_event_seq: null,
        trigger_block_id: rowId,
        source: 'button_property',
        status: 'running',
        chain_depth: 0,
        visited_pairs: JSON.stringify([]),
        steps: JSON.stringify([]),
        error_message: null,
        actor_id: actorId,
        started_at: startedAt,
        completed_at: null,
      })
      .execute();

    const execResult = await this.executeActions({
      workspaceId,
      collectionId,
      rowId,
      actions: parsedCfg.data.actions as StoredAction[],
      actorId,
      ruleAuthorId: null,
      enforceAcl,
      runId,
      automationId: null,
      automationContext: { chainDepth: 0, visitedPairs: [] },
    });

    await this.db
      .updateTable('automation_run_log')
      .set({
        status: execResult.status,
        steps: JSON.stringify(execResult.steps),
        error_message: execResult.error_message,
        completed_at: this.nowFn(),
      })
      .where('id', '=', runId)
      .execute();

    return {
      ...execResult,
      run_log_id: runId,
    };
  }

  async executeButtonBlock(
    workspaceId: string,
    actions: ButtonAction[],
    options: {
      pageId?: string | null | undefined;
      actorId?: string | null | undefined;
      enforceAcl?: boolean | undefined;
    } = {},
  ): Promise<ButtonExecutionResponse> {
    const enforceAcl = Boolean(options.enforceAcl && this.permissionsService);
    if (enforceAcl) {
      await this.assertActionsTargetCollectionAccess(workspaceId, actions, options.actorId ?? null);
    }
    const runId = createUuidV7();
    const execResult = await this.executeActions({
      workspaceId,
      collectionId: null,
      rowId: options.pageId ?? null,
      actions: actions as StoredAction[],
      actorId: options.actorId ?? null,
      ruleAuthorId: null,
      enforceAcl,
      runId,
      automationId: null,
      automationContext: { chainDepth: 0, visitedPairs: [] },
    });

    return {
      ...execResult,
      run_log_id: null,
    };
  }

  // -------------------------------------------------------------------------
  // Ordered Action Executor
  // -------------------------------------------------------------------------

  private async loadRowAndDefs(
    workspaceId: string,
    collectionId: string,
    rowId: string,
  ): Promise<{ row: BlockRow; propertyDefs: PropertyDefRow[] }> {
    const row = await this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', rowId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Trigger row ${rowId} not found`);
    }

    const propertyDefs = await this.db
      .selectFrom('property_def')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .orderBy(sql`sort_key COLLATE "C"`, 'asc')
      .execute();

    return { row, propertyDefs };
  }

  private buildResolvedPropertyUpdate(
    assignments: readonly AutomationPropertyAssignment[],
    targetPropertyDefs: readonly PropertyDefRow[],
    evalCtx: AutomationEvalContext,
  ): { title?: string; properties: Record<string, unknown> } {
    const properties: Record<string, unknown> = {};
    let title: string | undefined;

    for (const assignment of assignments) {
      const targetDef = findPropertyDef(targetPropertyDefs, assignment.property) ?? null;
      const resolved = resolveAutomationValueSpec(assignment.value, targetDef, evalCtx);

      if (targetDef?.is_primary) {
        title = resolved === null || resolved === undefined ? '' : String(resolved);
      } else if (targetDef) {
        properties[targetDef.id] = resolved;
      } else {
        properties[assignment.property] = resolved;
      }
    }

    return title !== undefined ? { title, properties } : { properties };
  }

  private async executeActions(params: {
    workspaceId: string;
    collectionId: string | null;
    rowId: string | null;
    actions: readonly StoredAction[];
    actorId: string | null;
    ruleAuthorId: string | null;
    enforceAcl: boolean;
    runId: string;
    automationId: string | null;
    automationContext: AutomationEventContext;
  }): Promise<Omit<ButtonExecutionResponse, 'run_log_id'>> {
    const steps: AutomationStepResult[] = [];
    const createdPageIds: string[] = [];
    const editedRowIds: string[] = [];
    let openPageId: string | null = null;
    let openPagePeek: 'side' | 'center' | 'full' | null = null;
    let failedError: string | null = null;

    for (let i = 0; i < params.actions.length; i++) {
      const action = params.actions[i]!;
      const stepStart = Date.now();

      try {
        if (action.type === 'insert_blocks' || action.type === 'show_confirmation') {
          steps.push({
            index: i,
            action_type: action.type,
            status: 'skipped',
            duration_ms: Date.now() - stepStart,
            summary: 'Handled client-side by editor/UI',
          });
          continue;
        }

        if (action.type === 'open_page') {
          openPageId =
            action.target === 'new_page'
              ? (createdPageIds[createdPageIds.length - 1] ?? action.page_id ?? null)
              : (action.page_id ?? null);
          openPagePeek = action.peek ?? 'side';
          steps.push({
            index: i,
            action_type: 'open_page',
            status: 'succeeded',
            duration_ms: Date.now() - stepStart,
            summary: openPageId ? `Open page ${openPageId}` : 'No target page resolved',
            details: { open_page_id: openPageId, peek: openPagePeek },
          });
          continue;
        }

        if (action.type === 'edit_property') {
          if (!params.collectionId || !params.rowId) {
            throw new Error('edit_property requires a database row context');
          }
          const { row, propertyDefs } = await this.loadRowAndDefs(
            params.workspaceId,
            params.collectionId,
            params.rowId,
          );
          const evalCtx: AutomationEvalContext = {
            row,
            propertyDefs,
            actorId: params.actorId,
            now: this.nowFn(),
          };
          const updatePayload = this.buildResolvedPropertyUpdate(
            action.assignments,
            propertyDefs,
            evalCtx,
          );

          await this.databasesService.updateRow(
            params.collectionId,
            params.rowId,
            {
              workspace_id: params.workspaceId,
              ...(updatePayload.title !== undefined ? { title: updatePayload.title } : {}),
              properties: updatePayload.properties,
              actor_id: params.actorId,
            },
            params.automationContext,
          );

          if (!editedRowIds.includes(params.rowId)) {
            editedRowIds.push(params.rowId);
          }

          steps.push({
            index: i,
            action_type: 'edit_property',
            status: 'succeeded',
            duration_ms: Date.now() - stepStart,
            summary: `Updated ${action.assignments.length} property assignment(s) on row ${params.rowId}`,
            details: { row_id: params.rowId, updated_keys: Object.keys(updatePayload.properties) },
          });
          continue;
        }

        if (action.type === 'add_page') {
          const targetCollectionId = action.target_collection_id ?? params.collectionId;
          if (!targetCollectionId) {
            throw new Error('add_page requires target_collection_id');
          }
          if (params.enforceAcl) {
            await this.assertTargetCollectionEditAccess(
              params.workspaceId,
              targetCollectionId,
              params.actorId ?? params.ruleAuthorId ?? null,
              params.ruleAuthorId,
            );
          }

          const targetDefs = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', params.workspaceId)
            .where('collection_id', '=', targetCollectionId)
            .orderBy(sql`sort_key COLLATE "C"`, 'asc')
            .execute();

          let evalCtx: AutomationEvalContext;
          if (params.collectionId && params.rowId) {
            const loaded = await this.loadRowAndDefs(
              params.workspaceId,
              params.collectionId,
              params.rowId,
            );
            evalCtx = {
              row: loaded.row,
              propertyDefs: loaded.propertyDefs,
              actorId: params.actorId,
              now: this.nowFn(),
            };
          } else {
            const placeholderRow = {
              id: params.rowId ?? createUuidV7(),
              workspace_id: params.workspaceId,
              teamspace_id: null,
              parent_id: null,
              type: 'page',
              title: '',
              icon_cover: {},
              page_settings: {},
              properties: {},
              sort_key: 'a0',
              is_locked: false,
              restrict_access: false,
              archived_at: null,
              deleted_at: null,
              created_by: params.actorId,
              updated_by: params.actorId,
              created_at: this.nowFn(),
              updated_at: this.nowFn(),
            } as BlockRow;
            evalCtx = {
              row: placeholderRow,
              propertyDefs: targetDefs,
              actorId: params.actorId,
              now: this.nowFn(),
            };
          }

          let resolvedTitle = interpolateAutomationText(action.title ?? 'Untitled', evalCtx);
          if (action.title_formula) {
            const val = evaluateAutomationFormula(action.title_formula, evalCtx);
            resolvedTitle = formatFormulaValue(val) || resolvedTitle;
          }

          const updatePayload = this.buildResolvedPropertyUpdate(
            action.assignments ?? [],
            targetDefs,
            evalCtx,
          );

          const created = await this.databasesService.createRow(
            targetCollectionId,
            {
              workspace_id: params.workspaceId,
              title: updatePayload.title ?? resolvedTitle,
              ...(action.template_id ? { template_id: action.template_id } : {}),
              properties: updatePayload.properties,
              icon_cover: {},
              page_settings: {},
              skip_default_template: !action.template_id,
              actor_id: params.actorId,
            },
            params.automationContext,
          );

          createdPageIds.push(created.id);
          steps.push({
            index: i,
            action_type: 'add_page',
            status: 'succeeded',
            duration_ms: Date.now() - stepStart,
            summary: `Created page "${created.title}" (${created.id}) in database ${targetCollectionId}`,
            details: { created_page_id: created.id, target_collection_id: targetCollectionId },
          });
          continue;
        }

        if (action.type === 'edit_pages') {
          const targetCollectionId = action.target_collection_id ?? params.collectionId;
          if (!targetCollectionId) {
            throw new Error('edit_pages requires target_collection_id');
          }
          const aclActorId = params.actorId ?? params.ruleAuthorId ?? null;
          if (params.enforceAcl) {
            await this.assertTargetCollectionEditAccess(
              params.workspaceId,
              targetCollectionId,
              aclActorId,
              params.ruleAuthorId,
            );
          }

          const targetDefs = await this.db
            .selectFrom('property_def')
            .selectAll()
            .where('workspace_id', '=', params.workspaceId)
            .where('collection_id', '=', targetCollectionId)
            .orderBy(sql`sort_key COLLATE "C"`, 'asc')
            .execute();

          const queryRes = await this.databasesService.queryCollection(
            targetCollectionId,
            {
              workspace_id: params.workspaceId,
              ...(action.filter ? { filter: action.filter as DatabaseFilter } : {}),
              sorts: [],
              page_size: action.max_pages ?? 100,
              timezone: 'UTC',
              include_total: false,
            },
            { actorId: aclActorId, enforceAcl: params.enforceAcl },
          );

          const matchedIds = queryRes.results.map((r: { id: string }) => r.id);
          let updatedCount = 0;
          for (const targetRowId of matchedIds) {
            if (params.enforceAcl && this.permissionsService) {
              const canEditRow = await this.permissionsService.can(
                params.workspaceId,
                targetRowId,
                aclActorId,
                'edit_content',
              );
              if (!canEditRow) continue;
              if (params.ruleAuthorId && params.ruleAuthorId !== aclActorId) {
                const canAuthorEditRow = await this.permissionsService.can(
                  params.workspaceId,
                  targetRowId,
                  params.ruleAuthorId,
                  'edit_content',
                );
                if (!canAuthorEditRow) continue;
              }
            }
            const targetRowBlock = await this.db
              .selectFrom('block')
              .selectAll()
              .where('workspace_id', '=', params.workspaceId)
              .where('id', '=', targetRowId)
              .where('deleted_at', 'is', null)
              .executeTakeFirst();
            if (!targetRowBlock) continue;

            const evalCtx: AutomationEvalContext = {
              row: targetRowBlock,
              propertyDefs: targetDefs,
              actorId: params.actorId,
              now: this.nowFn(),
            };
            const updatePayload = this.buildResolvedPropertyUpdate(
              action.assignments,
              targetDefs,
              evalCtx,
            );
            await this.databasesService.updateRow(
              targetCollectionId,
              targetRowId,
              {
                workspace_id: params.workspaceId,
                ...(updatePayload.title !== undefined ? { title: updatePayload.title } : {}),
                properties: updatePayload.properties,
                actor_id: params.actorId,
              },
              params.automationContext,
            );
            updatedCount++;
            if (!editedRowIds.includes(targetRowId)) {
              editedRowIds.push(targetRowId);
            }
          }

          steps.push({
            index: i,
            action_type: 'edit_pages',
            status: 'succeeded',
            duration_ms: Date.now() - stepStart,
            summary: `Edited ${updatedCount} matching page(s) in database ${targetCollectionId}`,
            details: { target_collection_id: targetCollectionId, updated_count: updatedCount },
          });
          continue;
        }

        if (action.type === 'send_notification') {
          const recipients = new Set<string>(action.recipient_ids ?? []);
          if ((action.recipient_tokens ?? []).includes('trigger_actor') && params.actorId) {
            recipients.add(params.actorId);
          }

          let title = action.title;
          let body = action.message ?? '';

          if (params.collectionId && params.rowId) {
            const { row, propertyDefs } = await this.loadRowAndDefs(
              params.workspaceId,
              params.collectionId,
              params.rowId,
            );
            const evalCtx: AutomationEvalContext = {
              row,
              propertyDefs,
              actorId: params.actorId,
              now: this.nowFn(),
            };
            title = interpolateAutomationText(title, evalCtx);
            body = interpolateAutomationText(body, evalCtx);

            if (action.recipient_property_id) {
              const pDef = findPropertyDef(propertyDefs, action.recipient_property_id);
              if (pDef) {
                const rawVal = ((row.properties ?? {}) as Record<string, unknown>)[pDef.id];
                if (Array.isArray(rawVal)) {
                  for (const item of rawVal) {
                    if (typeof item === 'string' && isUuidV7(item)) recipients.add(item);
                    else if (
                      item &&
                      typeof item === 'object' &&
                      'id' in item &&
                      typeof (item as { id?: unknown }).id === 'string' &&
                      isUuidV7((item as { id: string }).id)
                    ) {
                      recipients.add((item as { id: string }).id);
                    }
                  }
                }
              }
            }
          }

          let sentCount = 0;
          for (const userId of recipients) {
            await this.db
              .insertInto('inbox_notification')
              .values({
                id: createUuidV7(),
                workspace_id: params.workspaceId,
                user_id: userId,
                kind: 'automation',
                title,
                body,
                page_id: params.rowId,
                block_uuid: params.rowId,
                actor_id: params.actorId,
                reminder_id: null,
                is_read: false,
                is_archived: false,
              })
              .execute();
            sentCount++;
          }

          steps.push({
            index: i,
            action_type: 'send_notification',
            status: 'succeeded',
            duration_ms: Date.now() - stepStart,
            summary: `Sent notification "${title}" to ${sentCount} recipient(s)`,
            details: { recipients_notified: sentCount },
          });
          continue;
        }

        if (action.type === 'send_webhook') {
          let rowSnapshot: Record<string, unknown> | null = null;
          if (action.include_row_properties !== false && params.collectionId && params.rowId) {
            const { row } = await this.loadRowAndDefs(
              params.workspaceId,
              params.collectionId,
              params.rowId,
            );
            rowSnapshot = {
              id: row.id,
              title: row.title,
              properties: row.properties ?? {},
              updated_at: toIso(row.updated_at),
            };
          }

          const payload: Record<string, unknown> = {
            event: 'automation.triggered',
            workspace_id: params.workspaceId,
            collection_id: params.collectionId,
            automation_id: params.automationId,
            run_id: params.runId,
            actor_id: params.actorId,
            timestamp: this.nowFn().toISOString(),
            ...(rowSnapshot ? { page: rowSnapshot } : {}),
            ...(action.custom_payload && Object.keys(action.custom_payload).length > 0
              ? { data: action.custom_payload }
              : {}),
          };

          const { secret: decryptedSecret, headers: decryptedHeaders } =
            decryptWebhookSecretsForRuntime(action, this.keyring);

          const delivery = await sendSignedWebhook(
            {
              url: action.url,
              payload,
              secret: decryptedSecret,
              headers: decryptedHeaders,
              automationId: params.automationId,
              runId: params.runId,
            },
            this.webhookOptions,
          );

          if (!delivery.ok) {
            throw new Error(
              `Webhook returned HTTP ${delivery.status}: ${delivery.responsePreview}`,
            );
          }

          steps.push({
            index: i,
            action_type: 'send_webhook',
            status: 'succeeded',
            duration_ms: Date.now() - stepStart,
            summary: `Delivered signed webhook to ${delivery.finalUrl} (HTTP ${delivery.status})`,
            details: {
              http_status: delivery.status,
              signed: Boolean(delivery.signature),
            },
          });
          continue;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown automation action error';
        failedError = message;
        steps.push({
          index: i,
          action_type: action.type,
          status: 'failed',
          duration_ms: Date.now() - stepStart,
          summary: `Failed: ${message}`,
          error: message,
        });
        break;
      }
    }

    return {
      status: failedError ? 'failed' : 'succeeded',
      steps,
      created_page_ids: createdPageIds,
      edited_row_ids: editedRowIds,
      open_page_id: openPageId,
      open_page_peek: openPagePeek,
      error_message: failedError,
    };
  }
}

export class AutomationWorkerScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly service: AutomationService,
    private readonly intervalMs = 2_000,
    private readonly onError?: (err: unknown) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.service.processPendingEvents();
    } catch (err) {
      this.onError?.(err);
    } finally {
      this.running = false;
    }
  }
}
