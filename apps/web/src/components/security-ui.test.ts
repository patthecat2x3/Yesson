import { createUuidV7 } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  createDefaultWorkspaceSecurityPolicy,
  resolveClientEffectiveSecurityPolicy,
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
