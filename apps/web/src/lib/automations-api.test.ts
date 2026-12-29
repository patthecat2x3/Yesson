import { createUuidV7 } from '@yesson/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AutomationsApiError,
  createAutomationRule,
  deleteAutomationRule,
  executeButtonBlock,
  listAutomationRules,
  listAutomationRunLogs,
  runDatabaseButtonProperty,
  updateAutomationRule,
} from './automations-api';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from './csrf';

describe('automations-api (BUG-026)', () => {
  const originalFetch = globalThis.fetch;
  const originalDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
    vi.restoreAllMocks();
  });

  function mockDocumentCookie(cookieStr: string) {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: { cookie: cookieStr },
    });
  }

  it('calls real server routes with credentials, CSRF header, and x-actor-id for rules, logs, and buttons', async () => {
    const wsId = createUuidV7();
    const colId = createUuidV7();
    const rowId = createUuidV7();
    const propId = createUuidV7();
    const pageId = createUuidV7();
    const ruleId = createUuidV7();
    const actorId = createUuidV7();
    const now = new Date().toISOString();

    mockDocumentCookie(`${CSRF_COOKIE_NAME}=csrf-token-abc`);

    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const sampleRule = {
      id: ruleId,
      workspace_id: wsId,
      collection_id: colId,
      name: 'Auto Score',
      description: '',
      enabled: true,
      trigger: { type: 'page_added' },
      actions: [
        {
          type: 'send_webhook',
          url: 'https://hooks.example.com/yesson',
          method: 'POST',
          secret: null,
          has_secret: true,
          secret_prefix: 'whsec_test',
          headers: { Authorization: '[REDACTED]' },
          redacted_header_keys: ['Authorization'],
          include_row_properties: true,
          custom_payload: {},
        },
      ],
      created_by: actorId,
      created_at: now,
      updated_at: now,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });

      if (url.includes('/automations/runs')) {
        return new Response(JSON.stringify({ object: 'list', results: [] }), { status: 200 });
      }
      if (url.includes(`/automations/${ruleId}`) && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ deleted: true, id: ruleId }), { status: 200 });
      }
      if (url.includes(`/automations/${ruleId}`) && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ ...sampleRule, enabled: false }), { status: 200 });
      }
      if (url.includes('/automations') && init?.method === 'POST') {
        return new Response(JSON.stringify(sampleRule), { status: 201 });
      }
      if (url.includes('/automations') && init?.method === 'GET') {
        return new Response(JSON.stringify({ object: 'list', results: [sampleRule] }), {
          status: 200,
        });
      }
      if (url.includes(`/buttons/${propId}/run`) || url.includes('/api/buttons/execute')) {
        return new Response(
          JSON.stringify({
            status: 'succeeded',
            run_log_id: createUuidV7(),
            steps: [],
            created_page_ids: [pageId],
            edited_row_ids: [rowId],
            open_page_id: pageId,
            open_page_peek: 'side',
            error_message: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ message: 'unexpected' }), { status: 500 });
    }) as typeof fetch;

    const created = await createAutomationRule(
      wsId,
      colId,
      {
        name: 'Auto Score',
        trigger: { type: 'page_added' },
        actions: [
          {
            type: 'send_webhook',
            url: 'https://hooks.example.com/yesson',
            method: 'POST',
            secret: 'whsec_test_12345',
            headers: {},
            include_row_properties: true,
            custom_payload: {},
          },
        ],
      },
      actorId,
    );
    expect(created.id).toBe(ruleId);
    expect(created.actions[0]?.type === 'send_webhook' && created.actions[0].has_secret).toBe(true);

    const listed = await listAutomationRules(wsId, colId, actorId);
    expect(listed).toHaveLength(1);

    const updated = await updateAutomationRule(wsId, colId, ruleId, { enabled: false }, actorId);
    expect(updated.enabled).toBe(false);

    const logs = await listAutomationRunLogs(wsId, colId, { limit: 20 }, actorId);
    expect(logs).toEqual([]);

    const btnPropRes = await runDatabaseButtonProperty(wsId, colId, rowId, propId, actorId);
    expect(btnPropRes.open_page_id).toBe(pageId);

    const btnBlockRes = await executeButtonBlock(
      wsId,
      pageId,
      [{ type: 'open_page', target: 'specific', page_id: pageId, peek: 'side' }],
      actorId,
    );
    expect(btnBlockRes.status).toBe('succeeded');

    await deleteAutomationRule(wsId, colId, ruleId, actorId);

    // Verify CSRF headers on all mutating calls and credentials: 'include' on every call
    for (const call of calls) {
      expect(call.init?.credentials).toBe('include');
      const headers = (call.init?.headers ?? {}) as Record<string, string>;
      expect(headers['x-actor-id']).toBe(actorId);
      const method = (call.init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
        expect(headers[CSRF_HEADER_NAME]).toBe('csrf-token-abc');
      }
    }
  });

  it('surfaces AutomationsApiError with HTTP status on 403/423 server rejections', async () => {
    const wsId = createUuidV7();
    const colId = createUuidV7();
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: 'forbidden',
            message: 'Insufficient permission to target database',
          }),
          { status: 403 },
        ),
    ) as typeof fetch;

    await expect(
      createAutomationRule(wsId, colId, {
        name: 'Blocked',
        trigger: { type: 'page_added' },
        actions: [{ type: 'add_page', target_collection_id: colId, title: 'X', assignments: [] }],
      }),
    ).rejects.toMatchObject({
      name: 'AutomationsApiError',
      status: 403,
      code: 'forbidden',
    } satisfies Partial<AutomationsApiError>);
  });
});
