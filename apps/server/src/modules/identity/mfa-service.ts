import crypto from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  type DeletePasskeyResponse,
  type MfaStatusResponse,
  type PasskeyAuthVerifyResponse,
  type PasskeyChallengeOptionsResponse,
  type PasskeySummary,
  type RecoveryCodesResponse,
  type RecoveryCodeVerifyResponse,
  type RevokeAllSessionsResponse,
  type RevokeSessionResponse,
  type SessionSummary,
  type TotpDisableResponse,
  type TotpEnrollResponse,
  type TotpVerifyResponse,
  createUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_CODE_COUNT = 10;
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_SKEW_STEPS = 1;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }

  return output;
}

export function decodeBase32(encoded: string): Buffer {
  const cleaned = encoded.replace(/[\s=-]+/g, '').toUpperCase();
  if (cleaned.length === 0) {
    throw new Error('Empty Base32 secret');
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character "${ch}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Pure-Node RFC 6238 / RFC 4226 TOTP generator (HMAC-SHA1, 30s period, 6 digits).
 */
export function computeTotpCodeForStep(secretBytes: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step), 0);
  const digest = crypto.createHmac('sha1', secretBytes).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  const mod = 10 ** TOTP_DIGITS;
  return String(binary % mod).padStart(TOTP_DIGITS, '0');
}

export function generateTotpCodeForSecret(
  base32Secret: string,
  timestampMs: number = Date.now(),
): string {
  const step = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  return computeTotpCodeForStep(decodeBase32(base32Secret), step);
}

function verifyTotpCode(params: {
  base32Secret: string;
  rawCode: string;
  lastUsedStep: number | null;
  nowMs?: number;
}): { valid: true; matchedStep: number } | { valid: false; reason: 'invalid' | 'replayed' } {
  const normalized = params.rawCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, reason: 'invalid' };
  }

  const secretBytes = decodeBase32(params.base32Secret);
  const currentStep = Math.floor((params.nowMs ?? Date.now()) / 1000 / TOTP_PERIOD_SECONDS);
  const inputBuf = Buffer.from(normalized, 'utf8');

  for (let delta = -TOTP_SKEW_STEPS; delta <= TOTP_SKEW_STEPS; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = computeTotpCodeForStep(secretBytes, step);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === inputBuf.length && crypto.timingSafeEqual(expectedBuf, inputBuf)) {
      if (params.lastUsedStep !== null && step <= params.lastUsedStep) {
        return { valid: false, reason: 'replayed' };
      }
      return { valid: true, matchedStep: step };
    }
  }

  return { valid: false, reason: 'invalid' };
}

function normalizeRecoveryCode(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

function generatePlainRecoveryCode(): string {
  const bytes = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i += 1) {
    chars += RECOVERY_CODE_ALPHABET[bytes[i]! % RECOVERY_CODE_ALPHABET.length]!;
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function hashRecoveryCode(plainCode: string): string {
  const normalized = normalizeRecoveryCode(plainCode);
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(normalized, salt, 32);
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

function verifyRecoveryCodeHash(plainCode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !parts[1] || !parts[2]) {
    return false;
  }
  const normalized = normalizeRecoveryCode(plainCode);
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const actual = crypto.scryptSync(normalized, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function parseTransports(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }
  return [];
}

function extractOrigin(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return rawUrl;
  }
}

export interface MfaServiceOptions {
  rpId: string;
  rpName: string;
  expectedOrigins: string[];
  issuer?: string;
}

export class MfaService {
  private readonly rpId: string;
  private readonly rpName: string;
  private readonly expectedOrigins: string[];
  private readonly issuer: string;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly keyring: CryptoKeyring,
    options: MfaServiceOptions,
  ) {
    this.rpId = options.rpId;
    this.rpName = options.rpName;
    this.expectedOrigins = Array.from(
      new Set(options.expectedOrigins.map(extractOrigin).filter((o) => o.length > 0)),
    );
    this.issuer = options.issuer ?? options.rpName;
  }

  // ---------------------------------------------------------------------------
  // MFA Status
  // ---------------------------------------------------------------------------

  async getStatus(userId: string, sessionId?: string): Promise<MfaStatusResponse> {
    const [totpRow, passkeys, unusedCodes, sessionRow] = await Promise.all([
      this.db
        .selectFrom('auth_totp_factor')
        .select(['status'])
        .where('user_id', '=', userId)
        .executeTakeFirst(),
      this.db
        .selectFrom('auth_webauthn_credential')
        .select('id')
        .where('user_id', '=', userId)
        .execute(),
      this.db
        .selectFrom('auth_recovery_code')
        .select('id')
        .where('user_id', '=', userId)
        .where('used_at', 'is', null)
        .execute(),
      sessionId
        ? this.db
            .selectFrom('auth_session')
            .select(['mfa_verified_at'])
            .where('id', '=', sessionId)
            .where('user_id', '=', userId)
            .executeTakeFirst()
        : Promise.resolve(undefined),
    ]);

    const totpEnabled = totpRow?.status === 'enabled';
    const totpPending = totpRow?.status === 'pending';
    const passkeyCount = passkeys.length;
    const verifiedAt = sessionRow?.mfa_verified_at ? toIso(sessionRow.mfa_verified_at) : null;

    return {
      totp_enabled: totpEnabled,
      totp_pending: totpPending,
      passkey_count: passkeyCount,
      recovery_codes_remaining: unusedCodes.length,
      mfa_enrolled: totpEnabled || passkeyCount > 0,
      session_mfa_verified: verifiedAt !== null,
      session_mfa_verified_at: verifiedAt,
    };
  }

  // ---------------------------------------------------------------------------
  // RFC 6238 TOTP & Single-Use Recovery Codes
  // ---------------------------------------------------------------------------

  async enrollTotp(userId: string, email: string): Promise<TotpEnrollResponse> {
    const existing = await this.db
      .selectFrom('auth_totp_factor')
      .select(['id', 'status'])
      .where('user_id', '=', userId)
      .executeTakeFirst();

    if (existing?.status === 'enabled') {
      throw new HttpError(
        409,
        'conflict',
        'TOTP authenticator is already enabled; disable it before re-enrolling',
      );
    }

    const secretBase32 = encodeBase32(crypto.randomBytes(20));
    const secretEncrypted = this.keyring.encrypt(secretBase32, 'mfa-totp-secret');
    const now = new Date();
    const factorId = existing?.id ?? createUuidV7();

    if (existing) {
      await this.db
        .updateTable('auth_totp_factor')
        .set({
          secret_encrypted: secretEncrypted,
          secret_kid: this.keyring.activeKid,
          status: 'pending',
          last_used_step: null,
          verified_at: null,
          updated_at: now,
        })
        .where('id', '=', existing.id)
        .execute();
    } else {
      await this.db
        .insertInto('auth_totp_factor')
        .values({
          id: factorId,
          user_id: userId,
          secret_encrypted: secretEncrypted,
          secret_kid: this.keyring.activeKid,
          status: 'pending',
          last_used_step: null,
          verified_at: null,
          created_at: now,
          updated_at: now,
        })
        .execute();
    }

    const label = encodeURIComponent(`${this.issuer}:${email}`);
    const issuerParam = encodeURIComponent(this.issuer);
    const otpauthUri = `otpauth://totp/${label}?secret=${secretBase32}&issuer=${issuerParam}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;

    return {
      factor_id: factorId,
      secret: secretBase32,
      otpauth_uri: otpauthUri,
    };
  }

  async verifyTotp(
    userId: string,
    code: string,
    sessionId?: string,
    nowMs: number = Date.now(),
  ): Promise<TotpVerifyResponse> {
    const factor = await this.db
      .selectFrom('auth_totp_factor')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();

    if (!factor) {
      throw new HttpError(404, 'not_found', 'TOTP authenticator is not enrolled');
    }

    const secretBase32 = this.keyring.decrypt(factor.secret_encrypted, 'mfa-totp-secret');
    const lastUsedStep = factor.last_used_step !== null ? Number(factor.last_used_step) : null;
    const verification = verifyTotpCode({
      base32Secret: secretBase32,
      rawCode: code,
      lastUsedStep,
      nowMs,
    });

    if (!verification.valid) {
      throw new HttpError(
        401,
        'unauthorized',
        verification.reason === 'replayed'
          ? 'TOTP code was already used in this time window'
          : 'Invalid TOTP verification code',
      );
    }

    const now = new Date(nowMs);
    const wasPending = factor.status === 'pending';
    let plainRecoveryCodes: string[] | undefined;

    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('auth_totp_factor')
        .set({
          status: 'enabled',
          last_used_step: verification.matchedStep,
          verified_at: factor.verified_at ?? now,
          updated_at: now,
        })
        .where('id', '=', factor.id)
        .execute();

      if (sessionId) {
        await trx
          .updateTable('auth_session')
          .set({ mfa_verified_at: now, updated_at: now })
          .where('id', '=', sessionId)
          .where('user_id', '=', userId)
          .execute();
      }

      if (wasPending) {
        plainRecoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
          generatePlainRecoveryCode(),
        );
        await trx.deleteFrom('auth_recovery_code').where('user_id', '=', userId).execute();
        await trx
          .insertInto('auth_recovery_code')
          .values(
            plainRecoveryCodes.map((plain) => ({
              id: createUuidV7(),
              user_id: userId,
              code_hash: hashRecoveryCode(plain),
              used_at: null,
              created_at: now,
            })),
          )
          .execute();
      }
    });

    return {
      verified: true,
      enabled: true,
      mfa_verified_at: now.toISOString(),
      ...(plainRecoveryCodes ? { recovery_codes: plainRecoveryCodes } : {}),
    };
  }

  async disableTotp(userId: string, code: string): Promise<TotpDisableResponse> {
    const factor = await this.db
      .selectFrom('auth_totp_factor')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();

    if (!factor || factor.status !== 'enabled') {
      throw new HttpError(404, 'not_found', 'TOTP authenticator is not enabled');
    }

    const secretBase32 = this.keyring.decrypt(factor.secret_encrypted, 'mfa-totp-secret');
    const lastUsedStep = factor.last_used_step !== null ? Number(factor.last_used_step) : null;
    const totpCheck = verifyTotpCode({
      base32Secret: secretBase32,
      rawCode: code,
      lastUsedStep,
    });

    let authorized = totpCheck.valid;
    if (!authorized) {
      // Allow disabling with a valid unused recovery code
      const unusedCodes = await this.db
        .selectFrom('auth_recovery_code')
        .select(['id', 'code_hash'])
        .where('user_id', '=', userId)
        .where('used_at', 'is', null)
        .execute();
      authorized = unusedCodes.some((row) => verifyRecoveryCodeHash(code, row.code_hash));
    }

    if (!authorized) {
      throw new HttpError(401, 'unauthorized', 'Invalid TOTP or recovery code');
    }

    await this.db.transaction().execute(async (trx) => {
      await trx.deleteFrom('auth_totp_factor').where('user_id', '=', userId).execute();
      await trx.deleteFrom('auth_recovery_code').where('user_id', '=', userId).execute();
    });

    return { disabled: true };
  }

  async verifyRecoveryCode(
    userId: string,
    rawCode: string,
    sessionId?: string,
  ): Promise<RecoveryCodeVerifyResponse> {
    const unusedRows = await this.db
      .selectFrom('auth_recovery_code')
      .select(['id', 'code_hash'])
      .where('user_id', '=', userId)
      .where('used_at', 'is', null)
      .execute();

    const matched = unusedRows.find((row) => verifyRecoveryCodeHash(rawCode, row.code_hash));
    if (!matched) {
      throw new HttpError(401, 'unauthorized', 'Invalid or already-used recovery code');
    }

    const now = new Date();
    const consumed = await this.db
      .updateTable('auth_recovery_code')
      .set({ used_at: now })
      .where('id', '=', matched.id)
      .where('user_id', '=', userId)
      .where('used_at', 'is', null)
      .returning('id')
      .executeTakeFirst();

    if (!consumed) {
      throw new HttpError(401, 'unauthorized', 'Recovery code has already been consumed');
    }

    if (sessionId) {
      await this.db
        .updateTable('auth_session')
        .set({ mfa_verified_at: now, updated_at: now })
        .where('id', '=', sessionId)
        .where('user_id', '=', userId)
        .execute();
    }

    const remainingRows = await this.db
      .selectFrom('auth_recovery_code')
      .select('id')
      .where('user_id', '=', userId)
      .where('used_at', 'is', null)
      .execute();

    return {
      verified: true,
      recovery_codes_remaining: remainingRows.length,
      mfa_verified_at: now.toISOString(),
    };
  }

  async regenerateRecoveryCodes(userId: string, totpCode: string): Promise<RecoveryCodesResponse> {
    const factor = await this.db
      .selectFrom('auth_totp_factor')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();

    if (!factor || factor.status !== 'enabled') {
      throw new HttpError(
        404,
        'not_found',
        'TOTP authenticator must be enabled to regenerate recovery codes',
      );
    }

    const secretBase32 = this.keyring.decrypt(factor.secret_encrypted, 'mfa-totp-secret');
    const lastUsedStep = factor.last_used_step !== null ? Number(factor.last_used_step) : null;
    const verification = verifyTotpCode({
      base32Secret: secretBase32,
      rawCode: totpCode,
      lastUsedStep,
    });

    if (!verification.valid) {
      throw new HttpError(401, 'unauthorized', 'Invalid or already-used TOTP code');
    }

    const now = new Date();
    const plainCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
      generatePlainRecoveryCode(),
    );

    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('auth_totp_factor')
        .set({ last_used_step: verification.matchedStep, updated_at: now })
        .where('id', '=', factor.id)
        .execute();

      await trx.deleteFrom('auth_recovery_code').where('user_id', '=', userId).execute();
      await trx
        .insertInto('auth_recovery_code')
        .values(
          plainCodes.map((plain) => ({
            id: createUuidV7(),
            user_id: userId,
            code_hash: hashRecoveryCode(plain),
            used_at: null,
            created_at: now,
          })),
        )
        .execute();
    });

    return { recovery_codes: plainCodes };
  }

  // ---------------------------------------------------------------------------
  // WebAuthn / Passkeys (`@simplewebauthn/server`, MIT)
  // ---------------------------------------------------------------------------

  async startPasskeyRegistration(
    userId: string,
    email: string,
    displayName: string,
  ): Promise<PasskeyChallengeOptionsResponse> {
    const existing = await this.db
      .selectFrom('auth_webauthn_credential')
      .select(['credential_id', 'transports'])
      .where('user_id', '=', userId)
      .execute();

    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID: this.rpId,
      userName: email,
      userDisplayName: displayName,
      userID: Buffer.from(userId, 'utf8'),
      attestationType: 'none',
      excludeCredentials: existing.map((row) => ({
        id: row.credential_id,
        transports: parseTransports(row.transports),
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const now = new Date();
    const challengeId = createUuidV7();
    await this.db
      .insertInto('auth_mfa_challenge')
      .values({
        id: challengeId,
        user_id: userId,
        kind: 'passkey_register',
        challenge: options.challenge,
        expires_at: new Date(now.getTime() + CHALLENGE_TTL_MS),
        consumed_at: null,
        created_at: now,
      })
      .execute();

    return {
      challenge_id: challengeId,
      options: options as unknown as Record<string, unknown>,
    };
  }

  async finishPasskeyRegistration(params: {
    userId: string;
    challengeId: string;
    response: Record<string, unknown>;
    label: string;
    sessionId?: string;
  }): Promise<PasskeySummary> {
    const now = new Date();
    const challengeRow = await this.db
      .updateTable('auth_mfa_challenge')
      .set({ consumed_at: now })
      .where('id', '=', params.challengeId)
      .where('user_id', '=', params.userId)
      .where('kind', '=', 'passkey_register')
      .where('consumed_at', 'is', null)
      .where('expires_at', '>', now)
      .returningAll()
      .executeTakeFirst();

    if (!challengeRow) {
      throw new HttpError(
        400,
        'validation_error',
        'Passkey registration challenge is invalid or expired',
      );
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: params.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: this.expectedOrigins,
        expectedRPID: this.rpId,
        requireUserVerification: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Passkey registration verification failed';
      throw new HttpError(400, 'validation_error', msg);
    }

    if (!verification.verified || !verification.registrationInfo) {
      throw new HttpError(400, 'validation_error', 'Passkey registration could not be verified');
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    const id = createUuidV7();
    const transports = credential.transports ?? [];

    const inserted = await this.db
      .insertInto('auth_webauthn_credential')
      .values({
        id,
        user_id: params.userId,
        credential_id: credential.id,
        public_key: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: JSON.stringify(transports),
        device_type: credentialDeviceType,
        backed_up: credentialBackedUp,
        label: params.label,
        last_used_at: null,
        created_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    if (params.sessionId) {
      await this.db
        .updateTable('auth_session')
        .set({ mfa_verified_at: now, updated_at: now })
        .where('id', '=', params.sessionId)
        .where('user_id', '=', params.userId)
        .execute();
    }

    return {
      id: inserted.id,
      credential_id: inserted.credential_id,
      label: inserted.label,
      device_type: inserted.device_type,
      backed_up: inserted.backed_up,
      transports: parseTransports(inserted.transports),
      last_used_at: inserted.last_used_at ? toIso(inserted.last_used_at) : null,
      created_at: toIso(inserted.created_at),
    };
  }

  async listPasskeys(userId: string): Promise<PasskeySummary[]> {
    const rows = await this.db
      .selectFrom('auth_webauthn_credential')
      .selectAll()
      .where('user_id', '=', userId)
      .orderBy('created_at', 'desc')
      .execute();

    return rows.map((row) => ({
      id: row.id,
      credential_id: row.credential_id,
      label: row.label,
      device_type: row.device_type,
      backed_up: row.backed_up,
      transports: parseTransports(row.transports),
      last_used_at: row.last_used_at ? toIso(row.last_used_at) : null,
      created_at: toIso(row.created_at),
    }));
  }

  async deletePasskey(userId: string, passkeyId: string): Promise<DeletePasskeyResponse> {
    const deleted = await this.db
      .deleteFrom('auth_webauthn_credential')
      .where('id', '=', passkeyId)
      .where('user_id', '=', userId)
      .returning('id')
      .executeTakeFirst();

    if (!deleted) {
      throw new HttpError(404, 'not_found', `Passkey ${passkeyId} not found`);
    }

    return { deleted: true, id: deleted.id };
  }

  async startPasskeyAuthentication(userId: string): Promise<PasskeyChallengeOptionsResponse> {
    const credentials = await this.db
      .selectFrom('auth_webauthn_credential')
      .select(['credential_id', 'transports'])
      .where('user_id', '=', userId)
      .execute();

    if (credentials.length === 0) {
      throw new HttpError(404, 'not_found', 'No passkeys registered for this account');
    }

    const options = await generateAuthenticationOptions({
      rpID: this.rpId,
      userVerification: 'preferred',
      allowCredentials: credentials.map((row) => ({
        id: row.credential_id,
        transports: parseTransports(row.transports),
      })),
    });

    const now = new Date();
    const challengeId = createUuidV7();
    await this.db
      .insertInto('auth_mfa_challenge')
      .values({
        id: challengeId,
        user_id: userId,
        kind: 'passkey_auth',
        challenge: options.challenge,
        expires_at: new Date(now.getTime() + CHALLENGE_TTL_MS),
        consumed_at: null,
        created_at: now,
      })
      .execute();

    return {
      challenge_id: challengeId,
      options: options as unknown as Record<string, unknown>,
    };
  }

  async finishPasskeyAuthentication(params: {
    userId: string;
    challengeId: string;
    response: Record<string, unknown>;
    sessionId?: string;
  }): Promise<PasskeyAuthVerifyResponse> {
    const now = new Date();
    const challengeRow = await this.db
      .updateTable('auth_mfa_challenge')
      .set({ consumed_at: now })
      .where('id', '=', params.challengeId)
      .where('user_id', '=', params.userId)
      .where('kind', '=', 'passkey_auth')
      .where('consumed_at', 'is', null)
      .where('expires_at', '>', now)
      .returningAll()
      .executeTakeFirst();

    if (!challengeRow) {
      throw new HttpError(
        400,
        'validation_error',
        'Passkey authentication challenge is invalid or expired',
      );
    }

    const assertion = params.response as unknown as AuthenticationResponseJSON;
    const credentialId = typeof assertion.id === 'string' ? assertion.id : '';
    const credRow = await this.db
      .selectFrom('auth_webauthn_credential')
      .selectAll()
      .where('user_id', '=', params.userId)
      .where('credential_id', '=', credentialId)
      .executeTakeFirst();

    if (!credRow) {
      throw new HttpError(404, 'not_found', 'Passkey credential not found for this account');
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: assertion,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: this.expectedOrigins,
        expectedRPID: this.rpId,
        requireUserVerification: false,
        credential: {
          id: credRow.credential_id,
          publicKey: new Uint8Array(Buffer.from(credRow.public_key, 'base64url')),
          counter: Number(credRow.counter),
          transports: parseTransports(credRow.transports) as never,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Passkey authentication verification failed';
      throw new HttpError(401, 'unauthorized', msg);
    }

    if (!verification.verified) {
      throw new HttpError(401, 'unauthorized', 'Passkey authentication failed');
    }

    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('auth_webauthn_credential')
        .set({
          counter: verification.authenticationInfo.newCounter,
          last_used_at: now,
        })
        .where('id', '=', credRow.id)
        .execute();

      if (params.sessionId) {
        await trx
          .updateTable('auth_session')
          .set({ mfa_verified_at: now, updated_at: now })
          .where('id', '=', params.sessionId)
          .where('user_id', '=', params.userId)
          .execute();
      }
    });

    return {
      verified: true,
      credential_id: credRow.credential_id,
      mfa_verified_at: now.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Active Session Management & Revocation
  // ---------------------------------------------------------------------------

  async listUserSessions(userId: string, currentSessionId?: string): Promise<SessionSummary[]> {
    const now = new Date();
    const rows = await this.db
      .selectFrom('auth_session')
      .select([
        'id',
        'user_id',
        'created_at',
        'last_activity_at',
        'expires_at',
        'absolute_expires_at',
        'ip_address',
        'user_agent',
        'mfa_verified_at',
      ])
      .where('user_id', '=', userId)
      .where('expires_at', '>', now)
      .where('absolute_expires_at', '>', now)
      .orderBy('last_activity_at', 'desc')
      .execute();

    return rows.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      created_at: toIso(row.created_at),
      last_activity_at: toIso(row.last_activity_at),
      expires_at: toIso(row.expires_at),
      absolute_expires_at: toIso(row.absolute_expires_at),
      ip_address: row.ip_address,
      user_agent: row.user_agent,
      mfa_verified_at: row.mfa_verified_at ? toIso(row.mfa_verified_at) : null,
      is_current: currentSessionId !== undefined && row.id === currentSessionId,
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<RevokeSessionResponse> {
    const deleted = await this.db
      .deleteFrom('auth_session')
      .where('id', '=', sessionId)
      .where('user_id', '=', userId)
      .returning('id')
      .executeTakeFirst();

    if (!deleted) {
      throw new HttpError(404, 'not_found', `Session ${sessionId} not found`);
    }

    return {
      revoked: true,
      session_id: deleted.id,
    };
  }

  async revokeAllSessions(
    userId: string,
    currentSessionId?: string,
    exceptCurrent: boolean = true,
  ): Promise<RevokeAllSessionsResponse> {
    let query = this.db.deleteFrom('auth_session').where('user_id', '=', userId);
    if (exceptCurrent && currentSessionId) {
      query = query.where('id', '!=', currentSessionId);
    }

    const deleted = await query.returning('id').execute();
    return {
      revoked_count: deleted.length,
      except_current: exceptCurrent,
    };
  }
}
