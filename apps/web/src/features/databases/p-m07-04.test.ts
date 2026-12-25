import {
  createYessonSchema,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  Y,
} from '@yesson/editor';
import { describe, expect, it } from 'vitest';
import {
  formatDateValueForDisplay,
  formatPropertyValueForSearch,
  insertTextAtCursor,
  rowMatchesSearchQuery,
} from './blob-upload';
import type { ClientCollection, ClientDatabaseRow, EvaluatedRow } from './types';
import { allocateWeekLanes } from './views/calendar-lanes';
import { seedRowYDocIfEmpty } from './ydoc-seed';

describe('P-M07-04 Database Parity Unit Tests', () => {
  describe('1. seedRowYDocIfEmpty (App.tsx prosemirror XmlFragment bug fix)', () => {
    it('seeds prosemirror fragment once and never duplicates or overwrites on re-open', () => {
      const ydoc = new Y.Doc();
      const templateBlocks = [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Overview' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Initial block' }] },
      ];

      // First open seeds 'prosemirror'
      const seededFirst = seedRowYDocIfEmpty(ydoc, templateBlocks);
      expect(seededFirst).toBe(true);
      expect(ydoc.getXmlFragment('prosemirror').length).toBeGreaterThan(0);
      expect(ydoc.getXmlFragment('default').length).toBe(0);

      // Simulate user editing the page content in 'prosemirror'
      const schema = createYessonSchema();
      const docBefore = readProseMirrorDocFromYDoc(ydoc, schema, 'prosemirror');
      expect(docBefore.textContent).toContain('Overview');
      expect(docBefore.textContent).toContain('Initial block');

      // Re-opening the same row page must NOT seed again
      const seededSecond = seedRowYDocIfEmpty(ydoc, templateBlocks);
      expect(seededSecond).toBe(false);

      const docAfter = readProseMirrorDocFromYDoc(ydoc, schema, 'prosemirror');
      expect(docAfter.textContent).toBe(docBefore.textContent);
    });

    it('does not overwrite a Y.Doc that already has content in prosemirror fragment', () => {
      const ydoc = new Y.Doc();
      const schema = createYessonSchema();
      populateYDocFromJson(
        ydoc,
        schema,
        {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'User authored text' }] }],
        },
        'prosemirror',
      );

      const seeded = seedRowYDocIfEmpty(ydoc, [
        { type: 'paragraph', content: [{ type: 'text', text: 'Template override' }] },
      ]);
      expect(seeded).toBe(false);
      const doc = readProseMirrorDocFromYDoc(ydoc, schema, 'prosemirror');
      expect(doc.textContent).toBe('User authored text');
    });
  });

  describe('2. Full-property search (formatPropertyValueForSearch & rowMatchesSearchQuery)', () => {
    const collection: ClientCollection = {
      id: 'col-1',
      title: 'Tasks',
      description: '',
      icon: '▦',
      isInline: false,
      isLocked: false,
      uniqueIdPrefix: 'TSK',
      uniqueIdSeq: 1,
      properties: [
        {
          id: 'p-title',
          name: 'Name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
        {
          id: 'p-status',
          name: 'Status',
          type: 'status',
          config: { options: [{ id: 'opt-prog', name: 'In progress', color: 'blue' }] },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: 'p-tags',
          name: 'Tags',
          type: 'multi_select',
          config: { options: [{ id: 't-fe', name: 'Frontend', color: 'purple' }] },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: 'p-points',
          name: 'Points',
          type: 'number',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: 'p-owner',
          name: 'Assignee',
          type: 'person',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
        {
          id: 'p-score',
          name: 'Score',
          type: 'formula',
          config: {},
          isPrimary: false,
          isVisible: true,
        },
      ],
      views: [],
      rows: [],
      templates: [],
      defaultTemplateId: null,
      rowPropertyVisibility: {},
      linkedViews: {},
    };

    const row: ClientDatabaseRow = {
      id: 'r-1',
      collectionId: 'col-1',
      title: 'Ship calendar bars',
      icon: null,
      cover: null,
      coverPosition: 50,
      contentSnippet: '',
      properties: {
        'p-status': 'opt-prog',
        'p-tags': ['t-fe'],
        'p-points': 13,
        'p-owner': ['person-linh'],
      },
      uniqueIdNumber: 42,
      createdBy: 'person-alex',
      updatedBy: 'person-alex',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    };

    const evalRow: EvaluatedRow = { row, computed: { 'p-score': 130 } };
    const people = [
      {
        id: 'person-linh',
        name: 'Linh Nguyen',
        handle: 'linh',
        avatar: '🧑‍💻',
        email: 'linh@yesson.local',
        role: 'editor' as const,
      },
    ];

    it('matches across select/status, multi_select, number, person, and formula values', () => {
      expect(
        rowMatchesSearchQuery(
          evalRow,
          'in progress',
          collection.properties,
          collection,
          {},
          people,
        ),
      ).toBe(true);
      expect(
        rowMatchesSearchQuery(evalRow, 'frontend', collection.properties, collection, {}, people),
      ).toBe(true);
      expect(
        rowMatchesSearchQuery(evalRow, '13', collection.properties, collection, {}, people),
      ).toBe(true);
      expect(
        rowMatchesSearchQuery(
          evalRow,
          'linh nguyen',
          collection.properties,
          collection,
          {},
          people,
        ),
      ).toBe(true);
      expect(
        rowMatchesSearchQuery(evalRow, '130', collection.properties, collection, {}, people),
      ).toBe(true);
      expect(
        rowMatchesSearchQuery(
          evalRow,
          'nonexistent-xyz',
          collection.properties,
          collection,
          {},
          people,
        ),
      ).toBe(false);
    });

    it('formats date ranges and times cleanly', () => {
      expect(
        formatDateValueForDisplay({
          start: '2026-12-20T09:30',
          end: '2026-12-23T17:00',
          includeTime: true,
          format: 'ymd',
        }),
      ).toBe('2026-12-20 09:30 → 2026-12-23 17:00');
      expect(
        formatPropertyValueForSearch(collection.properties[1]!, evalRow, collection, {}, people),
      ).toBe('In progress');
    });
  });

  describe('3. Calendar multi-day spanning lane allocation (allocateWeekLanes)', () => {
    const weekDays = [
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ];

    it('computes multi-day spans, cross-week continuation flags, and non-overlapping lanes', () => {
      const segments = allocateWeekLanes(weekDays, [
        { id: 'ev-cross', start: '2026-12-19', end: '2026-12-23' },
        { id: 'ev-mid', start: '2026-12-22', end: '2026-12-25' },
        { id: 'ev-late', start: '2026-12-25', end: '2026-12-30' },
        { id: 'ev-single', start: '2026-12-24', end: '2026-12-24' },
      ]);

      const byId = new Map(segments.map((s) => [s.id, s]));
      expect(byId.get('ev-cross')).toEqual({
        id: 'ev-cross',
        startCol: 0,
        spanCols: 3,
        continuesBefore: true,
        continuesAfter: false,
        laneIndex: 0,
      });
      expect(byId.get('ev-mid')).toEqual({
        id: 'ev-mid',
        startCol: 1,
        spanCols: 4,
        continuesBefore: false,
        continuesAfter: false,
        laneIndex: 1,
      });
      // ev-single fits on col 3 (Dec 24) in lane 0 right after ev-cross ended at col 2!
      expect(byId.get('ev-single')).toMatchObject({
        startCol: 3,
        spanCols: 1,
        laneIndex: 0,
      });
      expect(byId.get('ev-late')).toEqual({
        id: 'ev-late',
        startCol: 4,
        spanCols: 3,
        continuesBefore: false,
        continuesAfter: true,
        laneIndex: 0,
      });
    });
  });

  describe('4. Formula 2.0 cursor-position insertion (insertTextAtCursor)', () => {
    it('inserts property and function snippets at cursor without overwriting surrounding expression', () => {
      const res = insertTextAtCursor('round( + 5)', 'prop("Points")', 6, 6);
      expect(res.value).toBe('round(prop("Points") + 5)');
      expect(res.caret).toBe(20);
    });

    it('replaces selected text range cleanly', () => {
      const res = insertTextAtCursor('prop("Old") * 2', 'prop("Points")', 0, 11);
      expect(res.value).toBe('prop("Points") * 2');
      expect(res.caret).toBe(14);
    });
  });
});
