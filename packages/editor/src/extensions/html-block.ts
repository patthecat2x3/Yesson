import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUuidV7 } from '@yesson/contracts';
import { createAtomDeleteShortcuts } from './image-block.js';

export type HtmlBlockViewMode = 'preview' | 'code' | 'split';

export interface HtmlBlockAttributes {
  html: string;
  title: string;
  viewMode: HtmlBlockViewMode;
  height: number;
  preset: string;
  blockId?: string | null;
}

export interface HtmlBlockPreset {
  id: 'slides' | 'dashboard' | 'report' | 'explainer' | 'prototype' | 'game';
  label: string;
  description: string;
  html: string;
}

/**
 * STRICT iframe sandbox isolation for `/html` blocks (NON-NEGOTIABLE per R1 & P-M07-03):
 * NEVER includes `allow-same-origin`, `allow-top-navigation`, or `allow-modals`.
 * Opaque `null` origin guarantees scripts inside `/html` cannot read `window.parent.document`,
 * `document.cookie`, or `window.localStorage`.
 */
export const HTML_BLOCK_IFRAME_SANDBOX = 'allow-scripts allow-forms allow-popups';
export const HTML_BLOCK_IFRAME_REFERRER = 'no-referrer' as const;

/**
 * 6 deterministic, zero-AI interactive starter presets matching Notion's `/html` block catalog.
 */
export const HTML_BLOCK_PRESETS: readonly HtmlBlockPreset[] = [
  {
    id: 'slides',
    label: 'Slides',
    description: 'Interactive slide deck with navigation controls',
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #191919; color: #f4f4f2; display: flex; flex-direction: column; height: 100vh; }
  .stage { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: 32px 40px; }
  h1 { margin: 0 0 12px; font-size: 28px; }
  p { margin: 0; color: #b5b5b0; font-size: 16px; line-height: 1.5; max-width: 560px; }
  .bar { display: flex; align-items: center; justify-content: space-between; padding: 12px 20px; border-top: 1px solid rgba(255,255,255,0.1); background: #202020; }
  button { background: #2383e2; color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; font-size: 13px; cursor: pointer; }
  button:disabled { opacity: 0.4; cursor: default; }
  .meta { font-size: 12px; color: #9b9b9b; }
</style>
</head>
<body>
  <div class="stage">
    <h1 id="title"></h1>
    <p id="body"></p>
  </div>
  <div class="bar">
    <button id="prev" type="button">Previous</button>
    <span class="meta" id="counter"></span>
    <button id="next" type="button">Next</button>
  </div>
  <script>
    const slides = [
      { title: '1. Overview', body: 'Use this interactive slide deck directly inside your workspace page.' },
      { title: '2. Key Milestones', body: 'Every slide runs inside a strictly sandboxed iframe with zero host access.' },
      { title: '3. Next Steps', body: 'Edit the HTML code or download this standalone deck at any time.' }
    ];
    let idx = 0;
    function render() {
      document.getElementById('title').textContent = slides[idx].title;
      document.getElementById('body').textContent = slides[idx].body;
      document.getElementById('counter').textContent = (idx + 1) + ' / ' + slides.length;
      document.getElementById('prev').disabled = idx === 0;
      document.getElementById('next').disabled = idx === slides.length - 1;
    }
    document.getElementById('prev').onclick = () => { if (idx > 0) { idx--; render(); } };
    document.getElementById('next').onclick = () => { if (idx < slides.length - 1) { idx++; render(); } };
    render();
  </script>
</body>
</html>`,
  },
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'KPI metrics grid and filterable SVG chart',
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; color: #37352f; }
  .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 16px; }
  .card { border: 1px solid #e6e5e2; border-radius: 8px; padding: 12px; }
  .label { font-size: 11px; color: #787774; text-transform: uppercase; letter-spacing: 0.04em; }
  .val { font-size: 22px; font-weight: 700; margin-top: 4px; }
  .pills button { border: 1px solid #e0dfdc; background: #fff; color: #37352f; border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer; margin-left: 6px; }
  .pills button.active { background: #2383e2; color: #fff; border-color: #2383e2; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 110px; padding: 12px; border: 1px solid #e6e5e2; border-radius: 8px; }
  .bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; justify-content: flex-end; }
  .bar { width: 100%; background: #2383e2; border-radius: 4px 4px 0 0; transition: height 180ms ease; }
  .bar-lbl { font-size: 11px; color: #787774; }
</style>
</head>
<body>
  <div class="top">
    <strong>Quarterly Metrics</strong>
    <div class="pills">
      <button type="button" class="active" data-q="q1">Q1</button>
      <button type="button" data-q="q2">Q2</button>
    </div>
  </div>
  <div class="kpis">
    <div class="card"><div class="label">Velocity</div><div class="val" id="k1">94%</div></div>
    <div class="card"><div class="label">Uptime</div><div class="val" id="k2">99.98%</div></div>
    <div class="card"><div class="label">Cycle Time</div><div class="val" id="k3">1.8d</div></div>
  </div>
  <div class="bars" id="bars"></div>
  <script>
    const datasets = {
      q1: { kpis: ['94%', '99.98%', '1.8d'], bars: [['Jan', 62], ['Feb', 78], ['Mar', 94]] },
      q2: { kpis: ['98%', '99.99%', '1.4d'], bars: [['Apr', 84], ['May', 91], ['Jun', 98]] }
    };
    function draw(key) {
      const d = datasets[key];
      document.getElementById('k1').textContent = d.kpis[0];
      document.getElementById('k2').textContent = d.kpis[1];
      document.getElementById('k3').textContent = d.kpis[2];
      const host = document.getElementById('bars');
      host.innerHTML = d.bars.map(([m, v]) => '<div class="bar-col"><div class="bar" style="height:' + v + '%"></div><div class="bar-lbl">' + m + ' (' + v + ')</div></div>').join('');
      document.querySelectorAll('.pills button').forEach(b => b.classList.toggle('active', b.dataset.q === key));
    }
    document.querySelectorAll('.pills button').forEach(b => b.onclick = () => draw(b.dataset.q));
    draw('q1');
  </script>
</body>
</html>`,
  },
  {
    id: 'report',
    label: 'Report',
    description: 'Executive summary with collapsible sections',
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, sans-serif; color: #37352f; background: #fff; }
  h2 { margin: 0 0 6px; font-size: 20px; }
  .sub { color: #787774; font-size: 13px; margin-bottom: 16px; }
  details { border: 1px solid #e6e5e2; border-radius: 8px; padding: 10px 14px; margin-bottom: 10px; }
  summary { font-weight: 600; cursor: pointer; font-size: 14px; }
  p { margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: #55534e; }
</style>
</head>
<body>
  <h2>Architecture Readiness Report</h2>
  <div class="sub">Status: On Track · Updated Today</div>
  <details open>
    <summary>1. Reliability Highlights</summary>
    <p>All core services passed load testing with zero dropped operations and deterministic recovery.</p>
  </details>
  <details>
    <summary>2. Performance Budget</summary>
    <p>5,000-block editing remains locked at 60 FPS with active JS heap well under budget.</p>
  </details>
</body>
</html>`,
  },
  {
    id: 'explainer',
    label: 'Explainer',
    description: 'Interactive step-by-step concept walkthrough',
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: #f7f7f5; color: #37352f; }
  .steps { display: flex; gap: 8px; margin-bottom: 16px; }
  .step { flex: 1; padding: 8px; border-radius: 6px; border: 1px solid #deddd9; background: #fff; cursor: pointer; font-size: 12px; font-weight: 600; }
  .step.active { border-color: #2383e2; background: #e7f3f8; color: #1d5fa3; }
  .box { background: #fff; border: 1px solid #e6e5e2; border-radius: 8px; padding: 18px; }
  h3 { margin: 0 0 8px; font-size: 16px; }
  p { margin: 0; font-size: 13px; line-height: 1.5; color: #55534e; }
</style>
</head>
<body>
  <div class="steps" id="steps"></div>
  <div class="box"><h3 id="h"></h3><p id="p"></p></div>
  <script>
    const items = [
      ['1. Capture', 'Author structured blocks directly in Yjs CRDT storage.'],
      ['2. Sync', 'Incremental updates broadcast deterministically to every collaborator.'],
      ['3. Export', 'Round-trip cleanly to canonical Markdown or standalone HTML5.']
    ];
    let cur = 0;
    function render() {
      document.getElementById('steps').innerHTML = items.map((it, i) => '<button class="step' + (i===cur?' active':'') + '" onclick="pick(' + i + ')">' + it[0] + '</button>').join('');
      document.getElementById('h').textContent = items[cur][0];
      document.getElementById('p').textContent = items[cur][1];
    }
    window.pick = (i) => { cur = i; render(); };
    render();
  </script>
</body>
</html>`,
  },
  {
    id: 'prototype',
    label: 'Prototype',
    description: 'Clickable interactive UI wireframe form',
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: #fff; color: #37352f; }
  form { max-width: 380px; margin: 0 auto; border: 1px solid #e6e5e2; border-radius: 10px; padding: 18px; display: flex; flex-direction: column; gap: 10px; }
  label { font-size: 12px; font-weight: 600; }
  input { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid #d7d6d2; border-radius: 6px; font-size: 13px; }
  button { background: #2383e2; color: #fff; border: 0; border-radius: 6px; padding: 8px 12px; font-size: 13px; font-weight: 600; cursor: pointer; }
  #out { font-size: 12px; color: #2b7a4b; min-height: 18px; }
</style>
</head>
<body>
  <form id="f">
    <strong>Interactive Feature Spec Form</strong>
    <label>Feature Name<input id="name" placeholder="e.g. Tabbed Container" required /></label>
    <button type="submit">Test Submission</button>
    <div id="out"></div>
  </form>
  <script>
    document.getElementById('f').onsubmit = (e) => {
      e.preventDefault();
      document.getElementById('out').textContent = 'Submitted prototype: ' + document.getElementById('name').value;
    };
  </script>
</body>
</html>`,
  },
  {
    id: 'game',
    label: 'Game',
    description: 'Self-contained HTML5 mini-game',
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: #191919; color: #f4f4f2; text-align: center; }
  .grid { display: grid; grid-template-columns: repeat(4, 60px); gap: 8px; justify-content: center; margin: 14px auto; }
  .tile { height: 60px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.14); background: #2a2a2a; color: #fff; font-size: 22px; cursor: pointer; }
  .tile.matched { background: #243d30; border-color: #529e72; }
  .meta { font-size: 12px; color: #9b9b9b; }
</style>
</head>
<body>
  <strong>Memory Match</strong>
  <div class="meta" id="moves">Moves: 0</div>
  <div class="grid" id="grid"></div>
  <script>
    const icons = ['🚀','⚡','🎯','🧩','🚀','⚡','🎯','🧩'];
    let open = [], matched = new Set(), moves = 0;
    function render() {
      document.getElementById('moves').textContent = matched.size === icons.length ? 'Won in ' + moves + ' moves!' : 'Moves: ' + moves;
      document.getElementById('grid').innerHTML = icons.map((ic, i) => {
        const show = open.includes(i) || matched.has(i);
        return '<button class="tile' + (matched.has(i)?' matched':'') + '" onclick="flip(' + i + ')">' + (show ? ic : '?') + '</button>';
      }).join('');
    }
    window.flip = (i) => {
      if (open.length === 2 || open.includes(i) || matched.has(i)) return;
      open.push(i); render();
      if (open.length === 2) {
        moves++;
        const [a, b] = open;
        if (icons[a] === icons[b]) { matched.add(a); matched.add(b); open = []; render(); }
        else { setTimeout(() => { open = []; render(); }, 450); }
      }
    };
    render();
  </script>
</body>
</html>`,
  },
];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    htmlBlock: {
      insertHtmlBlock: (attrs?: Partial<HtmlBlockAttributes>) => ReturnType;
      updateHtmlBlock: (pos: number, attrs: Partial<HtmlBlockAttributes>) => ReturnType;
    };
  }
}

function clampHtmlHeight(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 360;
  return Math.max(160, Math.min(1200, Math.round(num)));
}

/**
 * Interactive HTML / Custom Block (`/html`, P-M07-03):
 * Renders arbitrary HTML/CSS/JS inside a strictly sandboxed iframe
 * (`sandbox="allow-scripts allow-forms allow-popups"` + `referrerpolicy="no-referrer"`,
 * NEVER `allow-same-origin`). Zero AI prompt UI per `R1`.
 */
export const HtmlBlockNode = Node.create({
  name: 'htmlBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      html: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-html') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-html': String(attrs['html'] ?? ''),
        }),
      },
      title: {
        default: 'HTML Block',
        parseHTML: (el) => el.getAttribute('data-title') ?? 'HTML Block',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-title': String(attrs['title'] ?? 'HTML Block'),
        }),
      },
      viewMode: {
        default: 'preview',
        parseHTML: (el) => {
          const mode = el.getAttribute('data-view-mode');
          return mode === 'code' || mode === 'split' || mode === 'preview' ? mode : 'preview';
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-view-mode': String(attrs['viewMode'] ?? 'preview'),
        }),
      },
      height: {
        default: 360,
        parseHTML: (el) => clampHtmlHeight(el.getAttribute('data-height')),
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-height': String(clampHtmlHeight(attrs['height'])),
        }),
      },
      preset: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-preset') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => {
          const p = String(attrs['preset'] ?? '');
          return p.length > 0 ? { 'data-preset': p } : {};
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="html-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const html = String(node.attrs['html'] ?? '');
    const title = String(node.attrs['title'] ?? 'HTML Block');
    const height = clampHtmlHeight(node.attrs['height']);

    if (!html.trim()) {
      return [
        'div',
        mergeAttributes(HTMLAttributes, {
          'data-type': 'html-block',
          class: 'yesson-html-block',
        }),
        ['div', { class: 'yesson-html-empty-static' }, 'Create or upload HTML'],
      ];
    }

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'html-block',
        class: 'yesson-html-block',
      }),
      [
        'iframe',
        {
          title,
          srcdoc: html,
          sandbox: HTML_BLOCK_IFRAME_SANDBOX,
          referrerpolicy: HTML_BLOCK_IFRAME_REFERRER,
          style: `width: 100%; height: ${height}px; border: 0;`,
        },
      ],
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'html-block');
      dom.className = 'yesson-html-block';
      const fallbackPortalId = `html:${String(node.attrs['blockId'] || createUuidV7())}`;
      dom.setAttribute('data-html-portal-id', fallbackPortalId);
      dom.contentEditable = 'false';

      const syncDom = (n: ProseMirrorNode) => {
        const blockId = n.attrs['blockId'] as string | null | undefined;
        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
          dom.setAttribute('data-html-portal-id', `html:${blockId}`);
        }
        dom.setAttribute('data-title', String(n.attrs['title'] ?? 'HTML Block'));
        dom.setAttribute('data-view-mode', String(n.attrs['viewMode'] ?? 'preview'));
        dom.setAttribute('data-height', String(clampHtmlHeight(n.attrs['height'])));
      };

      syncDom(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== 'htmlBlock') return false;
          syncDom(updatedNode);
          return true;
        },
        stopEvent(event) {
          const target = event.target as HTMLElement | null;
          if (
            target &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.tagName === 'SELECT' ||
              target.isContentEditable)
          ) {
            return true;
          }
          if (event instanceof KeyboardEvent) {
            if (
              event.key === 'Backspace' ||
              event.key === 'Delete' ||
              event.key === 'ArrowUp' ||
              event.key === 'ArrowDown'
            ) {
              return false;
            }
          }
          if (target && (target.closest('button') || target.closest('[data-html-interactive]'))) {
            return true;
          }
          return false;
        },
        ignoreMutation: () => true,
      };
    };
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('htmlBlock'),

  addCommands() {
    return {
      insertHtmlBlock:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: attrs.blockId ?? createUuidV7(),
              html: attrs.html ?? '',
              title: attrs.title ?? 'HTML Block',
              viewMode: attrs.viewMode ?? 'preview',
              height: clampHtmlHeight(attrs.height ?? 360),
              preset: attrs.preset ?? '',
            },
          }),

      updateHtmlBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(attrs.height !== undefined ? { height: clampHtmlHeight(attrs.height) } : {}),
          };
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, nextAttrs));
          }
          return true;
        },
    };
  },
});
