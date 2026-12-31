// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  createYessonExtensions,
  Editor,
  filterSlashCommands,
  inferFileMimeType,
  isNotionClipboardHtml,
  isUuidV7,
  parseCsvToSimpleTable,
  parseHtmlToBlocks,
  parseMarkdownToBlocks,
  resolveEmbedProvider,
  SLASH_MENU_COMMANDS,
  type UploadedMediaAsset,
} from './index.js';

function createTestEditor(
  options: { onUploadFile?: (file: File) => Promise<UploadedMediaAsset> } = {},
) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = new Editor({
    element: el,
    extensions: createYessonExtensions({
      ...(options.onUploadFile ? { onUploadFile: options.onUploadFile } : {}),
    }),
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    },
  });
  return {
    editor,
    cleanup: () => {
      editor.destroy();
      el.remove();
    },
  };
}

describe('P-M01-04: Media Blocks, Embeds & Smart Paste Conversion', () => {
  it('supports all 7 Media & Embed blocks with stable UUIDv7 blockIds and Slash Menu entries', () => {
    const mediaSlashCommands = SLASH_MENU_COMMANDS.filter((c) => c.category === 'Media & Embeds');
    expect(mediaSlashCommands.map((c) => c.id)).toEqual([
      'image',
      'video',
      'audio',
      'file',
      'pdf',
      'bookmark',
      'embed',
      'html',
    ]);
    expect(filterSlashCommands('youtube')[0]?.id).toBe('embed');
    // R1: strictly zero AI commands
    expect(SLASH_MENU_COMMANDS.some((c) => /\bai\b/i.test(c.label))).toBe(false);

    const { editor, cleanup } = createTestEditor();
    try {
      const appendAtEnd = (fn: () => void) => {
        editor.commands.setTextSelection(editor.state.doc.content.size);
        fn();
      };
      appendAtEnd(() =>
        editor.commands.insertImageBlock({
          src: '/internal/blobs/img-1',
          alt: 'Architecture Diagram',
          caption: 'Figure 1',
          width: 75,
          alignment: 'right',
        }),
      );
      appendAtEnd(() =>
        editor.commands.insertVideoBlock({
          src: '/internal/blobs/vid-1',
          caption: 'Walkthrough',
          width: 80,
        }),
      );
      appendAtEnd(() =>
        editor.commands.insertAudioBlock({
          src: '/internal/blobs/aud-1',
          title: 'Voice Note',
          caption: 'Standup clip',
        }),
      );
      appendAtEnd(() =>
        editor.commands.insertFileBlock({
          src: '/internal/blobs/file-1',
          filename: 'spec.zip',
          mimeType: 'application/zip',
          byteSize: 20480,
        }),
      );
      appendAtEnd(() =>
        editor.commands.insertPdfBlock({
          src: '/internal/blobs/pdf-1',
          filename: 'whitepaper.pdf',
          height: 600,
        }),
      );
      appendAtEnd(() =>
        editor.commands.insertBookmarkBlock({
          url: 'https://example.com/article',
          title: 'Example Article',
          description: 'Great read',
          siteName: 'Example',
        }),
      );
      appendAtEnd(() =>
        editor.commands.insertEmbedBlock({
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        }),
      );

      const types: string[] = [];
      editor.state.doc.descendants((node) => {
        if (
          [
            'imageBlock',
            'videoBlock',
            'audioBlock',
            'fileBlock',
            'pdfBlock',
            'bookmarkBlock',
            'embedBlock',
          ].includes(node.type.name)
        ) {
          types.push(node.type.name);
          expect(isUuidV7(String(node.attrs['blockId'] ?? ''))).toBe(true);
        }
        return true;
      });

      expect(types).toEqual([
        'imageBlock',
        'videoBlock',
        'audioBlock',
        'fileBlock',
        'pdfBlock',
        'bookmarkBlock',
        'embedBlock',
      ]);

      const html = editor.getHTML();
      expect(html).toContain('data-type="image-block"');
      expect(html).toContain('data-alignment="right"');
      expect(html).toContain('data-type="video-block"');
      expect(html).toContain('data-type="audio-block"');
      expect(html).toContain('data-type="file-block"');
      expect(html).toContain('20.0 KB');
      expect(html).toContain('data-type="pdf-block"');
      expect(html).toContain('Open original');
      expect(html).toContain('data-type="bookmark-block"');
      expect(html).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
      expect(html).toContain(
        'sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"',
      );
    } finally {
      cleanup();
    }
  });

  it('resolves sandboxed embed URLs for all required providers and blocks unsafe schemes', () => {
    expect(resolveEmbedProvider('https://youtu.be/dQw4w9WgXcQ')).toMatchObject({
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    });
    expect(resolveEmbedProvider('https://www.figma.com/design/abc123/Yesson-UI')).toMatchObject({
      provider: 'figma',
    });
    expect(resolveEmbedProvider('https://miro.com/app/board/uXjV12345=/')).toMatchObject({
      provider: 'miro',
      embedUrl: 'https://miro.com/app/live-embed/uXjV12345%3D/',
    });
    expect(resolveEmbedProvider('https://docs.google.com/document/d/doc123/edit')).toMatchObject({
      provider: 'google_docs',
      embedUrl: 'https://docs.google.com/document/d/doc123/preview',
    });
    expect(resolveEmbedProvider('https://drive.google.com/file/d/file999/view')).toMatchObject({
      provider: 'google_drive',
      embedUrl: 'https://drive.google.com/file/d/file999/preview',
    });
    expect(resolveEmbedProvider('https://www.google.com/maps/place/Tokyo')).toMatchObject({
      provider: 'google_maps',
    });
    expect(resolveEmbedProvider('https://gist.github.com/octocat/1234567890')).toMatchObject({
      provider: 'github_gist',
      embedUrl: 'https://gist.github.com/octocat/1234567890.pibb',
    });
    expect(resolveEmbedProvider('https://www.loom.com/share/abc987def')).toMatchObject({
      provider: 'loom',
      embedUrl: 'https://www.loom.com/embed/abc987def',
    });
    expect(resolveEmbedProvider('https://codepen.io/team/pen/xyz789')).toMatchObject({
      provider: 'codepen',
      embedUrl: 'https://codepen.io/team/embed/xyz789?default-tab=result',
    });
    expect(resolveEmbedProvider('https://example.org/widget')).toMatchObject({
      provider: 'generic',
      embedUrl: 'https://example.org/widget',
    });

    // Reject unsafe schemes
    expect(resolveEmbedProvider('javascript:alert(1)')).toBeNull();
    expect(resolveEmbedProvider('data:text/html,<script>alert(1)</script>')).toBeNull();
  });

  it('converts Markdown paste fixtures into native Yesson blocks and GFM tables', () => {
    const md = [
      '# Release Plan',
      '',
      'Ship **zero-AI** parity with `BlobStore` and [docs](https://example.com).',
      '',
      '- [x] Upload endpoint',
      '- [ ] Smart paste',
      '',
      '> [!warning] Block private CIDRs',
      '',
      '| Service | Port |',
      '| --- | --- |',
      '| Postgres | 5432 |',
      '| Valkey | 6379 |',
      '',
      '![Diagram](https://example.com/arch.png)',
    ].join('\n');

    const blocks = parseMarkdownToBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'taskList',
      'callout',
      'simpleTable',
      'imageBlock',
    ]);
    expect(blocks[0]?.attrs?.['level']).toBe(1);
    expect(blocks[2]?.content).toHaveLength(2);
    expect(blocks[2]?.content?.[0]?.attrs?.['checked']).toBe(true);
    expect(blocks[3]?.attrs?.['color']).toBe('yellow');
    expect(blocks[4]?.content).toHaveLength(3);
    expect(blocks[5]?.attrs?.['src']).toBe('https://example.com/arch.png');
  });

  it('converts Web HTML and Notion clipboard fragments into native Yesson blocks and strips scripts', () => {
    const webHtml = `
      <div>
        <h2>Quarterly Metrics</h2>
        <p>Revenue grew <strong>strongly</strong> with <a href="https://example.com">report</a>.</p>
        <script>window.pwned = true;</script>
        <table>
          <thead><tr><th>Metric</th><th>Value</th></tr></thead>
          <tbody><tr><td>Latency</td><td>12ms</td></tr></tbody>
        </table>
        <img src="https://example.com/chart.png" alt="Chart" />
      </div>
    `;
    const webBlocks = parseHtmlToBlocks(webHtml);
    expect(webBlocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'simpleTable',
      'imageBlock',
    ]);
    expect(JSON.stringify(webBlocks)).not.toContain('pwned');

    const notionHtml = `
      <div class="notion-page-content">
        <div class="notion-callout-block" data-block-id="abc-1">
          <span role="img">🚀</span>
          <div>Launch checklist ready</div>
        </div>
        <div class="notion-to_do-block" data-checked="true">
          <input type="checkbox" checked /> Verify SSRF guard
        </div>
        <details class="notion-toggle-block" open>
          <summary>Advanced Notes</summary>
          <div>Details inside toggle</div>
        </details>
        <div class="notion-bookmark-block">
          <a href="https://example.com/spec">Yesson Spec</a>
        </div>
      </div>
    `;
    expect(isNotionClipboardHtml(notionHtml)).toBe(true);
    const notionBlocks = parseHtmlToBlocks(notionHtml);
    expect(notionBlocks.map((b) => b.type)).toEqual([
      'callout',
      'taskList',
      'toggle',
      'bookmarkBlock',
    ]);
    expect(notionBlocks[0]?.attrs?.['icon']).toBe('🚀');
    expect(notionBlocks[1]?.content?.[0]?.attrs?.['checked']).toBe(true);
    expect(notionBlocks[2]?.attrs?.['summary']).toBe('Advanced Notes');
    expect(notionBlocks[3]?.attrs?.['url']).toBe('https://example.com/spec');
  });

  it('converts CSV and TSV paste fixtures into SimpleTable while ignoring normal prose', () => {
    const csv = 'Name,Role,Location\n"Alice, PhD","Staff ""Core"" Eng",Tokyo\nBob,Designer,Berlin';
    const table = parseCsvToSimpleTable(csv);
    expect(table).not.toBeNull();
    expect(table?.type).toBe('simpleTable');
    expect(table?.attrs?.['hasHeaderRow']).toBe(true);
    expect(table?.content).toHaveLength(3);
    // Check quoted comma & escaped quote parsing
    const row2Cell1 = table?.content?.[1]?.content?.[0]?.content?.[0]?.content?.[0]?.text;
    const row2Cell2 = table?.content?.[1]?.content?.[1]?.content?.[0]?.content?.[0]?.text;
    expect(row2Cell1).toBe('Alice, PhD');
    expect(row2Cell2).toBe('Staff "Core" Eng');

    const tsv = 'Key\tValue\nmode\tlocal-first\nstorage\tlocal-fs';
    const tsvTable = parseCsvToSimpleTable(tsv);
    expect(tsvTable?.type).toBe('simpleTable');
    expect(tsvTable?.content).toHaveLength(3);

    // Normal prose with commas should NOT be treated as CSV
    const prose =
      'Hello world, this is a normal sentence with several words in it.\nAnd here is a second sentence, also written as normal prose for humans.';
    expect(parseCsvToSimpleTable(prose)).toBeNull();
  });

  it('automatically uploads pasted image files and updates the inserted imageBlock', async () => {
    const onUploadFile = vi.fn(async (file: File): Promise<UploadedMediaAsset> => ({
      id: '01950000-0000-7000-8000-000000000042',
      url: '/internal/blobs/01950000-0000-7000-8000-000000000042',
      filename: file.name,
      mimeType: file.type,
      byteSize: file.size,
    }));

    const { editor, cleanup } = createTestEditor({ onUploadFile });
    try {
      const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'screenshot.png', {
        type: 'image/png',
      });

      const pasteEvent = {
        clipboardData: {
          files: [pngFile],
          items: [],
          getData: () => '',
        },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;

      const handled = editor.view.someProp('handlePaste', (fn) =>
        fn(editor.view, pasteEvent, null as never),
      );
      expect(handled).toBe(true);
      expect(onUploadFile).toHaveBeenCalledTimes(1);

      // Wait for async upload promise to resolve and update the imageBlock attrs
      await new Promise((resolve) => setTimeout(resolve, 10));

      let foundImage: { src?: string; assetId?: string } | null = null;
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'imageBlock') {
          foundImage = {
            src: String(node.attrs['src'] ?? ''),
            assetId: String(node.attrs['assetId'] ?? ''),
          };
        }
        return true;
      });

      expect(foundImage).toEqual({
        src: '/internal/blobs/01950000-0000-7000-8000-000000000042',
        assetId: '01950000-0000-7000-8000-000000000042',
      });
    } finally {
      cleanup();
    }
  });

  it('infers extension MIME types on OS drops with empty file.type and batches multi-file drops (P-M22-04)', async () => {
    expect(inferFileMimeType({ name: 'capture.mkv', type: '' })).toBe('video/x-matroska');
    expect(inferFileMimeType({ name: 'hero.webp', type: '' })).toBe('image/webp');
    expect(inferFileMimeType({ name: 'track.flac', type: '' })).toBe('audio/flac');
    expect(inferFileMimeType({ name: 'handbook.pdf', type: '' })).toBe('application/pdf');

    let seq = 0;
    const onUploadFile = vi.fn(async (file: File): Promise<UploadedMediaAsset> => {
      seq += 1;
      const digest = String(seq).padStart(64, 'a');
      return {
        id: `local-blob-${digest}`,
        url: `local-blob://${digest}`,
        filename: file.name,
        mimeType: inferFileMimeType(file),
        byteSize: file.size,
      };
    });

    const { editor, cleanup } = createTestEditor({ onUploadFile });
    try {
      const files = [
        new File([new Uint8Array([1, 2, 3])], 'banner.webp', { type: '' }),
        new File([new Uint8Array([4, 5, 6])], 'clip.mkv', { type: '' }),
        new File([new Uint8Array([7, 8, 9])], 'voice.flac', { type: '' }),
        new File([new Uint8Array([10, 11])], 'spec.pdf', { type: '' }),
        new File([new Uint8Array([12, 13])], 'data.bin', { type: '' }),
      ];

      const dropEvent = {
        dataTransfer: { files },
        clientX: 100,
        clientY: 100,
        target: editor.view.dom,
        preventDefault: vi.fn(),
      } as unknown as DragEvent;

      const handled = editor.view.someProp('handleDrop', (fn) =>
        fn(editor.view, dropEvent, null as never, false),
      );
      expect(handled).toBe(true);
      expect(onUploadFile).toHaveBeenCalledTimes(5);

      await new Promise((resolve) => setTimeout(resolve, 15));

      const blockTypes: string[] = [];
      const srcs: string[] = [];
      editor.state.doc.descendants((node) => {
        if (
          ['imageBlock', 'videoBlock', 'audioBlock', 'pdfBlock', 'fileBlock'].includes(
            node.type.name,
          )
        ) {
          blockTypes.push(node.type.name);
          srcs.push(String(node.attrs['src'] ?? ''));
        }
        return true;
      });

      expect(blockTypes).toEqual([
        'imageBlock',
        'videoBlock',
        'audioBlock',
        'pdfBlock',
        'fileBlock',
      ]);
      expect(srcs.every((s) => s.startsWith('local-blob://'))).toBe(true);
    } finally {
      cleanup();
    }
  });
});
