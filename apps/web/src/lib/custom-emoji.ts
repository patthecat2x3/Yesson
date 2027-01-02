import {
  isUuidV7,
  type WorkspaceCustomEmoji,
  type WorkspaceCustomEmojiListResponse,
} from '@yesson/contracts';
import { useCallback, useEffect, useState } from 'react';
import { IdentityApiError, requestJson } from './identity-api';
import { isLocalBlobUri, resolveLocalBlobUrl, uploadWorkspaceMedia } from './local-blob-store';
import { getServerRootUrl } from './server-config';

export interface CustomWorkspaceEmoji {
  id: string;
  workspaceId: string;
  shortcode: string;
  url: string;
  createdBy: string;
  createdAt: string;
}

const STORAGE_KEY_CUSTOM_EMOJI = 'yesson.customEmoji.v1';
const CUSTOM_EMOJI_EVENT = 'yesson:custom-emoji-updated';

export function normalizeEmojiShortcode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^:+|:+$/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+/, '')
    .slice(0, 32)
    .replace(/[_-]+$/, '');
}

function readAllCustomEmojis(): CustomWorkspaceEmoji[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CUSTOM_EMOJI);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomWorkspaceEmoji =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as CustomWorkspaceEmoji).id === 'string' &&
        typeof (item as CustomWorkspaceEmoji).workspaceId === 'string' &&
        typeof (item as CustomWorkspaceEmoji).shortcode === 'string' &&
        typeof (item as CustomWorkspaceEmoji).url === 'string',
    );
  } catch {
    return [];
  }
}

function writeAllCustomEmojis(items: readonly CustomWorkspaceEmoji[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_CUSTOM_EMOJI, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(CUSTOM_EMOJI_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function listCustomEmojis(workspaceId?: string): CustomWorkspaceEmoji[] {
  const all = readAllCustomEmojis();
  if (!workspaceId) return all;
  return all.filter((e) => e.workspaceId === workspaceId);
}

// --- Server storage ----------------------------------------------------------

interface EmojiSync {
  workspaceId: string;
  /** False in Local-Only mode and when not signed in: emoji then stay on this device. */
  connected: boolean;
}

let activeSync: EmojiSync = { workspaceId: '', connected: false };
/** Counts changes made here, to drop a list that was read before the latest one. */
let revision = 0;

function isConnected(workspaceId: string): boolean {
  return activeSync.connected && activeSync.workspaceId === workspaceId;
}

function toRecord(emoji: WorkspaceCustomEmoji): CustomWorkspaceEmoji {
  return {
    id: emoji.id,
    workspaceId: emoji.workspace_id,
    shortcode: emoji.shortcode,
    url: emoji.media_url,
    createdBy: emoji.created_by_name ?? '',
    createdAt: emoji.created_at,
  };
}

const emojiPath = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}/emojis`;

/** Emoji from before this workspace stored them on the server; server IDs are UUIDs. */
const isUnsent = (emoji: CustomWorkspaceEmoji) => !isUuidV7(emoji.id);

function replaceWorkspaceEmojis(workspaceId: string, items: readonly CustomWorkspaceEmoji[]): void {
  writeAllCustomEmojis([
    ...items,
    ...readAllCustomEmojis().filter((e) => e.workspaceId !== workspaceId),
  ]);
}

async function uploadEmojiImage(workspaceId: string, file: File): Promise<string> {
  const uploaded = await uploadWorkspaceMedia(file, {
    workspaceId,
    apiBaseUrl: getServerRootUrl(),
  });
  // The uploader falls back to this device when the server refuses, where nobody else can see it.
  if (!isUuidV7(uploaded.id)) throw new Error('Could not upload this image.');
  return `/internal/blobs/${uploaded.id}`;
}

function createOnServer(
  workspaceId: string,
  shortcode: string,
  mediaUrl: string,
): Promise<WorkspaceCustomEmoji> {
  return requestJson('POST', emojiPath(workspaceId), { shortcode, media_url: mediaUrl });
}

/** Sends an emoji that only exists on this device. Returns what is left to keep here, if anything. */
async function sendLocalEmoji(emoji: CustomWorkspaceEmoji): Promise<CustomWorkspaceEmoji | null> {
  try {
    const blobId = /\/internal\/blobs\/([0-9a-f-]{36})/.exec(emoji.url)?.[1];
    let mediaUrl = blobId && isUuidV7(blobId) ? `/internal/blobs/${blobId}` : null;
    if (!mediaUrl) {
      const source = isLocalBlobUri(emoji.url) ? await resolveLocalBlobUrl(emoji.url) : emoji.url;
      const blob = await (await fetch(source)).blob();
      const file = new File([blob], `${emoji.shortcode}.${blob.type.split('/')[1] ?? 'png'}`, {
        type: blob.type,
      });
      mediaUrl = await uploadEmojiImage(emoji.workspaceId, file);
    }
    return toRecord(await createOnServer(emoji.workspaceId, emoji.shortcode, mediaUrl));
  } catch (err) {
    // The workspace already has an emoji with this name, which takes its place.
    return err instanceof IdentityApiError && err.status === 409 ? null : emoji;
  }
}

/** Makes this browser's copy match the server, sending emoji that only exist here first. */
export async function syncCustomEmojis(workspaceId: string): Promise<void> {
  const unsent = listCustomEmojis(workspaceId).filter(isUnsent);
  const kept: CustomWorkspaceEmoji[] = [];
  for (const emoji of unsent) {
    const result = await sendLocalEmoji(emoji);
    if (result && isUnsent(result)) kept.push(result);
  }
  const startedAt = revision;
  const res = await requestJson<WorkspaceCustomEmojiListResponse>('GET', emojiPath(workspaceId));
  if (revision !== startedAt) return;
  const items = res.results.map(toRecord);
  replaceWorkspaceEmojis(workspaceId, [
    ...items,
    ...kept.filter((e) => !items.some((saved) => saved.shortcode === e.shortcode)),
  ]);
}

const EMOJI_REFRESH_MS = 5 * 60_000;

/** Keeps the active workspace's emoji in step with the server while connected to one. */
export function useCustomEmojiSync(workspaceId: string, connected: boolean): void {
  useEffect(() => {
    activeSync = { workspaceId, connected: connected && isUuidV7(workspaceId) };
    window.dispatchEvent(new CustomEvent(CUSTOM_EMOJI_EVENT));
    if (!activeSync.connected) return;
    let lastRun = 0;
    const run = () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastRun < 30_000) return;
      lastRun = Date.now();
      void syncCustomEmojis(workspaceId).catch(() => {
        // Offline: the copy in this browser stays in use.
      });
    };
    run();
    const timer = window.setInterval(run, EMOJI_REFRESH_MS);
    document.addEventListener('visibilitychange', run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
    };
  }, [connected, workspaceId]);
}

// --- Changes -----------------------------------------------------------------

export async function addCustomEmoji(input: {
  workspaceId: string;
  shortcode: string;
  file: File;
  createdBy: string;
}): Promise<CustomWorkspaceEmoji> {
  const normalized = normalizeEmojiShortcode(input.shortcode);
  if (normalized.length < 2) {
    throw new Error('Shortcode must be at least 2 letters, numbers, hyphens, or underscores.');
  }
  if (listCustomEmojis(input.workspaceId).some((e) => e.shortcode.toLowerCase() === normalized)) {
    throw new Error(`An emoji named :${normalized}: already exists in this workspace.`);
  }
  let record: CustomWorkspaceEmoji;
  if (isConnected(input.workspaceId)) {
    const mediaUrl = await uploadEmojiImage(input.workspaceId, input.file);
    record = toRecord(await createOnServer(input.workspaceId, normalized, mediaUrl));
    revision += 1;
  } else {
    const uploaded = await uploadWorkspaceMedia(input.file, { workspaceId: input.workspaceId });
    record = {
      id: `cemoji-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      workspaceId: input.workspaceId,
      shortcode: normalized,
      url: uploaded.url,
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
    };
  }
  writeAllCustomEmojis([record, ...readAllCustomEmojis().filter((e) => e.id !== record.id)]);
  return record;
}

/** Removes an emoji at once, and puts it back if the server refuses. */
export async function deleteCustomEmoji(workspaceId: string, emojiId: string): Promise<void> {
  const all = readAllCustomEmojis();
  const removed = all.find((e) => e.workspaceId === workspaceId && e.id === emojiId);
  if (!removed) return;
  revision += 1;
  writeAllCustomEmojis(all.filter((e) => e !== removed));
  if (!isConnected(workspaceId) || isUnsent(removed)) return;
  try {
    await requestJson('DELETE', `${emojiPath(workspaceId)}/${encodeURIComponent(emojiId)}`);
  } catch (err) {
    if (err instanceof IdentityApiError && err.status === 404) return; // Already gone.
    writeAllCustomEmojis([removed, ...readAllCustomEmojis()]);
    throw err;
  } finally {
    revision += 1;
  }
}

export function subscribeCustomEmojis(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CUSTOM_EMOJI_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CUSTOM_EMOJI_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

/** Emoji of `workspaceId`, or of the workspace that is open. */
export function useCustomEmojis(workspaceId?: string): CustomWorkspaceEmoji[] {
  const read = useCallback(
    () => listCustomEmojis(workspaceId || activeSync.workspaceId || undefined),
    [workspaceId],
  );
  const [items, setItems] = useState<CustomWorkspaceEmoji[]>(read);
  useEffect(() => {
    setItems(read());
    return subscribeCustomEmojis(() => setItems(read()));
  }, [read]);
  return items;
}
