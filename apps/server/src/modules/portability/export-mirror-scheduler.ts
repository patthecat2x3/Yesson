import { type ExportMirrorResult } from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import type { ExportMirrorService } from './export-mirror.js';

const EXPORT_MIRROR_ADVISORY_LOCK_KEY = 4_920_502;

function matchCronField(field: string, value: number): boolean {
  const parts = field.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed === '*') return true;
    if (trimmed.startsWith('*/')) {
      const step = Number(trimmed.slice(2));
      if (Number.isInteger(step) && step > 0 && value % step === 0) return true;
      continue;
    }
    const rangeStep = /^(\d+)-(\d+)(?:\/(\d+))?$/.exec(trimmed);
    if (rangeStep) {
      const start = Number(rangeStep[1]);
      const end = Number(rangeStep[2]);
      const step = rangeStep[3] ? Number(rangeStep[3]) : 1;
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        Number.isInteger(step) &&
        step > 0 &&
        value >= start &&
        value <= end &&
        (value - start) % step === 0
      ) {
        return true;
      }
      continue;
    }
    const exact = Number(trimmed);
    if (Number.isInteger(exact) && exact === value) return true;
  }
  return false;
}

/**
 * Evaluates a standard 5-field cron expression (`minute hour dayOfMonth month dayOfWeek`)
 * in UTC (default nightly schedule: `0 2 * * *` = 02:00 UTC daily).
 */
export function matchesCronExpression(cron: string, date: Date): boolean {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields as [string, string, string, string, string];
  return (
    matchCronField(minF, date.getUTCMinutes()) &&
    matchCronField(hourF, date.getUTCHours()) &&
    matchCronField(domF, date.getUTCDate()) &&
    matchCronField(monF, date.getUTCMonth() + 1) &&
    matchCronField(dowF, date.getUTCDay())
  );
}

export interface ExportMirrorSchedulerOptions {
  db: Kysely<Database>;
  mirrorService: ExportMirrorService;
  workspaceId: string;
  outDir: string;
  /** Standard 5-field UTC cron expression (default: `0 2 * * *` nightly) */
  schedule?: string;
  /** Polling tick interval in milliseconds (default: 60_000) */
  pollIntervalMs?: number;
  onError?: (err: unknown) => void;
}

/**
 * Background worker that executes the Obsidian-compatible Export Mirror on a
 * configurable nightly cron schedule with Postgres advisory locking so only one
 * replica runs the export at a time.
 */
export class ExportMirrorScheduler {
  private readonly schedule: string;
  private readonly pollIntervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private lastTriggeredMinuteKey: string | null = null;
  private running = false;
  public lastResult: ExportMirrorResult | null = null;

  constructor(private readonly options: ExportMirrorSchedulerOptions) {
    this.schedule = options.schedule ?? '0 2 * * *';
    this.pollIntervalMs = options.pollIntervalMs ?? 60_000;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick(new Date());
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<ExportMirrorResult | null> {
    if (!matchesCronExpression(this.schedule, now)) {
      return null;
    }
    const minuteKey = `${now.getUTCFullYear()}-${now.getUTCMonth()}-${now.getUTCDate()}-${now.getUTCHours()}-${now.getUTCMinutes()}`;
    if (this.lastTriggeredMinuteKey === minuteKey) {
      return null;
    }
    this.lastTriggeredMinuteKey = minuteKey;
    return await this.runOnce();
  }

  async runOnce(): Promise<ExportMirrorResult | null> {
    if (this.running) return null;
    this.running = true;

    try {
      // Acquire and release the session advisory lock on a single dedicated connection
      // so `pg_advisory_unlock` never executes on a different pooled connection (BUG-033).
      return await this.options.db.connection().execute(async (conn) => {
        let locked = false;
        try {
          const lockRow = await sql<{ acquired: boolean }>`
            SELECT pg_try_advisory_lock(${EXPORT_MIRROR_ADVISORY_LOCK_KEY}) AS acquired
          `.execute(conn);
          locked = Boolean(lockRow.rows[0]?.acquired);
          if (!locked) {
            return null;
          }

          const result = await this.options.mirrorService.exportWorkspaceMirror({
            workspaceId: this.options.workspaceId,
            outDir: this.options.outDir,
          });
          this.lastResult = result;
          return result;
        } finally {
          if (locked) {
            await sql`SELECT pg_advisory_unlock(${EXPORT_MIRROR_ADVISORY_LOCK_KEY})`
              .execute(conn)
              .catch(() => {});
          }
        }
      });
    } catch (err) {
      this.options.onError?.(err);
      return null;
    } finally {
      this.running = false;
    }
  }
}
