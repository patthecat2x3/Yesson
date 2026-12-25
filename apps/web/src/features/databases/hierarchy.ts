import type { SubItemsConfig } from '@yesson/contracts';
import type { JSONContent } from '@yesson/editor';
import type { ClientPropertyDef, EvaluatedRow } from './types';

export interface FlattenedHierarchyRow {
  evalRow: EvaluatedRow;
  depth: number;
  hasChildren: boolean;
  childCount: number;
  isExpanded: boolean;
  parentRowId: string | null;
}

/**
 * Builds a cycle-safe flattened hierarchy of rows for Table, List, and Timeline views
 * when Sub-Items are enabled on a collection.
 */
export function buildSubItemTree(
  rows: readonly EvaluatedRow[],
  subItemsConfig: SubItemsConfig | null | undefined,
  expandedIds: ReadonlySet<string>,
): FlattenedHierarchyRow[] {
  if (!subItemsConfig?.enabled) {
    return rows.map((evalRow) => ({
      evalRow,
      depth: 0,
      hasChildren: false,
      childCount: 0,
      isExpanded: false,
      parentRowId: null,
    }));
  }

  const parentPropId = subItemsConfig.parent_property_id;
  const subItemPropId = subItemsConfig.sub_item_property_id;
  const rowById = new Map<string, EvaluatedRow>(rows.map((r) => [r.row.id, r]));

  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();

  const addEdge = (parentId: string, childId: string) => {
    if (parentId === childId) return;
    if (!rowById.has(parentId) || !rowById.has(childId)) return;
    if (!parentOf.has(childId)) {
      parentOf.set(childId, parentId);
    }
    const list = childrenOf.get(parentId) ?? [];
    if (!list.includes(childId)) {
      list.push(childId);
      childrenOf.set(parentId, list);
    }
  };

  for (const er of rows) {
    const rawParent = er.row.properties[parentPropId];
    if (Array.isArray(rawParent) && typeof rawParent[0] === 'string') {
      addEdge(rawParent[0], er.row.id);
    }
    const rawChildren = er.row.properties[subItemPropId];
    if (Array.isArray(rawChildren)) {
      for (const cid of rawChildren) {
        if (typeof cid === 'string') {
          addEdge(er.row.id, cid);
        }
      }
    }
  }

  const roots = rows.filter((er) => !parentOf.has(er.row.id));
  const result: FlattenedHierarchyRow[] = [];
  const accounted = new Set<string>();

  const markDescendantsAccounted = (rowId: string, seen: Set<string>) => {
    for (const cid of childrenOf.get(rowId) ?? []) {
      if (seen.has(cid)) continue;
      seen.add(cid);
      accounted.add(cid);
      markDescendantsAccounted(cid, seen);
    }
  };

  const visit = (
    rowId: string,
    depth: number,
    parentRowId: string | null,
    ancestors: Set<string>,
  ) => {
    if (ancestors.has(rowId) || accounted.has(rowId)) return;
    const er = rowById.get(rowId);
    if (!er) return;

    accounted.add(rowId);
    const childIds = (childrenOf.get(rowId) ?? []).filter(
      (cid) => !ancestors.has(cid) && cid !== rowId,
    );
    const hasChildren = childIds.length > 0;
    const isExpanded = expandedIds.has(rowId);

    result.push({
      evalRow: er,
      depth,
      hasChildren,
      childCount: childIds.length,
      isExpanded,
      parentRowId,
    });

    if (hasChildren) {
      if (isExpanded) {
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(rowId);
        for (const cid of childIds) {
          visit(cid, depth + 1, rowId, nextAncestors);
        }
      } else {
        markDescendantsAccounted(rowId, new Set([rowId]));
      }
    }
  };

  for (const root of roots) {
    visit(root.row.id, 0, null, new Set());
  }

  // Include any remaining cyclic nodes as roots so no cyclic row is ever lost
  for (const er of rows) {
    if (!accounted.has(er.row.id)) {
      visit(er.row.id, 0, null, new Set());
    }
  }

  return result;
}

/**
 * Stamps `@Today` and `@Now` dynamic mentions in template titles, properties, and body blocks.
 */
export function stampClientDynamicMentions(params: {
  title: string;
  properties: Record<string, unknown>;
  bodyBlocks: readonly JSONContent[];
  propertyDefs: readonly ClientPropertyDef[];
  now?: Date;
  timezone?: string;
}): {
  title: string;
  properties: Record<string, unknown>;
  bodyBlocks: JSONContent[];
} {
  const now = params.now ?? new Date();
  const tz = params.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const formatParts = (d: Date) => {
    try {
      const f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      const m = new Map(f.formatToParts(d).map((p) => [p.type, p.value]));
      const h = m.get('hour') === '24' ? '00' : (m.get('hour') ?? '00');
      return {
        today: `${m.get('year')}-${m.get('month')}-${m.get('day')}`,
        nowStr: `${m.get('year')}-${m.get('month')}-${m.get('day')} ${h}:${m.get('minute')}`,
      };
    } catch {
      const iso = d.toISOString();
      return { today: iso.slice(0, 10), nowStr: `${iso.slice(0, 10)} ${iso.slice(11, 16)}` };
    }
  };

  const { today, nowStr } = formatParts(now);
  const stampText = (s: string) => s.replace(/@Today\b/gi, today).replace(/@Now\b/gi, nowStr);

  const typeById = new Map(params.propertyDefs.map((p) => [p.id, p.type]));
  const nextProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params.properties)) {
    const pType = typeById.get(k);
    if (pType === 'date') {
      if (typeof v === 'string' && /^@Today$/i.test(v.trim())) {
        nextProps[k] = { start: today, end: null, timezone: tz };
        continue;
      }
      if (typeof v === 'string' && /^@Now$/i.test(v.trim())) {
        nextProps[k] = { start: now.toISOString(), end: null, timezone: tz };
        continue;
      }
      if (v && typeof v === 'object' && 'start' in v) {
        const obj = { ...(v as Record<string, unknown>) };
        if (typeof obj['start'] === 'string') {
          if (/^@Today$/i.test(obj['start'].trim())) obj['start'] = today;
          else if (/^@Now$/i.test(obj['start'].trim())) obj['start'] = now.toISOString();
        }
        nextProps[k] = obj;
        continue;
      }
    }
    nextProps[k] = typeof v === 'string' ? stampText(v) : v;
  }

  const stampNode = (node: JSONContent): JSONContent => {
    const next: JSONContent = { ...node };
    if (typeof next.text === 'string') {
      next.text = stampText(next.text);
    }
    if (Array.isArray(next.content)) {
      next.content = next.content.map(stampNode);
    }
    return next;
  };

  return {
    title: stampText(params.title),
    properties: nextProps,
    bodyBlocks: params.bodyBlocks.map(stampNode),
  };
}
