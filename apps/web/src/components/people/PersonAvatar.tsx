import { useState } from 'react';
import { useServerMediaSource } from '../../lib/server-media';

const SIZE_CLASSES = {
  xs: 'h-5 w-5 text-[10.5px]',
  sm: 'h-6 w-6 text-[11px]',
  md: 'h-7 w-7 text-xs',
  lg: 'h-12 w-12 text-lg',
} as const;

export interface PersonAvatarProps {
  name: string;
  /** Picture location. Anything else, such as initials or an emoji, belongs in `glyph`. */
  url?: string | null | undefined;
  glyph?: string | null | undefined;
  size?: keyof typeof SIZE_CLASSES;
}

export function isAvatarImageUrl(value: string | null | undefined): value is string {
  return Boolean(
    value && /^(?:https?:\/\/|data:image\/|\/(?:internal\/blobs|api\/media)\/)/i.test(value),
  );
}

export function PersonAvatar({ name, url, glyph, size = 'md' }: PersonAvatarProps) {
  const source = useServerMediaSource(isAvatarImageUrl(url) ? url : null);
  const [failedSource, setFailedSource] = useState<string | null>(null);

  if (source && failedSource !== source) {
    return (
      <img
        src={source}
        alt=""
        data-testid="person-avatar-image"
        className={`shrink-0 rounded-full object-cover ${SIZE_CLASSES[size]}`}
        onError={() => setFailedSource(source)}
      />
    );
  }
  const shortGlyph = glyph?.trim();
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${SIZE_CLASSES[size]}`}
      style={{ backgroundColor: 'var(--yesson-bg-active)', color: 'var(--yesson-text)' }}
    >
      {shortGlyph && shortGlyph.length <= 8
        ? shortGlyph
        : (name.trim().charAt(0) || 'Y').toUpperCase()}
    </span>
  );
}
