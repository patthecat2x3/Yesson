import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateCollectionRows } from '../features/databases/query-client';
import type { ClientCollection, ClientDatabaseRow } from '../features/databases/types';

function makeRow(
  id: string,
  collectionId: string,
  title: string,
  properties: Record<string, unknown>,
  now = '2026-12-30T00:00:00.000Z',
): ClientDatabaseRow {
  return {
    id,
    collectionId,
    title,
    icon: null,
    cover: null,
    coverPosition: 50,
    contentSnippet: '',
    properties,
    createdAt: now,
    updatedAt: now,
    createdBy: 'person-alex',
    updatedBy: 'person-alex',
    uniqueIdNumber: 1,
  };
}

describe('P-M20A-07 — PERF-005 O(R+M) Rollups, PERF-006 CSS/Awareness & BUG-042 Hygiene', () => {
  it('PERF-005: evaluates rollups across 1,500 × 1,500 rows in linear O(R+M) time (< 200 ms)', () => {
    const TARGET_COUNT = 1_500;
    const SOURCE_COUNT = 1_500;
    const targetRows: ClientDatabaseRow[] = [];
    for (let i = 0; i < TARGET_COUNT; i += 1) {
      targetRows.push(makeRow(`t-${i}`, 'col-tasks', `Task ${i}`, { 'prop-points': (i % 10) + 1 }));
    }

    const sourceRows: ClientDatabaseRow[] = [];
    for (let i = 0; i < SOURCE_COUNT; i += 1) {
      // Link each source row to 5 target rows (plus 1 duplicate to verify deduplication)
      const base = (i * 5) % TARGET_COUNT;
      const links = [
        `t-${base}`,
        `t-${(base + 1) % TARGET_COUNT}`,
        `t-${(base + 2) % TARGET_COUNT}`,
        `t-${(base + 3) % TARGET_COUNT}`,
        `t-${(base + 4) % TARGET_COUNT}`,
        `t-${base}`, // duplicate id should not be double-counted
      ];
      sourceRows.push(makeRow(`s-${i}`, 'col-projects', `Project ${i}`, { 'prop-rel': links }));
    }

    const targetCol: ClientCollection = {
      id: 'col-tasks',
      title: 'Tasks',
      icon: '📋',
      description: '',
      isInline: true,
      isLocked: false,
      uniqueIdPrefix: 'TSK',
      uniqueIdSeq: TARGET_COUNT,
      defaultTemplateId: null,
      properties: [
        {
          id: 'prop-title',
          name: 'Name',
          type: 'title',
          isPrimary: true,
          isVisible: true,
          config: {},
        },
        {
          id: 'prop-points',
          name: 'Points',
          type: 'number',
          isPrimary: false,
          isVisible: true,
          config: {},
        },
      ],
      views: [],
      rows: targetRows,
      templates: [],
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    const sourceCol: ClientCollection = {
      id: 'col-projects',
      title: 'Projects',
      icon: '📁',
      description: '',
      isInline: true,
      isLocked: false,
      uniqueIdPrefix: 'PRJ',
      uniqueIdSeq: SOURCE_COUNT,
      defaultTemplateId: null,
      properties: [
        {
          id: 'prop-title',
          name: 'Name',
          type: 'title',
          isPrimary: true,
          isVisible: true,
          config: {},
        },
        {
          id: 'prop-rel',
          name: 'Tasks',
          type: 'relation',
          isPrimary: false,
          isVisible: true,
          config: { target_collection_id: 'col-tasks' },
        },
        {
          id: 'prop-rollup-sum',
          name: 'Total Points',
          type: 'rollup',
          isPrimary: false,
          isVisible: true,
          config: {
            relation_property_id: 'prop-rel',
            target_property_id: 'prop-points',
            function: 'sum',
          },
        },
      ],
      views: [],
      rows: sourceRows,
      templates: [],
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    const allCollections = { 'col-tasks': targetCol, 'col-projects': sourceCol };
    const t0 = performance.now();
    const evaluated = evaluateCollectionRows(sourceCol, allCollections);
    const elapsedMs = performance.now() - t0;

    expect(evaluated).toHaveLength(SOURCE_COUNT);
    // Row 0 links t-0..t-4 whose points are 1+2+3+4+5 = 15 (duplicate t-0 deduplicated)
    expect(evaluated[0]!.computed['prop-rollup-sum']).toBe(15);
    // Row 1 links t-5..t-9 whose points are 6+7+8+9+10 = 40
    expect(evaluated[1]!.computed['prop-rollup-sum']).toBe(40);
    expect(elapsedMs).toBeLessThan(200);
  });

  it('PERF-006: keeps Awareness stable across WS reconnect and eliminates layout-thrashing CSS rules', () => {
    const webSrc = path.resolve(import.meta.dirname, '..');
    const realtimeSrc = fs.readFileSync(path.join(webSrc, 'lib/realtime.ts'), 'utf8');
    // Must pass localAwareness directly to HocuspocusProvider and never swap activeAwareness
    expect(realtimeSrc).toContain('awareness: localAwareness');
    expect(realtimeSrc).not.toContain('setActiveAwareness');

    const indexCss = fs.readFileSync(path.join(webSrc, 'index.css'), 'utf8');
    expect(indexCss).not.toMatch(/transition:\s*top\b/);

    const filesToScan: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (
          (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) &&
          !entry.name.endsWith('.test.ts')
        ) {
          filesToScan.push(full);
        }
      }
    };
    walk(webSrc);

    const layoutTransitionHits: string[] = [];
    for (const file of filesToScan) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\btransition-all\b|\btransition-\[width\]|\btransition-\[padding\]/.test(content)) {
        layoutTransitionHits.push(path.relative(webSrc, file));
      }
    }
    expect(layoutTransitionHits).toEqual([]);
  });

  it('BUG-042: gates all window.__YESSON_* / __yesson* hooks and removes hardcoded people/groups from App & PageEditorHost', () => {
    const webSrc = path.resolve(import.meta.dirname, '..');
    const appSrc = fs.readFileSync(path.join(webSrc, 'App.tsx'), 'utf8');
    const hostSrc = fs.readFileSync(path.join(webSrc, 'components/PageEditorHost.tsx'), 'utf8');
    const modalsSrc = fs.readFileSync(path.join(webSrc, 'components/AppShellModals.tsx'), 'utf8');

    expect(appSrc).not.toContain('people={DEFAULT_WORKSPACE_PEOPLE}');
    expect(appSrc).not.toContain('groups={DEFAULT_WORKSPACE_GROUPS}');
    expect(hostSrc).not.toContain('DEFAULT_WORKSPACE_PEOPLE');
    expect(modalsSrc).not.toContain('DEFAULT_WORKSPACE_PEOPLE');
    expect(modalsSrc).not.toContain('DEFAULT_WORKSPACE_GROUPS');

    const editorSrc = fs.readFileSync(path.join(webSrc, 'components/PageEditor.tsx'), 'utf8');
    const graphSrc = fs.readFileSync(path.join(webSrc, 'components/GraphView.tsx'), 'utf8');
    const dbContainerSrc = fs.readFileSync(
      path.join(webSrc, 'features/databases/DatabaseViewContainer.tsx'),
      'utf8',
    );

    expect(editorSrc).toContain('areTestHooksEnabled()');
    expect(graphSrc).toContain('areTestHooksEnabled()');
    expect(dbContainerSrc).toContain('areTestHooksEnabled()');
  });
});
