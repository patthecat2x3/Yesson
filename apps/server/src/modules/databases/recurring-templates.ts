import {
  type DatabaseRow,
  type TemplateRecurrence,
  TemplateRecurrenceSchema,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import PgBoss from 'pg-boss';
import * as Y from 'yjs';
import type { Database, PropertyDefRow } from '../../db/types.js';

export const RECURRING_TEMPLATE_QUEUE = 'yesson-recurring-template-run';

// ---------------------------------------------------------------------------
// Timezone-Aware Formatting & @Today / @Now Dynamic Mention Stamping
// ---------------------------------------------------------------------------

function safeTimezone(tz: string | undefined): string {
  const candidate = tz?.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

interface LocalDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  weekday: number; // 0=Sun..6=Sat
}

function getLocalPartsInTimezone(date: Date, timezone: string): LocalDateParts {
  const tz = safeTimezone(timezone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map = new Map<string, string>();
  for (const p of parts) {
    map.set(p.type, p.value);
  }
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hourRaw = Number(map.get('hour') ?? '0');
  return {
    year: Number(map.get('year') ?? '1970'),
    month: Number(map.get('month') ?? '1'),
    day: Number(map.get('day') ?? '1'),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(map.get('minute') ?? '0'),
    second: Number(map.get('second') ?? '0'),
    weekday: wdMap[map.get('weekday') ?? 'Sun'] ?? 0,
  };
}

/**
 * Converts a local wall-clock timestamp `(year, month, day, hour, minute)` in an IANA
 * timezone into the corresponding UTC `Date`.
 */
function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const tz = safeTimezone(timezone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  // Two-pass convergence accurately handles DST transitions
  let candidate = new Date(utcGuess);
  for (let i = 0; i < 2; i += 1) {
    const local = getLocalPartsInTimezone(candidate, tz);
    const localAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
      0,
    );
    const diffMs = utcGuess - localAsUtc;
    if (diffMs === 0) break;
    candidate = new Date(candidate.getTime() + diffMs);
  }
  return candidate;
}

export function formatTodayInTimezone(date: Date, timezone: string): string {
  const p = getLocalPartsInTimezone(date, timezone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function formatNowInTimezone(date: Date, timezone: string): string {
  const p = getLocalPartsInTimezone(date, timezone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function stampDynamicMentionsInText(
  input: string,
  now: Date,
  timezone: string,
): string {
  const todayStr = formatTodayInTimezone(now, timezone);
  const nowStr = formatNowInTimezone(now, timezone);
  return input
    .replace(/@Today\b/gi, todayStr)
    .replace(/@Now\b/gi, nowStr);
}

export function stampDynamicMentionsInProperties(
  defaultProps: Record<string, unknown>,
  propDefs: readonly Pick<PropertyDefRow, 'id' | 'type'>[],
  now: Date,
  timezone: string,
): Record<string, unknown> {
  const tz = safeTimezone(timezone);
  const todayStr = formatTodayInTimezone(now, tz);
  const nowIso = now.toISOString();
  const typeById = new Map(propDefs.map((p) => [p.id, p.type]));
  const out: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(defaultProps)) {
    const propType = typeById.get(key);
    if (propType === 'date') {
      if (typeof val === 'string') {
        if (/^@Today$/i.test(val.trim())) {
          out[key] = { start: todayStr, end: null, timezone: tz };
          continue;
        }
        if (/^@Now$/i.test(val.trim())) {
          out[key] = { start: nowIso, end: null, timezone: tz };
          continue;
        }
      } else if (val && typeof val === 'object' && 'start' in val) {
        const obj = { ...(val as Record<string, unknown>) };
        if (typeof obj['start'] === 'string') {
          if (/^@Today$/i.test(obj['start'].trim())) {
            obj['start'] = todayStr;
            obj['timezone'] = obj['timezone'] ?? tz;
          } else if (/^@Now$/i.test(obj['start'].trim())) {
            obj['start'] = nowIso;
            obj['timezone'] = obj['timezone'] ?? tz;
          }
        }
        if (typeof obj['end'] === 'string') {
          if (/^@Today$/i.test(obj['end'].trim())) {
            obj['end'] = todayStr;
          } else if (/^@Now$/i.test(obj['end'].trim())) {
            obj['end'] = nowIso;
          }
        }
        out[key] = obj;
        continue;
      }
    }

    if (typeof val === 'string') {
      out[key] = stampDynamicMentionsInText(val, now, tz);
    } else {
      out[key] = val;
    }
  }

  return out;
}

/**
 * Stamps `@Today` and `@Now` dynamic mentions inside a cloned Yjs document snapshot
 * (both inline `Y.XmlText` runs and `mention` XML element attributes).
 */
export function stampDynamicMentionsInYjsSnapshot(
  snapshot: Buffer,
  now: Date,
  timezone: string,
): Buffer {
  if (snapshot.length === 0) return snapshot;
  const tz = safeTimezone(timezone);
  const todayStr = formatTodayInTimezone(now, tz);
  const nowStr = formatNowInTimezone(now, tz);

  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, new Uint8Array(snapshot));
    const fragment = ydoc.getXmlFragment('default');

    const walk = (node: Y.XmlFragment | Y.XmlElement | Y.XmlText) => {
      if (node instanceof Y.XmlText) {
        const str = node.toString();
        const stamped = stampDynamicMentionsInText(str, now, tz);
        if (stamped !== str) {
          node.delete(0, str.length);
          node.insert(0, stamped);
        }
        return;
      }

      if (node instanceof Y.XmlElement) {
        const attrs = node.getAttributes();
        for (const [k, v] of Object.entries(attrs)) {
          if (typeof v === 'string' && (/@Today\b/i.test(v) || /@Now\b/i.test(v))) {
            node.setAttribute(k, stampDynamicMentionsInText(v, now, tz));
          }
        }
        if (node.nodeName === 'mention') {
          const kind = attrs['mentionType'] ?? attrs['kind'];
          const label = attrs['label'];
          if (kind === 'date' && typeof label === 'string') {
            if (/^@?Today$/i.test(label.trim())) {
              node.setAttribute('label', todayStr);
              node.setAttribute('id', todayStr);
            } else if (/^@?Now$/i.test(label.trim())) {
              node.setAttribute('label', nowStr);
              node.setAttribute('id', now.toISOString());
            }
          }
        }
      }

      for (let i = 0; i < node.length; i += 1) {
        const child: unknown = node.get(i);
        if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
          walk(child);
        }
      }
    };

    ydoc.transact(() => {
      walk(fragment);
    });

    return Buffer.from(Y.encodeStateAsUpdate(ydoc));
  } finally {
    ydoc.destroy();
  }
}

// ---------------------------------------------------------------------------
// Cron Expression & Next-Run Calculator
// ---------------------------------------------------------------------------

function parseTimeOfDay(timeOfDay: string): { hour: number; minute: number } {
  const m = /^(\d{2}):(\d{2})$/.exec(timeOfDay);
  if (!m) return { hour: 9, minute: 0 };
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/**
 * Generates a standard 5-field cron expression (`minute hour dom month dow`) for `pg-boss`.
 */
export function buildCronExpression(recurrence: TemplateRecurrence): string {
  const { hour, minute } = parseTimeOfDay(recurrence.time_of_day);
  const interval = Math.max(1, recurrence.interval ?? 1);

  switch (recurrence.frequency) {
    case 'daily': {
      const domPart = interval > 1 ? `*/${interval}` : '*';
      return `${minute} ${hour} ${domPart} * *`;
    }
    case 'weekly': {
      const days =
        recurrence.days_of_week && recurrence.days_of_week.length > 0
          ? [...new Set(recurrence.days_of_week)].sort((a, b) => a - b).join(',')
          : '1';
      return `${minute} ${hour} * * ${days}`;
    }
    case 'monthly': {
      const dom = Math.min(31, Math.max(1, recurrence.day_of_month ?? 1));
      const monthPart = interval > 1 ? `*/${interval}` : '*';
      return `${minute} ${hour} ${dom} ${monthPart} *`;
    }
    case 'yearly': {
      const dom = Math.min(31, Math.max(1, recurrence.day_of_month ?? 1));
      const month = Math.min(12, Math.max(1, recurrence.month_of_year ?? 1));
      return `${minute} ${hour} ${dom} ${month} *`;
    }
  }
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Computes the next UTC execution timestamp strictly after `fromDate` for a recurring
 * template schedule in its configured IANA timezone.
 */
export function computeNextRunAt(
  recurrence: TemplateRecurrence,
  fromDate: Date,
): Date | null {
  if (!recurrence.enabled) return null;
  const tz = safeTimezone(recurrence.timezone);
  const { hour, minute } = parseTimeOfDay(recurrence.time_of_day);
  const interval = Math.max(1, recurrence.interval ?? 1);

  let baseline = fromDate;
  if (recurrence.starts_at) {
    const startMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(recurrence.starts_at);
    if (startMatch) {
      const startUtc = zonedWallClockToUtc(
        Number(startMatch[1]),
        Number(startMatch[2]),
        Number(startMatch[3]),
        0,
        0,
        tz,
      );
      if (startUtc.getTime() > baseline.getTime()) {
        baseline = new Date(startUtc.getTime() - 1000);
      }
    }
  }

  const local = getLocalPartsInTimezone(baseline, tz);

  if (recurrence.frequency === 'daily') {
    let candidate = zonedWallClockToUtc(local.year, local.month, local.day, hour, minute, tz);
    if (candidate.getTime() <= fromDate.getTime()) {
      const nextDay = new Date(Date.UTC(local.year, local.month - 1, local.day + interval));
      candidate = zonedWallClockToUtc(
        nextDay.getUTCFullYear(),
        nextDay.getUTCMonth() + 1,
        nextDay.getUTCDate(),
        hour,
        minute,
        tz,
      );
    }
    return candidate;
  }

  if (recurrence.frequency === 'weekly') {
    const allowedDays =
      recurrence.days_of_week && recurrence.days_of_week.length > 0
        ? new Set(recurrence.days_of_week)
        : new Set([local.weekday]);

    // Search forward up to (7 * interval + 7) days
    for (let offset = 0; offset <= 7 * interval + 14; offset += 1) {
      const probeDate = new Date(Date.UTC(local.year, local.month - 1, local.day + offset));
      const probeUtc = zonedWallClockToUtc(
        probeDate.getUTCFullYear(),
        probeDate.getUTCMonth() + 1,
        probeDate.getUTCDate(),
        hour,
        minute,
        tz,
      );
      if (probeUtc.getTime() <= fromDate.getTime()) continue;
      const probeLocal = getLocalPartsInTimezone(probeUtc, tz);
      if (allowedDays.has(probeLocal.weekday)) {
        // Respect multi-week interval when advancing past the current week
        if (interval > 1 && offset >= 7) {
          const weeksAhead = Math.floor(offset / 7);
          if (weeksAhead % interval !== 0) continue;
        }
        return probeUtc;
      }
    }
    return null;
  }

  if (recurrence.frequency === 'monthly') {
    const targetDom = Math.min(31, Math.max(1, recurrence.day_of_month ?? local.day));
    for (let step = 0; step <= 24; step += 1) {
      const totalMonths = local.year * 12 + (local.month - 1) + step * interval;
      const y = Math.floor(totalMonths / 12);
      const m = (totalMonths % 12) + 1;
      const clampedDay = Math.min(targetDom, daysInMonth(y, m));
      const candidate = zonedWallClockToUtc(y, m, clampedDay, hour, minute, tz);
      if (candidate.getTime() > fromDate.getTime()) {
        return candidate;
      }
    }
    return null;
  }

  // Yearly
  const targetMonth = Math.min(12, Math.max(1, recurrence.month_of_year ?? local.month));
  const targetDom = Math.min(31, Math.max(1, recurrence.day_of_month ?? local.day));
  for (let step = 0; step <= 10; step += 1) {
    const y = local.year + step * interval;
    const clampedDay = Math.min(targetDom, daysInMonth(y, targetMonth));
    const candidate = zonedWallClockToUtc(y, targetMonth, clampedDay, hour, minute, tz);
    if (candidate.getTime() > fromDate.getTime()) {
      return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// pg-boss + Mock-Clock Recurring Template Scheduler
// ---------------------------------------------------------------------------

export interface RecurringRowCreator {
  instantiateRecurringTemplate(params: {
    workspaceId: string;
    collectionId: string;
    templateId: string;
    runAt: Date;
    timezone: string;
  }): Promise<DatabaseRow>;
}

export interface RecurringTemplateSchedulerOptions {
  databaseUrl?: string;
  clock?: () => Date;
  pollIntervalMs?: number;
  enablePgBoss?: boolean;
}

export class RecurringTemplateScheduler {
  private readonly clock: () => Date;
  private boss: PgBoss | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly databaseUrl: string | undefined;
  private readonly pollIntervalMs: number;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly creator: RecurringRowCreator,
    options: RecurringTemplateSchedulerOptions = {},
  ) {
    this.clock = options.clock ?? (() => new Date());
    this.databaseUrl = options.databaseUrl;
    this.pollIntervalMs = options.pollIntervalMs ?? 60_000;
  }

  /**
   * Starts the `pg-boss` job runner & registers existing recurring template cron schedules.
   */
  async start(): Promise<void> {
    if (this.databaseUrl && !this.boss) {
      try {
        const boss = new PgBoss({
          connectionString: this.databaseUrl,
          schedule: true,
        });
        await boss.start();
        await boss.createQueue(RECURRING_TEMPLATE_QUEUE);
        await boss.work<{ workspaceId: string; collectionId: string; templateId: string }>(
          RECURRING_TEMPLATE_QUEUE,
          async (jobs) => {
            for (const job of jobs) {
              const { workspaceId, collectionId, templateId } = job.data;
              await this.executeTemplateRun(workspaceId, collectionId, templateId, this.clock());
            }
          },
        );
        this.boss = boss;
        await this.syncAllActiveSchedules();
      } catch {
        // Fallback cleanly to in-process polling if pg-boss schema is unavailable in minimal test DB
        this.boss = null;
      }
    }

    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        void this.processDueTemplates().catch(() => {});
      }, this.pollIntervalMs);
      this.pollTimer.unref?.();
    }
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.boss) {
      await this.boss.stop({ graceful: false });
      this.boss = null;
    }
  }

  get pgBossActive(): boolean {
    return this.boss !== null;
  }

  /**
   * Registers or unregisters a template's cron schedule in `pg-boss`.
   */
  async syncTemplateSchedule(params: {
    workspaceId: string;
    collectionId: string;
    templateId: string;
    recurrence: TemplateRecurrence | null;
  }): Promise<void> {
    if (!this.boss) return;
    const scheduleQueue = `${RECURRING_TEMPLATE_QUEUE}:${params.templateId}`;
    if (!params.recurrence || !params.recurrence.enabled) {
      try {
        await this.boss.unschedule(scheduleQueue);
      } catch {
        // Ignore if schedule did not exist
      }
      return;
    }

    const cron = params.recurrence.cron_expression ?? buildCronExpression(params.recurrence);
    await this.boss.createQueue(scheduleQueue);
    await this.boss.work<{ workspaceId: string; collectionId: string; templateId: string }>(
      scheduleQueue,
      async (jobs) => {
        for (const job of jobs) {
          const { workspaceId, collectionId, templateId } = job.data;
          await this.executeTemplateRun(workspaceId, collectionId, templateId, this.clock());
        }
      },
    );
    await this.boss.schedule(
      scheduleQueue,
      cron,
      {
        workspaceId: params.workspaceId,
        collectionId: params.collectionId,
        templateId: params.templateId,
      },
      {
        tz: safeTimezone(params.recurrence.timezone),
      },
    );
  }

  private async syncAllActiveSchedules(): Promise<void> {
    if (!this.boss) return;
    const rows = await this.db
      .selectFrom('collection_template')
      .select(['id', 'workspace_id', 'collection_id', 'recurrence'])
      .where('next_run_at', 'is not', null)
      .execute();

    for (const r of rows) {
      const parsed = TemplateRecurrenceSchema.safeParse(r.recurrence);
      if (parsed.success && parsed.data.enabled) {
        await this.syncTemplateSchedule({
          workspaceId: r.workspace_id,
          collectionId: r.collection_id,
          templateId: r.id,
          recurrence: parsed.data,
        });
      }
    }
  }

  async executeTemplateRun(
    workspaceId: string,
    collectionId: string,
    templateId: string,
    runAt: Date,
  ): Promise<DatabaseRow | null> {
    const tmpl = await this.db
      .selectFrom('collection_template')
      .selectAll()
      .where('id', '=', templateId)
      .where('workspace_id', '=', workspaceId)
      .where('collection_id', '=', collectionId)
      .executeTakeFirst();

    if (!tmpl || !tmpl.recurrence) return null;
    const parsed = TemplateRecurrenceSchema.safeParse(tmpl.recurrence);
    if (!parsed.success || !parsed.data.enabled) return null;

    const tz = safeTimezone(parsed.data.timezone);
    const createdRow = await this.creator.instantiateRecurringTemplate({
      workspaceId,
      collectionId,
      templateId,
      runAt,
      timezone: tz,
    });

    const nextRun = computeNextRunAt(parsed.data, runAt);
    const updatedRecurrence: TemplateRecurrence = {
      ...parsed.data,
      cron_expression: buildCronExpression(parsed.data),
      last_run_at: runAt.toISOString(),
      next_run_at: nextRun ? nextRun.toISOString() : null,
    };

    await this.db
      .updateTable('collection_template')
      .set({
        recurrence: JSON.stringify(updatedRecurrence),
        last_run_at: runAt,
        next_run_at: nextRun,
        updated_at: runAt,
      })
      .where('id', '=', templateId)
      .where('workspace_id', '=', workspaceId)
      .execute();

    return createdRow;
  }

  /**
   * Processes all due recurring templates (`next_run_at <= now`) using `FOR UPDATE SKIP LOCKED`
   * so concurrent workers never double-instantiate a scheduled occurrence.
   * Accepts an optional `now` override for deterministic mock-clock testing.
   */
  async processDueTemplates(nowOverride?: Date): Promise<DatabaseRow[]> {
    const now = nowOverride ?? this.clock();

    // Claim due template IDs atomically
    const dueTemplates = await this.db.transaction().execute(async (trx) => {
      const result = await sql<{
        id: string;
        workspace_id: string;
        collection_id: string;
        recurrence: unknown;
        next_run_at: Date;
      }>`
        SELECT id, workspace_id, collection_id, recurrence, next_run_at
        FROM collection_template
        WHERE next_run_at IS NOT NULL
          AND next_run_at <= ${now}
        ORDER BY next_run_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 50
      `.execute(trx);

      const claimed: Array<{
        id: string;
        workspace_id: string;
        collection_id: string;
        recurrence: TemplateRecurrence;
        scheduled_at: Date;
      }> = [];

      for (const row of result.rows) {
        const parsed = TemplateRecurrenceSchema.safeParse(row.recurrence);
        if (!parsed.success || !parsed.data.enabled) {
          await trx
            .updateTable('collection_template')
            .set({ next_run_at: null, updated_at: now })
            .where('id', '=', row.id)
            .execute();
          continue;
        }

        const nextRun = computeNextRunAt(parsed.data, now);
        const updatedRecurrence: TemplateRecurrence = {
          ...parsed.data,
          cron_expression: buildCronExpression(parsed.data),
          last_run_at: now.toISOString(),
          next_run_at: nextRun ? nextRun.toISOString() : null,
        };

        await trx
          .updateTable('collection_template')
          .set({
            recurrence: JSON.stringify(updatedRecurrence),
            last_run_at: now,
            next_run_at: nextRun,
            updated_at: now,
          })
          .where('id', '=', row.id)
          .execute();

        claimed.push({
          id: row.id,
          workspace_id: row.workspace_id,
          collection_id: row.collection_id,
          recurrence: parsed.data,
          scheduled_at: now,
        });
      }

      return claimed;
    });

    const createdRows: DatabaseRow[] = [];
    for (const item of dueTemplates) {
      const created = await this.creator.instantiateRecurringTemplate({
        workspaceId: item.workspace_id,
        collectionId: item.collection_id,
        templateId: item.id,
        runAt: item.scheduled_at,
        timezone: safeTimezone(item.recurrence.timezone),
      });
      createdRows.push(created);
    }

    return createdRows;
  }
}
