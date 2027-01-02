import type { TranslationTargetLocale } from '@yesson/contracts';
import {
  assertProviderResponseOk,
  mapWithLimit,
  readBody,
  readJson,
  toProviderError,
} from './http.js';
import {
  type TranslateBatchRequest,
  type TranslationAdapter,
  type TranslationAdapterOptions,
  TranslationProviderError,
  invalidResponse,
} from './types.js';

const PROTOCOL_VERSION = '2025-06-18';
const DEFAULT_TOOL_NAME = 'translate';
const MAX_TOOL_PAGES = 10;
const CALL_CONCURRENCY = 4;

interface JsonRpcResponse {
  id?: unknown;
  result?: Record<string, unknown>;
  error?: unknown;
}

interface ToolProperty {
  type?: unknown;
  enum?: unknown;
}

interface ToolDescription {
  name?: unknown;
  inputSchema?: { properties?: Record<string, ToolProperty>; required?: unknown };
}

/** Two-letter codes are the most widely accepted; the region stays where it changes the text. */
function toLanguageCode(locale: TranslationTargetLocale): string {
  return ['en-US', 'pt-BR', 'zh-CN', 'zh-TW'].includes(locale) ? locale : locale.slice(0, 2);
}

function pickLanguageValue(property: ToolProperty, locale: TranslationTargetLocale): string {
  if (!Array.isArray(property.enum)) return toLanguageCode(locale);
  const wanted = [locale, locale.slice(0, 2)].map((code) => code.toLowerCase());
  const match = wanted
    .map((code) =>
      (property.enum as unknown[]).find(
        (option): option is string => typeof option === 'string' && option.toLowerCase() === code,
      ),
    )
    .find((option) => option !== undefined);
  return match ?? toLanguageCode(locale);
}

/**
 * Translation tools name their inputs differently (`text`/`q`, `target_language`/`to`), so the
 * names are taken from the tool's own description.
 */
export function buildToolArguments(
  tool: ToolDescription,
  text: string,
  locale: TranslationTargetLocale,
): Record<string, unknown> {
  const properties = tool.inputSchema?.properties ?? {};
  const names = Object.keys(properties);
  if (names.length === 0) return { text, target_language: toLanguageCode(locale) };

  const textName = ['text', 'texts', 'q', 'input', 'content'].find((name) => name in properties);
  const targetName = names.find((name) => /^target|^to$|^to[_A-Z]|^dest|^lang(uage)?$/.test(name));
  if (!textName || !targetName) throw new TranslationProviderError('provider_tool_missing');

  const args: Record<string, unknown> = {
    [textName]: properties[textName]!.type === 'array' ? [text] : text,
    [targetName]: pickLanguageValue(properties[targetName]!, locale),
  };
  const required = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : [];
  const sourceName = names.find((name) => /^source|^from/.test(name) && required.includes(name));
  if (sourceName) args[sourceName] = 'auto';
  return args;
}

/** One conversation with an MCP server over Streamable HTTP. */
class McpSession {
  private sessionId: string | null = null;
  private protocolVersion: string | null = null;
  private nextId = 1;

  constructor(
    private readonly options: TranslationAdapterOptions,
    private readonly signal: AbortSignal,
  ) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.options.apiKey ? { Authorization: `Bearer ${this.options.apiKey}` } : {}),
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      ...(this.protocolVersion ? { 'MCP-Protocol-Version': this.protocolVersion } : {}),
    };
  }

  private async post(message: Record<string, unknown>): Promise<Response> {
    const response = await this.options.fetch(this.options.endpointUrl, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      signal: this.signal,
    });
    await assertProviderResponseOk(response);
    return response;
  }

  async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.nextId;
    this.nextId += 1;
    const response = await this.post({ id, method, params });
    if (method === 'initialize') {
      const sessionId = response.headers.get('mcp-session-id');
      this.sessionId = sessionId && /^[\x21-\x7e]{1,512}$/.test(sessionId) ? sessionId : null;
    }
    const isStream = response.headers.get('content-type')?.includes('text/event-stream');
    const message = isStream
      ? await readStreamedResponse(response, id)
      : ((await readJson(response)) as JsonRpcResponse | null);
    if (message?.error) throw new TranslationProviderError('provider_http_error');
    if (message?.id !== id || !message.result || typeof message.result !== 'object') {
      throw invalidResponse();
    }
    return message.result;
  }

  async open(): Promise<void> {
    const result = await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'yesson-translation', version: '1.0.0' },
    });
    const version = result['protocolVersion'];
    this.protocolVersion =
      typeof version === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(version)
        ? version
        : PROTOCOL_VERSION;
    const ack = await this.post({ method: 'notifications/initialized' });
    await ack.body?.cancel().catch(() => {});
  }

  async findTool(name: string): Promise<ToolDescription> {
    let cursor: unknown;
    for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
      const result = await this.request('tools/list', typeof cursor === 'string' ? { cursor } : {});
      const tools = Array.isArray(result['tools']) ? (result['tools'] as ToolDescription[]) : [];
      const match = tools.find((tool) => tool?.name === name);
      if (match) return match;
      cursor = result['nextCursor'];
      if (typeof cursor !== 'string' || !cursor) break;
    }
    throw new TranslationProviderError('provider_tool_missing');
  }

  /** Lets the server free the session. Translation already succeeded or failed by now. */
  async close(): Promise<void> {
    if (!this.sessionId) return;
    try {
      const response = await this.options.fetch(this.options.endpointUrl, {
        method: 'DELETE',
        headers: this.headers(),
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(2_000)]),
      });
      await response.body?.cancel();
    } catch {
      // The server drops idle sessions by itself.
    }
  }
}

/** Reads server-sent events until the answer to request `id` arrives. */
async function readStreamedResponse(response: Response, id: number): Promise<JsonRpcResponse> {
  let buffer = '';
  for await (const part of readBody(response)) {
    // A trailing \r may be the first half of a line break that continues in the next part.
    buffer = (buffer + part).replace(/\r\n|\r(?!$)/g, '\n');
    let end = buffer.indexOf('\n\n');
    while (end !== -1) {
      const data = buffer
        .slice(0, end)
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\n\n');
      if (!data) continue;
      let message: JsonRpcResponse;
      try {
        message = JSON.parse(data) as JsonRpcResponse;
      } catch {
        throw invalidResponse();
      }
      if (message?.id === id) return message;
    }
  }
  throw invalidResponse();
}

function readToolText(result: Record<string, unknown>): string {
  if (result['isError'] === true) throw new TranslationProviderError('provider_http_error');
  const content = Array.isArray(result['content']) ? (result['content'] as unknown[]) : [];
  const text = content
    .filter(
      (item): item is { type: 'text'; text: string } =>
        (item as { type?: unknown } | null)?.type === 'text' &&
        typeof (item as { text?: unknown }).text === 'string',
    )
    .map((item) => item.text)
    .join('\n');
  if (!text) throw invalidResponse();
  return text;
}

/** A translation tool on an MCP server. The configured model name is the name of the tool. */
export class ExternalMcpAdapter implements TranslationAdapter {
  constructor(private readonly options: TranslationAdapterOptions) {}

  async translate({ texts, targetLocale, signal }: TranslateBatchRequest): Promise<string[]> {
    const session = new McpSession(this.options, signal);
    try {
      await session.open();
      const toolName = this.options.modelName ?? DEFAULT_TOOL_NAME;
      const tool = await session.findTool(toolName);
      return await mapWithLimit(texts, CALL_CONCURRENCY, async (text) =>
        readToolText(
          await session.request('tools/call', {
            name: toolName,
            arguments: buildToolArguments(tool, text, targetLocale),
          }),
        ),
      );
    } catch (err) {
      throw toProviderError(err, signal);
    } finally {
      await session.close();
    }
  }
}
