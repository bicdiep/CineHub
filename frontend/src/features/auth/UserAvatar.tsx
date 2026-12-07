import { useState } from 'react';

const initialOf = (name: string) => (name.trim().split(/\s+/).pop() ?? '').charAt(0).toUpperCase();

/**
 * The avatar image, or the initial of the name when there is none. The file lives on the server
 * that received it, so it can be missing (for example another machine sharing the same database):
 * the initial is shown then instead of a broken image.
 */
export function UserAvatar({
  src,
  name,
  alt = '',
  className = '',
}: {
  src: string | null;
  name: string;
  alt?: string;
  className?: string;
}) {
  // Remember which source failed, so that a newly chosen image is tried again.
  const [failed, setFailed] = useState<string | null>(null);
  return src && src !== failed ? (
    <img className={`avatar ${className}`} src={src} alt={alt} onError={() => setFailed(src)} />
  ) : (
    <span className={`avatar avatar-initials ${className}`} aria-hidden="true">
      {initialOf(name) || '?'}
    </span>
  );
}
