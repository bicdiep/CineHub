import { useEffect, useState } from 'react';
import { ApiError } from '../../shared/api/http.js';
import { fetchMovie, fetchShowtimes } from './catalogApi.js';
import type { MovieDetails, Showtime } from './catalogApi.js';

export type MovieState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error' }
  | { status: 'ready'; movie: MovieDetails; showtimes: Showtime[] };

/**
 * UC06 step 2: the movie and its upcoming showtimes. The caller remounts it per movie id
 * (React `key`), so it always starts in the loading state.
 */
export function useMovieWithShowtimes(movieId: string): {
  state: MovieState;
  retry: () => void;
} {
  const [state, setState] = useState<MovieState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([fetchMovie(movieId), fetchShowtimes(movieId)]).then(
      ([movie, showtimes]) => {
        if (active) setState({ status: 'ready', movie, showtimes });
      },
      (error: unknown) => {
        if (!active) return;
        // UC06 A1: the movie is no longer available.
        // A malformed id in the address (400) cannot name a movie either.
        const notFound = error instanceof ApiError && [400, 404].includes(error.status);
        setState({ status: notFound ? 'not-found' : 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [movieId, attempt]);

  return {
    state,
    retry: () => {
      setState({ status: 'loading' });
      setAttempt((n) => n + 1);
    },
  };
}
