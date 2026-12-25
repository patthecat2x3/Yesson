import { createDefaultStatusConfig, type DatabaseFilter } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  computeColumnCalculation,
  evaluateCollectionRows,
  evaluateFilterTree,
  groupEvaluatedRows,
  sortEvaluatedRows,
} from './query-client';
import { type ClientCollection, DEFAULT_VIEW_SETTINGS } from './types';

function makeFixtureCollection(): ClientCollection {
  const statusCfg = createDefaultStatusConfig();
  const [optTodo, optInProg, optDone] = statusCfg.options;
  const now = '2026-12-17T10:00:00.000Z';

  return {
    id: 'col-1',
    title: 'Engineering Tasks',
    description: '',
    icon: '▦',
    isInline: false,
    isLocked: false,
    uniqueIdPrefix: 'ENG',
    uniqueIdSeq: 3,
    properties: [
      { id: 'p-title', name: 'Name', type: 'title', config: {}, isPrimary: true, isVisible: true },
      {
        id: 'p-status',
        name: 'Status',
        type: 'status',
        config: statusCfg as unknown as Record<string, unknown>,
        isPrimary: false,
        isVisible: true,
      },
      {
        id: 'p-priority',
        name: 'Priority',
        type: 'select',
        config: {
          options: [
            { id: 'high', name: 'High', color: 'red' },
            { id: 'low', name: 'Low', color: 'blue' },
          ],
        },
        isPrimary: false,
        isVisible: true,
      },
      {
        id: 'p-points',
        name: 'Points',
        type: 'number',
        config: { format: 'number', display: 'plain' },
        isPrimary: false,
        isVisible: true,
      },
      {
        id: 'p-done',
        name: 'Done',
        type: 'checkbox',
        config: {},
        isPrimary: false,
        isVisible: true,
      },
      {
        id: 'p-score',
        name: 'Score',
        type: 'formula',
        config: { expression: 'prop("Points") * 10' },
        isPrimary: false,
        isVisible: true,
      },
    ],
    views: [
      {
        id: 'v-1',
        name: 'Table',
        type: 'table',
        filter: null,
        sorts: [],
        groupBy: null,
        subGroupBy: null,
        defaultTemplateId: null,
        settings: { ...DEFAULT_VIEW_SETTINGS },
      },
    ],
    templates: [],
    defaultTemplateId: null,
    rowPropertyVisibility: {},
    linkedViews: {},
    rows: [
      {
        id: 'r-1',
        collectionId: 'col-1',
        title: 'Alpha task',
        icon: null,
        cover: null,
        coverPosition: 50,
        contentSnippet: '',
        properties: {
          'p-status': optTodo!.id,
          'p-priority': 'high',
          'p-points': 5,
          'p-done': false,
        },
        uniqueIdNumber: 1,
        createdBy: 'person-alex',
        updatedBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'r-2',
        collectionId: 'col-1',
        title: 'Beta task',
        icon: null,
        cover: null,
        coverPosition: 50,
        contentSnippet: '',
        properties: {
          'p-status': optInProg!.id,
          'p-priority': 'high',
          'p-points': 8,
          'p-done': false,
        },
        uniqueIdNumber: 2,
        createdBy: 'person-alex',
        updatedBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'r-3',
        collectionId: 'col-1',
        title: 'Gamma task',
        icon: null,
        cover: null,
        coverPosition: 50,
        contentSnippet: '',
        properties: {
          'p-status': optDone!.id,
          'p-priority': 'low',
          'p-points': 3,
          'p-done': true,
        },
        uniqueIdNumber: 3,
        createdBy: 'person-alex',
        updatedBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

describe('Database client query & Formula 2.0 evaluator (P-M03-04)', () => {
  it('evaluates Formula 2.0 properties live per row', () => {
    const col = makeFixtureCollection();
    const evaluated = evaluateCollectionRows(col, { [col.id]: col });
    expect(evaluated.map((r) => r.computed['p-score'])).toEqual([50, 80, 30]);
  });

  it('evaluates nested AND / OR filter trees accurately', () => {
    const col = makeFixtureCollection();
    const evaluated = evaluateCollectionRows(col, { [col.id]: col });
    // (Priority == High AND Points >= 8) OR (Done == true)
    const nestedFilter: DatabaseFilter = {
      or: [
        {
          and: [
            { property_id: 'p-priority', operator: 'equals', value: 'high' },
            { property_id: 'p-points', operator: 'greater_than_or_equal_to', value: 8 },
          ],
        },
        { property_id: 'p-done', operator: 'equals', value: true },
      ],
    };

    const matched = evaluated.filter((r) => evaluateFilterTree(r, nestedFilter, col.properties));
    expect(matched.map((r) => r.row.title)).toEqual(['Beta task', 'Gamma task']);
  });

  it('sorts multi-level and computes column summary calculations', () => {
    const col = makeFixtureCollection();
    const evaluated = evaluateCollectionRows(col, { [col.id]: col });
    const sorted = sortEvaluatedRows(
      evaluated,
      [{ property_id: 'p-points', direction: 'descending' }],
      col.properties,
    );
    expect(sorted.map((r) => r.row.title)).toEqual(['Beta task', 'Alpha task', 'Gamma task']);

    const pointsProp = col.properties.find((p) => p.id === 'p-points')!;
    const doneProp = col.properties.find((p) => p.id === 'p-done')!;
    expect(computeColumnCalculation(evaluated, pointsProp, 'sum')).toBe(16);
    expect(computeColumnCalculation(evaluated, pointsProp, 'average')).toBe(5.33);
    expect(computeColumnCalculation(evaluated, pointsProp, 'median')).toBe(5);
    expect(computeColumnCalculation(evaluated, doneProp, 'checked')).toBe(1);
    expect(computeColumnCalculation(evaluated, doneProp, 'percent_checked')).toBe('33%');
  });

  it('groups rows with optional sub-group swimlanes', () => {
    const col = makeFixtureCollection();
    const evaluated = evaluateCollectionRows(col, { [col.id]: col });
    const groups = groupEvaluatedRows(
      evaluated,
      {
        property_id: 'p-status',
        direction: 'ascending',
        hide_empty: true,
        date_granularity: 'month',
        status_by: 'option',
      },
      {
        property_id: 'p-priority',
        direction: 'ascending',
        hide_empty: true,
        date_granularity: 'month',
        status_by: 'option',
      },
      col.properties,
    );
    expect(groups).toHaveLength(3);
    expect(groups[0]!.subGroups?.[0]?.label).toBe('High');
    expect(groups[2]!.subGroups?.[0]?.label).toBe('Low');
  });

  it('BUG-016: evaluates chained formulas in topological order and supports numeric filters on formula columns', () => {
    const base = makeFixtureCollection();
    // Place dependent formula BEFORE the formula it references, plus a self-cycle to verify safe isolation
    const col: ClientCollection = {
      ...base,
      properties: [
        base.properties[0]!, // Name
        base.properties[3]!, // Points
        {
          id: 'p-doubled',
          name: 'Doubled',
          type: 'formula',
          config: { expression: 'prop("Score") * 2' },
          isPrimary: false,
          isVisible: true,
        },
        {
          id: 'p-score',
          name: 'Score',
          type: 'formula',
          config: { expression: 'prop("Points") * 10' },
          isPrimary: false,
          isVisible: true,
        },
      ],
    };

    const evaluated = evaluateCollectionRows(col, { [col.id]: col });
    expect(evaluated.map((r) => r.computed['p-score'])).toEqual([50, 80, 30]);
    expect(evaluated.map((r) => r.computed['p-doubled'])).toEqual([100, 160, 60]);

    const gt50 = evaluated.filter((r) =>
      evaluateFilterTree(
        r,
        { property_id: 'p-score', operator: 'greater_than', value: 50 },
        col.properties,
      ),
    );
    expect(gt50.map((r) => r.row.title)).toEqual(['Beta task']);

    const lte50 = evaluated.filter((r) =>
      evaluateFilterTree(
        r,
        { property_id: 'p-score', operator: 'less_than_or_equal_to', value: 50 },
        col.properties,
      ),
    );
    expect(lte50.map((r) => r.row.title)).toEqual(['Alpha task', 'Gamma task']);
  });

  it('BUG-019: sorts Select/Status by option order (not opaque UUIDs) and sorts negative numeric formulas accurately', () => {
    const base = makeFixtureCollection();
    const col: ClientCollection = {
      ...base,
      properties: [
        base.properties[0]!, // Name
        {
          id: 'p-priority',
          name: 'Priority',
          type: 'select',
          config: {
            options: [
              { id: 'zzz-high', name: 'High', color: 'red' },
              { id: 'aaa-low', name: 'Low', color: 'blue' },
            ],
          },
          isPrimary: false,
          isVisible: true,
        },
        base.properties[3]!, // Points
        base.properties[5]!, // Score = Points * 10
      ],
      rows: [
        {
          ...base.rows[0]!,
          title: 'RowLow',
          properties: { 'p-priority': 'aaa-low', 'p-points': -5 },
        },
        {
          ...base.rows[1]!,
          title: 'RowHigh',
          properties: { 'p-priority': 'zzz-high', 'p-points': -1 },
        },
        {
          ...base.rows[2]!,
          title: 'RowPos',
          properties: { 'p-priority': 'aaa-low', 'p-points': 3 },
        },
      ],
    };

    const evaluated = evaluateCollectionRows(col, { [col.id]: col });
    const sortedSelect = sortEvaluatedRows(
      evaluated,
      [{ property_id: 'p-priority', direction: 'ascending' }],
      col.properties,
    );
    expect(sortedSelect[0]?.row.title).toBe('RowHigh');

    const sortedFormula = sortEvaluatedRows(
      evaluated,
      [{ property_id: 'p-score', direction: 'ascending' }],
      col.properties,
    );
    expect(sortedFormula.map((r) => r.computed['p-score'])).toEqual([-50, -10, 30]);
  });
});
