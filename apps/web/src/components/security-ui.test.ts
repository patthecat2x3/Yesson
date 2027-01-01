import {
  createUuidV7,
  SECURITY_CONTROL_KEYS,
  SECURITY_PRESET_BASELINES,
  type InstanceSecurityConfigSnapshot,
  type ResolvedSecurityProfile,
} from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  createDefaultWorkspaceSecurityPolicy,
  filterSecurityControls,
  formatPolicySourceBadge,
  getControlsForUiCategory,
  getLocalOnlyAvailability,
  getPresetAvailability,
  getSecurityPresetMeasures,
  LEGACY_TOGGLE_TEST_IDS,
  resolveClientEffectiveSecurityPolicy,
  resolveClientSecurityProfile,
  SECURITY_PRESET_MEASURES,
  SECURITY_UI_CATEGORIES,
} from '../lib/security';

describe('Web Security Policy Precedence & UI Toggle Resolution (P-M09-01)', () => {
  it('enforces hard-floor OR precedence between workspace and teamspace toggles', () => {
    const wsId = createUuidV7();
    const tsId = createUuidV7();
    const base = createDefaultWorkspaceSecurityPolicy(wsId);

    // Teamspace enables export + guest disable while workspace leaves all false
    const tsOnly = resolveClientEffectiveSecurityPolicy(base, tsId, {
      disable_export: true,
      disable_guest_invites: true,
    });
    expect(tsOnly.disable_export).toBe(true);
    expect(tsOnly.sources.disable_export).toBe('teamspace');
    expect(tsOnly.disable_guest_invites).toBe(true);
    expect(tsOnly.sources.disable_guest_invites).toBe('teamspace');
    expect(tsOnly.disable_public_page_sharing).toBe(false);
    expect(tsOnly.sources.disable_public_page_sharing).toBe('default');

    // Workspace enables all 4 toggles -> teamspace `false` cannot weaken workspace hard floor
    const wsLocked = {
      ...base,
      disable_public_page_sharing: true,
      disable_guest_invites: true,
      disable_export: true,
      disable_duplicate_to_other_workspaces: true,
    };
    const effective = resolveClientEffectiveSecurityPolicy(wsLocked, tsId, {
      disable_public_page_sharing: false,
      disable_guest_invites: false,
      disable_export: false,
      disable_duplicate_to_other_workspaces: false,
    });
    expect(effective.disable_public_page_sharing).toBe(true);
    expect(effective.disable_guest_invites).toBe(true);
    expect(effective.disable_export).toBe(true);
    expect(effective.disable_duplicate_to_other_workspaces).toBe(true);
    expect(effective.sources).toEqual({
      disable_public_page_sharing: 'workspace',
      disable_guest_invites: 'workspace',
      disable_export: 'workspace',
      disable_duplicate_to_other_workspaces: 'workspace',
    });
  });
});

describe('Consolidated Security Settings UI Helpers (P-M14-03)', () => {
  it('maps all 31 security controls to exactly one of the 5 UI categories with zero duplicates or gaps', () => {
    expect(SECURITY_UI_CATEGORIES).toHaveLength(5);
    const seen = new Set<string>();
    for (const cat of SECURITY_UI_CATEGORIES) {
      const keys = getControlsForUiCategory(cat.id);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBe(SECURITY_CONTROL_KEYS.length);
    for (const key of SECURITY_CONTROL_KEYS) {
      expect(seen.has(key)).toBe(true);
    }
  });

  it('preserves all 6 legacy toggle data-testid mappings 1-to-1', () => {
    expect(LEGACY_TOGGLE_TEST_IDS).toEqual({
      enforce_sso: 'security-toggle-enforce-sso',
      owner_break_glass_enabled: 'security-toggle-owner-break-glass',
      disable_public_page_sharing: 'security-toggle-disable-public-sharing',
      disable_guest_invites: 'security-toggle-disable-guest-invites',
      disable_export: 'security-toggle-disable-export',
      disable_duplicate_to_other_workspaces: 'security-toggle-disable-duplicate-other-workspaces',
    });
  });

  it('formats effective policy source badges across Host Config, Preset, Workspace, and Teamspace', () => {
    expect(formatPolicySourceBadge('instance_config')).toEqual({
      label: 'Host Config',
      tone: 'host',
    });
    expect(formatPolicySourceBadge('instance_env')).toEqual({
      label: 'Host Config',
      tone: 'host',
    });
    expect(formatPolicySourceBadge('preset')).toEqual({ label: 'Preset', tone: 'preset' });
    expect(formatPolicySourceBadge('default')).toEqual({ label: 'Preset', tone: 'preset' });
    expect(formatPolicySourceBadge('workspace')).toEqual({
      label: 'Workspace',
      tone: 'workspace',
    });
    expect(formatPolicySourceBadge('teamspace')).toEqual({
      label: 'Teamspace',
      tone: 'teamspace',
    });
  });

  it('computes Local-only preset availability with clear disable reasons across remote/non-loopback/host-locked states', () => {
    const wsId = createUuidV7();
    const baseProfile: ResolvedSecurityProfile = resolveClientSecurityProfile(
      createDefaultWorkspaceSecurityPolicy(wsId),
    );
    const unlockedLoopbackInstance: InstanceSecurityConfigSnapshot = {
      active_preset: 'medium',
      preset_source: 'default',
      preset_locked_by_file: false,
      preset_locked_by_env: false,
      local_only_active: false,
      host_bound_loopback: true,
      is_remote_session: false,
      custom_override_count: 0,
      instance_config_overrides: {},
      instance_env_overrides: {},
      controls: baseProfile.controls,
      warnings: [],
    };

    expect(getLocalOnlyAvailability(baseProfile, unlockedLoopbackInstance)).toEqual({
      enabled: true,
      reason: null,
    });

    const remoteAvail = getLocalOnlyAvailability(
      { ...baseProfile, is_remote_session: true },
      { ...unlockedLoopbackInstance, is_remote_session: true },
    );
    expect(remoteAvail.enabled).toBe(false);
    expect(remoteAvail.reason).toMatch(/remote session/i);

    const nonLoopbackAvail = getLocalOnlyAvailability(baseProfile, {
      ...unlockedLoopbackInstance,
      host_bound_loopback: false,
    });
    expect(nonLoopbackAvail.enabled).toBe(false);
    expect(nonLoopbackAvail.reason).toMatch(/non-loopback/i);

    const hostLockedAvail = getLocalOnlyAvailability(
      { ...baseProfile, preset_locked_by_host: true },
      { ...unlockedLoopbackInstance, preset_locked_by_file: true, active_preset: 'high' },
    );
    expect(hostLockedAvail.enabled).toBe(false);
    expect(hostLockedAvail.reason).toMatch(/Locked by Host Config/i);

    const nonOwnerAvail = getLocalOnlyAvailability(baseProfile, null);
    expect(nonOwnerAvail.enabled).toBe(false);
    expect(nonOwnerAvail.reason).toMatch(/instance owner/i);

    // Host floor prevents loosening below High while still allowing Extreme
    const highFloorProfile: ResolvedSecurityProfile = {
      ...baseProfile,
      active_preset: 'high',
      preset_source: 'instance_config',
      preset_locked_by_host: true,
    };
    const highFloorInstance: InstanceSecurityConfigSnapshot = {
      ...unlockedLoopbackInstance,
      active_preset: 'high',
      preset_source: 'instance_config',
      preset_locked_by_file: true,
    };
    expect(getPresetAvailability('low', highFloorProfile, highFloorInstance).enabled).toBe(false);
    expect(getPresetAvailability('medium', highFloorProfile, highFloorInstance).enabled).toBe(
      false,
    );
    expect(getPresetAvailability('high', highFloorProfile, highFloorInstance).enabled).toBe(true);
    expect(getPresetAvailability('extreme', highFloorProfile, highFloorInstance).enabled).toBe(
      true,
    );
  });

  it('filters controls by query (key, label, description, source badge) and category', () => {
    const wsId = createUuidV7();
    const profile = resolveClientSecurityProfile(createDefaultWorkspaceSecurityPolicy(wsId));

    const corsMatches = filterSecurityControls(profile.controls, 'CORS', 'all');
    expect(corsMatches.map((c) => c.key)).toContain('strict_cors_allowlist');

    const hostMatches = filterSecurityControls(
      profile.controls,
      'Host Config',
      'network_tls_cors_ip_egress',
    );
    expect(hostMatches.length).toBe(9);
    expect(hostMatches.every((c) => c.lockedByHigherLayer)).toBe(true);

    const rateMatches = filterSecurityControls(profile.controls, '', 'rate_limits_audit');
    expect(rateMatches.map((c) => c.key)).toEqual([
      'public_api_rate_limit_per_minute',
      'auth_rate_limit_per_minute',
      'audit_retention_min_days',
      'require_audit_log_immutability',
    ]);
  });

  it('resolves offline client security profiles with tightening-only overrides, host locks, and exposure warnings', () => {
    const wsId = createUuidV7();
    const policy = createDefaultWorkspaceSecurityPolicy(wsId);

    // Low preset triggers exposure warnings (MFA optional + 14d session idle TTL)
    const lowProfile = resolveClientSecurityProfile({
      ...policy,
      security_preset: 'low',
    });
    expect(lowProfile.active_preset).toBe('low');
    expect(lowProfile.custom_override_count).toBe(0);
    expect(lowProfile.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['mfa_disabled_for_admins', 'long_session_ttl']),
    );

    // Medium preset with 2 tightening workspace overrides increments custom_override_count to 2
    const customizedMedium = resolveClientSecurityProfile({
      ...policy,
      security_preset: 'medium',
      disable_public_page_sharing: true,
      disable_export: true,
      control_overrides: {
        disable_public_page_sharing: true,
        disable_export: true,
      },
    });
    expect(customizedMedium.custom_override_count).toBe(2);
    expect(customizedMedium.controls['disable_public_page_sharing']?.source).toBe('workspace');
    expect(customizedMedium.controls['disable_public_page_sharing']?.deviatesFromPreset).toBe(true);
    expect(customizedMedium.controls['strict_cors_allowlist']?.lockedByHigherLayer).toBe(true);
    expect(customizedMedium.controls['strict_cors_allowlist']?.source).toBe('instance_config');

    // Resetting overrides to baseline clears custom_override_count to 0
    const baseline = SECURITY_PRESET_BASELINES.medium;
    const resetProfile = resolveClientSecurityProfile({
      ...policy,
      security_preset: 'medium',
      disable_public_page_sharing: baseline.disable_public_page_sharing,
      disable_export: baseline.disable_export,
      control_overrides: {},
    });
    expect(resetProfile.custom_override_count).toBe(0);
  });

  it('provides plain-English measures and dropdown labels for all 5 security presets (P-M23C-02)', () => {
    const presets = ['local_only', 'low', 'medium', 'high', 'extreme'] as const;
    for (const preset of presets) {
      const info = getSecurityPresetMeasures(preset);
      expect(info).toBe(SECURITY_PRESET_MEASURES[preset]);
      expect(info.label.length).toBeGreaterThan(0);
      expect(info.tagline.length).toBeGreaterThan(0);
      expect(info.measures.length).toBeGreaterThanOrEqual(3);
    }
    expect(getSecurityPresetMeasures('medium').dropdownLabel).toContain('Recommended');
  });
});
