import {
  type CustomViewTemplateId,
  READ_ONLY_PROPERTY_TYPES,
  type PropertyType,
} from '@yesson/contracts';
import { canEditWithLevel, type ClientPermissionLevel } from '../../../types/collaboration';
import {
  type ClientCollection,
  type ClientPropertyDef,
  type EvaluatedRow,
  getSelectOptions,
} from '../types';

/**
 * Strict iframe sandbox attributes for Custom View (P-M07-05, R1/Security).
 * NEVER include `allow-same-origin`, `allow-top-navigation`, or `allow-modals`.
 */
export const CUSTOM_VIEW_IFRAME_SANDBOX = 'allow-scripts allow-forms allow-popups';
export const CUSTOM_VIEW_IFRAME_REFERRER = 'no-referrer' as const;
export const CUSTOM_VIEW_BRIDGE_VERSION = '1.0' as const;

export type BridgeMethod = 'getSchema' | 'getRows' | 'openRow' | 'updateRow';
export type BridgeErrorCode =
  'FORBIDDEN' | 'LOCKED' | 'NOT_FOUND' | 'INVALID_PARAMS' | 'UNKNOWN_METHOD';

export interface BridgePropertySchema {
  id: string;
  name: string;
  type: PropertyType;
  isPrimary: boolean;
  options?: Array<{ id: string; name: string; color: string }>;
}

export interface BridgeSchemaPayload {
  collectionId: string;
  title: string;
  isLocked: boolean;
  allowWrites: boolean;
  canEdit: boolean;
  properties: BridgePropertySchema[];
}

export interface BridgeRowPayload {
  id: string;
  title: string;
  properties: Record<string, unknown>;
  computed: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface BridgeRequestMessage {
  source: 'yesson-custom-view';
  version: typeof CUSTOM_VIEW_BRIDGE_VERSION;
  channelId: string;
  requestId: string;
  method: BridgeMethod;
  params?: Record<string, unknown>;
}

export interface BridgeResponseMessage {
  source: 'yesson-host';
  version: typeof CUSTOM_VIEW_BRIDGE_VERSION;
  channelId: string;
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: { code: BridgeErrorCode; message: string };
}

export interface BridgeDataChangeMessage {
  source: 'yesson-host';
  version: typeof CUSTOM_VIEW_BRIDGE_VERSION;
  channelId: string;
  event: 'dataChange';
  payload: {
    schema: BridgeSchemaPayload;
    rows: BridgeRowPayload[];
  };
}

export interface CustomViewStarterTemplate {
  id: CustomViewTemplateId;
  label: string;
  description: string;
  html: string;
}

export function canCustomViewWrite(args: {
  allowWrites: boolean;
  permissionLevel: ClientPermissionLevel;
  isLocked: boolean;
}): { allowed: true } | { allowed: false; code: 'FORBIDDEN' | 'LOCKED'; message: string } {
  if (!args.allowWrites) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Writes are disabled for this custom view (allowWrites is false).',
    };
  }
  if (!canEditWithLevel(args.permissionLevel)) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: `Insufficient permission (${args.permissionLevel}) to update rows.`,
    };
  }
  if (args.isLocked) {
    return {
      allowed: false,
      code: 'LOCKED',
      message: 'Database is locked; row writes via custom view are blocked.',
    };
  }
  return { allowed: true };
}

export function sanitizeCustomViewUpdatePatch(
  rawPatch: Record<string, unknown>,
  collectionProperties: readonly ClientPropertyDef[],
): { title?: string; properties: Record<string, unknown> } {
  const propById = new Map<string, ClientPropertyDef>();
  const propByName = new Map<string, ClientPropertyDef>();
  for (const p of collectionProperties) {
    propById.set(p.id, p);
    propByName.set(p.name.toLowerCase(), p);
  }

  let nextTitle: string | undefined;
  const sanitizedProps: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(rawPatch)) {
    if (key === 'title' && typeof value === 'string') {
      nextTitle = value;
      continue;
    }
    const prop = propById.get(key) ?? propByName.get(key.toLowerCase());
    if (!prop) continue;
    if (READ_ONLY_PROPERTY_TYPES.has(prop.type)) continue;
    if (prop.isPrimary || prop.type === 'title') {
      if (typeof value === 'string') {
        nextTitle = value;
      }
      continue;
    }
    sanitizedProps[prop.id] = value;
  }

  return nextTitle !== undefined
    ? { title: nextTitle, properties: sanitizedProps }
    : { properties: sanitizedProps };
}

export function serializeBridgeSchema(
  collection: ClientCollection,
  visibleProperties: readonly ClientPropertyDef[],
  opts: { allowWrites: boolean; permissionLevel: ClientPermissionLevel },
): BridgeSchemaPayload {
  return {
    collectionId: collection.id,
    title: collection.title,
    isLocked: collection.isLocked,
    allowWrites: opts.allowWrites,
    canEdit: canEditWithLevel(opts.permissionLevel),
    properties: visibleProperties.map((p) => {
      const base: BridgePropertySchema = {
        id: p.id,
        name: p.name,
        type: p.type,
        isPrimary: p.isPrimary,
      };
      if (p.type === 'select' || p.type === 'multi_select' || p.type === 'status') {
        base.options = getSelectOptions(p).map((opt) => ({
          id: opt.id,
          name: opt.name,
          color: opt.color,
        }));
      }
      return base;
    }),
  };
}

export function serializeBridgeRows(
  rows: readonly EvaluatedRow[],
  visibleProperties: readonly ClientPropertyDef[],
): BridgeRowPayload[] {
  const visibleIds = new Set(visibleProperties.map((p) => p.id));
  const computedPropIds = new Set(
    visibleProperties.filter((p) => p.type === 'formula' || p.type === 'rollup').map((p) => p.id),
  );

  return rows.map((er) => {
    const props: Record<string, unknown> = {};
    const computed: Record<string, unknown> = {};

    for (const p of visibleProperties) {
      if (!visibleIds.has(p.id)) continue;
      if (p.isPrimary || p.type === 'title') {
        props[p.id] = er.row.title;
        continue;
      }
      if (computedPropIds.has(p.id)) {
        const val = er.computed[p.id] ?? null;
        props[p.id] = val;
        computed[p.id] = val;
        continue;
      }
      props[p.id] = er.row.properties[p.id] ?? null;
    }

    return {
      id: er.row.id,
      title: er.row.title,
      properties: props,
      computed,
      createdAt: er.row.createdAt,
      updatedAt: er.row.updatedAt,
    };
  });
}

export function isValidBridgeRequest(
  data: unknown,
  expectedChannelId: string,
): data is BridgeRequestMessage {
  if (!data || typeof data !== 'object') return false;
  const rec = data as Record<string, unknown>;
  return (
    rec['source'] === 'yesson-custom-view' &&
    rec['version'] === CUSTOM_VIEW_BRIDGE_VERSION &&
    rec['channelId'] === expectedChannelId &&
    typeof rec['requestId'] === 'string' &&
    rec['requestId'].length > 0 &&
    typeof rec['method'] === 'string'
  );
}

/**
 * Generates the versioned `window.yesson` postMessage bridge bootstrap script
 * and injects it ahead of the user's HTML/CSS/JS inside a sandboxed `srcdoc`.
 */
export function buildCustomViewSrcDoc(userHtml: string, channelId: string): string {
  const safeChannelJson = JSON.stringify(channelId).replace(/<\//g, '<\\/');
  const safeVersionJson = JSON.stringify(CUSTOM_VIEW_BRIDGE_VERSION);

  const bridgeBootstrap = `<script>
(function () {
  var CHANNEL_ID = ${safeChannelJson};
  var VERSION = ${safeVersionJson};
  var pending = Object.create(null);
  var listeners = [];
  var seq = 0;

  function sendRequest(method, params) {
    return new Promise(function (resolve, reject) {
      var requestId = 'req_' + (++seq) + '_' + Date.now();
      pending[requestId] = { resolve: resolve, reject: reject };
      window.parent.postMessage({
        source: 'yesson-custom-view',
        version: VERSION,
        channelId: CHANNEL_ID,
        requestId: requestId,
        method: method,
        params: params || {}
      }, '*');
    });
  }

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.source !== 'yesson-host' || msg.version !== VERSION || msg.channelId !== CHANNEL_ID) return;

    if (msg.event === 'dataChange') {
      for (var i = 0; i < listeners.length; i++) {
        try { listeners[i](msg.payload); } catch (_err) {}
      }
      return;
    }

    if (msg.requestId && pending[msg.requestId]) {
      var entry = pending[msg.requestId];
      delete pending[msg.requestId];
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        var errObj = new Error((msg.error && msg.error.message) || 'Yesson bridge error');
        errObj.code = (msg.error && msg.error.code) || 'FORBIDDEN';
        entry.reject(errObj);
      }
    }
  });

  Object.defineProperty(window, 'yesson', {
    configurable: false,
    writable: false,
    value: Object.freeze({
      version: VERSION,
      getSchema: function () { return sendRequest('getSchema'); },
      getRows: function () { return sendRequest('getRows'); },
      openRow: function (rowId) { return sendRequest('openRow', { rowId: rowId }); },
      updateRow: function (rowId, properties) {
        return sendRequest('updateRow', { rowId: rowId, properties: properties || {} });
      },
      onDataChange: function (callback) {
        if (typeof callback !== 'function') return function () {};
        listeners.push(callback);
        return function () {
          var idx = listeners.indexOf(callback);
          if (idx >= 0) listeners.splice(idx, 1);
        };
      }
    })
  });
})();
</script>`;

  const baseStyles = `<style>
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  color: #37352f;
  background: transparent;
  font-size: 13px;
  line-height: 1.45;
}
</style>`;

  const trimmed = userHtml.trim();
  if (/<head[^>]*>/i.test(trimmed)) {
    return trimmed.replace(/<head([^>]*)>/i, `<head$1>${baseStyles}${bridgeBootstrap}`);
  }
  if (/<html[^>]*>/i.test(trimmed)) {
    return trimmed.replace(
      /<html([^>]*)>/i,
      `<html$1><head>${baseStyles}${bridgeBootstrap}</head>`,
    );
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${baseStyles}
${bridgeBootstrap}
</head>
<body>
${trimmed}
</body>
</html>`;
}

export const CUSTOM_VIEW_STARTER_TEMPLATES: readonly CustomViewStarterTemplate[] = [
  {
    id: 'status_matrix',
    label: 'Status Matrix',
    description: 'Groups rows by Status or Select into interactive columns with Side Peek links.',
    html: `<style>
  .wrap { padding: 14px; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .title { font-size: 14px; font-weight: 600; }
  .badge { font-size: 11px; color: #787774; background: #f1f1ef; padding: 2px 8px; border-radius: 999px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
  .col { background: #f7f7f5; border: 1px solid #e9e9e7; border-radius: 8px; padding: 10px; }
  .col-head { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; margin-bottom: 8px; }
  .card { width: 100%; text-align: left; background: #ffffff; border: 1px solid #e9e9e7; border-radius: 6px; padding: 8px 10px; margin-bottom: 6px; cursor: pointer; font: inherit; color: inherit; transition: border-color .12s; }
  .card:hover { border-color: #2383e2; }
  .empty { color: #9b9a97; font-size: 12px; padding: 8px 0; }
</style>
<div class="wrap" id="app">Loading status matrix...</div>
<script>
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function optionName(prop, value) {
    const option = (prop.options || []).find(o => o.id === value || o.name === value);
    return option ? option.name : '';
  }
  async function render(payload) {
    const schema = payload ? payload.schema : await window.yesson.getSchema();
    const rows = payload ? payload.rows : await window.yesson.getRows();
    const groupProp = schema.properties.find(p => p.type === 'status') || schema.properties.find(p => p.type === 'select');
    const buckets = new Map();
    if (groupProp && groupProp.options) {
      for (const opt of groupProp.options) buckets.set(opt.name, []);
    }
    for (const row of rows) {
      const key = (groupProp && optionName(groupProp, row.properties[groupProp.id])) || 'Uncategorized';
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(row);
    }
    const colsHtml = Array.from(buckets.entries()).map(([label, items]) => {
      const cards = items.length === 0
        ? '<div class="empty">No items</div>'
        : items.map(r => '<button class="card" data-row-id="' + escapeHtml(r.id) + '">' + escapeHtml(r.title || 'Untitled') + '</button>').join('');
      return '<div class="col"><div class="col-head"><span>' + escapeHtml(label) + '</span><span class="badge">' + items.length + '</span></div>' + cards + '</div>';
    }).join('');
    document.getElementById('app').innerHTML =
      '<div class="header"><div class="title">' + escapeHtml(schema.title) + ' — Status Matrix</div><span class="badge">' + rows.length + ' rows</span></div>' +
      '<div class="grid">' + colsHtml + '</div>';
    document.querySelectorAll('[data-row-id]').forEach(btn => {
      btn.addEventListener('click', () => window.yesson.openRow(btn.getAttribute('data-row-id')));
    });
  }
  window.yesson.onDataChange(render);
  render();
</script>`,
  },
  {
    id: 'priority_scorecard',
    label: 'Priority Scorecard',
    description: 'Executive scorecard summarizing totals and ranked items with click-to-open.',
    html: `<style>
  .wrap { padding: 14px; }
  .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
  .kpi { border: 1px solid #e9e9e7; border-radius: 8px; padding: 10px 12px; background: #ffffff; }
  .kpi-label { font-size: 11px; color: #787774; text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-val { font-size: 22px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; background: #ffffff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: hidden; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #f1f1ef; font-size: 12px; }
  th { background: #f7f7f5; font-weight: 600; color: #787774; }
  tr.row-item { cursor: pointer; }
  tr.row-item:hover { background: #f7f7f5; }
</style>
<div class="wrap" id="app">Loading scorecard...</div>
<script>
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function optionName(prop, value) {
    const option = (prop.options || []).find(o => o.id === value || o.name === value);
    return option ? option.name : '';
  }
  async function render(payload) {
    const schema = payload ? payload.schema : await window.yesson.getSchema();
    const rows = payload ? payload.rows : await window.yesson.getRows();
    const numProp = schema.properties.find(p => p.type === 'number');
    const statusProp = schema.properties.find(p => p.type === 'status' || p.type === 'select');
    const sum = numProp ? rows.reduce((acc, r) => acc + (Number(r.properties[numProp.id]) || 0), 0) : rows.length;
    const doneCount = statusProp ? rows.filter(r => /done|complete/i.test(optionName(statusProp, r.properties[statusProp.id]))).length : 0;
    const rowsHtml = rows.map(r => {
      const statusVal = (statusProp && optionName(statusProp, r.properties[statusProp.id])) || '—';
      const numVal = numProp ? (r.properties[numProp.id] ?? '—') : '—';
      return '<tr class="row-item" data-row-id="' + esc(r.id) + '"><td><strong>' + esc(r.title || 'Untitled') + '</strong></td><td>' + esc(statusVal) + '</td><td>' + esc(numVal) + '</td></tr>';
    }).join('');
    document.getElementById('app').innerHTML =
      '<div class="kpis">' +
        '<div class="kpi"><div class="kpi-label">Total Rows</div><div class="kpi-val">' + rows.length + '</div></div>' +
        '<div class="kpi"><div class="kpi-label">Completed</div><div class="kpi-val">' + doneCount + '</div></div>' +
        '<div class="kpi"><div class="kpi-label">' + esc(numProp ? 'Total ' + numProp.name : 'Active') + '</div><div class="kpi-val">' + sum + '</div></div>' +
      '</div>' +
      '<table><thead><tr><th>Title</th><th>' + esc(statusProp ? statusProp.name : 'Status') + '</th><th>' + esc(numProp ? numProp.name : 'Score') + '</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
    document.querySelectorAll('[data-row-id]').forEach(tr => {
      tr.addEventListener('click', () => window.yesson.openRow(tr.getAttribute('data-row-id')));
    });
  }
  window.yesson.onDataChange(render);
  render();
</script>`,
  },
  {
    id: 'compact_asset_grid',
    label: 'Compact Asset Grid',
    description: 'Dense responsive card directory displaying live row metadata.',
    html: `<style>
  .wrap { padding: 14px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
  .asset { text-align: left; border: 1px solid #e9e9e7; border-radius: 8px; padding: 10px; background: #ffffff; cursor: pointer; font: inherit; color: inherit; }
  .asset:hover { border-color: #2383e2; }
  .asset-title { font-weight: 600; font-size: 13px; margin-bottom: 6px; }
  .tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .tag { font-size: 11px; padding: 1px 6px; border-radius: 4px; background: #f1f1ef; color: #55534e; }
</style>
<div class="wrap" id="app">Loading asset grid...</div>
<script>
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function optionName(prop, value) {
    const option = (prop.options || []).find(o => o.id === value || o.name === value);
    return option ? option.name : '';
  }
  async function render(payload) {
    const schema = payload ? payload.schema : await window.yesson.getSchema();
    const rows = payload ? payload.rows : await window.yesson.getRows();
    const metaProps = schema.properties.filter(p => !p.isPrimary).slice(0, 3);
    const cards = rows.map(r => {
      const tags = metaProps.map(p => {
        const v = r.properties[p.id];
        const text = p.options
          ? [].concat(v).map(item => optionName(p, item)).filter(Boolean).join(', ')
          : Array.isArray(v) ? v.join(', ') : v;
        if (text == null || text === '') return '';
        return '<span class="tag">' + esc(p.name) + ': ' + esc(text) + '</span>';
      }).filter(Boolean).join('');
      return '<button class="asset" data-row-id="' + esc(r.id) + '"><div class="asset-title">' + esc(r.title || 'Untitled') + '</div><div class="tags">' + tags + '</div></button>';
    }).join('');
    document.getElementById('app').innerHTML = '<div class="grid">' + (cards || '<div>No rows available.</div>') + '</div>';
    document.querySelectorAll('[data-row-id]').forEach(el => {
      el.addEventListener('click', () => window.yesson.openRow(el.getAttribute('data-row-id')));
    });
  }
  window.yesson.onDataChange(render);
  render();
</script>`,
  },
  {
    id: 'blank',
    label: 'Blank Canvas',
    description: 'Minimal starter wired to window.yesson.getRows() and onDataChange().',
    html: `<div style="padding:14px" id="root">Loading...</div>
<script>
  async function draw(payload) {
    const rows = payload ? payload.rows : await window.yesson.getRows();
    document.getElementById('root').textContent = 'Loaded ' + rows.length + ' rows via window.yesson v' + window.yesson.version;
  }
  window.yesson.onDataChange(draw);
  draw();
</script>`,
  },
];

const OPTION_NAME_HELPER = `  function optionName(prop, value) {
    const option = (prop.options || []).find(o => o.id === value || o.name === value);
    return option ? option.name : '';
  }
`;

/**
 * Every view stores its own copy of its template. Copies saved before templates resolved option IDs
 * to names carry these lines; each set is `[saved line, current line]` for one template.
 */
const SAVED_TEMPLATE_REPAIRS: ReadonlyArray<ReadonlyArray<readonly [string, string]>> = [
  [
    [
      `  async function render(payload) {
`,
      `${OPTION_NAME_HELPER}  async function render(payload) {
`,
    ],
    [
      `      const val = groupProp ? row.properties[groupProp.id] : null;
      const key = val ? String(val) : 'Uncategorized';
`,
      `      const key = (groupProp && optionName(groupProp, row.properties[groupProp.id])) || 'Uncategorized';
`,
    ],
  ],
  [
    [
      `  async function render(payload) {
`,
      `${OPTION_NAME_HELPER}  async function render(payload) {
`,
    ],
    [
      `String(r.properties[statusProp.id] || '')`,
      `optionName(statusProp, r.properties[statusProp.id])`,
    ],
    [
      `statusProp ? (r.properties[statusProp.id] ?? '—') : '—'`,
      `(statusProp && optionName(statusProp, r.properties[statusProp.id])) || '—'`,
    ],
  ],
  [
    [
      `  async function render(payload) {
`,
      `${OPTION_NAME_HELPER}  async function render(payload) {
`,
    ],
    [
      `        if (v == null || v === '') return '';
        return '<span class="tag">' + esc(p.name) + ': ' + esc(Array.isArray(v) ? v.join(', ') : v) + '</span>';
`,
      `        const text = p.options
          ? [].concat(v).map(item => optionName(p, item)).filter(Boolean).join(', ')
          : Array.isArray(v) ? v.join(', ') : v;
        if (text == null || text === '') return '';
        return '<span class="tag">' + esc(p.name) + ': ' + esc(text) + '</span>';
`,
    ],
  ],
];

/**
 * Repairs the option lookup in a saved template copy. A copy is changed only when it still has every
 * original line of one template, so custom code is left as written.
 */
export function repairSavedTemplateHtml(html: string): string {
  if (html.includes(OPTION_NAME_HELPER)) return html;
  for (const repairs of SAVED_TEMPLATE_REPAIRS) {
    if (repairs.every(([saved]) => html.includes(saved))) {
      return repairs.reduce((next, [saved, current]) => next.replace(saved, () => current), html);
    }
  }
  return html;
}

export function getCustomViewTemplate(id: CustomViewTemplateId): CustomViewStarterTemplate {
  return (
    CUSTOM_VIEW_STARTER_TEMPLATES.find((t) => t.id === id) ?? CUSTOM_VIEW_STARTER_TEMPLATES[0]!
  );
}
