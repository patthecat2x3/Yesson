/**
 * Zero-dependency YAML frontmatter serializer and parser shared by the
 * Obsidian/Markdown vault importer and the Obsidian-compatible export mirror.
 */

export type FrontmatterValue =
  string | number | boolean | null | FrontmatterValue[] | { [key: string]: FrontmatterValue };

export type FrontmatterRecord = Record<string, FrontmatterValue>;

const FORBIDDEN_YAML_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeParsedJsonValue(raw: unknown): FrontmatterValue {
  if (
    raw === null ||
    typeof raw === 'string' ||
    typeof raw === 'number' ||
    typeof raw === 'boolean'
  ) {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw.map((item) => sanitizeParsedJsonValue(item));
  }
  if (typeof raw === 'object') {
    const clean: { [key: string]: FrontmatterValue } = Object.create(null) as {
      [key: string]: FrontmatterValue;
    };
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (FORBIDDEN_YAML_KEYS.has(k)) continue;
      clean[k] = sanitizeParsedJsonValue(v);
    }
    return clean;
  }
  return null;
}

function parseYamlScalar(raw: string): FrontmatterValue {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return sanitizeParsedJsonValue(JSON.parse(trimmed));
    } catch {
      if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1);
      }
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function serializeYamlScalar(value: FrontmatterValue): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  const str = String(value);
  const needsQuotes =
    str === '' ||
    str === 'true' ||
    str === 'false' ||
    str === 'null' ||
    str === '~' ||
    /^-?\d+(?:\.\d+)?$/.test(str) ||
    /[:#[\]{}&*!|>'"%@`\n\r]/.test(str) ||
    str.trim() !== str;
  return needsQuotes ? JSON.stringify(str) : str;
}

export function serializeYamlFrontmatter(fm: Record<string, unknown>): string {
  const lines: string[] = ['---'];
  for (const [key, rawValue] of Object.entries(fm)) {
    if (rawValue === undefined) continue;
    const value = rawValue as FrontmatterValue;
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const item of value) {
          lines.push(`  - ${serializeYamlScalar(item)}`);
        }
      }
    } else if (value !== null && typeof value === 'object') {
      lines.push(`${key}: ${JSON.stringify(value)}`);
    } else {
      lines.push(`${key}: ${serializeYamlScalar(value)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export function parseYamlFrontmatter(markdown: string): {
  frontmatter: FrontmatterRecord;
  body: string;
} {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: {}, body: normalized };
  }

  const endIdx = normalized.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { frontmatter: {}, body: normalized };
  }

  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose.length > 0 && !afterClose.startsWith('\n')) {
    return { frontmatter: {}, body: normalized };
  }

  const rawYaml = normalized.slice(4, endIdx);
  const fm: FrontmatterRecord = Object.create(null) as FrontmatterRecord;
  const yamlLines = rawYaml.split('\n');
  let currentListKey: string | null = null;

  for (const line of yamlLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (currentListKey && /^\s+-\s+(.*)$/.test(line)) {
      const itemMatch = /^\s+-\s+(.*)$/.exec(line);
      const rawItem = (itemMatch?.[1] ?? '').trim();
      const arr = (fm[currentListKey] as FrontmatterValue[] | undefined) ?? [];
      arr.push(parseYamlScalar(rawItem));
      fm[currentListKey] = arr;
      continue;
    }

    currentListKey = null;
    const kvMatch = /^([^:\n]+?):\s*(.*)$/.exec(line);
    if (!kvMatch) continue;
    const key = kvMatch[1]!.trim();
    const rawVal = (kvMatch[2] ?? '').trim();
    if (!key || FORBIDDEN_YAML_KEYS.has(key)) continue;

    if (rawVal === '') {
      fm[key] = [];
      currentListKey = key;
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      try {
        const parsed = sanitizeParsedJsonValue(JSON.parse(rawVal));
        fm[key] = parsed;
      } catch {
        const inner = rawVal.slice(1, -1).trim();
        fm[key] = inner ? inner.split(',').map((s) => parseYamlScalar(s.trim())) : [];
      }
    } else {
      fm[key] = parseYamlScalar(rawVal);
    }
  }

  // Convert null-prototype map to a clean plain object (zero prototype pollution)
  const safeFrontmatter: FrontmatterRecord = {};
  for (const key of Object.keys(fm)) {
    if (!FORBIDDEN_YAML_KEYS.has(key)) {
      safeFrontmatter[key] = fm[key]!;
    }
  }

  const body = afterClose.startsWith('\n') ? afterClose.slice(1) : afterClose;
  return { frontmatter: safeFrontmatter, body: body.replace(/^\n+/, '') };
}
