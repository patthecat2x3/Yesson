import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_SETTINGS, type WorkspacePageRecord } from '../types/page';
import {
  type ClientShareConfigMap,
  resolvePageShareState,
  upsertShareRuleInConfig,
} from './sharing';

function makePage(id: string, title: string, parentId: string | null = null): WorkspacePageRecord {
  return {
    id,
    title,
    parentId,
    icon: null,
    cover: null,
    sortOrder: 0,
    settings: DEFAULT_PAGE_SETTINGS,
    isLocked: false,
    deletedAt: null,
  };
}

describe('Client Share Menu inheritance resolver', () => {
  const root = makePage('p-root', 'Company Hub', null);
  const child = makePage('p-child', 'Product Roadmap', 'p-root');
  const grandchild = makePage('p-grand', 'Executive Budget', 'p-child');
  const pages = [root, child, grandchild];

  it('inherits rules and General Access downward with inherited badges', () => {
    const configs: ClientShareConfigMap = {
      'p-root': {
        restrictAccess: false,
        generalAccess: { mode: 'workspace', level: 'can_view' },
        rules: [
          {
            id: 'r1',
            subjectType: 'group',
            subjectId: 'group-engineering',
            displayName: 'Engineering',
            email: null,
            avatar: '⚙️',
            level: 'can_edit',
          },
        ],
      },
    };

    const childState = resolvePageShareState('p-child', pages, configs);
    expect(childState.isChildPage).toBe(true);
    expect(childState.generalAccess).toEqual({
      mode: 'workspace',
      level: 'can_view',
      source: 'inherited',
      inheritedFromPageId: 'p-root',
      inheritedFromTitle: 'Company Hub',
    });
    expect(childState.entries).toHaveLength(1);
    expect(childState.entries[0]?.inherited).toBe(true);
    expect(childState.entries[0]?.sourcePageTitle).toBe('Company Hub');
  });

  it('breaks upward inheritance cleanly when restrictAccess is enabled on a child page', () => {
    const configs: ClientShareConfigMap = {
      'p-root': {
        restrictAccess: false,
        generalAccess: { mode: 'public_link', level: 'can_view' },
        rules: [
          {
            id: 'r1',
            subjectType: 'group',
            subjectId: 'group-engineering',
            displayName: 'Engineering',
            email: null,
            avatar: '⚙️',
            level: 'can_edit',
          },
        ],
      },
      'p-grand': {
        restrictAccess: true,
        generalAccess: null,
        rules: [
          {
            id: 'r2',
            subjectType: 'user',
            subjectId: 'person-alex',
            displayName: 'Alex Rivera',
            email: 'alex@yesson.local',
            avatar: '🧑🏻‍💻',
            level: 'full_access',
          },
        ],
      },
    };

    const restricted = resolvePageShareState('p-grand', pages, configs);
    expect(restricted.restrictAccess).toBe(true);
    expect(restricted.generalAccess.mode).toBe('private');
    expect(restricted.entries.map((e) => e.subjectId)).toEqual(['person-alex']);
    expect(restricted.entries[0]?.inherited).toBe(false);
  });

  it('overrides an inherited subject level when an explicit rule is added on a child page', () => {
    const base: ClientShareConfigMap = {
      'p-root': {
        restrictAccess: false,
        generalAccess: null,
        rules: [
          {
            id: 'r1',
            subjectType: 'group',
            subjectId: 'group-engineering',
            displayName: 'Engineering',
            email: null,
            avatar: '⚙️',
            level: 'can_edit',
          },
        ],
      },
      'p-child': upsertShareRuleInConfig(undefined, {
        id: 'r2',
        subjectType: 'group',
        subjectId: 'group-engineering',
        displayName: 'Engineering',
        email: null,
        avatar: '⚙️',
        level: 'can_comment',
      }),
    };

    const childState = resolvePageShareState('p-child', pages, base);
    expect(childState.entries).toHaveLength(1);
    expect(childState.entries[0]?.level).toBe('can_comment');
    expect(childState.entries[0]?.inherited).toBe(false);
  });
});
