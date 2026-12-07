import { useState } from 'react';

/**
 * Poster image, or a branded placeholder with the title when there is no poster or it fails to load
 * (the demo seed has no poster files). Decorative: the title is always shown next to it.
 */
export function MoviePoster({
  src,
  title,
  className = '',
  eager = false,
}: {
  src: string | null;
  title: string;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        className={`poster ${className}`}
        src={src}
        alt={title}
        width={200}
        height={300}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : undefined}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div
      className={`poster poster-placeholder ${className}`}
      role="img"
      aria-label={`Chưa có poster: ${title}`}
    >
      <svg
        className="poster-placeholder-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="3" ry="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>
      <span className="poster-placeholder-title">{title}</span>
    </div>
  );
}
