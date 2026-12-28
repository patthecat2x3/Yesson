import fs from 'node:fs';
import os from 'node:os';
import { chromium, type Browser } from 'playwright-core';
import { HttpError } from '../blocks/errors.js';

export const MIN_PDF_EXPORT_MEMORY_MB = 1024;

export type PdfExportUnavailableReason =
  'insufficient_memory' | 'chromium_missing' | 'disabled_by_config' | 'chromium_launch_failed';

export interface PdfExportCapabilityStatus {
  available: boolean;
  reason: PdfExportUnavailableReason | null;
  message: string | null;
  memoryLimitMb: number;
  minRequiredMemoryMb: number;
  chromiumAvailable: boolean;
  guidance: string[];
}

export interface PdfCapabilityProbeOptions {
  memoryLimitMb?: number | undefined;
  chromiumAvailable?: boolean | undefined;
  disabledByConfig?: boolean | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

export interface PdfRenderOptions {
  format?: 'A4' | 'Letter';
  timeoutMs?: number;
}

export interface PdfRenderer {
  renderHtmlToPdf(html: string, options?: PdfRenderOptions): Promise<Buffer>;
  close(): Promise<void>;
}

function parseCgroupBytes(filePath: string): number | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw || raw === 'max') return null;
    if (!/^\d+$/.test(raw)) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return null;
    // Linux cgroup v1 reports ~9e18 bytes when unlimited
    if (value >= 1e15) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Detects effective host or container RAM limit in MiB.
 * Precedence: explicit override -> `YESSON_MEMORY_LIMIT_MB` -> Linux cgroup v2/v1 -> `os.totalmem()`.
 */
export function detectHostMemoryLimitMb(options: PdfCapabilityProbeOptions = {}): number {
  if (
    options.memoryLimitMb !== undefined &&
    Number.isFinite(options.memoryLimitMb) &&
    options.memoryLimitMb >= 0
  ) {
    return Math.floor(options.memoryLimitMb);
  }

  const env = options.env ?? process.env;
  const rawEnvLimit = env['YESSON_MEMORY_LIMIT_MB']?.trim();
  if (rawEnvLimit) {
    const parsed = Number(rawEnvLimit);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }

  const osTotalBytes = os.totalmem();
  let effectiveBytes = osTotalBytes;

  if (process.platform === 'linux') {
    const cgroupV2 = parseCgroupBytes('/sys/fs/cgroup/memory.max');
    const cgroupV1 = cgroupV2 ?? parseCgroupBytes('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    if (cgroupV1 !== null && cgroupV1 < effectiveBytes) {
      effectiveBytes = cgroupV1;
    }
  }

  return Math.max(0, Math.floor(effectiveBytes / (1024 * 1024)));
}

function resolveConfiguredChromiumPath(env: NodeJS.ProcessEnv): string | undefined {
  const custom =
    env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH']?.trim() || env['CHROME_PATH']?.trim() || '';
  return custom.length > 0 ? custom : undefined;
}

/**
 * Checks whether a headless Chromium binary is installed and reachable on this host.
 */
export function detectChromiumAvailability(options: PdfCapabilityProbeOptions = {}): boolean {
  if (options.chromiumAvailable !== undefined) {
    return options.chromiumAvailable;
  }

  const env = options.env ?? process.env;
  const customPath = resolveConfiguredChromiumPath(env);
  if (customPath) {
    return fs.existsSync(customPath);
  }

  try {
    const execPath = chromium.executablePath();
    return Boolean(execPath && fs.existsSync(execPath));
  } catch {
    return false;
  }
}

/**
 * Evaluates whether print-fidelity PDF export via headless Chromium can safely run on this host.
 * Requires both an available Chromium binary AND at least 1024 MiB (1 GiB) of host/container RAM.
 */
export function evaluatePdfExportCapability(
  options: PdfCapabilityProbeOptions = {},
): PdfExportCapabilityStatus {
  const env = options.env ?? process.env;
  const memoryLimitMb = detectHostMemoryLimitMb(options);
  const disabledByConfig =
    options.disabledByConfig ??
    (env['YESSON_DISABLE_PDF_EXPORT'] === 'true' || env['PDF_EXPORT_ENABLED'] === 'false');
  const chromiumAvailable = detectChromiumAvailability(options);

  if (disabledByConfig) {
    return {
      available: false,
      reason: 'disabled_by_config',
      message:
        'PDF export is disabled by server configuration (YESSON_DISABLE_PDF_EXPORT / PDF_EXPORT_ENABLED=false). Markdown, HTML, and CSV exports remain fully available.',
      memoryLimitMb,
      minRequiredMemoryMb: MIN_PDF_EXPORT_MEMORY_MB,
      chromiumAvailable,
      guidance: [
        'Use Markdown, HTML, or CSV export (100% available without Chromium).',
        'To re-enable server-side PDF rendering, remove YESSON_DISABLE_PDF_EXPORT=true (or set PDF_EXPORT_ENABLED=true) on a host with >= 1 GiB RAM and Chromium installed.',
      ],
    };
  }

  if (!chromiumAvailable) {
    return {
      available: false,
      reason: 'chromium_missing',
      message:
        'PDF export is unavailable because headless Chromium is not installed on this host. Markdown, HTML, and CSV exports remain fully available.',
      memoryLimitMb,
      minRequiredMemoryMb: MIN_PDF_EXPORT_MEMORY_MB,
      chromiumAvailable: false,
      guidance: [
        'Use Markdown, HTML, or CSV export (or export HTML and use your browser Print -> Save as PDF).',
        'To enable server-side PDF export, install Playwright Chromium (`npx playwright install chromium`) or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` on a host with >= 1 GiB RAM.',
      ],
    };
  }

  if (memoryLimitMb < MIN_PDF_EXPORT_MEMORY_MB) {
    return {
      available: false,
      reason: 'insufficient_memory',
      message: `PDF export is unavailable because host memory (${memoryLimitMb} MiB) is below the ${MIN_PDF_EXPORT_MEMORY_MB} MiB (1 GiB) minimum required for headless Chromium. Markdown, HTML, and CSV exports remain fully available.`,
      memoryLimitMb,
      minRequiredMemoryMb: MIN_PDF_EXPORT_MEMORY_MB,
      chromiumAvailable: true,
      guidance: [
        'Use Markdown, HTML, or CSV export (or export HTML and use your browser Print -> Save as PDF).',
        `Increase your VPS or container memory allocation to at least ${MIN_PDF_EXPORT_MEMORY_MB} MiB (1 GiB; 2 GiB recommended) to enable server-side PDF export.`,
      ],
    };
  }

  return {
    available: true,
    reason: null,
    message: null,
    memoryLimitMb,
    minRequiredMemoryMb: MIN_PDF_EXPORT_MEMORY_MB,
    chromiumAvailable: true,
    guidance: [],
  };
}

export function buildPdfExportUnavailableHttpError(
  status: PdfExportCapabilityStatus,
  runtimeDetail?: string,
): HttpError {
  const reason: PdfExportUnavailableReason = status.reason ?? 'chromium_launch_failed';
  const message =
    status.message ??
    'PDF export is temporarily unavailable because headless Chromium failed to launch on this host. Markdown, HTML, and CSV exports remain fully available.';
  const guidance =
    status.guidance.length > 0
      ? status.guidance
      : [
          'Use Markdown, HTML, or CSV export (or export HTML and use your browser Print -> Save as PDF).',
          'Verify Chromium system libraries are installed and host RAM is at least 1024 MiB (1 GiB).',
        ];

  return new HttpError(503, 'service_unavailable', message, {
    capability: 'pdf_export',
    error_subcode: 'pdf_export_unavailable',
    reason,
    memory_limit_mb: status.memoryLimitMb,
    min_required_memory_mb: status.minRequiredMemoryMb,
    chromium_available: status.chromiumAvailable,
    available_export_formats: ['markdown', 'html', 'csv'],
    guidance,
    ...(runtimeDetail ? { runtime_detail: runtimeDetail } : {}),
  });
}

export function isChromiumUnavailableRuntimeError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.message.includes('PlaywrightPdfRenderer has been closed')) return false;
  return /executable doesn't exist|browsertype\.launch|failed to launch|enoent|spawn|cannot open shared object|out of memory|chromium/i.test(
    err.message,
  );
}

/**
 * Offline, SSRF-hardened print-fidelity PDF renderer powered by headless Chromium (`playwright-core`).
 * - Lazily launches a single shared Chromium browser instance.
 * - Limits concurrency via a semaphore so bulk exports never exhaust memory.
 * - Runs each render inside an isolated context with `javaScriptEnabled: false`, `offline: true`,
 *   and a catch-all `context.route(...)` abort handler so untrusted page HTML/URLs can never trigger SSRF.
 */
export class PlaywrightPdfRenderer implements PdfRenderer {
  private browserPromise: Promise<Browser> | null = null;
  private activePages = 0;
  private readonly waiters: Array<() => void> = [];
  private closed = false;

  constructor(
    private readonly options: {
      maxConcurrentPages?: number;
      defaultTimeoutMs?: number;
    } = {},
  ) {}

  private get maxConcurrentPages(): number {
    return Math.max(1, this.options.maxConcurrentPages ?? 2);
  }

  private get defaultTimeoutMs(): number {
    return this.options.defaultTimeoutMs ?? 15_000;
  }

  private async acquireSlot(): Promise<void> {
    if (this.activePages < this.maxConcurrentPages) {
      this.activePages += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
    this.activePages += 1;
  }

  private releaseSlot(): void {
    this.activePages = Math.max(0, this.activePages - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  private async getBrowser(): Promise<Browser> {
    if (this.closed) {
      throw new Error('PlaywrightPdfRenderer has been closed');
    }
    if (!this.browserPromise) {
      const executablePath = resolveConfiguredChromiumPath(process.env);
      this.browserPromise = chromium
        .launch({
          headless: true,
          ...(executablePath ? { executablePath } : {}),
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
        })
        .catch((err) => {
          this.browserPromise = null;
          throw err;
        });
    }
    const browser = await this.browserPromise;
    if (!browser.isConnected()) {
      this.browserPromise = null;
      return this.getBrowser();
    }
    return browser;
  }

  async renderHtmlToPdf(html: string, options: PdfRenderOptions = {}): Promise<Buffer> {
    await this.acquireSlot();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const format = options.format ?? 'A4';

    try {
      const browser = await this.getBrowser();
      const context = await browser.newContext({
        javaScriptEnabled: false,
        offline: true,
      });

      try {
        // Defense-in-depth SSRF block: abort any external/internal HTTP request.
        // Inline `data:` URIs and `setContent` HTML still render cleanly offline.
        await context.route('**/*', async (route) => {
          const url = route.request().url();
          if (url.startsWith('data:') || url === 'about:blank') {
            await route.continue();
            return;
          }
          await route.abort('blockedbyclient');
        });

        const page = await context.newPage();
        try {
          page.setDefaultTimeout(timeoutMs);
          await page.setContent(html, { waitUntil: 'load', timeout: timeoutMs });
          const pdfBytes = await page.pdf({
            format,
            printBackground: true,
            preferCSSPageSize: true,
          });
          return Buffer.from(pdfBytes);
        } finally {
          await page.close().catch(() => {});
        }
      } finally {
        await context.close().catch(() => {});
      }
    } finally {
      this.releaseSlot();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    const pending = this.browserPromise;
    this.browserPromise = null;
    if (pending) {
      try {
        const browser = await pending;
        await browser.close();
      } catch {
        // Ignore shutdown errors
      }
    }
  }
}
