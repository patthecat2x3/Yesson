import { createUuidV7 } from '@yesson/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  apiFetch,
  isLocalOnlyApiMode,
  LocalOnlyOfflineError,
  parseJsonResponse,
  setLocalOnlyApiMode,
} from './api-fetch';
import { getAuthSession } from './auth';
import { getPageAnalytics } from './governance';
import { listIntegrations } from './integrations';
import { listImportJobs } from './portability';
import { listWorkspacePublishedPagesApi } from './publish';
import { getRagProviderConfig } from './rag';
import { getWorkspaceSecurityPolicy } from './security';
import { WorkspaceDataAdapter } from './workspace-adapter';

function makeHtmlResponse(status = 200): Response {
  return new Response('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

describe('P-M23D-01: Local-Only API barrier & canonical HTML-safe JSON parser', () => {
  afterEach(() => {
    setLocalOnlyApiMode(false);
    vi.restoreAllMocks();
  });

  it('parseJsonResponse rejects HTML 200 and HTML 404 without raw Unexpected token SyntaxError', async () => {
    await expect(parseJsonResponse(makeHtmlResponse(200))).rejects.toThrow(
      /Server returned a web page instead of a JSON API response/i,
    );
    await expect(parseJsonResponse(makeHtmlResponse(200))).rejects.not.toThrow(/Unexpected token/i);

    await expect(parseJsonResponse(makeHtmlResponse(404))).rejects.toThrow(
      /Request failed \(404\)/,
    );
    await expect(parseJsonResponse(makeHtmlResponse(404))).rejects.not.toThrow(/Unexpected token/i);
  });

  it('parseJsonResponse parses valid JSON and handles 204 No Content', async () => {
    const okRes = new Response(JSON.stringify({ ok: true, count: 3 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    await expect(parseJsonResponse<{ ok: boolean; count: number }>(okRes)).resolves.toEqual({
      ok: true,
      count: 3,
    });

    const noContent = new Response(null, { status: 204 });
    await expect(parseJsonResponse(noContent)).resolves.toBeUndefined();
  });

  it('apiFetch short-circuits /api/* and /internal/* with LocalOnlyOfflineError when localOnlyApiMode=true', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    setLocalOnlyApiMode(true);
    expect(isLocalOnlyApiMode()).toBe(true);

    await expect(
      apiFetch('/api/integrations?workspace_id=ws-default', undefined, fetchSpy),
    ).rejects.toBeInstanceOf(LocalOnlyOfflineError);
    await expect(apiFetch('/internal/pages/123', undefined, fetchSpy)).rejects.toBeInstanceOf(
      LocalOnlyOfflineError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Non-/api health probes still pass through for explicit reconnection checks
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const res = await apiFetch('/health', undefined, fetchSpy);
    expect(res.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('all 8 API clients never emit Unexpected token "<" when an endpoint returns HTML (incl. 2nd UUIDv7 workspace)', async () => {
    const uuidWs = createUuidV7();
    const uuidPage = createUuidV7();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => makeHtmlResponse(200));

    const calls: Array<() => Promise<unknown>> = [
      () => getAuthSession(),
      () => getPageAnalytics(uuidWs, uuidPage, 28),
      () => listIntegrations(uuidWs),
      () => listImportJobs(uuidWs),
      () => listWorkspacePublishedPagesApi(uuidWs),
      () => getRagProviderConfig(uuidWs),
      () => getWorkspaceSecurityPolicy(uuidWs),
      () => new WorkspaceDataAdapter('server-api', null).listWorkspaces(),
    ];

    for (const run of calls) {
      let caught: unknown = null;
      try {
        await run();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      const msg = caught instanceof Error ? caught.message : String(caught);
      expect(msg).not.toMatch(/Unexpected token/i);
      expect(msg).not.toMatch(/<!DOCTYPE/i);
    }
  });
});
