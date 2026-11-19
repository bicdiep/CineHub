import { useState } from 'react';

/**
 * Poster image, or a branded placeholder with the title when there is no poster or it fails to load
 * (the demo seed has no poster files). Decorative: the title is always shown next to it.
 */
export function MoviePoster({
  src,
  title,
  className = '',
}: {
  src: string | null;
  title: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        className={`poster ${className}`}
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className={`poster poster-placeholder ${className}`} aria-hidden="true">
      <span>{title}</span>
    </div>
  );
}
