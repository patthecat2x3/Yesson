import type { ShareSnapshot } from '@yesson/contracts';
import type { ClientPermissionLevel } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';

export type ClientGeneralAccessMode = 'private' | 'workspace' | 'public_link';

export type ClientShareSubjectType = 'user' | 'group' | 'guest' | 'teamspace';

export interface ClientWorkspaceGroup {
  id: string;
  name: string;
  icon: string;
  memberCount: number;
}

export const DEFAULT_WORKSPACE_GROUPS: readonly ClientWorkspaceGroup[] = [
  { id: 'group-engineering', name: 'Engineering', icon: '⚙️', memberCount: 8 },
  { id: 'group-design', name: 'Design', icon: '🎨', memberCount: 4 },
  { id: 'group-product', name: 'Product', icon: '🧭', memberCount: 5 },
];

export interface ClientShareRule {
  id: string;
  subjectType: ClientShareSubjectType;
  subjectId: string;
  displayName: string;
  email: string | null;
  avatar: string;
  level: ClientPermissionLevel;
  /** External guest invite pending acceptance (informational badge). */
  pending?: boolean;
}

export interface ClientPageShareConfig {
  restrictAccess: boolean;
  /** `null` means inherit from parent (or default workspace Full access at root). */
  generalAccess: {
    mode: ClientGeneralAccessMode;
    level: ClientPermissionLevel | null;
  } | null;
  rules: ClientShareRule[];
}

export type ClientShareConfigMap = Record<string, ClientPageShareConfig>;

export interface ResolvedGeneralAccess {
  mode: ClientGeneralAccessMode;
  level: ClientPermissionLevel | null;
  source: 'explicit' | 'inherited' | 'implicit';
  inheritedFromPageId: string | null;
  inheritedFromTitle: string | null;
}

export interface ResolvedShareEntry extends ClientShareRule {
  inherited: boolean;
  sourcePageId: string;
  sourcePageTitle: string;
}

export interface ResolvedPageShareState {
  pageId: string;
  isChildPage: boolean;
  restrictAccess: boolean;
  generalAccess: ResolvedGeneralAccess;
  entries: ResolvedShareEntry[];
  /** Whether the signed-in person may change sharing. Set for pages on a connected server. */
  canShare?: boolean;
}

export const EMPTY_SHARE_CONFIG: ClientPageShareConfig = {
  restrictAccess: false,
  generalAccess: null,
  rules: [],
};

const LEVEL_RANK: Record<ClientPermissionLevel, number> = {
  can_view: 1,
  can_comment: 2,
  can_edit_content: 3,
  can_edit: 4,
  full_access: 5,
};

export function personEmail(person: WorkspacePerson): string {
  return person.email || `${person.handle}@yesson.local`;
}

/**
 * Resolves a page's effective Share Menu state by walking its ancestor chain
 * up to the first `restrictAccess === true` boundary, matching the server ACL CTE.
 */
export function resolvePageShareState(
  pageId: string,
  pages: readonly WorkspacePageRecord[],
  configs: ClientShareConfigMap,
): ResolvedPageShareState {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const self = byId.get(pageId);
  const chain: WorkspacePageRecord[] = [];
  const visited = new Set<string>();

  let cursor: WorkspacePageRecord | undefined = self;
  while (cursor && !visited.has(cursor.id) && chain.length < 64) {
    visited.add(cursor.id);
    chain.push(cursor);
    const cfg = configs[cursor.id];
    if (cfg?.restrictAccess) {
      break;
    }
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }

  const selfCfg = configs[pageId] ?? EMPTY_SHARE_CONFIG;
  const isChildPage = Boolean(self?.parentId);

  // Nearest-depth rule per (subjectType, subjectId)
  const nearestByKey = new Map<string, ResolvedShareEntry>();
  for (let depth = 0; depth < chain.length; depth++) {
    const ancestor = chain[depth]!;
    const cfg = configs[ancestor.id];
    if (!cfg) continue;
    for (const rule of cfg.rules) {
      const key = `${rule.subjectType}:${rule.subjectId}`;
      if (!nearestByKey.has(key)) {
        nearestByKey.set(key, {
          ...rule,
          inherited: ancestor.id !== pageId,
          sourcePageId: ancestor.id,
          sourcePageTitle: ancestor.title || 'Untitled',
        });
      }
    }
  }

  // Nearest-depth General Access
  let generalAccess: ResolvedGeneralAccess | null = null;
  for (let depth = 0; depth < chain.length; depth++) {
    const ancestor = chain[depth]!;
    const cfg = configs[ancestor.id];
    if (cfg?.generalAccess) {
      const inherited = ancestor.id !== pageId;
      generalAccess = {
        mode: cfg.generalAccess.mode,
        level:
          cfg.generalAccess.mode === 'private' ? null : (cfg.generalAccess.level ?? 'can_view'),
        source: inherited ? 'inherited' : 'explicit',
        inheritedFromPageId: inherited ? ancestor.id : null,
        inheritedFromTitle: inherited ? ancestor.title || 'Untitled' : null,
      };
      break;
    }
  }

  if (!generalAccess) {
    const top = chain[chain.length - 1];
    const topRestricted = top ? Boolean(configs[top.id]?.restrictAccess) : false;
    const anyRulesInChain = nearestByKey.size > 0;
    if (topRestricted || anyRulesInChain) {
      generalAccess = {
        mode: 'private',
        level: null,
        source: selfCfg.restrictAccess ? 'explicit' : 'implicit',
        inheritedFromPageId: null,
        inheritedFromTitle: null,
      };
    } else {
      generalAccess = {
        mode: 'workspace',
        level: 'full_access',
        source: 'implicit',
        inheritedFromPageId: null,
        inheritedFromTitle: null,
      };
    }
  }

  const entries = [...nearestByKey.values()].sort(
    (a, b) =>
      Number(a.inherited) - Number(b.inherited) ||
      LEVEL_RANK[b.level] - LEVEL_RANK[a.level] ||
      a.displayName.localeCompare(b.displayName),
  );

  return {
    pageId,
    isChildPage,
    restrictAccess: selfCfg.restrictAccess,
    generalAccess,
    entries,
  };
}

export function upsertShareRuleInConfig(
  config: ClientPageShareConfig | undefined,
  rule: ClientShareRule,
): ClientPageShareConfig {
  const base = config ?? EMPTY_SHARE_CONFIG;
  const idx = base.rules.findIndex(
    (r) => r.subjectType === rule.subjectType && r.subjectId === rule.subjectId,
  );
  const rules =
    idx >= 0
      ? base.rules.map((r, i) => (i === idx ? { ...r, level: rule.level } : r))
      : [...base.rules, rule];
  return { ...base, rules };
}

export function removeShareRuleFromConfig(
  config: ClientPageShareConfig | undefined,
  subjectType: ClientShareSubjectType,
  subjectId: string,
): ClientPageShareConfig {
  const base = config ?? EMPTY_SHARE_CONFIG;
  return {
    ...base,
    rules: base.rules.filter((r) => !(r.subjectType === subjectType && r.subjectId === subjectId)),
  };
}

export function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

/** Identifies an invite that was sent to an email address and is not accepted yet. */
export function pendingInviteSubjectId(email: string): string {
  return `guest:${email}`;
}

/** Share Menu state for a page whose sharing is stored on a server. */
export function shareSnapshotToState(
  snapshot: ShareSnapshot,
  people: readonly WorkspacePerson[],
  groups: readonly ClientWorkspaceGroup[],
): ResolvedPageShareState {
  const entries = snapshot.entries.map((entry): ResolvedShareEntry => {
    const avatar =
      entry.subject_type === 'group'
        ? (groups.find((g) => g.id === entry.subject_id)?.icon ?? '👥')
        : entry.subject_type === 'teamspace'
          ? '🏛️'
          : (people.find((p) => p.id === entry.subject_id)?.avatar ??
            (entry.display_name.charAt(0).toUpperCase() || '👤'));
    return {
      id: entry.rule_id,
      subjectType: entry.subject_type,
      subjectId: entry.subject_id,
      displayName: entry.display_name,
      email: entry.email,
      avatar,
      level: entry.level,
      inherited: entry.inherited,
      sourcePageId: entry.source_block_id,
      sourcePageTitle: entry.source_block_title || 'Untitled',
    };
  });
  const pending = snapshot.pending_invites.map((invite): ResolvedShareEntry => ({
    id: invite.id,
    subjectType: 'guest',
    subjectId: pendingInviteSubjectId(invite.email),
    displayName: invite.email,
    email: invite.email,
    avatar: '✉️',
    level: invite.level,
    pending: true,
    inherited: false,
    sourcePageId: snapshot.block_id,
    sourcePageTitle: snapshot.title,
  }));
  const general = snapshot.general_access;
  return {
    pageId: snapshot.block_id,
    isChildPage: !snapshot.is_top_level,
    restrictAccess: snapshot.restrict_access,
    generalAccess: {
      mode: general.mode,
      level: general.level,
      source: general.source,
      inheritedFromPageId: general.inherited_from_block_id,
      inheritedFromTitle:
        general.source === 'inherited' ? general.inherited_from_title || 'Untitled' : null,
    },
    entries: [...entries, ...pending],
    canShare: snapshot.capabilities.can_share,
  };
}

/** The state to show while a new or changed entry is being saved. */
export function withShareEntry(
  state: ResolvedPageShareState,
  rule: ClientShareRule,
): ResolvedPageShareState {
  const saved: ResolvedShareEntry = {
    ...rule,
    inherited: false,
    sourcePageId: state.pageId,
    sourcePageTitle: '',
  };
  const index = state.entries.findIndex(
    (e) => e.subjectType === rule.subjectType && e.subjectId === rule.subjectId,
  );
  return {
    ...state,
    entries:
      index < 0
        ? [...state.entries, saved]
        : state.entries.map((entry, i) => (i === index ? { ...entry, ...saved } : entry)),
  };
}

export function withoutShareEntry(
  state: ResolvedPageShareState,
  subjectType: ClientShareSubjectType,
  subjectId: string,
): ResolvedPageShareState {
  return {
    ...state,
    entries: state.entries.filter(
      (e) => !(e.subjectType === subjectType && e.subjectId === subjectId),
    ),
  };
}
