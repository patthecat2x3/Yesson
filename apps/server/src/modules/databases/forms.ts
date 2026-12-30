import {
  type FormSubmitRequest,
  type FormSubmitResponse,
  FormViewConfigSchema,
  type PropertyDef,
  type PropertyType,
  type PublicFormMetaResponse,
  type PublicFormQuestion,
  READ_ONLY_PROPERTY_TYPES,
  SelectPropertyConfigSchema,
  StatusPropertyConfigSchema,
  isUuidV7,
  validateAndCoercePropertyValue,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { CollectionRow, CollectionViewRow, Database, PropertyDefRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';
import type { RateLimitService } from '../security/rate-limit-service.js';
import type { DatabasesService } from './service.js';

export interface PublicFormRateLimitOptions {
  maxRequests?: number;
  windowMs?: number;
  maxBuckets?: number;
  rateLimitService?: RateLimitService;
}

const DEFAULT_PUBLIC_FORM_MAX_BUCKETS = 10_000;

export class PublicFormRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxBuckets: number;
  private readonly rateLimitService: RateLimitService | undefined;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: PublicFormRateLimitOptions = {}) {
    this.maxRequests = options.maxRequests ?? 20;
    this.windowMs = options.windowMs ?? 60_000;
    this.maxBuckets = Math.max(
      10,
      Math.floor(options.maxBuckets ?? DEFAULT_PUBLIC_FORM_MAX_BUCKETS),
    );
    this.rateLimitService = options.rateLimitService;
  }

  get bucketCount(): number {
    return this.buckets.size;
  }

  private evictIfNeeded(nowMs: number): void {
    if (this.buckets.size < this.maxBuckets) return;
    const cutoff = nowMs - this.windowMs;
    for (const [k, timestamps] of this.buckets.entries()) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1]! <= cutoff) {
        this.buckets.delete(k);
      }
    }
    while (this.buckets.size >= this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  async checkAsync(
    formKey: string,
    clientIp: string,
    nowMs = Date.now(),
  ): Promise<{
    allowed: boolean;
    retryAfterSeconds: number;
    remaining: number;
    limit: number;
    resetAtMs: number;
  }> {
    if (this.rateLimitService) {
      const decision = await this.rateLimitService.consume(
        'public_forms',
        `${formKey}::${clientIp || 'unknown'}`,
        { maxRequests: this.maxRequests, windowMs: this.windowMs },
        nowMs,
      );
      return {
        allowed: decision.allowed,
        retryAfterSeconds: decision.retryAfterSeconds,
        remaining: decision.remaining,
        limit: decision.limit,
        resetAtMs: decision.resetAtMs,
      };
    }
    const sync = this.check(formKey, clientIp, nowMs);
    return {
      ...sync,
      limit: this.maxRequests,
      resetAtMs: nowMs + (sync.allowed ? this.windowMs : sync.retryAfterSeconds * 1_000),
    };
  }

  check(
    formKey: string,
    clientIp: string,
    nowMs = Date.now(),
  ): {
    allowed: boolean;
    retryAfterSeconds: number;
    remaining: number;
  } {
    const key = `${formKey}::${clientIp || 'unknown'}`;
    const cutoff = nowMs - this.windowMs;
    const prev = this.buckets.get(key);
    const recent = prev ? prev.filter((ts) => ts > cutoff) : [];
    if (prev) {
      this.buckets.delete(key);
    } else {
      this.evictIfNeeded(nowMs);
    }

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - nowMs);
      this.buckets.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        remaining: 0,
      };
    }

    recent.push(nowMs);
    this.buckets.set(key, recent);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxRequests - recent.length),
    };
  }
}

interface ResolvedFormContext {
  view: CollectionViewRow;
  collection: CollectionRow;
  properties: PropertyDefRow[];
  formConfig: ReturnType<typeof FormViewConfigSchema.parse>;
}

async function resolveFormContext(
  db: Kysely<Database>,
  identifier: string,
): Promise<ResolvedFormContext> {
  const trimmed = identifier.trim();
  if (!trimmed) {
    throw new HttpError(404, 'not_found', 'Form not found');
  }

  let view: CollectionViewRow | undefined;
  if (isUuidV7(trimmed)) {
    view = await db
      .selectFrom('collection_view')
      .selectAll()
      .where('id', '=', trimmed)
      .where('type', '=', 'form')
      .executeTakeFirst();
  }

  if (!view) {
    view = await db
      .selectFrom('collection_view')
      .selectAll()
      .where('type', '=', 'form')
      .where(sql<boolean>`(view_settings->'form'->>'share_slug') = ${trimmed}`)
      .executeTakeFirst();
  }

  if (!view) {
    throw new HttpError(404, 'not_found', `Form "${trimmed}" not found`);
  }

  const collection = await db
    .selectFrom('collection')
    .selectAll()
    .where('id', '=', view.collection_id)
    .where('workspace_id', '=', view.workspace_id)
    .executeTakeFirst();

  if (!collection) {
    throw new HttpError(404, 'not_found', `Database for form "${trimmed}" not found`);
  }

  const properties = await db
    .selectFrom('property_def')
    .selectAll()
    .where('collection_id', '=', collection.id)
    .where('workspace_id', '=', collection.workspace_id)
    .orderBy('sort_key', 'asc')
    .execute();

  const rawSettings = (view.view_settings ?? {}) as Record<string, unknown>;
  const rawForm =
    rawSettings['form'] && typeof rawSettings['form'] === 'object'
      ? (rawSettings['form'] as Record<string, unknown>)
      : {};
  const parsed = FormViewConfigSchema.safeParse(rawForm);
  const formConfig = parsed.success
    ? parsed.data
    : FormViewConfigSchema.parse({ title: view.name });

  return { view, collection, properties, formConfig };
}

function toPropertyDef(row: PropertyDefRow): PropertyDef {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    collection_id: row.collection_id,
    name: row.name,
    type: row.type as PropertyType,
    config: (row.config ?? {}) as Record<string, unknown>,
    sort_key: row.sort_key,
    is_primary: row.is_primary,
    is_visible: row.is_visible,
    created_at:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updated_at:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function extractSafeOptions(prop: PropertyDefRow) {
  if (prop.type === 'status') {
    const parsed = StatusPropertyConfigSchema.safeParse(prop.config ?? {});
    return parsed.success ? parsed.data.options : undefined;
  }
  if (prop.type === 'select' || prop.type === 'multi_select') {
    const parsed = SelectPropertyConfigSchema.safeParse(prop.config ?? {});
    return parsed.success ? parsed.data.options : undefined;
  }
  return undefined;
}

function buildEffectiveQuestions(ctx: ResolvedFormContext): Array<{
  id: string;
  property_id: string;
  label: string;
  help_text: string;
  required: boolean;
  prop: PropertyDefRow;
}> {
  const byId = new Map(ctx.properties.map((p) => [p.id, p]));
  const byName = new Map(ctx.properties.map((p) => [p.name.toLowerCase(), p]));

  // If explicit questions are configured, use them in order; otherwise auto-expose editable properties
  if (ctx.formConfig.questions.length > 0) {
    const sorted = [...ctx.formConfig.questions]
      .filter((q) => !q.hidden)
      .sort((a, b) => a.order - b.order);

    const out: Array<{
      id: string;
      property_id: string;
      label: string;
      help_text: string;
      required: boolean;
      prop: PropertyDefRow;
    }> = [];

    for (const q of sorted) {
      const prop = byId.get(q.property_id) ?? byName.get(q.property_id.toLowerCase());
      if (!prop) continue;
      if (READ_ONLY_PROPERTY_TYPES.has(prop.type as PropertyType)) continue;
      out.push({
        id: q.id,
        property_id: prop.id,
        label: q.label || prop.name,
        help_text: q.help_text ?? '',
        required: Boolean(q.required),
        prop,
      });
    }
    return out;
  }

  return ctx.properties
    .filter((p) => !READ_ONLY_PROPERTY_TYPES.has(p.type as PropertyType))
    .map((prop) => ({
      id: `q-${prop.id}`,
      property_id: prop.id,
      label: prop.name,
      help_text: '',
      required: prop.is_primary,
      prop,
    }));
}

function isEmptySubmissionValue(propType: PropertyType, value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (propType === 'checkbox') {
    return value !== true;
  }
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') {
    if ('start' in value) {
      const start = (value as { start?: unknown }).start;
      return typeof start !== 'string' || start.trim() === '';
    }
    if ('name' in value) {
      const name = (value as { name?: unknown }).name;
      return typeof name !== 'string' || name.trim() === '';
    }
  }
  return false;
}

export async function getFormMetadata(
  db: Kysely<Database>,
  identifier: string,
  options: {
    actorId: string | null;
    permissionsService?: PermissionsService | undefined;
  },
): Promise<PublicFormMetaResponse> {
  const ctx = await resolveFormContext(db, identifier);

  if (!ctx.formConfig.is_public) {
    if (!options.actorId) {
      throw new HttpError(403, 'forbidden', 'This form is restricted to workspace members');
    }
    if (options.permissionsService) {
      const actor = await options.permissionsService.resolveActor(
        ctx.collection.workspace_id,
        options.actorId,
      );
      if (!actor.isLegacyOpenWorkspace && !actor.isWorkspaceMember) {
        throw new HttpError(403, 'forbidden', 'This form is restricted to workspace members');
      }
      await options.permissionsService.assertCan(
        ctx.collection.workspace_id,
        ctx.collection.block_id,
        options.actorId,
        'read',
      );
    }
  }

  const effective = buildEffectiveQuestions(ctx);
  const questions: PublicFormQuestion[] = effective.map((q) => {
    const opts = extractSafeOptions(q.prop);
    return {
      id: q.id,
      property_id: q.property_id,
      property_type: q.prop.type as PropertyType,
      label: q.label,
      help_text: q.help_text,
      required: q.required,
      ...(opts ? { options: opts } : {}),
    };
  });

  return {
    view_id: ctx.view.id,
    collection_id: ctx.collection.id,
    share_slug: ctx.formConfig.share_slug ?? ctx.view.id,
    title: ctx.formConfig.title || ctx.view.name,
    description: ctx.formConfig.description ?? '',
    confirmation_message:
      ctx.formConfig.confirmation_message ?? 'Thanks! Your response has been recorded.',
    is_public: ctx.formConfig.is_public,
    accept_responses: ctx.formConfig.accept_responses,
    questions,
  };
}

export async function submitFormResponse(
  db: Kysely<Database>,
  databasesService: DatabasesService,
  identifier: string,
  req: FormSubmitRequest,
  options: {
    clientIp: string;
    actorId: string | null;
    permissionsService?: PermissionsService | undefined;
    rateLimiter: PublicFormRateLimiter;
  },
): Promise<{
  response: FormSubmitResponse;
  workspaceId: string;
  collectionId: string;
  rowId: string;
}> {
  const ctx = await resolveFormContext(db, identifier);

  if (!ctx.formConfig.accept_responses) {
    throw new HttpError(403, 'forbidden', 'This form is no longer accepting responses');
  }

  if (ctx.formConfig.is_public) {
    const rate = await options.rateLimiter.checkAsync(ctx.view.id, options.clientIp);
    if (!rate.allowed) {
      throw new HttpError(
        429,
        'rate_limited',
        'Too many form submissions. Please try again later.',
        {
          surface: 'public_forms',
          retry_after_seconds: rate.retryAfterSeconds,
          limit: rate.limit,
        },
      );
    }
  } else {
    if (!options.actorId) {
      throw new HttpError(403, 'forbidden', 'This form is restricted to workspace members');
    }
    if (options.permissionsService) {
      const actor = await options.permissionsService.resolveActor(
        ctx.collection.workspace_id,
        options.actorId,
      );
      if (!actor.isLegacyOpenWorkspace && !actor.isWorkspaceMember) {
        throw new HttpError(403, 'forbidden', 'This form is restricted to workspace members');
      }
      await options.permissionsService.assertCan(
        ctx.collection.workspace_id,
        ctx.collection.block_id,
        options.actorId,
        'read',
      );
    }
  }

  const effective = buildEffectiveQuestions(ctx);
  const validatedProperties: Record<string, unknown> = {};
  let resolvedTitle = '';

  for (const q of effective) {
    const rawVal =
      q.property_id in req.answers
        ? req.answers[q.property_id]
        : q.id in req.answers
          ? req.answers[q.id]
          : undefined;

    const propType = q.prop.type as PropertyType;
    if (q.required && isEmptySubmissionValue(propType, rawVal)) {
      throw new HttpError(400, 'validation_error', `Required field "${q.label}" is missing`, {
        field: q.property_id,
        question_id: q.id,
      });
    }

    if (rawVal === undefined) {
      continue;
    }

    const propDef = toPropertyDef(q.prop);
    const coerced = validateAndCoercePropertyValue(propDef, rawVal);
    if (!coerced.ok) {
      throw new HttpError(400, 'validation_error', coerced.error, {
        field: q.property_id,
        question_id: q.id,
      });
    }

    if (propType === 'title') {
      resolvedTitle =
        typeof coerced.value === 'string' ? coerced.value : String(coerced.value ?? '');
    } else {
      validatedProperties[q.property_id] = coerced.value;
    }
  }

  if (!resolvedTitle.trim()) {
    resolvedTitle = req.submitter_name
      ? `${ctx.formConfig.title || ctx.view.name} — ${req.submitter_name}`
      : `${ctx.formConfig.title || ctx.view.name} response`;
  }

  const createdRow = await databasesService.createRow(ctx.collection.id, {
    workspace_id: ctx.collection.workspace_id,
    title: resolvedTitle,
    icon_cover: {},
    page_settings: {
      font: 'default',
      small_text: false,
      full_width: false,
      backlinks_mode: 'expanded',
      comments_mode: 'default',
    },
    properties: validatedProperties,
    view_id: ctx.view.id,
    skip_default_template: false,
    actor_id: options.actorId ?? null,
  });

  return {
    workspaceId: ctx.collection.workspace_id,
    collectionId: ctx.collection.id,
    rowId: createdRow.id,
    response: {
      submitted: true,
      row_id: createdRow.id,
      collection_id: ctx.collection.id,
      title: createdRow.title,
      confirmation_message:
        ctx.formConfig.confirmation_message ?? 'Thanks! Your response has been recorded.',
      submitted_at: createdRow.created_at,
    },
  };
}
