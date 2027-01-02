import { describe, expect, it } from 'vitest';
import type { ClientCollection, ClientPropertyDef, EvaluatedRow } from './types';
import { computeKpiMetric } from './views/DashboardView';
import {
  buildCustomViewSrcDoc,
  canCustomViewWrite,
  CUSTOM_VIEW_BRIDGE_VERSION,
  CUSTOM_VIEW_IFRAME_REFERRER,
  CUSTOM_VIEW_IFRAME_SANDBOX,
  CUSTOM_VIEW_STARTER_TEMPLATES,
  isValidBridgeRequest,
  repairSavedTemplateHtml,
  sanitizeCustomViewUpdatePatch,
  serializeBridgeRows,
  serializeBridgeSchema,
} from './views/custom-view-bridge';

const PROPS: ClientPropertyDef[] = [
  { id: 'p-title', name: 'Name', type: 'title', config: {}, isPrimary: true, isVisible: true },
  {
    id: 'p-status',
    name: 'Status',
    type: 'select',
    config: {
      options: [
        { id: 's1', name: 'Todo', color: 'gray' },
        { id: 's2', name: 'Done', color: 'green' },
      ],
    },
    isPrimary: false,
    isVisible: true,
  },
  { id: 'p-points', name: 'Points', type: 'number', config: {}, isPrimary: false, isVisible: true },
  { id: 'p-done', name: 'Done', type: 'checkbox', config: {}, isPrimary: false, isVisible: true },
  {
    id: 'p-formula',
    name: 'Double',
    type: 'formula',
    config: { expression: 'prop("Points") * 2' },
    isPrimary: false,
    isVisible: true,
  },
  { id: 'p-hidden', name: 'Secret', type: 'text', config: {}, isPrimary: false, isVisible: false },
];

const ROWS: EvaluatedRow[] = [
  {
    row: {
      id: 'r1',
      collectionId: 'col-1',
      title: 'Alpha',
      icon: null,
      cover: null,
      coverPosition: 50,
      contentSnippet: '',
      uniqueIdNumber: 1,
      properties: { 'p-status': 'Done', 'p-points': 10, 'p-done': true, 'p-hidden': 'classified' },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      createdBy: 'u1',
      updatedBy: 'u1',
    },
    computed: { 'p-formula': 20 },
  },
  {
    row: {
      id: 'r2',
      collectionId: 'col-1',
      title: 'Beta',
      icon: null,
      cover: null,
      coverPosition: 50,
      contentSnippet: '',
      uniqueIdNumber: 2,
      properties: { 'p-status': 'Todo', 'p-points': 30, 'p-done': false, 'p-hidden': 'secret' },
      createdAt: '2026-12-02T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
      createdBy: 'u1',
      updatedBy: 'u1',
    },
    computed: { 'p-formula': 60 },
  },
  {
    row: {
      id: 'r3',
      collectionId: 'col-1',
      title: 'Gamma',
      icon: null,
      cover: null,
      coverPosition: 50,
      contentSnippet: '',
      uniqueIdNumber: 3,
      properties: { 'p-status': 'Done', 'p-points': 50, 'p-done': true, 'p-hidden': 'hidden' },
      createdAt: '2026-12-03T00:00:00.000Z',
      updatedAt: '2026-12-03T00:00:00.000Z',
      createdBy: 'u1',
      updatedBy: 'u1',
    },
    computed: { 'p-formula': 100 },
  },
];

const COLLECTION: ClientCollection = {
  id: 'col-1',
  title: 'Sprint Board',
  description: '',
  icon: '',
  isInline: false,
  isLocked: false,
  uniqueIdPrefix: 'SPR',
  uniqueIdSeq: 3,
  defaultTemplateId: null,
  properties: PROPS,
  rows: ROWS.map((r) => r.row),
  views: [],
  templates: [],
  rowPropertyVisibility: {},
  linkedViews: {},
};

describe('P-M07-05 Dashboard KPI Engine & Custom View Sandboxed Bridge', () => {
  it('computes count, sum, avg, min, max, percent_checked and widget-level filter correctly', () => {
    expect(
      computeKpiMetric(ROWS, PROPS, {
        aggregation: 'count',
        property_id: null,
        filter: null,
        accent_color: 'blue',
        prefix: '',
        suffix: '',
      }).rawValue,
    ).toBe(3);

    expect(
      computeKpiMetric(ROWS, PROPS, {
        aggregation: 'sum',
        property_id: 'p-points',
        filter: null,
        accent_color: 'green',
        prefix: '$',
        suffix: '',
      }),
    ).toMatchObject({ rawValue: 90, formatted: '$90', matchingRowCount: 3 });

    expect(
      computeKpiMetric(ROWS, PROPS, {
        aggregation: 'avg',
        property_id: 'p-points',
        filter: null,
        accent_color: 'default',
        prefix: '',
        suffix: ' pts',
      }),
    ).toMatchObject({ rawValue: 30, formatted: '30 pts' });

    expect(
      computeKpiMetric(ROWS, PROPS, {
        aggregation: 'min',
        property_id: 'p-points',
        filter: null,
        accent_color: 'default',
        prefix: '',
        suffix: '',
      }).rawValue,
    ).toBe(10);

    expect(
      computeKpiMetric(ROWS, PROPS, {
        aggregation: 'max',
        property_id: 'p-points',
        filter: null,
        accent_color: 'default',
        prefix: '',
        suffix: '',
      }).rawValue,
    ).toBe(50);

    expect(
      computeKpiMetric(ROWS, PROPS, {
        aggregation: 'percent_checked',
        property_id: 'p-done',
        filter: null,
        accent_color: 'purple',
        prefix: '',
        suffix: '',
      }),
    ).toMatchObject({ rawValue: 66.7, formatted: '66.7%' });

    // Widget-level filter composes on top of dashboard rows
    const filteredSum = computeKpiMetric(ROWS, PROPS, {
      aggregation: 'sum',
      property_id: 'p-points',
      filter: { property_id: 'p-status', operator: 'equals', value: 'Done' },
      accent_color: 'green',
      prefix: '',
      suffix: '',
    });
    expect(filteredSum).toMatchObject({ rawValue: 60, matchingRowCount: 2 });
  });

  it('enforces strict iframe sandbox flags without allow-same-origin and injects versioned window.yesson bridge', () => {
    const tokens = CUSTOM_VIEW_IFRAME_SANDBOX.split(/\s+/);
    expect(tokens).toEqual(['allow-scripts', 'allow-forms', 'allow-popups']);
    expect(tokens).not.toContain('allow-same-origin');
    expect(tokens).not.toContain('allow-top-navigation');
    expect(tokens).not.toContain('allow-modals');
    expect(CUSTOM_VIEW_IFRAME_REFERRER).toBe('no-referrer');

    const srcDoc = buildCustomViewSrcDoc('<div id="custom-root">Hello</div>', 'chan-abc-123');
    expect(srcDoc).toContain('chan-abc-123');
    expect(srcDoc).toContain(CUSTOM_VIEW_BRIDGE_VERSION);
    expect(srcDoc).toContain("Object.defineProperty(window, 'yesson'");
    expect(srcDoc).toContain('<div id="custom-root">Hello</div>');

    // Includes all 3 named non-AI starter templates
    const labels = CUSTOM_VIEW_STARTER_TEMPLATES.map((t) => t.label);
    expect(labels).toEqual(
      expect.arrayContaining(['Status Matrix', 'Priority Scorecard', 'Compact Asset Grid']),
    );
  });

  it('enforces triple-gate ACL + allowWrites + DB lock on custom view writes and strips read-only/hidden fields', () => {
    expect(
      canCustomViewWrite({ allowWrites: false, permissionLevel: 'full_access', isLocked: false }),
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });

    expect(
      canCustomViewWrite({ allowWrites: true, permissionLevel: 'can_view', isLocked: false }),
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });

    expect(
      canCustomViewWrite({ allowWrites: true, permissionLevel: 'can_comment', isLocked: false }),
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });

    expect(
      canCustomViewWrite({
        allowWrites: true,
        permissionLevel: 'can_edit_content',
        isLocked: true,
      }),
    ).toMatchObject({ allowed: false, code: 'LOCKED' });

    expect(
      canCustomViewWrite({
        allowWrites: true,
        permissionLevel: 'can_edit_content',
        isLocked: false,
      }),
    ).toEqual({ allowed: true });

    // Sanitizer drops read-only formula fields and unknown keys
    const sanitized = sanitizeCustomViewUpdatePatch(
      {
        title: 'Renamed Row',
        'p-points': 99,
        'p-formula': 9999,
        __proto_hack__: 'nope',
      },
      PROPS,
    );
    expect(sanitized).toEqual({
      title: 'Renamed Row',
      properties: { 'p-points': 99 },
    });

    // Bridge serializer exposes ONLY visible properties (ACL-filtered) and includes evaluated formula values
    const visibleProps = PROPS.filter((p) => p.isVisible);
    const schema = serializeBridgeSchema(COLLECTION, visibleProps, {
      allowWrites: false,
      permissionLevel: 'can_view',
    });
    expect(schema.properties.map((p) => p.id)).not.toContain('p-hidden');
    expect(schema.canEdit).toBe(false);

    const serializedRows = serializeBridgeRows(ROWS, visibleProps);
    expect(serializedRows[0]?.properties['p-hidden']).toBeUndefined();
    expect(serializedRows[0]?.computed['p-formula']).toBe(20);

    // Channel validation rejects foreign channels
    expect(
      isValidBridgeRequest(
        {
          source: 'yesson-custom-view',
          version: CUSTOM_VIEW_BRIDGE_VERSION,
          channelId: 'chan-1',
          requestId: 'r-1',
          method: 'getRows',
        },
        'chan-1',
      ),
    ).toBe(true);
    expect(
      isValidBridgeRequest(
        {
          source: 'yesson-custom-view',
          version: CUSTOM_VIEW_BRIDGE_VERSION,
          channelId: 'chan-evil',
          requestId: 'r-1',
          method: 'getRows',
        },
        'chan-1',
      ),
    ).toBe(false);
  });

  it('repairs the option lookup in saved template copies and leaves custom code alone', () => {
    const savedMatrix = `<h1>Mine</h1><script>
  async function render(payload) {
    for (const row of rows) {
      const val = groupProp ? row.properties[groupProp.id] : null;
      const key = val ? String(val) : 'Uncategorized';
      if (!buckets.has(key)) buckets.set(key, []);
    }
  }
</script>`;
    const repaired = repairSavedTemplateHtml(savedMatrix);
    expect(repaired).toContain('<h1>Mine</h1>');
    expect(repaired).toContain('optionName(groupProp, row.properties[groupProp.id])');
    expect(repaired).not.toContain('String(val)');
    expect(repairSavedTemplateHtml(repaired)).toBe(repaired);

    const custom = '<script>async function render(payload) { draw(String(val)); }</script>';
    expect(repairSavedTemplateHtml(custom)).toBe(custom);
    for (const template of CUSTOM_VIEW_STARTER_TEMPLATES) {
      expect(repairSavedTemplateHtml(template.html)).toBe(template.html);
    }
  });
});
