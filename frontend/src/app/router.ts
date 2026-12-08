import { useEffect, useState } from 'react';

/**
 * Minimal History-API router (no new dependency).
 * Paths: /, /login, /register, /distributor, /profile, /admin, /admin/distributors,
 * /admin/movies, /admin/rooms, /movies/:id, /movies/:id/showtimes, /showtimes/:id/seats,
 * /history, /history/:bookingId
 * Paths: /, /search, /login, /register, /distributor, /profile, /admin, /admin/distributors,
 * /admin/movies, /admin/rooms, /admin/pricing, /movies/:id, /movies/:id/showtimes,
 * /showtimes/:id/seats, /distributor/revenue
 */
export function navigate(path: string, replace = false) {
  const previousPath = window.location.pathname;
  if (replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  // A new page starts at the top; a query-only change (e.g. switching a chip) keeps the scroll.
  if (window.location.pathname !== previousPath) window.scrollTo(0, 0);
}

function currentLocation() {
  return { path: window.location.pathname, search: window.location.search };
}

/** Re-renders on every navigation, including changes of the query string only. */
export function useLocation(): { path: string; search: string } {
  const [location, setLocation] = useState(currentLocation);
  useEffect(() => {
    const onChange = () => {
      const next = currentLocation();
      setLocation((prev) => (prev.path === next.path && prev.search === next.search ? prev : next));
    };
    window.addEventListener('popstate', onChange);
    return () => window.removeEventListener('popstate', onChange);
  }, []);
  return location;
}

export function usePath(): string {
  return useLocation().path;
}

/** Matches `/movies/:id`-style patterns; returns the params or null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const names: string[] = [];
  const regex = new RegExp(
    '^' +
      pattern.replace(/:([a-zA-Z]+)/g, (_, name: string) => {
        names.push(name);
        return '([^/]+)';
      }) +
      '/?$',
  );
  const match = regex.exec(path);
  if (!match) return null;
  return Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(match[i + 1]!)]));
}

/** Only same-site paths are accepted as a redirect target after login (no open redirect). */
export function safeNextPath(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  return raw;
}
