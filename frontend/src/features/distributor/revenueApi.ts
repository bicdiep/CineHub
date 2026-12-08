import { apiRequest } from '../../shared/api/http.js';

export interface SalesFigures {
  tickets: number;
  /** VND as a BIGINT string. */
  revenue: string;
}

export interface ShowtimeOption {
  showtimeId: string;
  movieId: string;
  movieTitle: string;
  roomName: string;
  startTime: string;
}

export interface RevenueReport {
  from: string;
  to: string;
  totals: SalesFigures;
  byMovie: (SalesFigures & { movieId: string; title: string })[];
  byDate: (SalesFigures & { date: string })[];
  byShowtime: (SalesFigures & ShowtimeOption)[];
  byTicketType: (SalesFigures & { code: string })[];
  options: {
    movies: { movieId: string; title: string }[];
    showtimes: ShowtimeOption[];
  };
}

export interface RevenueQuery {
  from: string;
  to: string;
  movieId: string;
  showtimeId: string;
}

/** UC14: figures of the signed-in distributor's own films. Empty filters are not sent. */
export function fetchRevenue(query: RevenueQuery): Promise<RevenueReport> {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== ''));
  return apiRequest<{ data: RevenueReport }>(`/distributor/revenue?${params}`).then(
    (res) => res.data,
  );
}
