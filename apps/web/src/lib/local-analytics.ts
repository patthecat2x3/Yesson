import type { PageAnalyticsResponse } from '@yesson/contracts';

const STORAGE_KEY_LOCAL_ANALYTICS = 'yesson.localAnalytics.v1';

interface LocalPageAnalyticsStoreEntry {
  dailyViews: Record<string, number>;
  allowViewHistory: boolean;
  viewers: Array<{
    user_id: string;
    name: string;
    avatar_url?: string | null;
    last_viewed_at: string;
    view_count: number;
  }>;
}

type LocalAnalyticsStoreMap = Record<string, LocalPageAnalyticsStoreEntry>;

function storeKey(workspaceId: string, pageId: string): string {
  return `${workspaceId}::${pageId}`;
}

function readStore(): LocalAnalyticsStoreMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_LOCAL_ANALYTICS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as LocalAnalyticsStoreMap;
  } catch {
    return {};
  }
}

function writeStore(map: LocalAnalyticsStoreMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY_LOCAL_ANALYTICS, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function ensureEntry(
  map: LocalAnalyticsStoreMap,
  workspaceId: string,
  pageId: string,
): LocalPageAnalyticsStoreEntry {
  const key = storeKey(workspaceId, pageId);
  const existing = map[key];
  if (existing) return existing;
  const created: LocalPageAnalyticsStoreEntry = {
    dailyViews: {},
    allowViewHistory: false,
    viewers: [],
  };
  map[key] = created;
  return created;
}

export function recordLocalPageView(
  workspaceId: string,
  pageId: string,
  viewer: { id: string; name: string; avatar?: string | null },
  now = new Date(),
): void {
  const map = readStore();
  const entry = ensureEntry(map, workspaceId, pageId);
  const dateKey = now.toISOString().slice(0, 10);
  entry.dailyViews[dateKey] = (entry.dailyViews[dateKey] ?? 0) + 1;

  if (entry.allowViewHistory) {
    const existingViewer = entry.viewers.find((v) => v.user_id === viewer.id);
    if (existingViewer) {
      existingViewer.name = viewer.name;
      existingViewer.avatar_url = viewer.avatar ?? null;
      existingViewer.last_viewed_at = now.toISOString();
      existingViewer.view_count += 1;
    } else {
      entry.viewers.unshift({
        user_id: viewer.id,
        name: viewer.name,
        avatar_url: viewer.avatar ?? null,
        last_viewed_at: now.toISOString(),
        view_count: 1,
      });
    }
  }
  writeStore(map);
}

export function setLocalViewerHistoryPreference(
  workspaceId: string,
  pageId: string,
  allow: boolean,
  viewer: { id: string; name: string; avatar?: string | null },
  now = new Date(),
): void {
  const map = readStore();
  const entry = ensureEntry(map, workspaceId, pageId);
  entry.allowViewHistory = allow;
  if (allow) {
    const existingViewer = entry.viewers.find((v) => v.user_id === viewer.id);
    if (existingViewer) {
      existingViewer.name = viewer.name;
      existingViewer.avatar_url = viewer.avatar ?? null;
      existingViewer.last_viewed_at = now.toISOString();
    } else {
      entry.viewers.unshift({
        user_id: viewer.id,
        name: viewer.name,
        avatar_url: viewer.avatar ?? null,
        last_viewed_at: now.toISOString(),
        view_count: 1,
      });
    }
  } else {
    entry.viewers = entry.viewers.filter((v) => v.user_id !== viewer.id);
  }
  writeStore(map);
}

export function readLocalPageAnalytics(params: {
  workspaceId: string;
  pageId: string;
  days: number;
  fallbackViews?: number;
  localEditCount?: number;
  createdAt?: string | undefined;
  createdByName?: string | undefined;
  createdByAvatar?: string | null | undefined;
  lastEditedAt?: string | undefined;
  lastEditedByName?: string | undefined;
  lastEditedByAvatar?: string | null | undefined;
}): PageAnalyticsResponse {
  const map = readStore();
  const entry = map[storeKey(params.workspaceId, params.pageId)];
  const today = new Date();
  const todayKey = today.toISOString().slice(0, 10);
  const daily = [];
  let totalViews = 0;
  let totalUnique = 0;

  for (let i = params.days - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86_400_000);
    const dateKey = d.toISOString().slice(0, 10);
    const storedViews = entry?.dailyViews[dateKey] ?? 0;
    const views =
      dateKey === todayKey ? Math.max(storedViews, params.fallbackViews ?? 1) : storedViews;
    const unique = views > 0 ? 1 : 0;
    const edits = dateKey === todayKey ? (params.localEditCount ?? 0) : 0;
    totalViews += views;
    totalUnique += unique;
    daily.push({
      date: dateKey,
      views,
      unique_viewers: unique,
      edits,
    });
  }

  return {
    workspace_id: params.workspaceId,
    block_id: params.pageId,
    days: params.days,
    total_views: totalViews,
    unique_viewers: Math.max(1, totalUnique),
    total_edits: params.localEditCount ?? 0,
    last_edited_at: params.lastEditedAt ?? today.toISOString(),
    daily,
    viewer_history_allowed: entry?.allowViewHistory ?? false,
    viewers: entry?.allowViewHistory ? (entry.viewers ?? []) : [],
    created_by: {
      user_id: null,
      name: params.createdByName || 'You',
      avatar_url: params.createdByAvatar ?? null,
      at: params.createdAt ?? today.toISOString(),
    },
    last_edited_by: {
      user_id: null,
      name: params.lastEditedByName || 'You',
      avatar_url: params.lastEditedByAvatar ?? null,
      at: params.lastEditedAt ?? today.toISOString(),
    },
  };
}
