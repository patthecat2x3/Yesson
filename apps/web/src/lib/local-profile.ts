import type { WorkspacePerson } from '../types/inbox';

const STORAGE_KEY_LOCAL_PROFILE = 'yesson.localProfile.v1';
const LOCAL_PROFILE_EVENT = 'yesson:local-profile-updated';

export const DEFAULT_LOCAL_PROFILE: WorkspacePerson = {
  id: 'local-user',
  name: 'Local User',
  handle: 'local',
  avatar: 'L',
};

export function readLocalUserProfile(): WorkspacePerson {
  if (typeof window === 'undefined') return DEFAULT_LOCAL_PROFILE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_LOCAL_PROFILE);
    if (!raw) return DEFAULT_LOCAL_PROFILE;
    const parsed = JSON.parse(raw) as Partial<WorkspacePerson>;
    const name =
      typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Local User';
    const handle =
      typeof parsed.handle === 'string' && parsed.handle.trim()
        ? parsed.handle.trim()
        : name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'local';
    const avatar =
      typeof parsed.avatar === 'string' && parsed.avatar.trim()
        ? parsed.avatar.trim()
        : name.slice(0, 1).toUpperCase();
    return {
      id: 'local-user',
      name,
      handle,
      avatar,
    };
  } catch {
    return DEFAULT_LOCAL_PROFILE;
  }
}

export function writeLocalUserProfile(patch: {
  name?: string;
  handle?: string;
  avatar?: string;
}): WorkspacePerson {
  const current = readLocalUserProfile();
  const nextName = patch.name !== undefined && patch.name.trim() ? patch.name.trim() : current.name;
  const nextHandle =
    patch.handle !== undefined && patch.handle.trim()
      ? patch.handle
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '') || current.handle
      : patch.name !== undefined
        ? nextName.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'local'
        : current.handle;
  const nextAvatar =
    patch.avatar !== undefined && patch.avatar.trim()
      ? patch.avatar.trim()
      : patch.name !== undefined && current.avatar.length <= 2 && /^[A-Z]$/i.test(current.avatar)
        ? nextName.slice(0, 1).toUpperCase()
        : current.avatar;
  const next: WorkspacePerson = {
    id: 'local-user',
    name: nextName,
    handle: nextHandle,
    avatar: nextAvatar,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY_LOCAL_PROFILE, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(LOCAL_PROFILE_EVENT, { detail: next }));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}

export function subscribeLocalUserProfile(
  listener: (profile: WorkspacePerson) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = () => listener(readLocalUserProfile());
  window.addEventListener(LOCAL_PROFILE_EVENT, onEvent);
  window.addEventListener('storage', onEvent);
  return () => {
    window.removeEventListener(LOCAL_PROFILE_EVENT, onEvent);
    window.removeEventListener('storage', onEvent);
  };
}
