import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createUuidV7, generateSortKeyBetween } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { runCli } from './cli.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { BlobAssetService } from './modules/media/blobs.js';
import { ExportMirrorService } from './modules/portability/export-mirror.js';
import {
  ExportMirrorScheduler,
  matchesCronExpression,
} from './modules/portability/export-mirror-scheduler.js';
import { PortabilityImportService } from './modules/portability/notion-importer.js';
import { buildZipBuffer } from './modules/portability/zip-reader.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);
const TINY_PNG_SHA256 = createHash('sha256').update(TINY_PNG).digest('hex');

async function createWorkspace(
  db: ReturnType<typeof createDatabase>,
  label: string,
): Promise<string> {
  const id = createUuidV7();
  await db
    .insertInto('workspace')
    .values({
      id,
      slug: `${label}-${id.slice(0, 8)}`,
      name: `Test Workspace ${label}`,
    })
    .execute();
  return id;
}

describe('P-M05-02 — Markdown/Obsidian & HTML Importers + Nightly Export Mirror', () => {
  const db = createDatabase(DATABASE_URL);
  let tmpRoot = '';
  let blobDir = '';

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'yesson-pm05-02-'));
    blobDir = path.join(tmpRoot, 'blobs');
  });

  afterAll(async () => {
    await db.destroy();
    if (tmpRoot) {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('1. Imports Obsidian/Markdown vault ZIP preserving folder hierarchy, YAML frontmatter, [[wikilinks]], callouts, and relative images -> BlobStore', async () => {
    const workspaceId = await createWorkspace(db, 'md-vault');
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });
    const app = await buildServer({
      config: { databaseUrl: DATABASE_URL, nodeEnv: 'test', requireAuth: false },
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
    });

    try {
      const vaultZip = buildZipBuffer([
        {
          name: 'Architecture.md',
          content: [
            '---',
            'title: System Architecture',
            'icon: "🏛️"',
            'font: serif',
            'full_width: true',
            'owner: Platform Team',
            'priority: 1',
            'tags:',
            '  - core',
            '  - architecture',
            '---',
            '',
            '# Architecture Overview',
            '',
            'See [[Projects/Alpha/Specs|Alpha Specification]] for details.',
            '',
            '> [!warning] Zero vendor lock-in required',
            '> Always maintain the Obsidian escape hatch.',
            '',
            '![System Diagram](assets/diagram.png)',
          ].join('\n'),
        },
        {
          name: 'Projects/Alpha/Specs.md',
          content: [
            '---',
            'title: Alpha Specs',
            'status: Active',
            '---',
            '',
            '## Goals',
            '',
            'Back to [[Architecture|Main Architecture]].',
            '',
            '![[diagram.png|Embedded Diagram]]',
          ].join('\n'),
        },
        {
          name: 'assets/diagram.png',
          content: TINY_PNG,
        },
      ]);

      const res = await app.inject({
        method: 'POST',
        url: '/api/import/markdown',
        payload: {
          workspace_id: workspaceId,
          filename: 'obsidian-vault.zip',
          zip_base64: vaultZip.toString('base64'),
        },
      });

      expect(res.statusCode).toBe(201);
      const job = res.json() as {
        status: string;
        source: string;
        stats: { pages_imported: number; files_rehosted: number; links_resolved: number };
      };
      expect(job.status).toBe('completed');
      expect(job.source).toBe('markdown_vault');
      expect(job.stats.files_rehosted).toBe(1);
      expect(job.stats.links_resolved).toBeGreaterThanOrEqual(2);

      // Verify folder hierarchy -> nested pages: Projects -> Alpha -> Specs
      const blocks = await db
        .selectFrom('block')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .execute();

      const archPage = blocks.find((b) => b.title === 'System Architecture');
      const projectsFolder = blocks.find((b) => b.title === 'Projects');
      const alphaFolder = blocks.find((b) => b.title === 'Alpha');
      const specsPage = blocks.find((b) => b.title === 'Alpha Specs');

      expect(archPage).toBeDefined();
      expect(projectsFolder).toBeDefined();
      expect(alphaFolder).toBeDefined();
      expect(specsPage).toBeDefined();

      expect(archPage!.parent_id).toBeNull();
      expect(projectsFolder!.parent_id).toBeNull();
      expect(alphaFolder!.parent_id).toBe(projectsFolder!.id);
      expect(specsPage!.parent_id).toBe(alphaFolder!.id);

      // Verify YAML frontmatter -> properties & chrome
      expect(archPage!.icon_cover).toMatchObject({ icon: '🏛️' });
      expect(archPage!.page_settings).toMatchObject({ font: 'serif', full_width: true });
      expect(archPage!.properties).toMatchObject({
        owner: 'Platform Team',
        priority: 1,
        tags: ['core', 'architecture'],
      });
      expect(specsPage!.properties).toMatchObject({ status: 'Active' });

      // Verify [[wikilinks]] resolved into Postgres `link` table (bidirectional!)
      const links = await db
        .selectFrom('link')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .execute();

      expect(
        links.some(
          (l) =>
            l.source_block_id === archPage!.id &&
            l.target_block_id === specsPage!.id &&
            l.kind === 'wikilink',
        ),
      ).toBe(true);
      expect(
        links.some(
          (l) =>
            l.source_block_id === specsPage!.id &&
            l.target_block_id === archPage!.id &&
            l.kind === 'wikilink',
        ),
      ).toBe(true);

      // Verify callout & re-hosted image inside Architecture Yjs doc
      const ydocRow = await db
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('block_id', '=', archPage!.id)
        .executeTakeFirstOrThrow();
      const ydoc = new Y.Doc();
      Y.applyUpdate(ydoc, new Uint8Array(ydocRow.snapshot));
      const frag = ydoc.getXmlFragment('prosemirror');
      const nodeNames: string[] = [];
      let imageSrc = '';
      for (let i = 0; i < frag.length; i += 1) {
        const node = frag.get(i);
        if (node instanceof Y.XmlElement) {
          nodeNames.push(node.nodeName);
          if (node.nodeName === 'imageBlock') {
            imageSrc = String(node.getAttribute('src') ?? '');
          }
        }
      }
      expect(nodeNames).toContain('callout');
      expect(nodeNames).toContain('imageBlock');
      expect(imageSrc).toMatch(/^\/internal\/blobs\/[0-9a-f-]{36}$/i);

      // Verify BlobStore asset SHA-256
      const assets = await db
        .selectFrom('blob_asset')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .execute();
      expect(assets).toHaveLength(1);
      expect(assets[0]!.sha256).toBe(TINY_PNG_SHA256);
    } finally {
      await app.close();
    }
  });

  it('2. Imports standalone HTML cleanly into Yesson blocks (headings, marks, checklists, code, table, toggle, callout, data-URI image -> BlobStore)', async () => {
    const workspaceId = await createWorkspace(db, 'html-import');
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });
    const app = await buildServer({
      config: { databaseUrl: DATABASE_URL, nodeEnv: 'test', requireAuth: false },
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
    });

    try {
      const sampleHtml = `<!DOCTYPE html>
<html>
  <head>
    <title>Release Notes v2.0</title>
    <style>body { color: red; }</style>
    <script>alert('should be stripped');</script>
  </head>
  <body>
    <h1>Release Notes v2.0</h1>
    <p>Shipping <strong>bold</strong>, <em>italic</em>, <code>inline()</code>, and <a href="https://example.com">docs</a>.</p>
    <ul>
      <li><input type="checkbox" checked /> Ship Markdown importer</li>
      <li><input type="checkbox" /> Ship Export mirror</li>
    </ul>
    <aside data-icon="🚀">Zero-AI portable workspace.</aside>
    <pre><code class="language-typescript">export const ok = true;</code></pre>
    <details open><summary>Migration Details</summary><p>Run nightly mirror.</p></details>
    <table>
      <thead><tr><th>Component</th><th>Status</th></tr></thead>
      <tbody><tr><td>Importer</td><td>Ready</td></tr></tbody>
    </table>
    <hr />
    <img src="data:image/png;base64,${TINY_PNG.toString('base64')}" alt="Pixel Proof" />
  </body>
</html>`;

      const res = await app.inject({
        method: 'POST',
        url: '/api/import/html',
        payload: {
          workspace_id: workspaceId,
          filename: 'release-notes.html',
          html: sampleHtml,
        },
      });

      expect(res.statusCode).toBe(201);
      const job = res.json() as {
        status: string;
        source: string;
        stats: { pages_imported: number; blocks_imported: number; files_rehosted: number };
        parity_report: { pages: Array<{ yesson_id: string; title: string }> };
      };
      expect(job.status).toBe('completed');
      expect(job.source).toBe('html');
      expect(job.stats.pages_imported).toBe(1);
      expect(job.stats.files_rehosted).toBe(1);
      expect(job.stats.blocks_imported).toBeGreaterThanOrEqual(8);

      const pageId = job.parity_report.pages[0]!.yesson_id;
      expect(job.parity_report.pages[0]!.title).toBe('Release Notes v2.0');

      // Inspect Yjs blocks & ensure <script>/<style> were stripped
      const ydocRow = await db
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('block_id', '=', pageId)
        .executeTakeFirstOrThrow();
      const ydoc = new Y.Doc();
      Y.applyUpdate(ydoc, new Uint8Array(ydocRow.snapshot));
      const frag = ydoc.getXmlFragment('prosemirror');
      const types: string[] = [];
      for (let i = 0; i < frag.length; i += 1) {
        const node = frag.get(i);
        if (node instanceof Y.XmlElement) types.push(node.nodeName);
      }

      expect(types).toEqual(
        expect.arrayContaining([
          'heading',
          'paragraph',
          'taskList',
          'callout',
          'codeBlock',
          'toggle',
          'table',
          'horizontalRule',
          'imageBlock',
        ]),
      );

      // Verify projections do NOT contain stripped script/style content
      const projs = await db
        .selectFrom('block_projection')
        .select(['plain_text'])
        .where('page_block_id', '=', pageId)
        .execute();
      const allText = projs.map((p) => p.plain_text).join(' ');
      expect(allText).toContain('Shipping bold');
      expect(allText).not.toContain('should be stripped');
      expect(allText).not.toContain('color: red');
    } finally {
      await app.close();
    }
  });

  it('3. Nightly Export Mirror CLI, cron scheduler & atomic directory swap safety', async () => {
    const workspaceId = await createWorkspace(db, 'mirror-atomic');
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });
    const importService = new PortabilityImportService(db, blobStore);

    // Seed a page
    const pageId = createUuidV7();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        teamspace_id: null,
        parent_id: null,
        type: 'page',
        title: 'Runbook',
        icon_cover: JSON.stringify({ icon: '📘' }),
        page_settings: JSON.stringify({}),
        properties: JSON.stringify({ env: 'prod' }),
        sort_key: generateSortKeyBetween(null, null),
        is_locked: false,
        restrict_access: false,
      })
      .execute();

    const ydoc = new Y.Doc();
    const frag = ydoc.getXmlFragment('prosemirror');
    const p = new Y.XmlElement('paragraph');
    frag.insert(0, [p]);
    p.setAttribute('blockId', createUuidV7());
    const t = new Y.XmlText();
    p.insert(0, [t]);
    t.insert(0, 'Original healthy mirror content');
    await importService.saveYjsDocAndProjections(workspaceId, pageId, 'Runbook', ydoc);

    const mirrorOutDir = path.join(tmpRoot, 'mirror-cli-out');

    // Run via CLI: `yesson export mirror --workspace <id> --out <dir>`
    const cliRes = await runCli(
      ['export', 'mirror', '--workspace', workspaceId, '--out', mirrorOutDir],
      {
        ...process.env,
        DATABASE_URL,
        BLOB_STORE_DRIVER: 'local-fs',
        BLOB_STORE_LOCAL_DIR: blobDir,
      },
    );
    expect(cliRes.exitCode).toBe(0);
    const cliJson = JSON.parse(cliRes.output) as {
      command: string;
      pages_exported: number;
      atomic_swap: boolean;
    };
    expect(cliJson.command).toBe('export mirror');
    expect(cliJson.pages_exported).toBe(1);
    expect(cliJson.atomic_swap).toBe(true);

    const exportedMdPath = path.join(mirrorOutDir, 'Runbook.md');
    expect(existsSync(exportedMdPath)).toBe(true);
    const originalContent = readFileSync(exportedMdPath, 'utf8');
    expect(originalContent).toContain('Original healthy mirror content');
    expect(originalContent).toContain('env: prod');

    // Simulate interrupted export mid-way right before atomic swap -> previous mirror MUST remain intact!
    const mirrorService = new ExportMirrorService(db, blobStore);
    await expect(
      mirrorService.exportWorkspaceMirror({
        workspaceId,
        outDir: mirrorOutDir,
        onBeforeAtomicSwap: () => {
          throw new Error('Simulated power loss before atomic swap');
        },
      }),
    ).rejects.toThrow('Simulated power loss');

    expect(readFileSync(exportedMdPath, 'utf8')).toBe(originalContent);
    const siblings = readdirSync(tmpRoot).filter((name) => name.includes('.staging-'));
    expect(siblings).toHaveLength(0);

    // Verify nightly cron expression matcher & ExportMirrorScheduler
    expect(matchesCronExpression('0 2 * * *', new Date('2026-12-18T02:00:00Z'))).toBe(true);
    expect(matchesCronExpression('0 2 * * *', new Date('2026-12-18T02:01:00Z'))).toBe(false);
    expect(matchesCronExpression('*/15 * * * *', new Date('2026-12-18T14:45:00Z'))).toBe(true);

    const schedulerOutDir = path.join(tmpRoot, 'mirror-scheduler-out');
    const scheduler = new ExportMirrorScheduler({
      db,
      mirrorService,
      workspaceId,
      outDir: schedulerOutDir,
      schedule: '0 2 * * *',
    });
    const schedResult = await scheduler.tick(new Date('2026-12-18T02:00:00Z'));
    expect(schedResult).not.toBeNull();
    expect(schedResult!.pages_exported).toBe(1);
    expect(existsSync(path.join(schedulerOutDir, 'Runbook.md'))).toBe(true);
  });

  it('4. Full Round-Trip: export mixed workspace (nested pages + nested DBs + 2-way relations + callouts + custom blocks + images) -> re-import into fresh workspace -> 100% content & link preservation', async () => {
    const wsSource = await createWorkspace(db, 'rt-source');
    const wsTarget = await createWorkspace(db, 'rt-target');
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });
    const blobService = new BlobAssetService(db, blobStore);
    const importService = new PortabilityImportService(db, blobStore);

    // 1. Upload an image into Source Workspace BlobStore
    const uploadedImage = await blobService.uploadStream({
      workspaceId: wsSource,
      originalFilename: 'roadmap-chart.png',
      mimeType: 'image/png',
      stream: Readable.from([TINY_PNG]),
    });

    // 2. Create nested pages in Source Workspace: Engineering -> Backend Guide, plus Architecture
    const engPageId = createUuidV7();
    const backendPageId = createUuidV7();
    const archPageId = createUuidV7();
    let sk: string | null = null;

    const insertPage = async (
      id: string,
      parentId: string | null,
      title: string,
      props: Record<string, unknown> = {},
    ) => {
      sk = generateSortKeyBetween(sk, null);
      await db
        .insertInto('block')
        .values({
          id,
          workspace_id: wsSource,
          teamspace_id: null,
          parent_id: parentId,
          type: 'page',
          title,
          icon_cover: JSON.stringify({ icon: '📄' }),
          page_settings: JSON.stringify({ full_width: true }),
          properties: JSON.stringify(props),
          sort_key: sk,
          is_locked: false,
          restrict_access: false,
        })
        .execute();
    };

    await insertPage(engPageId, null, 'Engineering', { team: 'Core' });
    await insertPage(backendPageId, engPageId, 'Backend Guide', { tier: 'P0' });
    await insertPage(archPageId, null, 'Architecture');

    // Build rich Yjs doc for Backend Guide (heading, wikilink -> Architecture, callout, bookmark custom block, image)
    const backendDoc = new Y.Doc();
    const bFrag = backendDoc.getXmlFragment('prosemirror');

    const h1 = new Y.XmlElement('heading');
    bFrag.insert(bFrag.length, [h1]);
    h1.setAttribute('blockId', createUuidV7());
    h1.setAttribute('level', '1');
    const h1t = new Y.XmlText();
    h1.insert(0, [h1t]);
    h1t.insert(0, 'Backend Service Design');

    const pLink = new Y.XmlElement('paragraph');
    bFrag.insert(bFrag.length, [pLink]);
    pLink.setAttribute('blockId', createUuidV7());
    const pt1 = new Y.XmlText();
    pLink.insert(pLink.length, [pt1]);
    pt1.insert(0, 'Refer to ');
    const mention = new Y.XmlElement('mention');
    pLink.insert(pLink.length, [mention]);
    mention.setAttribute('kind', 'page');
    mention.setAttribute('trigger', '[[');
    mention.setAttribute('targetId', archPageId);
    mention.setAttribute('label', 'Architecture');

    const callout = new Y.XmlElement('callout');
    bFrag.insert(bFrag.length, [callout]);
    callout.setAttribute('blockId', createUuidV7());
    callout.setAttribute('icon', '🔥');
    callout.setAttribute('color', 'red_background');
    const cp = new Y.XmlElement('paragraph');
    callout.insert(0, [cp]);
    const ct = new Y.XmlText();
    cp.insert(0, [ct]);
    ct.insert(0, 'Never bypass Postgres advisory locks.');

    const bookmark = new Y.XmlElement('bookmarkBlock');
    bFrag.insert(bFrag.length, [bookmark]);
    bookmark.setAttribute('blockId', createUuidV7());
    bookmark.setAttribute('url', 'https://yesson.dev/docs');
    bookmark.setAttribute('caption', 'Yesson Docs');

    const img = new Y.XmlElement('imageBlock');
    bFrag.insert(bFrag.length, [img]);
    img.setAttribute('blockId', createUuidV7());
    img.setAttribute('src', `/internal/blobs/${uploadedImage.id}`);
    img.setAttribute('blobId', uploadedImage.id);
    img.setAttribute('caption', 'Roadmap Chart');

    await importService.saveYjsDocAndProjections(wsSource, engPageId, 'Engineering', new Y.Doc());
    await importService.saveYjsDocAndProjections(
      wsSource,
      backendPageId,
      'Backend Guide',
      backendDoc,
    );
    await importService.saveYjsDocAndProjections(wsSource, archPageId, 'Architecture', new Y.Doc());

    // 3. Create 2 nested Databases under Engineering (`Projects` & `Tasks`) with a 2-way relation
    const projDbBlockId = createUuidV7();
    const projColId = createUuidV7();
    const taskDbBlockId = createUuidV7();
    const taskColId = createUuidV7();

    const createDb = async (blockId: string, colId: string, title: string) => {
      sk = generateSortKeyBetween(sk, null);
      await db
        .insertInto('block')
        .values({
          id: blockId,
          workspace_id: wsSource,
          teamspace_id: null,
          parent_id: engPageId,
          type: 'database',
          title,
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          sort_key: sk,
          is_locked: false,
          restrict_access: false,
        })
        .execute();
      await db
        .insertInto('collection')
        .values({
          id: colId,
          workspace_id: wsSource,
          block_id: blockId,
          title,
          description: `${title} database`,
          icon_cover: JSON.stringify({}),
          is_inline: false,
          is_locked: false,
        })
        .execute();
      await db
        .insertInto('collection_view')
        .values({
          id: createUuidV7(),
          workspace_id: wsSource,
          collection_id: colId,
          name: 'Table',
          type: 'table',
          sort_key: generateSortKeyBetween(null, null),
          filter: JSON.stringify({}),
          sorts: JSON.stringify([]),
          group_by: null,
          sub_group_by: null,
          properties_config: JSON.stringify([]),
          view_settings: JSON.stringify({}),
        })
        .execute();
    };

    await createDb(projDbBlockId, projColId, 'Projects');
    await createDb(taskDbBlockId, taskColId, 'Tasks');

    const projTitleProp = createUuidV7();
    const projTasksRelProp = createUuidV7();
    const taskTitleProp = createUuidV7();
    const taskPointsProp = createUuidV7();
    const taskProjRelProp = createUuidV7();

    await db
      .insertInto('property_def')
      .values([
        {
          id: projTitleProp,
          workspace_id: wsSource,
          collection_id: projColId,
          name: 'Name',
          type: 'title',
          config: JSON.stringify({}),
          sort_key: 'a0',
          is_primary: true,
          is_visible: true,
        },
        {
          id: projTasksRelProp,
          workspace_id: wsSource,
          collection_id: projColId,
          name: 'Tasks',
          type: 'relation',
          config: JSON.stringify({
            type: 'dual_property',
            target_collection_id: taskColId,
            synced_property_id: taskProjRelProp,
          }),
          sort_key: 'a1',
          is_primary: false,
          is_visible: true,
        },
        {
          id: taskTitleProp,
          workspace_id: wsSource,
          collection_id: taskColId,
          name: 'Task',
          type: 'title',
          config: JSON.stringify({}),
          sort_key: 'a0',
          is_primary: true,
          is_visible: true,
        },
        {
          id: taskPointsProp,
          workspace_id: wsSource,
          collection_id: taskColId,
          name: 'Points',
          type: 'number',
          config: JSON.stringify({ format: 'number' }),
          sort_key: 'a1',
          is_primary: false,
          is_visible: true,
        },
        {
          id: taskProjRelProp,
          workspace_id: wsSource,
          collection_id: taskColId,
          name: 'Project',
          type: 'relation',
          config: JSON.stringify({
            type: 'dual_property',
            target_collection_id: projColId,
            synced_property_id: projTasksRelProp,
          }),
          sort_key: 'a2',
          is_primary: false,
          is_visible: true,
        },
      ])
      .execute();

    const projRowId = createUuidV7();
    const taskRowId = createUuidV7();

    await db
      .insertInto('block')
      .values([
        {
          id: projRowId,
          workspace_id: wsSource,
          teamspace_id: null,
          parent_id: projDbBlockId,
          type: 'row',
          title: 'Project Apollo',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({ [projTasksRelProp]: [taskRowId] }),
          sort_key: 'a0',
          is_locked: false,
          restrict_access: false,
        },
        {
          id: taskRowId,
          workspace_id: wsSource,
          teamspace_id: null,
          parent_id: taskDbBlockId,
          type: 'row',
          title: 'Build Export Mirror',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({
            [taskPointsProp]: 8,
            [taskProjRelProp]: [projRowId],
          }),
          sort_key: 'a0',
          is_locked: false,
          restrict_access: false,
        },
      ])
      .execute();

    await db
      .insertInto('relation_edge')
      .values([
        {
          workspace_id: wsSource,
          property_id: taskProjRelProp,
          source_row_id: taskRowId,
          target_row_id: projRowId,
        },
        {
          workspace_id: wsSource,
          property_id: projTasksRelProp,
          source_row_id: projRowId,
          target_row_id: taskRowId,
        },
      ])
      .execute();

    // Add a body to the Task row linking back to Backend Guide
    const taskBody = new Y.Doc();
    const tFrag = taskBody.getXmlFragment('prosemirror');
    const tp = new Y.XmlElement('paragraph');
    tFrag.insert(0, [tp]);
    tp.setAttribute('blockId', createUuidV7());
    const tt = new Y.XmlText();
    tp.insert(0, [tt]);
    tt.insert(0, 'Implements mirror spec from ');
    const tm = new Y.XmlElement('mention');
    tp.insert(tp.length, [tm]);
    tm.setAttribute('kind', 'page');
    tm.setAttribute('trigger', '[[');
    tm.setAttribute('targetId', backendPageId);
    tm.setAttribute('label', 'Backend Guide');

    await importService.saveYjsDocAndProjections(
      wsSource,
      projRowId,
      'Project Apollo',
      new Y.Doc(),
    );
    await importService.saveYjsDocAndProjections(
      wsSource,
      taskRowId,
      'Build Export Mirror',
      taskBody,
    );

    // 4. EXPORT Source Workspace to Obsidian Mirror directory
    const mirrorDir = path.join(tmpRoot, 'roundtrip-mirror');
    const mirrorService = new ExportMirrorService(db, blobStore);
    const exported = await mirrorService.exportWorkspaceMirror({
      workspaceId: wsSource,
      outDir: mirrorDir,
    });

    expect(exported.pages_exported).toBe(3);
    expect(exported.databases_exported).toBe(2);
    expect(exported.rows_exported).toBe(2);
    expect(exported.attachments_exported).toBe(1);

    // Verify mirror on-disk Obsidian layout (ADR-0004)
    expect(existsSync(path.join(mirrorDir, 'Engineering.md'))).toBe(true);
    expect(existsSync(path.join(mirrorDir, 'Engineering', 'Backend Guide.md'))).toBe(true);
    expect(existsSync(path.join(mirrorDir, 'Engineering', 'Tasks', 'Tasks.csv'))).toBe(true);
    expect(existsSync(path.join(mirrorDir, 'Engineering', 'Tasks', 'Build Export Mirror.md'))).toBe(
      true,
    );
    expect(existsSync(path.join(mirrorDir, 'assets', `${TINY_PNG_SHA256}-roadmap-chart.png`))).toBe(
      true,
    );

    const exportedBackendMd = readFileSync(
      path.join(mirrorDir, 'Engineering', 'Backend Guide.md'),
      'utf8',
    );
    expect(exportedBackendMd).toContain('[[Architecture]]');
    expect(exportedBackendMd).toContain('> [!callout|🔥|red_background]');
    expect(exportedBackendMd).toContain('```yesson-block');
    expect(exportedBackendMd).toContain(`../assets/${TINY_PNG_SHA256}-roadmap-chart.png`);

    // 5. RE-IMPORT Export Mirror directory into Fresh Workspace B via REST route
    const app = await buildServer({
      config: { databaseUrl: DATABASE_URL, nodeEnv: 'test', requireAuth: false },
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
    });

    try {
      // Collect mirrorDir files into an uploaded ZIP (host `folder_path` is disabled on HTTP APIs per BUG-033)
      const collectMirrorZipEntries = (
        dir: string,
        prefix = '',
      ): Array<{ name: string; content: Buffer }> => {
        const out: Array<{ name: string; content: Buffer }> = [];
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            out.push(...collectMirrorZipEntries(full, rel));
          } else if (entry.isFile()) {
            out.push({ name: rel, content: readFileSync(full) });
          }
        }
        return out;
      };
      const mirrorZip = buildZipBuffer(collectMirrorZipEntries(mirrorDir));

      const reimportRes = await app.inject({
        method: 'POST',
        url: '/api/import/markdown',
        payload: {
          workspace_id: wsTarget,
          filename: 'mirror-roundtrip.zip',
          zip_base64: mirrorZip.toString('base64'),
        },
      });

      expect(reimportRes.statusCode).toBe(201);
      const reimportJob = reimportRes.json() as {
        status: string;
        stats: {
          pages_imported: number;
          databases_imported: number;
          rows_imported: number;
          files_rehosted: number;
          relations_resolved: number;
          links_resolved: number;
        };
      };

      expect(reimportJob.status).toBe('completed');
      expect(reimportJob.stats.pages_imported).toBe(3);
      expect(reimportJob.stats.databases_imported).toBe(2);
      expect(reimportJob.stats.rows_imported).toBe(2);
      expect(reimportJob.stats.files_rehosted).toBe(1);
      expect(reimportJob.stats.relations_resolved).toBe(2);
      expect(reimportJob.stats.links_resolved).toBeGreaterThanOrEqual(2);

      // 6. Verify 100% content, hierarchy, relation, image & link preservation in Workspace B
      const targetBlocks = await db
        .selectFrom('block')
        .selectAll()
        .where('workspace_id', '=', wsTarget)
        .execute();

      const tEng = targetBlocks.find((b) => b.type === 'page' && b.title === 'Engineering');
      const tBackend = targetBlocks.find((b) => b.type === 'page' && b.title === 'Backend Guide');
      const tArch = targetBlocks.find((b) => b.type === 'page' && b.title === 'Architecture');
      const tProjDb = targetBlocks.find((b) => b.type === 'database' && b.title === 'Projects');
      const tTaskDb = targetBlocks.find((b) => b.type === 'database' && b.title === 'Tasks');
      const tProjRow = targetBlocks.find((b) => b.type === 'row' && b.title === 'Project Apollo');
      const tTaskRow = targetBlocks.find(
        (b) => b.type === 'row' && b.title === 'Build Export Mirror',
      );

      expect(tEng).toBeDefined();
      expect(tBackend).toBeDefined();
      expect(tArch).toBeDefined();
      expect(tProjDb).toBeDefined();
      expect(tTaskDb).toBeDefined();
      expect(tProjRow).toBeDefined();
      expect(tTaskRow).toBeDefined();

      // Exact hierarchy preserved
      expect(tBackend!.parent_id).toBe(tEng!.id);
      expect(tProjDb!.parent_id).toBe(tEng!.id);
      expect(tTaskDb!.parent_id).toBe(tEng!.id);
      expect(tProjRow!.parent_id).toBe(tProjDb!.id);
      expect(tTaskRow!.parent_id).toBe(tTaskDb!.id);

      // Custom frontmatter properties preserved
      expect(tEng!.properties).toMatchObject({ team: 'Core' });
      expect(tBackend!.properties).toMatchObject({ tier: 'P0' });

      // Task Points numeric property preserved
      const targetProps = await db
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', wsTarget)
        .execute();
      const tPointsProp = targetProps.find((p) => p.name === 'Points');
      expect(tPointsProp).toBeDefined();
      expect((tTaskRow!.properties as Record<string, unknown>)[tPointsProp!.id]).toBe(8);

      // 2-way relation edges preserved & pointing to Workspace B's new row IDs
      const targetRelEdges = await db
        .selectFrom('relation_edge')
        .selectAll()
        .where('workspace_id', '=', wsTarget)
        .execute();
      expect(
        targetRelEdges.some(
          (e) => e.source_row_id === tTaskRow!.id && e.target_row_id === tProjRow!.id,
        ),
      ).toBe(true);
      expect(
        targetRelEdges.some(
          (e) => e.source_row_id === tProjRow!.id && e.target_row_id === tTaskRow!.id,
        ),
      ).toBe(true);

      // Internal [[wikilinks]] preserved in Workspace B's `link` table
      const targetLinks = await db
        .selectFrom('link')
        .selectAll()
        .where('workspace_id', '=', wsTarget)
        .execute();
      expect(
        targetLinks.some(
          (l) =>
            l.source_block_id === tBackend!.id &&
            l.target_block_id === tArch!.id &&
            l.kind === 'wikilink',
        ),
      ).toBe(true);
      expect(
        targetLinks.some(
          (l) =>
            l.source_block_id === tTaskRow!.id &&
            l.target_block_id === tBackend!.id &&
            l.kind === 'wikilink',
        ),
      ).toBe(true);

      // Backend Guide blocks (heading, paragraph+mention, callout, bookmarkBlock, imageBlock) preserved
      const tBackendDocRow = await db
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('block_id', '=', tBackend!.id)
        .executeTakeFirstOrThrow();
      const tBackendYDoc = new Y.Doc();
      Y.applyUpdate(tBackendYDoc, new Uint8Array(tBackendDocRow.snapshot));
      const tFrag = tBackendYDoc.getXmlFragment('prosemirror');
      const tNodeNames: string[] = [];
      for (let i = 0; i < tFrag.length; i += 1) {
        const node = tFrag.get(i);
        if (node instanceof Y.XmlElement) tNodeNames.push(node.nodeName);
      }
      expect(tNodeNames).toEqual(
        expect.arrayContaining(['heading', 'paragraph', 'callout', 'bookmarkBlock', 'imageBlock']),
      );

      // Image re-hosted into Workspace B's BlobStore with identical SHA-256
      const targetBlobs = await db
        .selectFrom('blob_asset')
        .selectAll()
        .where('workspace_id', '=', wsTarget)
        .execute();
      expect(targetBlobs).toHaveLength(1);
      expect(targetBlobs[0]!.sha256).toBe(TINY_PNG_SHA256);
    } finally {
      await app.close();
    }
  });
});
