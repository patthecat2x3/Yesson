import { describe, expect, it } from 'vitest';
import {
  CollectionViewTypeSchema,
  CustomViewConfigSchema,
  DashboardViewConfigSchema,
  PROPERTY_TYPES,
  buildOpenApiDocument,
  convertPropertyValue,
  createDefaultStatusConfig,
  createUuidV7,
  formatUniqueId,
  normalizePropertyConfig,
  validateAndCoercePropertyValue,
  type PropertyDefLike,
  type SelectOption,
} from './index.js';

describe('P-M03-01 Database Property Contracts, Validators & Coercers', () => {
  it('covers all 23 core, relational, computed, and button property types', () => {
    expect(PROPERTY_TYPES).toEqual(
      expect.arrayContaining([
        'title',
        'text',
        'number',
        'select',
        'multi_select',
        'status',
        'date',
        'person',
        'files',
        'checkbox',
        'url',
        'email',
        'phone',
        'created_time',
        'created_by',
        'last_edited_time',
        'last_edited_by',
        'unique_id',
        'place',
        'relation',
        'rollup',
        'formula',
        'button',
      ]),
    );
    expect(PROPERTY_TYPES).toHaveLength(23);
  });

  it('validates and coerces Title, Text, Number (formats/bar/ring), and Checkbox', () => {
    const titleProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Name',
      type: 'title',
      config: {},
    };
    expect(validateAndCoercePropertyValue(titleProp, 'Launch Plan')).toEqual({
      ok: true,
      value: 'Launch Plan',
    });
    expect(validateAndCoercePropertyValue(titleProp, null)).toEqual({ ok: true, value: '' });
    expect(validateAndCoercePropertyValue(titleProp, 123).ok).toBe(false);

    const textProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Notes',
      type: 'text',
      config: {},
    };
    expect(validateAndCoercePropertyValue(textProp, 'Hello')).toEqual({ ok: true, value: 'Hello' });
    expect(validateAndCoercePropertyValue(textProp, 42)).toEqual({ ok: true, value: '42' });

    const numConfig = normalizePropertyConfig('number', {
      format: 'currency',
      currency_code: 'USD',
      display: 'ring',
      divide_by: 100,
      show_number: true,
    });
    expect(numConfig).toMatchObject({ format: 'currency', currency_code: 'USD', display: 'ring' });

    const numProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Score',
      type: 'number',
      config: numConfig,
    };
    expect(validateAndCoercePropertyValue(numProp, '1,234.5')).toEqual({ ok: true, value: 1234.5 });
    expect(validateAndCoercePropertyValue(numProp, '75%')).toEqual({ ok: true, value: 0.75 });
    expect(validateAndCoercePropertyValue(numProp, '')).toEqual({ ok: true, value: null });
    expect(validateAndCoercePropertyValue(numProp, 'abc').ok).toBe(false);
    expect(validateAndCoercePropertyValue(numProp, Number.POSITIVE_INFINITY).ok).toBe(false);

    const cbProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Done',
      type: 'checkbox',
      config: {},
    };
    expect(validateAndCoercePropertyValue(cbProp, true)).toEqual({ ok: true, value: true });
    expect(validateAndCoercePropertyValue(cbProp, 'yes')).toEqual({ ok: true, value: true });
    expect(validateAndCoercePropertyValue(cbProp, '0')).toEqual({ ok: true, value: false });
    expect(validateAndCoercePropertyValue(cbProp, null)).toEqual({ ok: true, value: false });
    expect(validateAndCoercePropertyValue(cbProp, 'maybe').ok).toBe(false);
  });

  it('validates Select, Multi-select, and 3-group Status properties', () => {
    const optA: SelectOption = { id: 'opt-a', name: 'High', color: 'red' };
    const optB: SelectOption = { id: 'opt-b', name: 'Low', color: 'gray' };

    const selectProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Priority',
      type: 'select',
      config: normalizePropertyConfig('select', { options: [optA, optB] }),
    };
    expect(validateAndCoercePropertyValue(selectProp, 'high')).toEqual({
      ok: true,
      value: 'opt-a',
    });
    expect(validateAndCoercePropertyValue(selectProp, 'opt-b')).toEqual({
      ok: true,
      value: 'opt-b',
    });
    expect(validateAndCoercePropertyValue(selectProp, 'Unknown').ok).toBe(false);

    const multiProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Tags',
      type: 'multi_select',
      config: normalizePropertyConfig('multi_select', { options: [optA, optB] }),
    };
    expect(validateAndCoercePropertyValue(multiProp, ['High', 'opt-a', 'Low'])).toEqual({
      ok: true,
      value: ['opt-a', 'opt-b'],
    });

    // Status requires all 3 groups: to_do / in_progress / complete
    const statusConfig = createDefaultStatusConfig();
    expect(statusConfig.groups.map((g) => g.key)).toEqual(['to_do', 'in_progress', 'complete']);
    expect(statusConfig.groups.map((g) => g.name)).toEqual(['To-do', 'In progress', 'Complete']);

    const statusProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Status',
      type: 'status',
      config: statusConfig,
    };
    const inProgId = statusConfig.options[1]!.id;
    expect(validateAndCoercePropertyValue(statusProp, 'In progress')).toEqual({
      ok: true,
      value: inProgId,
    });
    expect(validateAndCoercePropertyValue(statusProp, 'Nonexistent').ok).toBe(false);

    // Rejects status config missing one of the 3 groups
    expect(() =>
      normalizePropertyConfig('status', {
        options: [{ id: 's1', name: 'Open', color: 'gray' }],
        groups: [{ key: 'to_do', name: 'To-do', color: 'gray', option_ids: ['s1'] }],
      }),
    ).toThrow();
  });

  it('validates Date (start/end/time/timezone/reminder), Person, Files, URL, Email, Phone, Place', () => {
    const dateProp: PropertyDefLike = { id: createUuidV7(), name: 'Due', type: 'date', config: {} };
    expect(validateAndCoercePropertyValue(dateProp, '2026-12-20')).toEqual({
      ok: true,
      value: { start: '2026-12-20', include_time: false },
    });
    expect(
      validateAndCoercePropertyValue(dateProp, {
        start: '2026-12-20T09:00:00Z',
        end: '2026-12-21T17:00:00Z',
        include_time: true,
        timezone: 'Asia/Ho_Chi_Minh',
        reminder: { unit: 'day', value: 1 },
      }).ok,
    ).toBe(true);
    // Reject end < start
    expect(
      validateAndCoercePropertyValue(dateProp, {
        start: '2026-12-25',
        end: '2026-12-20',
      }).ok,
    ).toBe(false);
    // Reject invalid timezone
    expect(
      validateAndCoercePropertyValue(dateProp, {
        start: '2026-12-25',
        timezone: 'Mars/Olympus_Mons',
      }).ok,
    ).toBe(false);

    const userId = createUuidV7();
    const groupId = createUuidV7();
    const personProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Owner',
      type: 'person',
      config: {},
    };
    expect(
      validateAndCoercePropertyValue(personProp, [
        userId,
        { id: groupId, kind: 'group', name: 'Engineering' },
      ]),
    ).toEqual({
      ok: true,
      value: [
        { id: userId, kind: 'user' },
        { id: groupId, kind: 'group', name: 'Engineering' },
      ],
    });

    const filesProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Attachments',
      type: 'files',
      config: {},
    };
    const blobId = createUuidV7();
    expect(
      validateAndCoercePropertyValue(filesProp, [
        { name: 'spec.pdf', kind: 'blob', blob_id: blobId, mime_type: 'application/pdf' },
        { name: 'Docs', kind: 'external', url: 'https://example.com/docs' },
      ]).ok,
    ).toBe(true);
    expect(
      validateAndCoercePropertyValue(filesProp, [
        { name: 'bad', kind: 'external', url: 'javascript:alert(1)' },
      ]).ok,
    ).toBe(false);

    const urlProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Website',
      type: 'url',
      config: {},
    };
    expect(validateAndCoercePropertyValue(urlProp, 'https://yesson.dev')).toEqual({
      ok: true,
      value: 'https://yesson.dev',
    });
    expect(validateAndCoercePropertyValue(urlProp, 'javascript:alert(1)').ok).toBe(false);

    const emailProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Email',
      type: 'email',
      config: {},
    };
    expect(validateAndCoercePropertyValue(emailProp, '  Alice@Example.COM ')).toEqual({
      ok: true,
      value: 'alice@example.com',
    });
    expect(validateAndCoercePropertyValue(emailProp, 'not-an-email').ok).toBe(false);

    const phoneProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Phone',
      type: 'phone',
      config: {},
    };
    expect(validateAndCoercePropertyValue(phoneProp, '+1 (555) 234-5678 ext 42')).toEqual({
      ok: true,
      value: '+1 (555) 234-5678 ext 42',
    });
    expect(validateAndCoercePropertyValue(phoneProp, 'abc').ok).toBe(false);

    const placeProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Location',
      type: 'place',
      config: {},
    };
    expect(
      validateAndCoercePropertyValue(placeProp, {
        name: 'Saigon Hi-Tech Park',
        latitude: 10.85,
        longitude: 106.79,
      }).ok,
    ).toBe(true);
    expect(
      validateAndCoercePropertyValue(placeProp, {
        name: 'Invalid',
        latitude: 95,
      }).ok,
    ).toBe(false);
  });

  it('enforces read-only system properties and validates Relation, Rollup, Formula, Unique ID configs', () => {
    const uidProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'ID',
      type: 'unique_id',
      config: normalizePropertyConfig('unique_id', { prefix: 'YES' }),
    };
    expect(validateAndCoercePropertyValue(uidProp, { prefix: 'YES', number: 1 }).ok).toBe(false);
    expect(
      validateAndCoercePropertyValue(
        uidProp,
        { prefix: 'YES', number: 42 },
        { allowReadOnly: true },
      ),
    ).toEqual({ ok: true, value: { prefix: 'YES', number: 42 } });
    expect(formatUniqueId({ prefix: 'YES', number: 42 })).toBe('YES-42');
    expect(formatUniqueId({ prefix: null, number: 7 })).toBe('7');

    const targetColId = createUuidV7();
    const relProp: PropertyDefLike = {
      id: createUuidV7(),
      name: 'Project',
      type: 'relation',
      config: normalizePropertyConfig('relation', {
        target_collection_id: targetColId,
        relation_type: 'dual_property',
        limit: 1,
      }),
    };
    const r1 = createUuidV7();
    const r2 = createUuidV7();
    expect(validateAndCoercePropertyValue(relProp, [r1])).toEqual({ ok: true, value: [r1] });
    expect(validateAndCoercePropertyValue(relProp, [r1, r2]).ok).toBe(false);

    const rollupConfig = normalizePropertyConfig('rollup', {
      relation_property_id: relProp.id,
      rollup_property_id: createUuidV7(),
      function: 'percent_checked',
    });
    expect(rollupConfig).toMatchObject({ function: 'percent_checked' });

    const formulaConfig = normalizePropertyConfig('formula', {
      expression: 'prop("Score") * 2',
      return_type: 'number',
    });
    expect(formulaConfig).toMatchObject({ expression: 'prop("Score") * 2', return_type: 'number' });
  });

  it('safely converts values across compatible property types', () => {
    const textProp: PropertyDefLike = { id: 'p1', name: 'Col', type: 'text', config: {} };
    const numProp: PropertyDefLike = { id: 'p1', name: 'Col', type: 'number', config: {} };
    const cbProp: PropertyDefLike = { id: 'p1', name: 'Col', type: 'checkbox', config: {} };
    const dateProp: PropertyDefLike = { id: 'p1', name: 'Col', type: 'date', config: {} };
    const selectOptions: SelectOption[] = [];
    const selectProp: PropertyDefLike = {
      id: 'p1',
      name: 'Col',
      type: 'select',
      config: { options: selectOptions },
    };
    const multiOptions: SelectOption[] = [];
    const multiProp: PropertyDefLike = {
      id: 'p1',
      name: 'Col',
      type: 'multi_select',
      config: { options: multiOptions },
    };

    expect(convertPropertyValue(textProp, numProp, '1,250.5')).toBe(1250.5);
    expect(convertPropertyValue(textProp, numProp, 'not a number')).toBeNull();
    expect(convertPropertyValue(numProp, textProp, 99)).toBe('99');
    expect(convertPropertyValue(numProp, cbProp, 5)).toBe(true);
    expect(convertPropertyValue(numProp, cbProp, 0)).toBe(false);
    expect(convertPropertyValue(textProp, dateProp, '2026-12-17')).toEqual({
      start: '2026-12-17',
      include_time: false,
    });

    const optId = convertPropertyValue(textProp, selectProp, 'Backend', {
      targetOptions: selectOptions,
    });
    expect(typeof optId).toBe('string');
    expect(selectOptions).toHaveLength(1);
    expect(selectOptions[0]?.name).toBe('Backend');

    const multiIds = convertPropertyValue(textProp, multiProp, 'Alpha, Beta', {
      targetOptions: multiOptions,
    });
    expect(Array.isArray(multiIds)).toBe(true);
    expect(multiOptions.map((o) => o.name)).toEqual(['Alpha', 'Beta']);
  });

  it('registers database schemas and endpoints in OpenAPI document', () => {
    const doc = buildOpenApiDocument();
    expect(doc.paths?.['/api/databases']).toBeDefined();
    expect(doc.paths?.['/api/databases/{id}/properties/{propertyId}/change-type']).toBeDefined();
    expect(doc.paths?.['/api/databases/{id}/rows']).toBeDefined();
    expect(doc.paths?.['/api/databases/{id}/views']).toBeDefined();
    const schemas = (doc.components?.schemas ?? {}) as Record<string, unknown>;
    expect(schemas['DashboardViewConfig']).toBeDefined();
    expect(schemas['CustomViewConfig']).toBeDefined();
  });

  it('validates P-M07-05 CollectionViewType, DashboardViewConfig, and CustomViewConfig schemas', () => {
    expect(CollectionViewTypeSchema.parse('dashboard')).toBe('dashboard');
    expect(CollectionViewTypeSchema.parse('custom')).toBe('custom');
    expect(CollectionViewTypeSchema.safeParse('kanban_invalid').success).toBe(false);

    const targetColId = createUuidV7();
    const validDashboard = DashboardViewConfigSchema.parse({
      widgets: [
        {
          id: 'w-kpi-1',
          kind: 'kpi',
          title: 'Total Points',
          colSpan: 4,
          rowSpan: 1,
          kpi: {
            aggregation: 'sum',
            property_id: 'prop-points',
            accent_color: 'blue',
          },
        },
        {
          id: 'w-chart-1',
          kind: 'chart',
          title: 'Status Breakdown',
          colSpan: 8,
          rowSpan: 2,
          chart: {
            chart_type: 'donut',
            x_property_id: 'prop-status',
            aggregation: 'count',
          },
        },
        {
          id: 'w-lv-1',
          kind: 'linked_view',
          title: 'Tasks Table',
          colSpan: 12,
          rowSpan: 2,
          linked_view: {
            source_collection_id: targetColId,
            view_type: 'table',
            limit: 15,
          },
        },
      ],
      shared_filter: { property_id: 'prop-status', operator: 'equals', value: 'Done' },
    });
    expect(validDashboard.widgets).toHaveLength(3);
    expect(validDashboard.show_filter_bar).toBe(true);

    // Reject out-of-bounds colSpan and unknown strict fields
    expect(
      DashboardViewConfigSchema.safeParse({
        widgets: [
          {
            id: 'w-bad',
            kind: 'kpi',
            title: 'Bad',
            colSpan: 99,
            rowSpan: 1,
            kpi: { aggregation: 'count' },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      DashboardViewConfigSchema.safeParse({
        widgets: [],
        unknown_field: true,
      }).success,
    ).toBe(false);

    // CustomViewConfig defaults allowWrites=false, height=480, enforces bounds
    const defaultCustom = CustomViewConfigSchema.parse({});
    expect(defaultCustom.allowWrites).toBe(false);
    expect(defaultCustom.height).toBe(480);
    expect(defaultCustom.templateId).toBe('status_matrix');

    expect(CustomViewConfigSchema.safeParse({ height: 50 }).success).toBe(false);
    expect(CustomViewConfigSchema.safeParse({ height: 5000 }).success).toBe(false);
    expect(CustomViewConfigSchema.safeParse({ html: 'x'.repeat(200_001) }).success).toBe(false);
    expect(CustomViewConfigSchema.safeParse({ allowWrites: true, extra: 1 }).success).toBe(false);
  });
});
