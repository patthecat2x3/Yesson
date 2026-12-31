import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type ExportMirrorResult,
  type PropertyType,
  isUuidV7,
  serializeCsv,
} from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type {
  BlobAssetRow,
  BlockRow,
  CollectionRow,
  CollectionViewRow,
  Database,
  PropertyDefRow,
} from '../../db/types.js';
import { sanitizeFilename } from '../media/blobs.js';
import type { MirrorDatabaseSchemaFile } from './markdown-vault-importer.js';
import { serializeYamlFrontmatter } from './yaml-frontmatter.js';

export interface ExportMirrorOptions {
  workspaceId: string;
  outDir: string;
  actorId?: string | null;
  /** Optional test hook invoked after staging writes complete and right before atomic swap */
  onBeforeAtomicSwap?: (stagingDir: string) => Promise<void> | void;
}

interface ExportContext {
  currentDirPosix: string;
  targetPathByBlockId: Map<string, { relPathNoExt: string; title: string }>;
  assetFilenameByBlobId: Map<string, string>;
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function sanitizePathSegment(raw: string, fallback = 'Untitled'): string {
  const withoutControls = Array.from(raw, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('');
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  const base = cleaned.slice(0, 120) || fallback;
  return WINDOWS_RESERVED_NAMES.test(base) ? `${base}_` : base;
}

function relativePosixPath(fromDir: string, toFile: string): string {
  const rel = path.posix.relative(fromDir === '.' ? '' : fromDir, toFile);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

async function readWebStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function serializeXmlText(xmlText: Y.XmlText, ctx: ExportContext): string {
  const delta = xmlText.toDelta() as Array<{
    insert?: unknown;
    attributes?: Record<string, unknown>;
  }>;
  let out = '';
  for (const op of delta) {
    if (typeof op.insert !== 'string') continue;
    let seg = op.insert;
    const attrs = op.attributes ?? {};

    const linkAttr = attrs['link'];
    if (linkAttr && typeof linkAttr === 'object') {
      const href = String((linkAttr as Record<string, unknown>)['href'] ?? '');
      const pageMatch = /^\/pages\/([0-9a-f-]{36})$/i.exec(href);
      if (pageMatch && pageMatch[1]) {
        const target = ctx.targetPathByBlockId.get(pageMatch[1].toLowerCase());
        if (target) {
          seg =
            seg === target.title
              ? `[[${target.relPathNoExt}]]`
              : `[[${target.relPathNoExt}|${seg}]]`;
        } else {
          seg = `[${seg}](${href})`;
        }
      } else if (href) {
        seg = `[${seg}](${href})`;
      }
    }

    if (attrs['code']) seg = `\`${seg}\``;
    if (attrs['bold']) seg = `**${seg}**`;
    if (attrs['italic']) seg = `*${seg}*`;
    if (attrs['strike']) seg = `~~${seg}~~`;
    if (attrs['highlight']) seg = `==${seg}==`;

    out += seg;
  }
  return out;
}

function serializeInlineChildren(el: Y.XmlElement, ctx: ExportContext): string {
  let out = '';
  for (let i = 0; i < el.length; i += 1) {
    const child = el.get(i);
    if (child instanceof Y.XmlText) {
      out += serializeXmlText(child, ctx);
    } else if (child instanceof Y.XmlElement) {
      const attrs = child.getAttributes() as Record<string, unknown>;
      if (child.nodeName === 'mention') {
        const kind = String(attrs['kind'] ?? 'page');
        const targetId = String(attrs['targetId'] ?? '');
        const label = String(attrs['label'] ?? '');
        if (kind === 'page' && targetId) {
          const target = ctx.targetPathByBlockId.get(targetId.toLowerCase());
          if (target) {
            out +=
              !label || label === target.title
                ? `[[${target.relPathNoExt}]]`
                : `[[${target.relPathNoExt}|${label}]]`;
          } else {
            out += `[[${targetId}|${label || 'Untitled'}]]`;
          }
        } else {
          out += `@${label || targetId}`;
        }
      } else if (child.nodeName === 'inlineEquation') {
        out += `$${String(attrs['expression'] ?? attrs['latex'] ?? '')}$`;
      } else {
        out += serializeInlineChildren(child, ctx);
      }
    }
  }
  return out;
}

function withBlockIdAnchor(line: string, attrs: Record<string, unknown>): string {
  const blockId = typeof attrs['blockId'] === 'string' ? attrs['blockId'] : null;
  if (!blockId || !isUuidV7(blockId)) return line;
  return line ? `${line} ^${blockId}` : `^${blockId}`;
}

function serializeCustomBlockJson(el: Y.XmlElement, ctx: ExportContext): string {
  const rawAttrs = { ...(el.getAttributes() as Record<string, unknown>) };
  // Rewrite local blob URLs inside custom media blocks to relative /assets path
  const blobId = typeof rawAttrs['blobId'] === 'string' ? rawAttrs['blobId'] : null;
  if (blobId && ctx.assetFilenameByBlobId.has(blobId)) {
    const assetRel = `assets/${ctx.assetFilenameByBlobId.get(blobId)!}`;
    rawAttrs['src'] = relativePosixPath(ctx.currentDirPosix, assetRel);
  }

  const payload: Record<string, unknown> = {
    type: el.nodeName,
    attrs: rawAttrs,
  };

  let text = '';
  const childNodes: Record<string, unknown>[] = [];
  for (let i = 0; i < el.length; i += 1) {
    const child = el.get(i);
    if (child instanceof Y.XmlText) {
      text += child.toString();
    } else if (child instanceof Y.XmlElement) {
      const childPayload = JSON.parse(
        serializeCustomBlockJson(child, ctx)
          .replace(/^```yesson-block\n/, '')
          .replace(/\n```$/, ''),
      ) as Record<string, unknown>;
      childNodes.push(childPayload);
    }
  }
  if (text) payload['text'] = text;
  if (childNodes.length > 0) payload['children'] = childNodes;

  return `\`\`\`yesson-block\n${JSON.stringify(payload, null, 2)}\n\`\`\``;
}

function serializeXmlBlock(el: Y.XmlElement, ctx: ExportContext): string {
  const attrs = el.getAttributes() as Record<string, unknown>;

  switch (el.nodeName) {
    case 'paragraph': {
      const text = serializeInlineChildren(el, ctx);
      if (!text) return '';
      return withBlockIdAnchor(text, attrs);
    }

    case 'heading': {
      const level = Math.min(4, Math.max(1, Number(attrs['level'] ?? 1)));
      const text = serializeInlineChildren(el, ctx);
      return withBlockIdAnchor(`${'#'.repeat(level)} ${text}`, attrs);
    }

    case 'bulletList': {
      const lines: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const li = el.get(i);
        if (li instanceof Y.XmlElement) {
          const liAttrs = li.getAttributes() as Record<string, unknown>;
          const firstChild = li.length > 0 ? li.get(0) : null;
          const text =
            firstChild instanceof Y.XmlElement
              ? serializeInlineChildren(firstChild, ctx)
              : serializeInlineChildren(li, ctx);
          lines.push(withBlockIdAnchor(`- ${text}`, liAttrs));
        }
      }
      return lines.join('\n');
    }

    case 'orderedList': {
      const lines: string[] = [];
      let num = Number(attrs['start'] ?? 1);
      for (let i = 0; i < el.length; i += 1) {
        const li = el.get(i);
        if (li instanceof Y.XmlElement) {
          const liAttrs = li.getAttributes() as Record<string, unknown>;
          const firstChild = li.length > 0 ? li.get(0) : null;
          const text =
            firstChild instanceof Y.XmlElement
              ? serializeInlineChildren(firstChild, ctx)
              : serializeInlineChildren(li, ctx);
          lines.push(withBlockIdAnchor(`${num}. ${text}`, liAttrs));
          num += 1;
        }
      }
      return lines.join('\n');
    }

    case 'taskList': {
      const lines: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const ti = el.get(i);
        if (ti instanceof Y.XmlElement) {
          const tiAttrs = ti.getAttributes() as Record<string, unknown>;
          const checked = tiAttrs['checked'] === true || tiAttrs['checked'] === 'true';
          const firstChild = ti.length > 0 ? ti.get(0) : null;
          const text =
            firstChild instanceof Y.XmlElement
              ? serializeInlineChildren(firstChild, ctx)
              : serializeInlineChildren(ti, ctx);
          lines.push(withBlockIdAnchor(`- [${checked ? 'x' : ' '}] ${text}`, tiAttrs));
        }
      }
      return lines.join('\n');
    }

    case 'blockquote': {
      const innerLines: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          innerLines.push(serializeInlineChildren(child, ctx));
        }
      }
      const joined = innerLines.join('\n');
      const prefixed = joined
        .split('\n')
        .map((l, idx, arr) =>
          idx === arr.length - 1 ? withBlockIdAnchor(`> ${l}`, attrs) : `> ${l}`,
        );
      return prefixed.join('\n');
    }

    case 'callout': {
      const icon = String(attrs['icon'] ?? '💡');
      const color = String(attrs['color'] ?? 'default');
      const innerParts: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          innerParts.push(serializeInlineChildren(child, ctx));
        }
      }
      const bodyText = innerParts.join('\n').trim();
      if (!bodyText.includes('\n')) {
        return withBlockIdAnchor(`> [!callout|${icon}|${color}] ${bodyText}`, attrs);
      }
      const lines = bodyText.split('\n').map((l) => `> ${l}`);
      lines[lines.length - 1] = withBlockIdAnchor(lines[lines.length - 1]!, attrs);
      return [`> [!callout|${icon}|${color}]`, ...lines].join('\n');
    }

    case 'codeBlock': {
      const lang = String(attrs['language'] ?? '');
      let code = '';
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlText) code += child.toString();
      }
      return `\`\`\`${lang}\n${code}\n\`\`\``;
    }

    case 'blockEquation': {
      const expr = String(attrs['expression'] ?? attrs['latex'] ?? '');
      return `$$\n${expr}\n$$`;
    }

    case 'horizontalRule':
      return '---';

    case 'toggle': {
      const summary = String(attrs['summary'] ?? 'Toggle');
      const open = attrs['open'] === true || attrs['open'] === 'true' ? ' open' : '';
      const innerParts: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          const rendered = serializeXmlBlock(child, ctx);
          if (rendered) innerParts.push(rendered);
        }
      }
      return `<details${open}><summary>${summary}</summary>\n${innerParts.join('\n\n')}\n</details>`;
    }

    case 'table':
    case 'simpleTable': {
      const rows: string[][] = [];
      for (let r = 0; r < el.length; r += 1) {
        const tr = el.get(r);
        if (!(tr instanceof Y.XmlElement)) continue;
        const cells: string[] = [];
        for (let c = 0; c < tr.length; c += 1) {
          const cell = tr.get(c);
          if (!(cell instanceof Y.XmlElement)) continue;
          const cellText = serializeInlineChildren(cell, ctx)
            .replace(/\\/g, '\\\\')
            .replace(/\|/g, '\\|');
          cells.push(cellText);
        }
        rows.push(cells);
      }
      if (rows.length === 0) return '';
      const colCount = Math.max(1, ...rows.map((r) => r.length));
      const pad = (r: string[]) => {
        const copy = [...r];
        while (copy.length < colCount) copy.push('');
        return `| ${copy.join(' | ')} |`;
      };
      const out = [
        pad(rows[0]!),
        `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
      ];
      for (const r of rows.slice(1)) out.push(pad(r));
      return out.join('\n');
    }

    case 'imageBlock': {
      const caption = String(attrs['caption'] ?? '');
      let src = String(attrs['src'] ?? '');
      const blobId =
        typeof attrs['blobId'] === 'string'
          ? attrs['blobId']
          : (/^\/internal\/blobs\/([0-9a-f-]{36})$/i.exec(src)?.[1] ?? null);

      if (blobId && ctx.assetFilenameByBlobId.has(blobId)) {
        const assetRel = `assets/${ctx.assetFilenameByBlobId.get(blobId)!}`;
        src = relativePosixPath(ctx.currentDirPosix, assetRel);
      }
      return withBlockIdAnchor(`![${caption}](${src})`, attrs);
    }

    case 'linkToPage': {
      const targetId = String(attrs['targetPageId'] ?? '');
      const title = String(attrs['title'] ?? 'Untitled');
      const target = targetId ? ctx.targetPathByBlockId.get(targetId.toLowerCase()) : undefined;
      if (target) {
        return withBlockIdAnchor(`[[${target.relPathNoExt}|${title}]]`, attrs);
      }
      return serializeCustomBlockJson(el, ctx);
    }

    default:
      // Custom Yesson blocks (inlineDatabase, linkedDatabase, syncedBlock, bookmarkBlock, embedBlock, etc.)
      return serializeCustomBlockJson(el, ctx);
  }
}

export function yDocToObsidianMarkdown(ydoc: Y.Doc, ctx: ExportContext): string {
  const pmFragment = ydoc.getXmlFragment('prosemirror');
  const fragment = pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default');
  const blocks: string[] = [];

  for (let i = 0; i < fragment.length; i += 1) {
    const child = fragment.get(i);
    if (child instanceof Y.XmlElement) {
      const rendered = serializeXmlBlock(child, ctx);
      if (rendered) blocks.push(rendered);
    }
  }
  return blocks.join('\n\n');
}

function formatPropertyForCsv(
  value: unknown,
  propType: PropertyType,
  targetPathByBlockId: Map<string, { relPathNoExt: string; title: string }>,
): string {
  if (value === null || value === undefined) return '';
  if (propType === 'relation' && Array.isArray(value)) {
    return value
      .map((id) => {
        const target = targetPathByBlockId.get(String(id).toLowerCase());
        return target ? target.title : String(id);
      })
      .join(', ');
  }
  if (Array.isArray(value)) {
    return value.map((v) => String(v)).join(', ');
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec['start'] === 'string') {
      return rec['end'] ? `${rec['start']} -> ${String(rec['end'])}` : rec['start'];
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function formatPropertyForFrontmatter(
  value: unknown,
  propType: PropertyType,
  targetPathByBlockId: Map<string, { relPathNoExt: string; title: string }>,
): unknown {
  if (value === null || value === undefined) return undefined;
  if (propType === 'relation' && Array.isArray(value)) {
    return value.map((id) => {
      const target = targetPathByBlockId.get(String(id).toLowerCase());
      return target ? `[[${target.relPathNoExt}|${target.title}]]` : `[[${String(id)}]]`;
    });
  }
  return value;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Obsidian-Compatible Export Mirror (`ADR-0004`).
 * Writes an entire Yesson workspace into a human-readable, Obsidian-ready directory tree
 * using a staging directory + atomic directory swap so interrupted exports never corrupt
 * the previous mirror.
 */
export class ExportMirrorService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly blobStore: BlobStore,
  ) {}

  private async loadYDocForBlock(workspaceId: string, blockId: string): Promise<Y.Doc> {
    const ydoc = new Y.Doc();
    const docRow = await this.db
      .selectFrom('yjs_doc')
      .select(['snapshot'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .executeTakeFirst();

    if (docRow && docRow.snapshot && docRow.snapshot.length > 0) {
      Y.applyUpdate(ydoc, new Uint8Array(docRow.snapshot));
    }

    const updates = await this.db
      .selectFrom('yjs_update')
      .select(['update_blob'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .where('compacted', '=', false)
      .orderBy('id', 'asc')
      .execute();

    for (const u of updates) {
      if (u.update_blob && u.update_blob.length > 0) {
        Y.applyUpdate(ydoc, new Uint8Array(u.update_blob));
      }
    }

    return ydoc;
  }

  async exportWorkspaceMirror(options: ExportMirrorOptions): Promise<ExportMirrorResult> {
    const outDir = path.resolve(options.outDir);
    const parentDir = path.dirname(outDir);
    const baseName = path.basename(outDir);
    const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`;
    const stagingDir = path.join(parentDir, `.${baseName}.staging-${suffix}`);
    const backupDir = path.join(parentDir, `.${baseName}.prev-${suffix}`);

    await mkdir(parentDir, { recursive: true });
    await mkdir(stagingDir, { recursive: true });

    let filesWritten = 0;

    try {
      // 1. Load all active workspace entities
      const [blocks, collections, propDefs, views, blobAssets, relationEdges] = await Promise.all([
        this.db
          .selectFrom('block')
          .selectAll()
          .where('workspace_id', '=', options.workspaceId)
          .where('deleted_at', 'is', null)
          .orderBy('sort_key', 'asc')
          .execute(),
        this.db
          .selectFrom('collection')
          .selectAll()
          .where('workspace_id', '=', options.workspaceId)
          .execute(),
        this.db
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', options.workspaceId)
          .orderBy('sort_key', 'asc')
          .execute(),
        this.db
          .selectFrom('collection_view')
          .selectAll()
          .where('workspace_id', '=', options.workspaceId)
          .orderBy('sort_key', 'asc')
          .execute(),
        this.db
          .selectFrom('blob_asset')
          .selectAll()
          .where('workspace_id', '=', options.workspaceId)
          .execute(),
        this.db
          .selectFrom('relation_edge')
          .selectAll()
          .where('workspace_id', '=', options.workspaceId)
          .execute(),
      ]);

      const blockById = new Map<string, BlockRow>();
      const childrenByParent = new Map<string | null, BlockRow[]>();
      for (const b of blocks) {
        blockById.set(b.id, b);
        const key = b.parent_id ?? null;
        const list = childrenByParent.get(key) ?? [];
        list.push(b);
        childrenByParent.set(key, list);
      }

      const collectionByBlockId = new Map<string, CollectionRow>();
      for (const c of collections) {
        collectionByBlockId.set(c.block_id, c);
      }

      const propsByCollectionId = new Map<string, PropertyDefRow[]>();
      for (const p of propDefs) {
        const list = propsByCollectionId.get(p.collection_id) ?? [];
        list.push(p);
        propsByCollectionId.set(p.collection_id, list);
      }

      const viewsByCollectionId = new Map<string, CollectionViewRow[]>();
      for (const v of views) {
        const list = viewsByCollectionId.get(v.collection_id) ?? [];
        list.push(v);
        viewsByCollectionId.set(v.collection_id, list);
      }

      // Relation edges map: `${sourceRowId}:${propertyId}` -> targetRowId[]
      const relTargetsBySourceProp = new Map<string, string[]>();
      for (const edge of relationEdges) {
        const key = `${edge.source_row_id}:${edge.property_id}`;
        const list = relTargetsBySourceProp.get(key) ?? [];
        if (!list.includes(edge.target_row_id)) {
          list.push(edge.target_row_id);
        }
        relTargetsBySourceProp.set(key, list);
      }

      // 2. Export all attachments to /assets/<sha256>-<filename> (deduplicated by sha256)
      const assetsDir = path.join(stagingDir, 'assets');
      const assetFilenameByBlobId = new Map<string, string>();
      const exportedSha256 = new Set<string>();
      let attachmentsExported = 0;

      if (blobAssets.length > 0) {
        await mkdir(assetsDir, { recursive: true });
      }

      for (const asset of blobAssets as BlobAssetRow[]) {
        const safeName = sanitizeFilename(asset.original_filename);
        const assetFileName = `${asset.sha256}-${safeName}`;
        assetFilenameByBlobId.set(asset.id, assetFileName);

        if (!exportedSha256.has(asset.sha256)) {
          const stream = await this.blobStore.get(asset.storage_key);
          const buf = await readWebStreamToBuffer(stream);
          await writeFile(path.join(assetsDir, assetFileName), buf);
          exportedSha256.add(asset.sha256);
          attachmentsExported += 1;
          filesWritten += 1;
        }
      }

      // 3. Assign deterministic, collision-free POSIX paths to every page, database, and row
      const targetPathByBlockId = new Map<string, { relPathNoExt: string; title: string }>();
      const usedPathsPerDir = new Map<string, Set<string>>();

      const allocateUniqueStem = (
        dirPosix: string,
        desiredTitle: string,
        blockId: string,
      ): string => {
        const used = usedPathsPerDir.get(dirPosix) ?? new Set<string>();
        usedPathsPerDir.set(dirPosix, used);
        const base = sanitizePathSegment(desiredTitle);
        let candidate = base;
        if (used.has(candidate.toLowerCase())) {
          candidate = `${base}-${blockId.slice(0, 8)}`;
        }
        used.add(candidate.toLowerCase());
        return candidate;
      };

      interface PlannedPage {
        block: BlockRow;
        relFilePosix: string;
        dirPosix: string;
      }
      interface PlannedDatabase {
        block: BlockRow;
        collection: CollectionRow;
        folderPosix: string;
        rows: Array<{ block: BlockRow; relFilePosix: string }>;
      }

      const plannedPages: PlannedPage[] = [];
      const plannedDatabases: PlannedDatabase[] = [];

      const planTree = (parentId: string | null, dirPosix: string): void => {
        const kids = childrenByParent.get(parentId) ?? [];
        for (const child of kids) {
          if (child.type === 'page') {
            const stem = allocateUniqueStem(dirPosix, child.title, child.id);
            const relNoExt = dirPosix === '.' ? stem : `${dirPosix}/${stem}`;
            targetPathByBlockId.set(child.id.toLowerCase(), {
              relPathNoExt: relNoExt,
              title: child.title,
            });
            plannedPages.push({
              block: child,
              relFilePosix: `${relNoExt}.md`,
              dirPosix,
            });
            // Recurse into child pages/databases under `<relNoExt>/`
            planTree(child.id, relNoExt);
          } else if (child.type === 'database') {
            const col = collectionByBlockId.get(child.id);
            if (!col) continue;
            const folderStem = allocateUniqueStem(dirPosix, child.title, child.id);
            const folderPosix = dirPosix === '.' ? folderStem : `${dirPosix}/${folderStem}`;
            targetPathByBlockId.set(child.id.toLowerCase(), {
              relPathNoExt: folderPosix,
              title: child.title,
            });

            const dbRows = (childrenByParent.get(child.id) ?? []).filter((r) => r.type === 'row');
            const plannedRows: Array<{ block: BlockRow; relFilePosix: string }> = [];
            for (const row of dbRows) {
              const rowStem = allocateUniqueStem(folderPosix, row.title, row.id);
              const rowRelNoExt = `${folderPosix}/${rowStem}`;
              targetPathByBlockId.set(row.id.toLowerCase(), {
                relPathNoExt: rowRelNoExt,
                title: row.title,
              });
              plannedRows.push({
                block: row,
                relFilePosix: `${rowRelNoExt}.md`,
              });
            }

            plannedDatabases.push({
              block: child,
              collection: col,
              folderPosix,
              rows: plannedRows,
            });
          }
        }
      };

      planTree(null, '.');

      // 4. Write all regular pages (.md with YAML frontmatter + Obsidian Markdown)
      for (const planned of plannedPages) {
        const { block, relFilePosix, dirPosix } = planned;
        const ydoc = await this.loadYDocForBlock(options.workspaceId, block.id);
        const bodyMd = yDocToObsidianMarkdown(ydoc, {
          currentDirPosix: dirPosix,
          targetPathByBlockId,
          assetFilenameByBlobId,
        });

        const iconCover = (block.icon_cover ?? {}) as Record<string, unknown>;
        const pageSettings = (block.page_settings ?? {}) as Record<string, unknown>;
        const customProps = (block.properties ?? {}) as Record<string, unknown>;

        const frontmatter: Record<string, unknown> = {
          yesson_id: block.id,
          title: block.title,
          type: 'page',
          ...(iconCover['icon'] ? { icon: iconCover['icon'] } : {}),
          ...(iconCover['cover'] ? { cover: iconCover['cover'] } : {}),
          ...(pageSettings['font'] ? { font: pageSettings['font'] } : {}),
          ...(pageSettings['small_text'] !== undefined
            ? { small_text: pageSettings['small_text'] }
            : {}),
          ...(pageSettings['full_width'] !== undefined
            ? { full_width: pageSettings['full_width'] }
            : {}),
          ...(block.is_locked ? { is_locked: true } : {}),
          updated: block.updated_at.toISOString(),
          ...customProps,
        };

        const content = `${serializeYamlFrontmatter(frontmatter)}\n\n${bodyMd}\n`;
        const fullTargetPath = path.join(stagingDir, ...relFilePosix.split('/'));
        await mkdir(path.dirname(fullTargetPath), { recursive: true });
        await writeFile(fullTargetPath, content, 'utf8');
        filesWritten += 1;
      }

      // 5. Write all databases (folder containing `<Database>.csv` + `_schema.yesson.json` + one `.md` per row)
      let rowsExported = 0;

      for (const dbPlan of plannedDatabases) {
        const { block, collection, folderPosix, rows } = dbPlan;
        const dbDirAbs = path.join(stagingDir, ...folderPosix.split('/'));
        await mkdir(dbDirAbs, { recursive: true });

        const props = propsByCollectionId.get(collection.id) ?? [];
        const colViews = viewsByCollectionId.get(collection.id) ?? [];

        // 5a. Write _schema.yesson.json for 100% lossless round-trip into Yesson
        const schemaDoc: MirrorDatabaseSchemaFile = {
          version: 1,
          yesson_collection_id: collection.id,
          yesson_block_id: block.id,
          title: collection.title,
          description: collection.description,
          is_inline: collection.is_inline,
          is_locked: collection.is_locked,
          icon_cover: (collection.icon_cover ?? {}) as Record<string, unknown>,
          properties: props.map((p) => ({
            id: p.id,
            name: p.name,
            type: p.type as PropertyType,
            config: (p.config ?? {}) as Record<string, unknown>,
            is_primary: p.is_primary,
            is_visible: p.is_visible,
          })),
          views: colViews.map((v) => ({
            name: v.name,
            type: v.type,
            filter: (v.filter ?? {}) as Record<string, unknown>,
            sorts: (v.sorts ?? []) as unknown[],
            group_by: (v.group_by ?? null) as Record<string, unknown> | null,
            sub_group_by: (v.sub_group_by ?? null) as Record<string, unknown> | null,
            properties_config: (v.properties_config ?? []) as unknown[],
            view_settings: (v.view_settings ?? {}) as Record<string, unknown>,
          })),
        };
        await writeFile(
          path.join(dbDirAbs, '_schema.yesson.json'),
          JSON.stringify(schemaDoc, null, 2),
          'utf8',
        );
        filesWritten += 1;

        // 5b. Write `<Database>.csv` + per-row `.md`
        const csvHeaders = props.length > 0 ? props.map((p) => p.name) : ['Name'];
        const csvRows: string[][] = [];

        for (const rowPlan of rows) {
          const rowBlock = rowPlan.block;
          const rowProps = (rowBlock.properties ?? {}) as Record<string, unknown>;
          const rowFrontmatter: Record<string, unknown> = {
            yesson_id: rowBlock.id,
            title: rowBlock.title,
            database: collection.title,
            updated: rowBlock.updated_at.toISOString(),
          };

          const csvRowCells: string[] = [];

          if (props.length === 0) {
            csvRowCells.push(rowBlock.title);
          } else {
            for (const p of props) {
              const pType = p.type as PropertyType;
              let val = rowProps[p.id];
              if (pType === 'title') {
                val = rowBlock.title;
              } else if (pType === 'relation') {
                const edgeTargets = relTargetsBySourceProp.get(`${rowBlock.id}:${p.id}`);
                if (edgeTargets && edgeTargets.length > 0) {
                  val = edgeTargets;
                }
              }

              csvRowCells.push(formatPropertyForCsv(val, pType, targetPathByBlockId));

              if (pType !== 'title') {
                const fmVal = formatPropertyForFrontmatter(val, pType, targetPathByBlockId);
                if (fmVal !== undefined) {
                  rowFrontmatter[p.name] = fmVal;
                }
              }
            }
          }

          csvRows.push(csvRowCells);

          // Render row page Yjs body
          const rowYDoc = await this.loadYDocForBlock(options.workspaceId, rowBlock.id);
          const rowBodyMd = yDocToObsidianMarkdown(rowYDoc, {
            currentDirPosix: folderPosix,
            targetPathByBlockId,
            assetFilenameByBlobId,
          });

          const rowMdContent = `${serializeYamlFrontmatter(rowFrontmatter)}\n\n${rowBodyMd}\n`;
          const rowFileAbs = path.join(stagingDir, ...rowPlan.relFilePosix.split('/'));
          await writeFile(rowFileAbs, rowMdContent, 'utf8');
          rowsExported += 1;
          filesWritten += 1;
        }

        const csvFileName = `${sanitizePathSegment(collection.title)}.csv`;
        const csvContent = serializeCsv(csvHeaders, csvRows);
        await writeFile(path.join(dbDirAbs, csvFileName), csvContent, 'utf8');
        filesWritten += 1;
      }

      // 6. Write mirror manifest inside staging
      const exportedAt = new Date().toISOString();
      const manifestRelName = '.yesson-mirror-manifest.json';
      const manifestData = {
        version: 1,
        workspace_id: options.workspaceId,
        exported_at: exportedAt,
        pages_exported: plannedPages.length,
        databases_exported: plannedDatabases.length,
        rows_exported: rowsExported,
        attachments_exported: attachmentsExported,
        files_written: filesWritten + 1,
      };
      await writeFile(
        path.join(stagingDir, manifestRelName),
        JSON.stringify(manifestData, null, 2),
        'utf8',
      );
      filesWritten += 1;

      // Optional test hook to simulate an interrupted export before atomic swap
      if (options.onBeforeAtomicSwap) {
        await options.onBeforeAtomicSwap(stagingDir);
      }

      // 7. Atomic directory swap: previous mirror is NEVER corrupted on interruption
      const hadExisting = await pathExists(outDir);
      if (hadExisting) {
        await rename(outDir, backupDir);
      }
      try {
        await rename(stagingDir, outDir);
      } catch (swapErr) {
        // Restore previous mirror if rename fails
        if (hadExisting && (await pathExists(backupDir))) {
          await rename(backupDir, outDir);
        }
        throw swapErr;
      }

      if (hadExisting) {
        await rm(backupDir, { recursive: true, force: true });
      }

      await this.db
        .insertInto('event_outbox')
        .values({
          workspace_id: options.workspaceId,
          event_type: 'export.mirror_completed',
          actor_id: options.actorId ?? null,
          payload: JSON.stringify({
            workspace_id: options.workspaceId,
            pages_exported: plannedPages.length,
            databases_exported: plannedDatabases.length,
            rows_exported: rowsExported,
          }),
        })
        .execute();

      return {
        workspace_id: options.workspaceId,
        out_dir: outDir,
        exported_at: exportedAt,
        pages_exported: plannedPages.length,
        databases_exported: plannedDatabases.length,
        rows_exported: rowsExported,
        attachments_exported: attachmentsExported,
        files_written: filesWritten,
        atomic_swap: true,
        manifest_path: path.join(outDir, manifestRelName),
      };
    } catch (err) {
      // Clean up staging directory on any failure; previous outDir remains untouched
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }
}
