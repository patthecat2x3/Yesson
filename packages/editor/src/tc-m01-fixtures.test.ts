import { createUuidV7 } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  compareDocumentStructure,
  computeLineDiff,
  createYessonSchema,
  docToMarkdown,
  docToStandaloneHtml,
  type JSONContent,
  markdownToDoc,
  parseMarkdownWithFrontmatter,
} from './index.js';

function p(text: string): JSONContent {
  return {
    type: 'paragraph',
    attrs: { blockId: createUuidV7() },
    content: text ? [{ type: 'text', text }] : [],
  };
}

function h(level: 1 | 2 | 3 | 4, text: string): JSONContent {
  return {
    type: 'heading',
    attrs: { blockId: createUuidV7(), level },
    content: [{ type: 'text', text }],
  };
}

function bullets(items: string[]): JSONContent {
  return {
    type: 'bulletList',
    attrs: { blockId: createUuidV7() },
    content: items.map((text) => ({
      type: 'listItem',
      attrs: { blockId: createUuidV7() },
      content: [p(text)],
    })),
  };
}

function ordered(items: string[], start = 1): JSONContent {
  return {
    type: 'orderedList',
    attrs: { blockId: createUuidV7(), ...(start !== 1 ? { start } : {}) },
    content: items.map((text) => ({
      type: 'listItem',
      attrs: { blockId: createUuidV7() },
      content: [p(text)],
    })),
  };
}

function todos(items: Array<[string, boolean]>): JSONContent {
  return {
    type: 'taskList',
    attrs: { blockId: createUuidV7() },
    content: items.map(([text, checked]) => ({
      type: 'taskItem',
      attrs: { blockId: createUuidV7(), checked },
      content: [p(text)],
    })),
  };
}

function table(rows: string[][], headerColumn = false): JSONContent {
  return {
    type: 'simpleTable',
    attrs: {
      blockId: createUuidV7(),
      headerRow: true,
      headerColumn,
      fitToWidth: true,
    },
    content: rows.map((cells) => ({
      type: 'simpleTableRow',
      content: cells.map((cell) => ({
        type: 'simpleTableCell',
        attrs: { backgroundColor: null },
        content: [p(cell)],
      })),
    })),
  };
}

function code(language: string, body: string): JSONContent {
  return {
    type: 'codeBlock',
    attrs: { blockId: createUuidV7(), language },
    content: [{ type: 'text', text: body }],
  };
}

function callout(icon: string, color: string, text: string): JSONContent {
  return {
    type: 'callout',
    attrs: { blockId: createUuidV7(), icon, color },
    content: [p(text)],
  };
}

function quote(text: string, size: 'standard' | 'large' = 'standard'): JSONContent {
  return {
    type: 'blockquote',
    attrs: { blockId: createUuidV7(), size },
    content: [p(text)],
  };
}

function toggle(summary: string, children: JSONContent[], open = true): JSONContent {
  return {
    type: 'toggle',
    attrs: { blockId: createUuidV7(), summary, open },
    content: children,
  };
}

function divider(): JSONContent {
  return { type: 'horizontalRule', attrs: { blockId: createUuidV7() } };
}

interface FixturePage {
  id: string;
  title: string;
  doc: JSONContent;
}

/**
 * Generates all 52 sanitized Notion page fixture patterns (FIX-PG-01..52)
 * cataloged in `05_QA/Test_Suites_Backlog.md` for TC-M01 parity verification.
 */
function build52FixturePages(): FixturePage[] {
  const fixtures: FixturePage[] = [
    {
      id: 'FIX-PG-01',
      title: 'Top-Level Studio Portal Hub',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Studio Portal Hub'),
          quote('Authoritative workspace entry point'),
          divider(),
          h(2, 'Quick Navigation'),
          ordered(['Design Docs', 'Architecture', 'QA Hub']),
          bullets(['Active Milestone', 'Backlog']),
          {
            type: 'childPage',
            attrs: {
              blockId: createUuidV7(),
              pageId: createUuidV7(),
              icon: '📘',
              title: 'Design Spec',
            },
          },
          {
            type: 'linkToPage',
            attrs: {
              blockId: createUuidV7(),
              targetPageId: createUuidV7(),
              title: 'Architecture Hub',
            },
          },
        ],
      },
    },
    {
      id: 'FIX-PG-02',
      title: 'QA Command Center Hub',
      doc: {
        type: 'doc',
        content: [
          h(1, 'QA Command Center'),
          quote('Zero P0/P1 regressions allowed'),
          code('powershell', 'pnpm typecheck; pnpm lint; pnpm test'),
          table([
            ['Suite', 'Target', 'Status'],
            ['TC-M00', 'Foundations', 'PASS'],
            ['TC-M01', 'Editor & Pages', 'ACTIVE'],
          ]),
          divider(),
        ],
      },
    },
    {
      id: 'FIX-PG-03',
      title: 'Mega Milestone Tracker (91 To-Dos)',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Mega Milestone Tracker'),
          h(2, 'Checklist Rollup'),
          todos(
            Array.from({ length: 91 }, (_, idx) => [
              `Milestone task item #${idx + 1} verification`,
              idx % 2 === 0,
            ]),
          ),
          divider(),
          table([
            ['Milestone', 'Budget', 'Actual'],
            ['MS-00', '< 200 ms', '79.56 ms'],
            ['MS-01', '>= 60 FPS', '0.92 ms P95'],
          ]),
        ],
      },
    },
    {
      id: 'FIX-PG-04',
      title: 'Operations & Continuity Hub',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Operations & Continuity'),
          quote('Follow R1-R4 strictly on every run'),
          code('text', '[Web SPA] --> [Fastify API] --> [PostgreSQL + Yjs]'),
          divider(),
          h(2, 'Session Rules'),
          ordered(['One Prompt ID per chat', 'Zero routine subagents', 'Auto-push main + vault']),
        ],
      },
    },
    {
      id: 'FIX-PG-05',
      title: 'Mathematical Balancing Reference',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Balancing Formulas'),
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: [
              { type: 'text', text: 'Effective DPS is ' },
              { type: 'inlineEquation', attrs: { latex: 'D = b \\cdot (1 + r)^n' } },
              { type: 'text', text: ' across tiers.' },
            ],
          },
          {
            type: 'blockEquation',
            attrs: { blockId: createUuidV7(), latex: '\\sum_{i=1}^{k} w_i x_i' },
          },
          table([
            ['Tier', 'Base', 'Multiplier'],
            ['T1', '10', '1.0'],
            ['T2', '25', '1.5'],
          ]),
        ],
      },
    },
    {
      id: 'FIX-PG-06',
      title: 'Team Workspace Sub-Hub',
      doc: {
        type: 'doc',
        content: [
          h(2, 'Team Overview'),
          callout('📌', 'blue', 'Weekly review cadence every Friday'),
          table([
            ['Owner', 'Area'],
            ['Engineering', 'Editor Core'],
            ['QA', 'Parity Matrix'],
          ]),
          code('json', '{"workspace":"yesson","zeroAi":true}'),
        ],
      },
    },
    {
      id: 'FIX-PG-07',
      title: 'Integration Embed Hub',
      doc: {
        type: 'doc',
        content: [
          h(1, 'External Integrations'),
          {
            type: 'embedBlock',
            attrs: {
              blockId: createUuidV7(),
              url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
              provider: 'youtube',
              height: 420,
            },
          },
          {
            type: 'bookmarkBlock',
            attrs: {
              blockId: createUuidV7(),
              url: 'https://yesson.dev',
              title: 'Yesson Docs',
              description: 'Open workspace platform',
              siteName: 'Yesson',
            },
          },
        ],
      },
    },
    {
      id: 'FIX-PG-08',
      title: 'Deep-Heading Research Space (H1-H4)',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Research Space'),
          h(2, 'Section Alpha'),
          h(3, 'Subsection Beta'),
          h(4, 'Deep Heading Four A'),
          p('Dense technical analysis paragraph with structured findings.'),
          h(4, 'Deep Heading Four B'),
          h(4, 'Deep Heading Four C'),
        ],
      },
    },
    {
      id: 'FIX-PG-09',
      title: 'Visual QA Notes with Interleaved PNGs',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Visual QA Notes'),
          ordered(['Open landing view', 'Verify header contrast']),
          {
            type: 'imageBlock',
            attrs: {
              blockId: createUuidV7(),
              src: '/api/internal/blobs/img-1.png',
              caption: 'Header screenshot',
              alignment: 'center',
              width: null,
            },
          },
          ordered(['Inspect mobile breakpoint', 'Confirm dark mode'], 3),
          {
            type: 'imageBlock',
            attrs: {
              blockId: createUuidV7(),
              src: '/api/internal/blobs/img-2.png',
              caption: 'Dark mode check',
              alignment: 'left',
              width: 480,
            },
          },
        ],
      },
    },
    {
      id: 'FIX-PG-10',
      title: 'Archived Reference with PDF Attachment',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Archived Reference'),
          divider(),
          bullets(['Specification v1.0', 'Signed parity checklist']),
          {
            type: 'fileBlock',
            attrs: {
              blockId: createUuidV7(),
              src: '/api/internal/blobs/spec.pdf',
              filename: 'spec.pdf',
              mimeType: 'application/pdf',
              byteSize: 40960,
            },
          },
          {
            type: 'pdfBlock',
            attrs: {
              blockId: createUuidV7(),
              src: '/api/internal/blobs/spec.pdf',
              filename: 'spec.pdf',
            },
          },
        ],
      },
    },
  ];

  // FIX-PG-11..40: Diverse DB row pages, defect tickets, specs, ADRs, runbooks
  for (let n = 11; n <= 40; n += 1) {
    const id = `FIX-PG-${String(n).padStart(2, '0')}`;
    fixtures.push({
      id,
      title: `Sanitized Workspace Fixture ${id}`,
      doc: {
        type: 'doc',
        content: [
          h(1, `Document ${id}`),
          p(`Structured specification content for ${id} covering headings, lists, and tables.`),
          h(2, 'Details'),
          bullets([`Requirement A for ${id}`, `Requirement B for ${id}`]),
          todos([
            [`Verify ${id} round-trip`, true],
            [`Verify ${id} HTML export`, false],
          ]),
          table([
            ['Field', 'Value'],
            ['Fixture', id],
            ['Parity', 'Verified'],
          ]),
          quote(`Key invariant for ${id}`, n % 3 === 0 ? 'large' : 'standard'),
          divider(),
        ],
      },
    });
  }

  // FIX-PG-41..52: Parity Stress fixtures
  fixtures.push(
    {
      id: 'FIX-PG-41',
      title: 'Multi-Column Dashboard Layout',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Dashboard'),
          {
            type: 'columnList',
            attrs: { blockId: createUuidV7() },
            content: [
              {
                type: 'column',
                attrs: { blockId: createUuidV7(), width: 35 },
                content: [callout('💡', 'yellow', 'Left column note')],
              },
              {
                type: 'column',
                attrs: { blockId: createUuidV7(), width: 65 },
                content: [
                  todos([
                    ['Column task A', true],
                    ['Column task B', false],
                  ]),
                ],
              },
            ],
          },
        ],
      },
    },
    {
      id: 'FIX-PG-42',
      title: 'Deeply Nested Toggle & Toggle Headings',
      doc: {
        type: 'doc',
        content: [
          {
            type: 'toggleHeading',
            attrs: { blockId: createUuidV7(), level: 1, open: true, summary: 'Toggle H1 Root' },
            content: [
              toggle('Level 2 Toggle', [
                toggle('Level 3 Toggle', [
                  toggle('Level 4 Toggle', [
                    toggle('Level 5 Leaf', [p('Deeply nested leaf content')]),
                  ]),
                ]),
              ]),
            ],
          },
        ],
      },
    },
    {
      id: 'FIX-PG-43',
      title: 'Tabbed / Grouped Sections Page',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Sectioned Overview'),
          {
            type: 'tabsBlock',
            attrs: { blockId: createUuidV7(), activeTabId: 'tab-overview' },
            content: [
              {
                type: 'tabPanel',
                attrs: {
                  blockId: createUuidV7(),
                  tabId: 'tab-overview',
                  label: 'Overview',
                  icon: '📊',
                },
                content: [
                  callout('📊', 'green', 'Panel 1 metrics summary'),
                  table([
                    ['Metric', 'Value'],
                    ['Latency', '12ms'],
                  ]),
                ],
              },
              {
                type: 'tabPanel',
                attrs: {
                  blockId: createUuidV7(),
                  tabId: 'tab-checklist',
                  label: 'Checklist',
                },
                content: [todos([['Tab checklist item', true]])],
              },
            ],
          },
        ],
      },
    },
    {
      id: 'FIX-PG-44',
      title: 'Synced Block Source & Multi-Page Reference',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Synced Block Page'),
          {
            type: 'syncedBlock',
            attrs: { blockId: createUuidV7(), syncGroupId: createUuidV7(), isOriginal: true },
            content: [p('Authoritative synced paragraph shared across pages')],
          },
        ],
      },
    },
    {
      id: 'FIX-PG-45',
      title: 'Styled Simple Table Showcase',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Styled Table'),
          table(
            [
              ['Header A', 'Header B', 'Header C'],
              ['Row 1A', 'Row 1B', 'Row 1C'],
              ['Row 2A', 'Row 2B', 'Row 2C'],
            ],
            true,
          ),
        ],
      },
    },
    {
      id: 'FIX-PG-46',
      title: 'Rich-Text & Color Palette Matrix',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Color & Mark Matrix'),
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: [
              { type: 'text', text: 'BoldText', marks: [{ type: 'bold' }] },
              { type: 'text', text: ' ' },
              { type: 'text', text: 'ItalicText', marks: [{ type: 'italic' }] },
              { type: 'text', text: ' ' },
              { type: 'text', text: 'Underlined', marks: [{ type: 'underline' }] },
              { type: 'text', text: ' ' },
              { type: 'text', text: 'Struck', marks: [{ type: 'strike' }] },
              { type: 'text', text: ' ' },
              { type: 'text', text: 'code_id', marks: [{ type: 'code' }] },
              { type: 'text', text: ' ' },
              {
                type: 'text',
                text: 'BlueOnYellow',
                marks: [
                  {
                    type: 'notionColor',
                    attrs: { textColor: 'blue', backgroundColor: 'yellow_background' },
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      id: 'FIX-PG-47',
      title: 'LaTeX Math & Mermaid Diagram Page',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Math & Diagrams'),
          { type: 'blockEquation', attrs: { blockId: createUuidV7(), latex: 'E = mc^2' } },
          code('mermaid', 'graph LR\n  A[Start] --> B[End]'),
        ],
      },
    },
    {
      id: 'FIX-PG-48',
      title: 'Full Media & Embed Gallery',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Media Gallery'),
          {
            type: 'imageBlock',
            attrs: {
              blockId: createUuidV7(),
              src: 'https://cdn.example.com/a.png',
              caption: 'Diagram',
              alignment: 'center',
              width: null,
            },
          },
          {
            type: 'videoBlock',
            attrs: {
              blockId: createUuidV7(),
              src: 'https://cdn.example.com/demo.mp4',
              caption: 'Demo',
              provider: 'upload',
            },
          },
          {
            type: 'audioBlock',
            attrs: {
              blockId: createUuidV7(),
              src: 'https://cdn.example.com/clip.mp3',
              caption: 'Voice note',
            },
          },
          {
            type: 'pdfBlock',
            attrs: {
              blockId: createUuidV7(),
              src: 'https://cdn.example.com/doc.pdf',
              filename: 'doc.pdf',
            },
          },
          {
            type: 'bookmarkBlock',
            attrs: {
              blockId: createUuidV7(),
              url: 'https://example.org',
              title: 'Example',
              description: 'Bookmark',
              siteName: 'Example',
            },
          },
          {
            type: 'embedBlock',
            attrs: {
              blockId: createUuidV7(),
              url: 'https://codepen.io/team/pen/abc',
              provider: 'codepen',
              height: 360,
            },
          },
        ],
      },
    },
    {
      id: 'FIX-PG-49',
      title: 'Navigation & Structural Blocks',
      doc: {
        type: 'doc',
        content: [
          { type: 'breadcrumb', attrs: { blockId: createUuidV7() } },
          { type: 'tableOfContents', attrs: { blockId: createUuidV7() } },
          h(1, 'Section One'),
          h(2, 'Section Two'),
          divider(),
          {
            type: 'linkToPage',
            attrs: { blockId: createUuidV7(), targetPageId: createUuidV7(), title: 'Sibling Page' },
          },
        ],
      },
    },
    {
      id: 'FIX-PG-50',
      title: 'Discussion & Review Notes Page',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Review Notes'),
          p('Paragraph prepared for inline discussion threads in MS-04.'),
          quote('Resolved design review decision'),
        ],
      },
    },
    {
      id: 'FIX-PG-51',
      title: 'Database Hub Reference Page',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Projects & Tasks Hub'),
          p('Linked database views container stub for MS-03.'),
          table([
            ['Task', 'Status'],
            ['Ship MS-01', 'Done'],
          ]),
        ],
      },
    },
    {
      id: 'FIX-PG-52',
      title: 'Zero-AI Safe Downgrade Verification Page',
      doc: {
        type: 'doc',
        content: [
          h(1, 'Import Parity Verification'),
          callout('ℹ️', 'gray', 'Unsupported Notion AI block safely downgraded to callout (R1)'),
          p('All non-AI content preserved with zero data loss.'),
        ],
      },
    },
  );

  return fixtures;
}

describe('TC-M01 — Canonical Markdown Codec, HTML Export & 52 Notion Page Fixtures', () => {
  const schema = createYessonSchema();
  const fixtures = build52FixturePages();

  it('validates, round-trips Markdown (100% fidelity), and exports HTML for all 52 Notion fixtures (FIX-PG-01..52)', () => {
    expect(fixtures).toHaveLength(52);

    for (const fixture of fixtures) {
      // 1. Validate against live ProseMirror/Tiptap schema
      const pmNode = schema.nodeFromJSON(fixture.doc);
      expect(pmNode.childCount).toBeGreaterThan(0);

      // 2. Round-trip through Canonical Markdown codec
      const md = docToMarkdown(fixture.doc);
      const reparsed = markdownToDoc(md);
      const report = compareDocumentStructure(fixture.doc, reparsed);
      expect(
        report.accuracyPercent,
        `${fixture.id} (${fixture.title}) mismatch at ${report.mismatches.join(',')}`,
      ).toBe(100);

      // 3. Export standalone HTML5
      const exported = docToStandaloneHtml(fixture.doc, { title: fixture.title });
      expect(exported.html).toContain('<!DOCTYPE html>');
      expect(exported.html).toContain(fixture.title.replace(/&/g, '&amp;'));
    }
  });

  it('round-trips YAML frontmatter, inline [[wikilinks]], ^block-id suffixes, and Obsidian callouts', () => {
    const bid1 = createUuidV7();
    const bid2 = createUuidV7();
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { blockId: bid1, level: 2 },
          content: [{ type: 'text', text: 'Architecture Notes' }],
        },
        {
          type: 'paragraph',
          attrs: { blockId: bid2 },
          content: [
            { type: 'text', text: 'See ' },
            {
              type: 'text',
              text: 'System Architecture',
              marks: [{ type: 'link', attrs: { href: 'yesson://page/System%20Architecture' } }],
            },
            { type: 'text', text: ' for details.' },
          ],
        },
      ],
    };

    const md = docToMarkdown(doc, {
      frontmatter: {
        id: bid1,
        title: 'My Page',
        font: 'serif',
        small_text: true,
        full_width: false,
        tags: ['architecture', 'ms-01'],
      },
      includeBlockIds: true,
    });

    expect(md).toContain('---\n');
    expect(md).toContain('font: serif');
    expect(md).toContain('[[System Architecture]]');
    expect(md).toContain(`^${bid1}`);
    expect(md).toContain(`^${bid2}`);

    const parsed = parseMarkdownWithFrontmatter(md);
    expect(parsed.frontmatter.title).toBe('My Page');
    expect(parsed.frontmatter.font).toBe('serif');
    expect(parsed.frontmatter.small_text).toBe(true);
    expect(parsed.frontmatter.tags).toEqual(['architecture', 'ms-01']);
    expect(parsed.doc.content?.[0]?.attrs?.['blockId']).toBe(bid1);
    expect(parsed.doc.content?.[1]?.attrs?.['blockId']).toBe(bid2);

    // Obsidian callout syntax parses cleanly into Yesson callout
    const obsDoc = markdownToDoc('> [!warning] Watch out for circular moves');
    expect(obsDoc.content?.[0]?.type).toBe('callout');
    expect(obsDoc.content?.[0]?.attrs?.['icon']).toBe('⚠️');
    expect(obsDoc.content?.[0]?.attrs?.['color']).toBe('yellow');
  });

  it('exports standalone HTML with both linked and bundled asset modes and escapes XSS', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        p('<script>alert("xss")</script> Safe text'),
        {
          type: 'imageBlock',
          attrs: {
            blockId: createUuidV7(),
            src: '/api/internal/blobs/abc123',
            caption: 'Hero',
            alignment: 'center',
            width: null,
          },
        },
      ],
    };

    const linked = docToStandaloneHtml(doc, {
      title: 'Export Test',
      font: 'mono',
      smallText: true,
      fullWidth: true,
      assetMode: 'linked',
    });
    expect(linked.html).not.toContain('<script>alert');
    expect(linked.html).toContain('&lt;script&gt;alert');
    expect(linked.assets).toHaveLength(1);
    expect(linked.assets[0]?.resolvedUrl).toBe('/api/internal/blobs/abc123');

    const bundled = docToStandaloneHtml(doc, {
      title: 'Export Bundled',
      assetMode: 'bundled',
      assetMap: {
        '/api/internal/blobs/abc123': 'data:image/png;base64,iVBORw0KGgo=',
      },
    });
    expect(bundled.html).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(bundled.assets[0]?.resolvedUrl).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('computes accurate line diffs for Page History snapshots', () => {
    const diff = computeLineDiff('# Title\nOld line\nKeep me', '# Title\nNew line\nKeep me');
    expect(diff).toEqual([
      { kind: 'context', text: '# Title' },
      { kind: 'removed', text: 'Old line' },
      { kind: 'added', text: 'New line' },
      { kind: 'context', text: 'Keep me' },
    ]);
  });
});
