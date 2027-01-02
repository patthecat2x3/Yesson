// @vitest-environment happy-dom
import {
  createDefaultTranslationConfig,
  createUuidV7,
  TRANSLATION_MAX_SEGMENT_CHARS,
  TRANSLATION_MAX_SEGMENTS,
  TRANSLATION_MAX_TOTAL_CHARS,
  type WorkspaceTranslationConfig,
} from '@yesson/contracts';
import fs from 'node:fs';
import path from 'node:path';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../lib/i18n/I18nProvider';
import { enUS } from '../lib/i18n/locales/en-US';
import { viVN } from '../lib/i18n/locales/vi-VN';
import {
  planTranslationRequests,
  translateTexts,
  translationErrorKey,
  useTranslationConfig,
  useTranslationConfigSync,
} from '../lib/translation';
import { TranslationPreviewModal } from './TranslationPreviewModal';
import { TranslationSettingsPanel } from './TranslationSettingsPanel';

const WORKSPACE_ID = createUuidV7();
const PAGE_ID = createUuidV7();
const USER_ID = createUuidV7();

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

let root: Root;
let container: HTMLElement;
let calls: Call[];
let config: WorkspaceTranslationConfig;
let role: string;
let failTranslate: { status: number; reason: string } | null;

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const requests = (suffix: string, method = 'POST') =>
  calls.filter((call) => call.method === method && call.path.endsWith(suffix));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls = [];
  role = 'workspace_owner';
  failTranslate = null;
  config = createDefaultTranslationConfig(WORKSPACE_ID);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      path: new URL(String(input), 'http://localhost').pathname,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Call['body']) : null,
    };
    calls.push(call);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (call.path.endsWith('/members')) return json({ results: [{ user_id: USER_ID, role }] });
    if (call.path.endsWith('/translation/test')) {
      return json({ ok: true, latency_ms: 12, sample: 'Xin chào', reason: null });
    }
    if (call.path.endsWith('/translation/translate')) {
      if (failTranslate) {
        return json(
          { message: 'Refused', details: { reason: failTranslate.reason } },
          failTranslate.status,
        );
      }
      const texts = call.body!['texts'] as string[];
      return json({
        translations: texts.map((text) => `<${text}>`),
        target_locale: call.body!['target_locale'],
      });
    }
    if (call.path.endsWith('/translation/config')) {
      if (call.method === 'PUT') {
        const { api_key: apiKey, ...rest } = call.body!;
        config = {
          ...config,
          ...(rest as Partial<WorkspaceTranslationConfig>),
          has_api_key: apiKey === undefined ? config.has_api_key : apiKey !== null,
        };
      }
      return json(config);
    }
    return json({});
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(node: ReactNode) {
  await act(async () => root.render(createElement(I18nProvider, null, node)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

async function click(id: string) {
  await act(async () => byId(id)!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

async function type(id: string, value: string) {
  const input = byId(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const panel = (props: Partial<Parameters<typeof TranslationSettingsPanel>[0]> = {}) =>
  createElement(TranslationSettingsPanel, {
    workspaceId: WORKSPACE_ID,
    currentUserId: USER_ID,
    isConnectedToServer: true,
    ...props,
  });

describe('translation requests', () => {
  it('keeps every request within the limits and every text in order', () => {
    const word = 'lorem ipsum ';
    const long = word.repeat(Math.ceil((TRANSLATION_MAX_SEGMENT_CHARS * 2.5) / word.length)).trim();
    const texts = [...Array.from({ length: 250 }, (_, i) => `text ${i}`), long, 'last'];
    const plan = planTranslationRequests(texts);
    for (const pieces of plan) {
      expect(pieces.length).toBeLessThanOrEqual(TRANSLATION_MAX_SEGMENTS);
      expect(pieces.reduce((sum, p) => sum + p.text.length, 0)).toBeLessThanOrEqual(
        TRANSLATION_MAX_TOTAL_CHARS,
      );
      for (const piece of pieces) {
        expect(piece.text.length).toBeLessThanOrEqual(TRANSLATION_MAX_SEGMENT_CHARS);
      }
    }
    const rebuilt = texts.map((_, index) =>
      plan
        .flat()
        .filter((piece) => piece.index === index)
        .map((piece) => piece.text)
        .join(' '),
    );
    expect(rebuilt).toEqual(texts);
  });

  it('never cuts a character in two', () => {
    const pieces = planTranslationRequests([
      `a${'😀'.repeat(TRANSLATION_MAX_SEGMENT_CHARS)}`,
    ]).flat();
    expect(pieces.every((piece) => !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(piece.text))).toBe(
      true,
    );
    expect(pieces.map((piece) => piece.text).join('').length).toBe(
      1 + TRANSLATION_MAX_SEGMENT_CHARS * 2,
    );
  });

  it('stops sending once cancelled', async () => {
    const controller = new AbortController();
    const done = translateTexts({
      workspaceId: WORKSPACE_ID,
      pageId: PAGE_ID,
      texts: Array.from({ length: 300 }, (_, i) => `text ${i}`),
      targetLocale: 'vi-VN',
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(done).rejects.toThrow();
    expect(requests('/translate')).toHaveLength(1);
  });

  it('has its own wording for known reasons and a fallback for the rest', () => {
    expect(translationErrorKey('provider_timeout')).toBe('translation.error.timeout');
    expect(translationErrorKey(null, 403)).toBe('translation.error.forbidden');
    expect(translationErrorKey('something_new', 500)).toBe('translation.error.generic');
  });
});

describe('translation settings', () => {
  function Probe({ connected }: { connected: boolean }) {
    useTranslationConfigSync(WORKSPACE_ID, connected);
    return createElement('output', {
      'data-testid': 'probe',
      children: String(useTranslationConfig()?.enabled ?? 'unknown'),
    });
  }

  it('asks nothing and offers nothing without a server', async () => {
    await render(createElement(Probe, { connected: false }));
    expect(byId('probe')!.textContent).toBe('unknown');
    await render(panel({ isConnectedToServer: false }));
    expect(byId('translation-not-connected')).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it('starts turned off and never asks for a translation by itself', async () => {
    await render([createElement(Probe, { connected: true, key: 'p' }), panel()]);
    expect(byId('probe')!.textContent).toBe('false');
    expect(byId('translation-enabled-toggle')!.getAttribute('aria-checked')).toBe('false');
    expect(byId('translation-save-btn')).toHaveProperty('disabled', true);
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  it('saves, turns the actions on, and never shows the key again', async () => {
    await render([createElement(Probe, { connected: true, key: 'p' }), panel()]);
    await type('translation-endpoint-input', 'https://translate.example.com');
    await type('translation-api-key-input', 'secret-key');
    await click('translation-enabled-toggle');
    await click('translation-save-btn');
    expect(requests('/config', 'PUT')[0]!.body).toMatchObject({
      enabled: true,
      provider_type: 'libretranslate',
      endpoint_url: 'https://translate.example.com',
      api_key: 'secret-key',
    });
    expect(byId('probe')!.textContent).toBe('true');
    expect((byId('translation-api-key-input') as HTMLInputElement).value).toBe('');
    expect(document.body.innerHTML).not.toContain('secret-key');
  });

  it('keeps a saved key for the same address and drops it for another one', async () => {
    config = { ...config, endpoint_url: 'https://translate.example.com', has_api_key: true };
    await render(panel());
    await click('translation-test-btn');
    expect(requests('/test')[0]!.body).not.toHaveProperty('api_key');
    expect(byId('translation-notice')!.textContent).toContain('Xin chào');

    await type('translation-endpoint-input', 'https://elsewhere.example.com');
    expect(container.textContent).toContain('The saved key belongs to the previous address');
    await click('translation-save-btn');
    expect(requests('/config', 'PUT')[0]!.body).toMatchObject({ api_key: null });
  });

  it('shows members the settings without letting them change anything', async () => {
    role = 'member';
    await render(panel());
    expect(byId('translation-read-only')).not.toBeNull();
    expect(byId('translation-enabled-toggle')).toHaveProperty('disabled', true);
    expect(byId('translation-save-btn')).toBeNull();
  });
});

describe('translation preview', () => {
  const runs = [
    { line: 0, lineType: 'heading', text: 'Plan', losesFormatting: false },
    { line: 1, lineType: 'paragraph', text: 'Ask', losesFormatting: false },
    { line: 1, lineType: 'paragraph', text: 'today', losesFormatting: true },
  ];
  function Host(props: Partial<Parameters<typeof TranslationPreviewModal>[0]>) {
    useTranslationConfigSync(WORKSPACE_ID, true);
    return createElement(TranslationPreviewModal, {
      scope: 'selection',
      workspaceId: WORKSPACE_ID,
      pageId: PAGE_ID,
      runs,
      onCopy: async () => {},
      onClose: () => {},
      ...props,
    });
  }

  it('shows both texts and changes nothing until an action is chosen', async () => {
    config = { ...config, enabled: true, endpoint_url: 'https://translate.example.com' };
    const onReplace = vi.fn(() => false);
    const onInsertBelow = vi.fn(() => true);
    const onClose = vi.fn();
    await render(createElement(Host, { onReplace, onInsertBelow, onClose }));
    const texts = (id: string) =>
      [...document.querySelectorAll(`[data-testid="${id}"]`)].map((el) => el.textContent);
    expect(texts('translation-original')).toEqual(['Plan', 'Ask … today']);
    expect(texts('translation-translated')).toEqual(['<Plan>', '<Ask> … <today>']);
    expect(document.body.textContent).toContain('translate.example.com');
    expect(onReplace).not.toHaveBeenCalled();
    expect(onInsertBelow).not.toHaveBeenCalled();

    // The page changed meanwhile: say so and stay open.
    await click('translation-replace-btn');
    expect(onReplace).toHaveBeenCalledWith(['<Plan>', '<Ask>', '<today>']);
    expect(byId('translation-error')!.textContent).toContain('nothing was changed');
    expect(onClose).not.toHaveBeenCalled();
    await click('translation-insert-btn');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('offers only copying when the page cannot be changed, and retries after a failure', async () => {
    config = { ...config, enabled: true, endpoint_url: 'https://translate.example.com' };
    failTranslate = { status: 502, reason: 'provider_timeout' };
    await render(createElement(Host, {}));
    expect(byId('translation-replace-btn')).toBeNull();
    expect(byId('translation-insert-btn')).toBeNull();
    expect(byId('translation-copy-btn')).toHaveProperty('disabled', true);
    expect(byId('translation-error')!.textContent).toContain('took too long');
    failTranslate = null;
    await click('translation-retry-btn');
    expect(byId('translation-error')).toBeNull();
    expect(byId('translation-copy-btn')).toHaveProperty('disabled', false);
  });
});

describe('no built-in writing assistant', () => {
  it('names only the service the workspace chose', () => {
    const forbidden = /\b(Notion AI|Ask AI|AI Chat|AI Writer|Generate with AI|powered by AI|AI)\b/;
    for (const file of ['TranslationSettingsPanel.tsx', 'TranslationPreviewModal.tsx']) {
      expect(fs.readFileSync(path.join(import.meta.dirname, file), 'utf8')).not.toMatch(forbidden);
    }
    for (const catalog of [enUS, viVN]) {
      for (const [key, text] of Object.entries(catalog)) {
        if (key.startsWith('translation.')) expect(text, key).not.toMatch(forbidden);
      }
    }
  });
});
