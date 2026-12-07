import { seatTypeLabel } from '../../shared/utils/format.js';
import type { RevenueReport } from './revenueApi.js';

/** Films beyond this many are folded into one slice. */
export const MAX_COLORS = 5;
/** Longer periods are drawn month by month, so the chart stays readable. */
const MAX_DAYS = 62;

export interface DonutSlice {
  key: string;
  label: string;
  revenue: string;
  tickets: number;
  /** Colour class 1-5, or 0 for the grey "others" slice. */
  color: number;
}

export interface TrendPoint {
  key: string;
  label: string;
  short: string;
  revenue: string;
  tickets: number;
}

/**
 * Every day of the period, including days without a sale, so a line never skips a gap. Days after
 * `today` are left out unless something was sold on them.
 */
export function trendPoints({ from, to, byDate }: RevenueReport, today: string): TrendPoint[] {
  const lastSale = byDate.at(-1)?.date ?? from;
  const reached = lastSale > today ? lastSale : today;
  const end = to < reached ? to : reached;
  const days: string[] = [];
  for (let day = new Date(from); days.length === 0 || days.at(-1)! < end;) {
    days.push(day.toISOString().slice(0, 10));
    day = new Date(day.getTime() + 86_400_000);
  }
  const monthly = days.length > MAX_DAYS;
  const keyOf = (date: string) => (monthly ? date.slice(0, 7) : date);

  return [...new Set(days.map(keyOf))].map((key) => {
    const sales = byDate.filter((d) => keyOf(d.date) === key);
    const [year, month, day] = key.split('-');
    return {
      key,
      label: monthly ? `Tháng ${month}/${year}` : `${day}/${month}/${year}`,
      short: monthly ? `${month}/${year}` : `${day}/${month}`,
      revenue: sales.reduce((sum, d) => sum + BigInt(d.revenue), 0n).toString(),
      tickets: sales.reduce((sum, d) => sum + d.tickets, 0),
    };
  });
}

/** The five best-selling films, the rest folded into one grey slice. */
export function movieSlices({ byMovie, options }: RevenueReport): DonutSlice[] {
  // With few films, a film keeps its colour when the filters change.
  const stable = options.movies.length <= MAX_COLORS;
  const slices = byMovie.slice(0, MAX_COLORS).map((movie, rank) => ({
    key: movie.movieId,
    label: movie.title,
    revenue: movie.revenue,
    tickets: movie.tickets,
    color: 1 + (stable ? options.movies.findIndex((m) => m.movieId === movie.movieId) : rank),
  }));
  const rest = byMovie.slice(MAX_COLORS);
  if (rest.length > 0) {
    slices.push({
      key: 'others',
      label: `${rest.length} phim khác`,
      revenue: rest.reduce((sum, movie) => sum + BigInt(movie.revenue), 0n).toString(),
      tickets: rest.reduce((sum, movie) => sum + movie.tickets, 0),
      color: 0,
    });
  }
  return slices;
}

/** Standard, VIP and Couple always keep the same three colours. */
export function ticketTypeSlices({ byTicketType }: RevenueReport): DonutSlice[] {
  return byTicketType.map((type, i) => ({
    key: type.code,
    label: seatTypeLabel(type.code),
    revenue: type.revenue,
    tickets: type.tickets,
    color: i + 1,
  }));
}
