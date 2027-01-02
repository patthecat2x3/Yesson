import { createUuidV7 } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import { authUserToWorkspacePerson, resolveAuthGateState } from '../hooks/useAuthSession';
import {
  base64UrlToUint8Array,
  bufferToBase64Url,
  formatRecoveryCodesText,
  formatSessionUserAgent,
} from './auth';
import { buildQrMatrix, renderQrSvg } from './qr-svg';

describe('MS-13 Web Auth Utilities, QR Encoder & Auth Gate State Machine', () => {
  it('encodes short and long otpauth:// TOTP URIs into valid QR matrices and SVG (Versions 1..10)', () => {
    const shortMatrix = buildQrMatrix('https://yesson.local');
    expect(shortMatrix).not.toBeNull();
    expect(shortMatrix!.length).toBe(25); // Version 2

    const otpauthUri =
      'otpauth://totp/Yesson%3Aworkspace.owner.admin%40enterprise.example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Yesson&algorithm=SHA1&digits=6&period=30';
    const totpMatrix = buildQrMatrix(otpauthUri);
    expect(totpMatrix).not.toBeNull();
    expect(totpMatrix!.length).toBeGreaterThanOrEqual(45); // Version >= 7 with version info bits

    // Version 10 (16-bit byte length, up to 271 bytes)
    const longPayload = `otpauth://totp/${'a'.repeat(220)}?secret=JBSWY3DPEHPK3PXP`;
    const v10Matrix = buildQrMatrix(longPayload);
    expect(v10Matrix).not.toBeNull();
    expect(v10Matrix!.length).toBe(57);

    // Oversized payload gracefully returns null
    expect(buildQrMatrix('x'.repeat(300))).toBeNull();

    const svg = renderQrSvg(otpauthUri, { pixelSize: 168, label: 'Test TOTP QR' });
    expect(svg).not.toBeNull();
    expect(svg).toContain('<svg ');
    expect(svg).toContain('width="168"');
    expect(svg).toContain('aria-label="Test TOTP QR"');
    expect(svg).toContain('<path d="M');
  });

  it('round-trips WebAuthn base64url bytes and formats user agents & recovery downloads', () => {
    const original = new Uint8Array([0, 1, 2, 127, 128, 250, 251, 252, 253, 254, 255]);
    const encoded = bufferToBase64Url(original);
    expect(encoded).not.toMatch(/[+/=]/);
    const decoded = base64UrlToUint8Array(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(original));

    expect(
      formatSessionUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome on Windows');
    expect(
      formatSessionUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      ),
    ).toBe('Safari on macOS');
    expect(formatSessionUserAgent(null)).toBe('Unknown device');

    const txt = formatRecoveryCodesText(['ABCD-1234', 'EFGH-5678'], 'owner@example.com');
    expect(txt).toContain('Yesson Account Recovery Codes');
    expect(txt).toContain('Account: owner@example.com');
    expect(txt).toContain('ABCD-1234\nEFGH-5678\n');
  });

  it('resolves all AuthGateState transitions deterministically', () => {
    const userId = createUuidV7();
    const nowIso = new Date().toISOString();
    const sampleSession = {
      user: {
        id: userId,
        email: 'owner@example.com',
        email_verified: true,
        name: 'Alex Owner',
        avatar_url: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
      session: {
        id: createUuidV7(),
        user_id: userId,
        expires_at: nowIso,
      },
    };

    // Offline server -> local_offline
    expect(
      resolveAuthGateState({
        serverOnline: false,
        session: null,
        mfaStatus: null,
        bootstrapStatus: null,
        serverRequiresAuth: true,
        explicitAuthRouteRequested: false,
      }),
    ).toBe('local_offline');

    // Empty DB + REQUIRE_AUTH=true -> bootstrap_required
    expect(
      resolveAuthGateState({
        serverOnline: true,
        session: null,
        mfaStatus: null,
        bootstrapStatus: {
          bootstrapped: false,
          needs_bootstrap: true,
          bootstrap_token_required: false,
        },
        serverRequiresAuth: true,
        explicitAuthRouteRequested: false,
      }),
    ).toBe('bootstrap_required');

    // Bootstrapped DB + REQUIRE_AUTH=true -> auth_required
    expect(
      resolveAuthGateState({
        serverOnline: true,
        session: null,
        mfaStatus: null,
        bootstrapStatus: {
          bootstrapped: true,
          needs_bootstrap: false,
          bootstrap_token_required: false,
        },
        serverRequiresAuth: true,
        explicitAuthRouteRequested: false,
      }),
    ).toBe('auth_required');

    // REQUIRE_AUTH=false + unauthenticated -> anonymous_open (preserves MS-12 fullstack test mode)
    expect(
      resolveAuthGateState({
        serverOnline: true,
        session: null,
        mfaStatus: null,
        bootstrapStatus: {
          bootstrapped: false,
          needs_bootstrap: true,
          bootstrap_token_required: false,
        },
        serverRequiresAuth: false,
        explicitAuthRouteRequested: false,
      }),
    ).toBe('anonymous_open');

    // Session active + MFA enrolled + unverified session -> mfa_challenge
    expect(
      resolveAuthGateState({
        serverOnline: true,
        session: sampleSession,
        mfaStatus: {
          totp_enabled: true,
          totp_pending: false,
          passkey_count: 0,
          recovery_codes_remaining: 10,
          mfa_enrolled: true,
          session_mfa_verified: false,
          session_mfa_verified_at: null,
        },
        bootstrapStatus: {
          bootstrapped: true,
          needs_bootstrap: false,
          bootstrap_token_required: false,
        },
        serverRequiresAuth: true,
        explicitAuthRouteRequested: false,
      }),
    ).toBe('mfa_challenge');

    // Session active + MFA verified -> authenticated
    expect(
      resolveAuthGateState({
        serverOnline: true,
        session: sampleSession,
        mfaStatus: {
          totp_enabled: true,
          totp_pending: false,
          passkey_count: 1,
          recovery_codes_remaining: 9,
          mfa_enrolled: true,
          session_mfa_verified: true,
          session_mfa_verified_at: nowIso,
        },
        bootstrapStatus: {
          bootstrapped: true,
          needs_bootstrap: false,
          bootstrap_token_required: false,
        },
        serverRequiresAuth: true,
        explicitAuthRouteRequested: false,
      }),
    ).toBe('authenticated');

    const person = authUserToWorkspacePerson(sampleSession.user);
    expect(person).toEqual({
      id: userId,
      name: 'Alex Owner',
      handle: 'owner',
      avatar: 'AO',
      avatarUrl: null,
    });
  });
});
