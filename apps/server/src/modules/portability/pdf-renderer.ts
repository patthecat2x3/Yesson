import { chromium, type Browser } from 'playwright-core';

export interface PdfRenderOptions {
  format?: 'A4' | 'Letter';
  timeoutMs?: number;
}

export interface PdfRenderer {
  renderHtmlToPdf(html: string, options?: PdfRenderOptions): Promise<Buffer>;
  close(): Promise<void>;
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
      this.browserPromise = chromium
        .launch({
          headless: true,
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
