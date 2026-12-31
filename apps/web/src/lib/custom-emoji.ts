import { useEffect, useState } from 'react';
import { uploadWorkspaceMedia } from './local-blob-store';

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
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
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
  const existing = readAllCustomEmojis();
  if (
    existing.some(
      (e) => e.workspaceId === input.workspaceId && e.shortcode.toLowerCase() === normalized,
    )
  ) {
    throw new Error(`An emoji named :${normalized}: already exists in this workspace.`);
  }
  const uploaded = await uploadWorkspaceMedia(input.file, { workspaceId: input.workspaceId });
  const record: CustomWorkspaceEmoji = {
    id: `cemoji-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    workspaceId: input.workspaceId,
    shortcode: normalized,
    url: uploaded.url,
    createdBy: input.createdBy,
    createdAt: new Date().toISOString(),
  };
  writeAllCustomEmojis([record, ...existing]);
  return record;
}

export function deleteCustomEmoji(workspaceId: string, emojiId: string): void {
  const next = readAllCustomEmojis().filter(
    (e) => !(e.workspaceId === workspaceId && e.id === emojiId),
  );
  writeAllCustomEmojis(next);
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

export function useCustomEmojis(workspaceId?: string): CustomWorkspaceEmoji[] {
  const [items, setItems] = useState<CustomWorkspaceEmoji[]>(() => listCustomEmojis(workspaceId));
  useEffect(() => {
    setItems(listCustomEmojis(workspaceId));
    return subscribeCustomEmojis(() => setItems(listCustomEmojis(workspaceId)));
  }, [workspaceId]);
  return items;
}
