import crypto from 'node:crypto';
import {
  createUuidV7,
  type PageAnalyticsResponse,
  type PageViewDailyPoint,
  type RecordPageViewResponse,
  type WorkspaceAnalyticsResponse,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeDateKey(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function extractBlockIcon(properties: Record<string, unknown> | null | undefined): string | null {
  if (!properties || typeof properties !== 'object') return null;
  const icon = properties['icon'];
  return typeof icon === 'string' && icon.length > 0 ? icon : null;
}

export class AnalyticsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
    private readonly securityPolicyService: SecurityPolicyService,
    private readonly authSecret: string,
  ) {}

  private computeDailyViewerHash(
    workspaceId: string,
    viewDate: string,
    viewerIdentity: string,
  ): string {
    return crypto
      .createHmac('sha256', this.authSecret)
      .update(`${workspaceId}:${viewDate}:${viewerIdentity}`)
      .digest('hex');
  }

  /**
   * Privacy-respecting view counter: records 1 view in `page_view_daily` and uses a
   * daily-rotated HMAC-SHA256 digest in `page_view_viewer_daily` (zero PII, zero
   * cross-day tracking).
   */
  async recordPageView(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
    viewerToken?: string,
    now: Date = new Date(),
  ): Promise<RecordPageViewResponse> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'read');

    const block = await this.db
      .selectFrom('block')
      .select(['id', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .executeTakeFirst();

    if (!block || block.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Page ${blockId} not found`);
    }

    const viewDate = toIsoDate(now);
    const identity = actorId ?? viewerToken ?? 'anonymous';
    const viewerHash = this.computeDailyViewerHash(workspaceId, viewDate, identity);

    const updated = await this.db.transaction().execute(async (trx) => {
      const uniqueInsert = await sql<{ viewer_hash: string }>`
        INSERT INTO page_view_viewer_daily (workspace_id, block_id, view_date, viewer_hash)
        VALUES (${workspaceId}::uuid, ${blockId}::uuid, ${viewDate}::date, ${viewerHash})
        ON CONFLICT (workspace_id, block_id, view_date, viewer_hash) DO NOTHING
        RETURNING viewer_hash
      `.execute(trx);

      const uniqueDelta = uniqueInsert.rows.length > 0 ? 1 : 0;

      const daily = await sql<{ view_count: number; unique_viewer_count: number }>`
        INSERT INTO page_view_daily (
          id,
          workspace_id,
          block_id,
          view_date,
          view_count,
          unique_viewer_count,
          updated_at
        )
        VALUES (
          ${createUuidV7()}::uuid,
          ${workspaceId}::uuid,
          ${blockId}::uuid,
          ${viewDate}::date,
          1,
          ${uniqueDelta},
          ${now}
        )
        ON CONFLICT (workspace_id, block_id, view_date) DO UPDATE
        SET
          view_count = page_view_daily.view_count + 1,
          unique_viewer_count = page_view_daily.unique_viewer_count + EXCLUDED.unique_viewer_count,
          updated_at = EXCLUDED.updated_at
        RETURNING view_count, unique_viewer_count
      `.execute(trx);

      return daily.rows[0] ?? { view_count: 1, unique_viewer_count: uniqueDelta };
    });

    return {
      recorded: true,
      view_date: viewDate,
      view_count: Number(updated.view_count),
      unique_viewer_count: Number(updated.unique_viewer_count),
    };
  }

  async getPageAnalytics(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
    daysInput = 30,
    now: Date = new Date(),
  ): Promise<PageAnalyticsResponse> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'read');

    const days = Math.max(1, Math.min(365, Math.floor(daysInput)));
    const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const startDate = new Date(endDate.getTime() - (days - 1) * DAY_MS);
    const startDateStr = toIsoDate(startDate);
    const endDateStr = toIsoDate(endDate);

    const block = await this.db
      .selectFrom('block')
      .select(['id', 'updated_at', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .executeTakeFirst();

    if (!block || block.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Page ${blockId} not found`);
    }

    const [viewRows, editRows] = await Promise.all([
      sql<{ view_date: Date | string; view_count: number; unique_viewer_count: number }>`
        SELECT view_date, view_count, unique_viewer_count
        FROM page_view_daily
        WHERE workspace_id = ${workspaceId}::uuid
          AND block_id = ${blockId}::uuid
          AND view_date >= ${startDateStr}::date
          AND view_date <= ${endDateStr}::date
        ORDER BY view_date ASC
      `.execute(this.db),
      sql<{ edit_date: Date | string; edit_count: string }>`
        SELECT (created_at AT TIME ZONE 'UTC')::date AS edit_date, COUNT(*) AS edit_count
        FROM page_activity
        WHERE workspace_id = ${workspaceId}::uuid
          AND page_id = ${blockId}::uuid
          AND category = 'edit'
          AND created_at >= ${startDate}
        GROUP BY (created_at AT TIME ZONE 'UTC')::date
        ORDER BY edit_date ASC
      `.execute(this.db),
    ]);

    const viewsByDate = new Map<string, { views: number; unique: number }>();
    for (const r of viewRows.rows) {
      viewsByDate.set(normalizeDateKey(r.view_date), {
        views: Number(r.view_count),
        unique: Number(r.unique_viewer_count),
      });
    }

    const editsByDate = new Map<string, number>();
    for (const r of editRows.rows) {
      editsByDate.set(normalizeDateKey(r.edit_date), Number(r.edit_count));
    }

    const daily: PageViewDailyPoint[] = [];
    let totalViews = 0;
    let uniqueViewers = 0;
    let totalEdits = 0;

    for (let i = 0; i < days; i += 1) {
      const dateStr = toIsoDate(new Date(startDate.getTime() + i * DAY_MS));
      const v = viewsByDate.get(dateStr) ?? { views: 0, unique: 0 };
      const e = editsByDate.get(dateStr) ?? 0;
      totalViews += v.views;
      uniqueViewers += v.unique;
      totalEdits += e;
      daily.push({
        date: dateStr,
        views: v.views,
        unique_viewers: v.unique,
        edits: e,
      });
    }

    return {
      workspace_id: workspaceId,
      block_id: blockId,
      days,
      total_views: totalViews,
      unique_viewers: uniqueViewers,
      total_edits: totalEdits,
      last_edited_at: block.updated_at ? toIso(block.updated_at) : null,
      daily,
    };
  }

  async getWorkspaceAnalytics(
    workspaceId: string,
    actorId: string | null,
    daysInput = 30,
    now: Date = new Date(),
  ): Promise<WorkspaceAnalyticsResponse> {
    await this.securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);

    const days = Math.max(1, Math.min(365, Math.floor(daysInput)));
    const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const startDate = new Date(endDate.getTime() - (days - 1) * DAY_MS);
    const startDateStr = toIsoDate(startDate);
    const endDateStr = toIsoDate(endDate);

    // Zero-leak: only include pages & activity the requesting admin can read (never leak private teamspace pages/activity — BUG-040)
    const [readableIds, { subquery: readableSubquery }] = await Promise.all([
      this.permissionsService.getReadableBlockIds(workspaceId, actorId),
      this.permissionsService.getReadableBlocksSql(workspaceId, actorId),
    ]);

    const [activeBlocks, verifications, dailyViewRows, dailyEditRows, contributorsRow] =
      await Promise.all([
        this.db
          .selectFrom('block')
          .select(['id', 'type', 'title', 'properties', 'updated_at'])
          .where('workspace_id', '=', workspaceId)
          .where('deleted_at', 'is', null)
          .where('type', 'in', ['page', 'collection_view_page'])
          .execute(),
        this.db
          .selectFrom('page_verification')
          .select(['block_id', 'expires_at'])
          .where('workspace_id', '=', workspaceId)
          .execute(),
        sql<{
          block_id: string;
          view_date: Date | string;
          view_count: number;
          unique_viewer_count: number;
        }>`
          SELECT block_id, view_date, view_count, unique_viewer_count
          FROM page_view_daily
          WHERE workspace_id = ${workspaceId}::uuid
            AND view_date >= ${startDateStr}::date
            AND view_date <= ${endDateStr}::date
        `.execute(this.db),
        sql<{ edit_date: Date | string; edit_count: string }>`
          SELECT (created_at AT TIME ZONE 'UTC')::date AS edit_date, COUNT(*) AS edit_count
          FROM page_activity
          WHERE workspace_id = ${workspaceId}::uuid
            AND page_id IN ${readableSubquery}
            AND category = 'edit'
            AND created_at >= ${startDate}
          GROUP BY (created_at AT TIME ZONE 'UTC')::date
        `.execute(this.db),
        sql<{ cnt: string }>`
          SELECT COUNT(DISTINCT actor_id) AS cnt
          FROM page_activity
          WHERE workspace_id = ${workspaceId}::uuid
            AND page_id IN ${readableSubquery}
            AND actor_id IS NOT NULL
            AND created_at >= ${startDate}
        `.execute(this.db),
      ]);

    const visibleBlocks = activeBlocks.filter((b) => readableIds.has(b.id));
    const visibleBlockById = new Map(visibleBlocks.map((b) => [b.id, b]));

    const verificationStatusByBlock = new Map<string, 'verified' | 'expired'>();
    let verifiedPages = 0;
    let expiredVerifications = 0;
    for (const v of verifications) {
      if (!visibleBlockById.has(v.block_id)) continue;
      const isExpired = v.expires_at !== null && new Date(v.expires_at).getTime() <= now.getTime();
      const status: 'verified' | 'expired' = isExpired ? 'expired' : 'verified';
      verificationStatusByBlock.set(v.block_id, status);
      if (isExpired) {
        expiredVerifications += 1;
      } else {
        verifiedPages += 1;
      }
    }

    const dailyViewsMap = new Map<string, { views: number; unique: number }>();
    const perPageViews = new Map<string, { views: number; unique: number }>();

    for (const r of dailyViewRows.rows) {
      if (!visibleBlockById.has(r.block_id)) continue;
      const dateKey = normalizeDateKey(r.view_date);
      const vc = Number(r.view_count);
      const uc = Number(r.unique_viewer_count);

      const dCur = dailyViewsMap.get(dateKey) ?? { views: 0, unique: 0 };
      dCur.views += vc;
      dCur.unique += uc;
      dailyViewsMap.set(dateKey, dCur);

      const pCur = perPageViews.get(r.block_id) ?? { views: 0, unique: 0 };
      pCur.views += vc;
      pCur.unique += uc;
      perPageViews.set(r.block_id, pCur);
    }

    const editsByDate = new Map<string, number>();
    for (const r of dailyEditRows.rows) {
      editsByDate.set(normalizeDateKey(r.edit_date), Number(r.edit_count));
    }

    const dailyTrend: PageViewDailyPoint[] = [];
    let totalViews = 0;
    let uniqueViewers = 0;

    for (let i = 0; i < days; i += 1) {
      const dateStr = toIsoDate(new Date(startDate.getTime() + i * DAY_MS));
      const v = dailyViewsMap.get(dateStr) ?? { views: 0, unique: 0 };
      const e = editsByDate.get(dateStr) ?? 0;
      totalViews += v.views;
      uniqueViewers += v.unique;
      dailyTrend.push({
        date: dateStr,
        views: v.views,
        unique_viewers: v.unique,
        edits: e,
      });
    }

    const topPages = Array.from(perPageViews.entries())
      .sort((a, b) => b[1].views - a[1].views || b[1].unique - a[1].unique)
      .slice(0, 10)
      .map(([blockId, counts]) => {
        const blk = visibleBlockById.get(blockId)!;
        return {
          block_id: blockId,
          title: blk.title || 'Untitled',
          icon: extractBlockIcon(blk.properties),
          views: counts.views,
          unique_viewers: counts.unique,
          last_edited_at: blk.updated_at ? toIso(blk.updated_at) : null,
          verification_status: verificationStatusByBlock.get(blockId) ?? null,
        };
      });

    const staleCutoffMs = now.getTime() - 90 * DAY_MS;
    const stalePages = visibleBlocks
      .filter((b) => new Date(b.updated_at).getTime() <= staleCutoffMs)
      .sort((a, b) => new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime())
      .slice(0, 10)
      .map((b) => {
        const updatedMs = new Date(b.updated_at).getTime();
        return {
          block_id: b.id,
          title: b.title || 'Untitled',
          icon: extractBlockIcon(b.properties),
          last_edited_at: toIso(b.updated_at),
          days_since_edit: Math.max(0, Math.floor((now.getTime() - updatedMs) / DAY_MS)),
          verification_status: verificationStatusByBlock.get(b.id) ?? null,
        };
      });

    return {
      workspace_id: workspaceId,
      days,
      total_views: totalViews,
      unique_viewers: uniqueViewers,
      total_pages: visibleBlocks.length,
      verified_pages: verifiedPages,
      expired_verifications: expiredVerifications,
      active_contributors: Number(contributorsRow.rows[0]?.cnt ?? 0),
      top_pages: topPages,
      stale_pages: stalePages,
      daily_trend: dailyTrend,
    };
  }
}
