import crypto from 'node:crypto';
import {
  type CreateSsoProviderRequest,
  type SsoDiscoverRequest,
  type SsoDiscoverResponse,
  type SsoInitiateRequest,
  type SsoInitiateResponse,
  type SsoProvider,
  type UpdateSsoProviderRequest,
  createUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, SsoProviderRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { autoJoinDefaultTeamspaces } from '../teamspaces/default-join.js';
import type { AuthAdapter, AuthSignInResult } from '../identity/auth-adapter.js';
import {
  type OidcRuntimeOptions,
  buildOidcAuthorizationUrl,
  createPkcePair,
  discoverOidcConfiguration,
  exchangeOidcCodeAndVerify,
  resolveDefaultIssuerForPreset,
} from './oidc.js';
import { type SecurityPolicyService, parseAllowedEmailDomains } from './policy-service.js';
import {
  buildSamlAuthnRequest,
  buildSamlSpMetadataXml,
  normalizeX509Pem,
  parseSamlIdpMetadataXml,
  verifySamlResponse,
} from './saml.js';

import { type CryptoKeyring, createCryptoKeyring } from './crypto-keyring.js';
import { toIso } from '../../lib/helpers.js';

function resolveSsoKeyring(secretOrKeyring: string | CryptoKeyring): CryptoKeyring {
  return typeof secretOrKeyring === 'string'
    ? createCryptoKeyring({ authSecret: secretOrKeyring })
    : secretOrKeyring;
}

export function encryptSsoSecret(
  plain: string,
  authSecretOrKeyring: string | CryptoKeyring,
): string {
  return resolveSsoKeyring(authSecretOrKeyring).encrypt(plain, 'sso-secret');
}

export function decryptSsoSecret(
  payload: string,
  authSecretOrKeyring: string | CryptoKeyring,
): string {
  return resolveSsoKeyring(authSecretOrKeyring).decrypt(payload, 'sso-secret');
}

/**
 * Validates that an SSO post-login `redirect_to` target is strictly a safe,
 * same-origin relative path (e.g. `/app?tab=security`), rejecting absolute URLs,
 * protocol-relative URLs (`//evil.example`), backslashes (`/\evil.example`),
 * schemes (`javascript:`, `https:`), and ASCII control characters (BUG-031).
 */
function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function validateSafeSsoRedirectTo(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  if (
    typeof raw !== 'string' ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    raw.includes('\\') ||
    hasAsciiControlChar(raw)
  ) {
    throw new HttpError(
      400,
      'validation_error',
      'redirect_to must be a safe same-origin relative path starting with "/"',
      { reason: 'invalid_redirect_to' },
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(raw, 'https://yesson.invalid');
  } catch {
    throw new HttpError(
      400,
      'validation_error',
      'redirect_to must be a safe same-origin relative path starting with "/"',
      { reason: 'invalid_redirect_to' },
    );
  }
  if (parsed.origin !== 'https://yesson.invalid' || !parsed.pathname.startsWith('/')) {
    throw new HttpError(
      400,
      'validation_error',
      'redirect_to must be a safe same-origin relative path starting with "/"',
      { reason: 'invalid_redirect_to' },
    );
  }
  return raw;
}

function assertHttpOrHttpsUrl(raw: string | null | undefined, fieldName: string): void {
  if (!raw) return;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new HttpError(400, 'validation_error', `${fieldName} must be a valid http(s) URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new HttpError(400, 'validation_error', `${fieldName} must use http: or https: scheme`);
  }
}

export interface SsoCallbackResult extends AuthSignInResult {
  workspace_id: string;
  provider_id: string;
  redirect_to: string | null;
}

export class SsoService {
  private readonly keyring: CryptoKeyring;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly authAdapter: AuthAdapter,
    private readonly policyService: SecurityPolicyService,
    private readonly options: {
      baseUrl: string;
      authSecret: string;
      keyring?: CryptoKeyring;
      oidcOptions?: OidcRuntimeOptions;
    },
  ) {
    this.keyring = options.keyring ?? createCryptoKeyring({ authSecret: options.authSecret });
  }

  private normalizeBaseUrl(): string {
    return this.options.baseUrl.replace(/\/+$/, '');
  }

  private spAcsUrl(providerId: string): string {
    return `${this.normalizeBaseUrl()}/api/auth/sso/saml/${providerId}/acs`;
  }

  private spMetadataUrl(providerId: string): string {
    return `${this.normalizeBaseUrl()}/api/auth/sso/saml/${providerId}/metadata`;
  }

  private oidcCallbackUrl(providerId: string): string {
    return `${this.normalizeBaseUrl()}/api/auth/sso/oidc/${providerId}/callback`;
  }

  private serializeProvider(row: SsoProviderRow): SsoProvider {
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      protocol: row.protocol,
      preset: row.preset,
      name: row.name,
      enabled: row.enabled,
      saml_idp_entity_id: row.saml_idp_entity_id,
      saml_sso_url: row.saml_sso_url,
      saml_idp_certificate_pem: row.saml_idp_certificate_pem,
      saml_metadata_xml: row.saml_metadata_xml,
      saml_sp_entity_id: row.saml_sp_entity_id ?? this.spMetadataUrl(row.id),
      saml_name_id_format: row.saml_name_id_format,
      saml_want_assertions_signed: row.saml_want_assertions_signed,
      saml_clock_skew_seconds: row.saml_clock_skew_seconds,
      oidc_issuer_url: row.oidc_issuer_url,
      oidc_client_id: row.oidc_client_id,
      oidc_client_secret_prefix: row.oidc_client_secret_prefix,
      oidc_has_client_secret: Boolean(row.oidc_client_secret_encrypted),
      oidc_authorization_endpoint: row.oidc_authorization_endpoint,
      oidc_token_endpoint: row.oidc_token_endpoint,
      oidc_userinfo_endpoint: row.oidc_userinfo_endpoint,
      oidc_jwks_uri: row.oidc_jwks_uri,
      oidc_scopes: row.oidc_scopes,
      jit_provisioning: row.jit_provisioning,
      default_role: row.default_role,
      sp_acs_url: this.spAcsUrl(row.id),
      sp_metadata_url: this.spMetadataUrl(row.id),
      oidc_callback_url: this.oidcCallbackUrl(row.id),
      created_by: row.created_by,
      created_at: toIso(row.created_at),
      updated_at: toIso(row.updated_at),
    };
  }

  async listProviders(workspaceId: string): Promise<SsoProvider[]> {
    await this.policyService.assertWorkspaceExists(workspaceId);
    const rows = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('created_at', 'asc')
      .execute();
    return rows.map((r) => this.serializeProvider(r));
  }

  async getProvider(workspaceId: string, providerId: string): Promise<SsoProvider> {
    const row = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', providerId)
      .executeTakeFirst();
    if (!row) {
      throw new HttpError(404, 'not_found', `SSO provider ${providerId} not found`);
    }
    return this.serializeProvider(row);
  }

  async createProvider(
    workspaceId: string,
    input: CreateSsoProviderRequest,
    actorId: string | null = null,
  ): Promise<SsoProvider> {
    await this.policyService.assertWorkspaceExists(workspaceId);
    const id = createUuidV7();
    const now = new Date();

    let samlIdpEntityId = input.saml_idp_entity_id ?? null;
    let samlSsoUrl = input.saml_sso_url ?? null;
    let samlCertPem = input.saml_idp_certificate_pem ?? null;
    let samlNameIdFormat = input.saml_name_id_format ?? null;

    if (input.protocol === 'saml') {
      if (input.saml_metadata_xml) {
        const parsed = parseSamlIdpMetadataXml(input.saml_metadata_xml);
        samlIdpEntityId = samlIdpEntityId ?? parsed.idp_entity_id;
        samlSsoUrl = samlSsoUrl ?? parsed.sso_url;
        samlCertPem = samlCertPem ?? parsed.certificate_pem;
        samlNameIdFormat = samlNameIdFormat ?? parsed.name_id_format;
      }
      if (samlCertPem) {
        samlCertPem = normalizeX509Pem(samlCertPem).pem;
      }
      if (input.enabled !== false && (!samlIdpEntityId || !samlSsoUrl || !samlCertPem)) {
        throw new HttpError(
          400,
          'validation_error',
          'Enabled SAML 2.0 providers require IdP Entity ID, SSO URL, and X.509 certificate (or IdP Metadata XML)',
        );
      }
      assertHttpOrHttpsUrl(samlSsoUrl, 'saml_sso_url');
    }

    let oidcIssuer =
      input.oidc_issuer_url ?? resolveDefaultIssuerForPreset(input.preset ?? 'custom');
    if (input.protocol === 'oidc') {
      if (input.enabled !== false && (!oidcIssuer || !input.oidc_client_id)) {
        throw new HttpError(
          400,
          'validation_error',
          'Enabled OIDC providers require issuer URL and client ID',
        );
      }
      if (oidcIssuer) {
        let end = oidcIssuer.length;
        while (end > 0 && oidcIssuer.charCodeAt(end - 1) === 47) {
          end -= 1;
        }
        oidcIssuer = end === oidcIssuer.length ? oidcIssuer : oidcIssuer.slice(0, end);
      }
      assertHttpOrHttpsUrl(oidcIssuer, 'oidc_issuer_url');
      assertHttpOrHttpsUrl(input.oidc_authorization_endpoint, 'oidc_authorization_endpoint');
      assertHttpOrHttpsUrl(input.oidc_token_endpoint, 'oidc_token_endpoint');
      assertHttpOrHttpsUrl(input.oidc_userinfo_endpoint, 'oidc_userinfo_endpoint');
      assertHttpOrHttpsUrl(input.oidc_jwks_uri, 'oidc_jwks_uri');
    }

    const encryptedSecret = input.oidc_client_secret
      ? encryptSsoSecret(input.oidc_client_secret, this.keyring)
      : null;
    const secretPrefix = input.oidc_client_secret
      ? `${input.oidc_client_secret.slice(0, 4)}***`
      : null;

    const inserted = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('sso_provider')
        .values({
          id,
          workspace_id: workspaceId,
          protocol: input.protocol,
          preset: input.preset ?? 'custom',
          name: input.name,
          enabled: input.enabled ?? true,
          saml_idp_entity_id: samlIdpEntityId,
          saml_sso_url: samlSsoUrl,
          saml_idp_certificate_pem: samlCertPem,
          saml_metadata_xml: input.saml_metadata_xml ?? null,
          saml_sp_entity_id: input.saml_sp_entity_id ?? this.spMetadataUrl(id),
          saml_name_id_format: samlNameIdFormat,
          saml_want_assertions_signed: input.saml_want_assertions_signed ?? true,
          saml_clock_skew_seconds: input.saml_clock_skew_seconds ?? 120,
          oidc_issuer_url: oidcIssuer,
          oidc_client_id: input.oidc_client_id ?? null,
          oidc_client_secret_encrypted: encryptedSecret,
          oidc_client_secret_kid: encryptedSecret ? this.keyring.activeKid : null,
          oidc_client_secret_prefix: secretPrefix,
          oidc_authorization_endpoint: input.oidc_authorization_endpoint ?? null,
          oidc_token_endpoint: input.oidc_token_endpoint ?? null,
          oidc_userinfo_endpoint: input.oidc_userinfo_endpoint ?? null,
          oidc_jwks_uri: input.oidc_jwks_uri ?? null,
          oidc_scopes: input.oidc_scopes ?? 'openid email profile',
          jit_provisioning: input.jit_provisioning ?? true,
          default_role: input.default_role ?? 'member',
          created_by: actorId,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'sso_provider.created',
          actor_id: actorId,
          payload: JSON.stringify({
            provider_id: row.id,
            protocol: row.protocol,
            preset: row.preset,
            name: row.name,
          }),
        })
        .execute();

      return row;
    });

    return this.serializeProvider(inserted);
  }

  async updateProvider(
    workspaceId: string,
    providerId: string,
    input: UpdateSsoProviderRequest,
    actorId: string | null = null,
  ): Promise<SsoProvider> {
    const existing = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', providerId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `SSO provider ${providerId} not found`);
    }

    const patch: Record<string, unknown> = { updated_at: new Date() };
    if (input.name !== undefined) patch['name'] = input.name;
    if (input.preset !== undefined) patch['preset'] = input.preset;
    if (input.enabled !== undefined) patch['enabled'] = input.enabled;
    if (input.jit_provisioning !== undefined) patch['jit_provisioning'] = input.jit_provisioning;
    if (input.default_role !== undefined) patch['default_role'] = input.default_role;

    if (existing.protocol === 'saml') {
      if (input.saml_metadata_xml !== undefined) {
        patch['saml_metadata_xml'] = input.saml_metadata_xml;
        if (input.saml_metadata_xml) {
          const parsed = parseSamlIdpMetadataXml(input.saml_metadata_xml);
          patch['saml_idp_entity_id'] = input.saml_idp_entity_id ?? parsed.idp_entity_id;
          patch['saml_sso_url'] = input.saml_sso_url ?? parsed.sso_url;
          patch['saml_idp_certificate_pem'] =
            input.saml_idp_certificate_pem !== undefined
              ? input.saml_idp_certificate_pem
                ? normalizeX509Pem(input.saml_idp_certificate_pem).pem
                : null
              : parsed.certificate_pem;
          if (parsed.name_id_format && input.saml_name_id_format === undefined) {
            patch['saml_name_id_format'] = parsed.name_id_format;
          }
        }
      }
      if (input.saml_idp_entity_id !== undefined)
        patch['saml_idp_entity_id'] = input.saml_idp_entity_id;
      if (input.saml_sso_url !== undefined) patch['saml_sso_url'] = input.saml_sso_url;
      if (input.saml_idp_certificate_pem !== undefined) {
        patch['saml_idp_certificate_pem'] = input.saml_idp_certificate_pem
          ? normalizeX509Pem(input.saml_idp_certificate_pem).pem
          : null;
      }
      if (input.saml_sp_entity_id !== undefined)
        patch['saml_sp_entity_id'] = input.saml_sp_entity_id;
      if (input.saml_name_id_format !== undefined)
        patch['saml_name_id_format'] = input.saml_name_id_format;
      if (input.saml_want_assertions_signed !== undefined) {
        patch['saml_want_assertions_signed'] = input.saml_want_assertions_signed;
      }
      if (input.saml_clock_skew_seconds !== undefined) {
        patch['saml_clock_skew_seconds'] = input.saml_clock_skew_seconds;
      }
    } else {
      if (input.oidc_issuer_url !== undefined) {
        if (input.oidc_issuer_url) {
          let end = input.oidc_issuer_url.length;
          while (end > 0 && input.oidc_issuer_url.charCodeAt(end - 1) === 47) {
            end -= 1;
          }
          patch['oidc_issuer_url'] =
            end === input.oidc_issuer_url.length
              ? input.oidc_issuer_url
              : input.oidc_issuer_url.slice(0, end);
        } else {
          patch['oidc_issuer_url'] = null;
        }
      }
      if (input.oidc_client_id !== undefined) patch['oidc_client_id'] = input.oidc_client_id;
      if (input.oidc_client_secret !== undefined) {
        patch['oidc_client_secret_encrypted'] = input.oidc_client_secret
          ? encryptSsoSecret(input.oidc_client_secret, this.keyring)
          : null;
        patch['oidc_client_secret_kid'] = input.oidc_client_secret ? this.keyring.activeKid : null;
        patch['oidc_client_secret_prefix'] = input.oidc_client_secret
          ? `${input.oidc_client_secret.slice(0, 4)}***`
          : null;
      }
      if (input.oidc_authorization_endpoint !== undefined) {
        patch['oidc_authorization_endpoint'] = input.oidc_authorization_endpoint;
      }
      if (input.oidc_token_endpoint !== undefined) {
        patch['oidc_token_endpoint'] = input.oidc_token_endpoint;
      }
      if (input.oidc_userinfo_endpoint !== undefined) {
        patch['oidc_userinfo_endpoint'] = input.oidc_userinfo_endpoint;
      }
      if (input.oidc_jwks_uri !== undefined) {
        patch['oidc_jwks_uri'] = input.oidc_jwks_uri;
      }
      if (input.oidc_scopes !== undefined) patch['oidc_scopes'] = input.oidc_scopes;
    }

    const updated = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .updateTable('sso_provider')
        .set(patch)
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', providerId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'sso_provider.updated',
          actor_id: actorId,
          payload: JSON.stringify({ provider_id: row.id, enabled: row.enabled }),
        })
        .execute();

      return row;
    });

    return this.serializeProvider(updated);
  }

  async deleteProvider(
    workspaceId: string,
    providerId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.db
      .selectFrom('sso_provider')
      .select(['id', 'workspace_id'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', providerId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `SSO provider ${providerId} not found`);
    }

    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('sso_provider')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', providerId)
        .execute();

      // If no enabled providers remain, automatically turn off enforce_sso to prevent permanent lockout
      const remaining = await trx
        .selectFrom('sso_provider')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('enabled', '=', true)
        .limit(1)
        .executeTakeFirst();

      if (!remaining) {
        await trx
          .updateTable('workspace_security_policy')
          .set({ enforce_sso: false, updated_at: new Date() })
          .where('workspace_id', '=', workspaceId)
          .execute();
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'sso_provider.deleted',
          actor_id: actorId,
          payload: JSON.stringify({ provider_id: providerId }),
        })
        .execute();
    });

    return { deleted: true, id: providerId };
  }

  async getSpMetadataXml(providerId: string): Promise<string> {
    const row = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('id', '=', providerId)
      .where('protocol', '=', 'saml')
      .executeTakeFirst();
    if (!row) {
      throw new HttpError(404, 'not_found', `SAML provider ${providerId} not found`);
    }
    return buildSamlSpMetadataXml({
      spEntityId: row.saml_sp_entity_id ?? this.spMetadataUrl(row.id),
      acsUrl: this.spAcsUrl(row.id),
      nameIdFormat: row.saml_name_id_format,
    });
  }

  async discover(input: SsoDiscoverRequest): Promise<SsoDiscoverResponse> {
    const workspaceIds = new Set<string>();
    let ssoEnforced = false;
    let ownerBreakGlassEnabled = true;

    if (input.workspace_id) {
      workspaceIds.add(input.workspace_id);
      const policy = await this.policyService.getPolicy(input.workspace_id);
      ssoEnforced = policy.enforce_sso;
      ownerBreakGlassEnabled = policy.owner_break_glass_enabled;
    }

    if (input.email) {
      const normalized = input.email.trim().toLowerCase();
      const domain = normalized.slice(normalized.lastIndexOf('@') + 1);

      const user = await this.db
        .selectFrom('user')
        .select('id')
        .where('email', '=', normalized)
        .executeTakeFirst();

      if (user) {
        const memberships = await this.db
          .selectFrom('workspace_member')
          .select('workspace_id')
          .where('user_id', '=', user.id)
          .where('status', '=', 'active')
          .execute();
        for (const m of memberships) {
          workspaceIds.add(m.workspace_id);
        }
      }

      if (domain) {
        const policies = await this.db
          .selectFrom('workspace_security_policy')
          .select([
            'workspace_id',
            'enforce_sso',
            'owner_break_glass_enabled',
            'allowed_email_domains',
          ])
          .execute();
        for (const p of policies) {
          const domains = parseAllowedEmailDomains(p.allowed_email_domains);
          if (domains.some((d) => d.domain === domain)) {
            workspaceIds.add(p.workspace_id);
          }
        }
      }
    }

    if (workspaceIds.size === 0) {
      return {
        sso_enforced: false,
        owner_break_glass_enabled: true,
        providers: [],
      };
    }

    const wsList = Array.from(workspaceIds);
    const [providers, policies] = await Promise.all([
      this.db
        .selectFrom('sso_provider')
        .selectAll()
        .where('workspace_id', 'in', wsList)
        .where('enabled', '=', true)
        .orderBy('created_at', 'asc')
        .execute(),
      this.db
        .selectFrom('workspace_security_policy')
        .select(['enforce_sso', 'owner_break_glass_enabled'])
        .where('workspace_id', 'in', wsList)
        .execute(),
    ]);

    for (const p of policies) {
      if (p.enforce_sso) {
        ssoEnforced = true;
        ownerBreakGlassEnabled = ownerBreakGlassEnabled && p.owner_break_glass_enabled;
      }
    }

    return {
      sso_enforced: ssoEnforced,
      owner_break_glass_enabled: ownerBreakGlassEnabled,
      providers: providers.map((p) => ({
        id: p.id,
        workspace_id: p.workspace_id,
        name: p.name,
        protocol: p.protocol,
        preset: p.preset,
        initiate_url: `${this.normalizeBaseUrl()}/api/auth/sso/${p.id}/initiate`,
      })),
    };
  }

  async initiate(providerId: string, input: SsoInitiateRequest = {}): Promise<SsoInitiateResponse> {
    const provider = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('id', '=', providerId)
      .executeTakeFirst();

    if (!provider || !provider.enabled) {
      throw new HttpError(404, 'not_found', `Enabled SSO provider ${providerId} not found`);
    }

    const safeRedirectTo = validateSafeSsoRedirectTo(input.redirect_to);
    const stateToken = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    if (provider.protocol === 'saml') {
      if (!provider.saml_sso_url || !provider.saml_idp_certificate_pem) {
        throw new HttpError(
          400,
          'validation_error',
          'SAML provider is missing SSO URL or certificate',
        );
      }
      const requestId = `_${crypto.randomBytes(16).toString('hex')}`;
      const { redirectUrl } = buildSamlAuthnRequest({
        requestId,
        spEntityId: provider.saml_sp_entity_id ?? this.spMetadataUrl(provider.id),
        acsUrl: this.spAcsUrl(provider.id),
        idpSsoUrl: provider.saml_sso_url,
        relayState: stateToken,
        nameIdFormat: provider.saml_name_id_format,
      });

      await this.db
        .insertInto('sso_auth_state')
        .values({
          id: createUuidV7(),
          workspace_id: provider.workspace_id,
          provider_id: provider.id,
          protocol: 'saml',
          state_token: stateToken,
          request_id: requestId,
          nonce: null,
          code_verifier: null,
          redirect_to: safeRedirectTo,
          expires_at: expiresAt,
          consumed_at: null,
        })
        .execute();

      return {
        provider_id: provider.id,
        protocol: 'saml',
        redirect_url: redirectUrl,
        state: stateToken,
        request_id: requestId,
      };
    }

    // Generic OIDC (Google Workspace, Authentik, Keycloak, Custom)
    if (
      !provider.oidc_client_id ||
      (!provider.oidc_issuer_url && !provider.oidc_authorization_endpoint)
    ) {
      throw new HttpError(400, 'validation_error', 'OIDC provider is missing issuer or client_id');
    }

    let authEndpoint = provider.oidc_authorization_endpoint;
    if (!authEndpoint && provider.oidc_issuer_url) {
      const discovered = await discoverOidcConfiguration(
        provider.oidc_issuer_url,
        this.options.oidcOptions,
      );
      authEndpoint = discovered.authorization_endpoint;
    }
    if (!authEndpoint) {
      throw new HttpError(
        502,
        'service_unavailable',
        'Could not resolve OIDC authorization_endpoint',
      );
    }

    const nonce = crypto.randomBytes(16).toString('base64url');
    const { codeVerifier, codeChallenge } = createPkcePair();
    const redirectUrl = buildOidcAuthorizationUrl({
      authorizationEndpoint: authEndpoint,
      clientId: provider.oidc_client_id,
      redirectUri: this.oidcCallbackUrl(provider.id),
      scopes: provider.oidc_scopes || 'openid email profile',
      state: stateToken,
      nonce,
      codeChallenge,
    });

    await this.db
      .insertInto('sso_auth_state')
      .values({
        id: createUuidV7(),
        workspace_id: provider.workspace_id,
        provider_id: provider.id,
        protocol: 'oidc',
        state_token: stateToken,
        request_id: null,
        nonce,
        code_verifier: codeVerifier,
        redirect_to: safeRedirectTo,
        expires_at: expiresAt,
        consumed_at: null,
      })
      .execute();

    return {
      provider_id: provider.id,
      protocol: 'oidc',
      redirect_url: redirectUrl,
      state: stateToken,
      request_id: null,
    };
  }

  private async completeSsoUserProvisioningAndSession(params: {
    provider: SsoProviderRow;
    externalSubject: string;
    email: string;
    name: string;
    avatarUrl?: string | null;
    redirectTo: string | null;
  }): Promise<SsoCallbackResult> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const safeRedirectTo = validateSafeSsoRedirectTo(params.redirectTo);
    const now = new Date();

    // Enforce verified, exclusively bound domain ownership for this workspace (BUG-031)
    const ownsVerifiedDomain = await this.policyService.isVerifiedDomainOwnedByWorkspace(
      params.provider.workspace_id,
      normalizedEmail,
    );
    if (!ownsVerifiedDomain) {
      throw new HttpError(
        403,
        'forbidden',
        'Email domain is not verified and exclusively bound to this workspace for SSO',
        { reason: 'unverified_sso_domain' },
      );
    }

    const providerKey = `sso:${params.provider.protocol}:${params.provider.id}`;

    const userRow = await this.db.transaction().execute(async (trx) => {
      let user = await trx
        .selectFrom('user')
        .selectAll()
        .where('email', '=', normalizedEmail)
        .executeTakeFirst();

      if (user) {
        if (user.is_bot) {
          throw new HttpError(403, 'forbidden', 'Bot accounts cannot sign in via SSO');
        }

        // Prevent cross-tenant global account takeover: if this existing global user
        // belongs to ANY other workspace, refuse binding/authenticating unless an
        // existing auth_account link already binds them to this exact SSO provider (BUG-031).
        const otherWorkspaceMembership = await trx
          .selectFrom('workspace_member')
          .select('workspace_id')
          .where('user_id', '=', user.id)
          .where('workspace_id', '!=', params.provider.workspace_id)
          .limit(1)
          .executeTakeFirst();

        if (otherWorkspaceMembership) {
          const existingProviderLink = await trx
            .selectFrom('auth_account')
            .select('id')
            .where('user_id', '=', user.id)
            .where('provider_id', '=', providerKey)
            .limit(1)
            .executeTakeFirst();
          if (!existingProviderLink) {
            throw new HttpError(
              403,
              'forbidden',
              'Cross-tenant SSO authentication is forbidden for an existing account belonging to another workspace',
              { reason: 'cross_tenant_sso_blocked' },
            );
          }
        }
      }

      if (!user) {
        if (!params.provider.jit_provisioning) {
          throw new HttpError(
            403,
            'forbidden',
            'Just-in-time provisioning is disabled for this SSO provider',
          );
        }
        user = await trx
          .insertInto('user')
          .values({
            id: createUuidV7(),
            email: normalizedEmail,
            email_verified: true,
            name: params.name.trim() || normalizedEmail.split('@')[0] || 'SSO User',
            avatar_url: params.avatarUrl ?? null,
            is_bot: false,
            created_at: now,
            updated_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      } else if (!user.email_verified) {
        user = await trx
          .updateTable('user')
          .set({ email_verified: true, updated_at: now })
          .where('id', '=', user.id)
          .returningAll()
          .executeTakeFirstOrThrow();
      }

      const existingMember = await trx
        .selectFrom('workspace_member')
        .selectAll()
        .where('workspace_id', '=', params.provider.workspace_id)
        .where('user_id', '=', user.id)
        .executeTakeFirst();

      if (existingMember?.status === 'suspended') {
        throw new HttpError(
          403,
          'forbidden',
          'Your workspace account is suspended. Contact a workspace administrator.',
          { reason: 'member_suspended' },
        );
      }

      if (!existingMember) {
        if (!params.provider.jit_provisioning) {
          throw new HttpError(
            403,
            'forbidden',
            'User is not a member of this workspace and JIT provisioning is disabled',
          );
        }
        await trx
          .insertInto('workspace_member')
          .values({
            id: createUuidV7(),
            workspace_id: params.provider.workspace_id,
            user_id: user.id,
            role: params.provider.default_role,
            status: 'active',
            scim_managed: false,
            external_id: null,
            suspended_at: null,
            invited_by: null,
            joined_at: now,
            created_at: now,
            updated_at: now,
          })
          .onConflict((oc) => oc.columns(['workspace_id', 'user_id']).doNothing())
          .execute();

        await autoJoinDefaultTeamspaces(
          trx,
          params.provider.workspace_id,
          user.id,
          params.provider.default_role,
          now,
        );
      }

      const existingAcc = await trx
        .selectFrom('auth_account')
        .select('id')
        .where('provider_id', '=', providerKey)
        .where('account_id', '=', params.externalSubject)
        .executeTakeFirst();

      if (!existingAcc) {
        await trx
          .insertInto('auth_account')
          .values({
            id: createUuidV7(),
            user_id: user.id,
            provider_id: providerKey,
            account_id: params.externalSubject,
            created_at: now,
            updated_at: now,
          })
          .execute();
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: params.provider.workspace_id,
          event_type: 'sso.login_succeeded',
          actor_id: user.id,
          payload: JSON.stringify({
            provider_id: params.provider.id,
            protocol: params.provider.protocol,
            email: normalizedEmail,
          }),
        })
        .execute();

      return user;
    });

    await this.policyService.applyDomainAutoJoin(userRow.id, userRow.email, {
      emailVerified: true,
    });
    const sessionResult = await this.authAdapter.createSessionForUser(userRow.id);

    return {
      ...sessionResult,
      workspace_id: params.provider.workspace_id,
      provider_id: params.provider.id,
      redirect_to: safeRedirectTo,
    };
  }

  async handleSamlAcs(
    providerId: string,
    payload: { samlResponse: string; relayState?: string | null },
  ): Promise<SsoCallbackResult> {
    const provider = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('id', '=', providerId)
      .where('protocol', '=', 'saml')
      .executeTakeFirst();

    if (!provider || !provider.enabled || !provider.saml_idp_certificate_pem) {
      throw new HttpError(404, 'not_found', `Enabled SAML provider ${providerId} not found`);
    }

    let expectedInResponseTo: string | null = null;
    let redirectTo: string | null = null;

    if (payload.relayState) {
      const consumed = await this.db
        .updateTable('sso_auth_state')
        .set({ consumed_at: new Date() })
        .where('state_token', '=', payload.relayState)
        .where('provider_id', '=', provider.id)
        .where('protocol', '=', 'saml')
        .where('consumed_at', 'is', null)
        .where('expires_at', '>', new Date())
        .returningAll()
        .executeTakeFirst();

      if (!consumed) {
        throw new HttpError(
          401,
          'unauthorized',
          'Invalid, expired, or already-used SAML RelayState',
        );
      }
      expectedInResponseTo = consumed.request_id;
      redirectTo = consumed.redirect_to;
    }

    const verified = verifySamlResponse({
      samlResponseBase64: payload.samlResponse,
      idpCertificatePem: provider.saml_idp_certificate_pem,
      expectedAcsUrl: this.spAcsUrl(provider.id),
      expectedSpEntityId: provider.saml_sp_entity_id ?? this.spMetadataUrl(provider.id),
      expectedInResponseTo,
      wantAssertionsSigned: provider.saml_want_assertions_signed,
      clockSkewSeconds: provider.saml_clock_skew_seconds,
    });

    // Replay protection: insert (provider_id, assertion_id) with unique constraint
    try {
      await this.db
        .insertInto('saml_assertion_replay')
        .values({
          id: createUuidV7(),
          workspace_id: provider.workspace_id,
          provider_id: provider.id,
          assertion_id: verified.assertionId,
          expires_at: verified.notOnOrAfter,
        })
        .execute();
    } catch (err) {
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23505') {
        throw new HttpError(401, 'unauthorized', 'SAML Assertion replay detected', {
          reason: 'saml_assertion_replay',
        });
      }
      throw err;
    }

    return this.completeSsoUserProvisioningAndSession({
      provider,
      externalSubject: verified.nameId,
      email: verified.email,
      name: verified.name,
      redirectTo,
    });
  }

  async handleOidcCallback(
    providerId: string,
    params: { code: string; state: string },
  ): Promise<SsoCallbackResult> {
    const provider = await this.db
      .selectFrom('sso_provider')
      .selectAll()
      .where('id', '=', providerId)
      .where('protocol', '=', 'oidc')
      .executeTakeFirst();

    if (!provider || !provider.enabled || !provider.oidc_client_id) {
      throw new HttpError(404, 'not_found', `Enabled OIDC provider ${providerId} not found`);
    }

    const authState = await this.db
      .updateTable('sso_auth_state')
      .set({ consumed_at: new Date() })
      .where('state_token', '=', params.state)
      .where('provider_id', '=', provider.id)
      .where('protocol', '=', 'oidc')
      .where('consumed_at', 'is', null)
      .where('expires_at', '>', new Date())
      .returningAll()
      .executeTakeFirst();

    if (!authState || !authState.nonce || !authState.code_verifier) {
      throw new HttpError(401, 'unauthorized', 'Invalid, expired, or already-used OIDC state');
    }

    let tokenEndpoint = provider.oidc_token_endpoint;
    let jwksUri = provider.oidc_jwks_uri;
    let userinfoEndpoint = provider.oidc_userinfo_endpoint;
    let issuer = provider.oidc_issuer_url;

    if ((!tokenEndpoint || !jwksUri) && provider.oidc_issuer_url) {
      const discovered = await discoverOidcConfiguration(
        provider.oidc_issuer_url,
        this.options.oidcOptions,
      );
      tokenEndpoint = tokenEndpoint ?? discovered.token_endpoint;
      jwksUri = jwksUri ?? discovered.jwks_uri;
      userinfoEndpoint = userinfoEndpoint ?? discovered.userinfo_endpoint ?? null;
      issuer = discovered.issuer;
    }

    if (!tokenEndpoint || !jwksUri || !issuer) {
      throw new HttpError(
        502,
        'service_unavailable',
        'OIDC provider endpoints could not be resolved',
      );
    }

    const clientSecret = provider.oidc_client_secret_encrypted
      ? decryptSsoSecret(provider.oidc_client_secret_encrypted, this.keyring)
      : null;

    const claims = await exchangeOidcCodeAndVerify({
      tokenEndpoint,
      jwksUri,
      userinfoEndpoint,
      issuer,
      clientId: provider.oidc_client_id,
      clientSecret,
      redirectUri: this.oidcCallbackUrl(provider.id),
      code: params.code,
      codeVerifier: authState.code_verifier,
      expectedNonce: authState.nonce,
      ...(this.options.oidcOptions ? { opts: this.options.oidcOptions } : {}),
    });

    return this.completeSsoUserProvisioningAndSession({
      provider,
      externalSubject: claims.sub,
      email: claims.email,
      name: claims.name,
      avatarUrl: claims.avatar_url,
      redirectTo: authState.redirect_to,
    });
  }
}
