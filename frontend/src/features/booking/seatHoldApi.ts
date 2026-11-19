import { apiRequest } from '../../shared/api/http.js';

// Mirrors docs/api/SEAT_HOLDING_API_CONTRACT.md (CH-70 / SCRUM-87).
export type SeatType = 'STANDARD' | 'VIP' | 'COUPLE';
export type SeatState = 'AVAILABLE' | 'HELD' | 'SOLD' | 'BLOCKED' | 'UNAVAILABLE';

export interface SeatMapSeat {
  seatId: string;
  seatType: SeatType;
  state: SeatState;
  heldByMe: boolean;
  /** BIGINT amount as a decimal string; null when no price is configured. */
  unitPrice: string | null;
  rowLabel: string;
  seatNumber: number;
  gridRow: number;
  gridCol: number;
  /** 2 for a couple seat. */
  colSpan: number;
}

export interface SeatMapShowtime {
  movieId: string | null;
  movieTitle: string | null;
  roomName: string;
  screenType: string;
  startTime: string;
  date: string; // YYYY-MM-DD, cinema local day
  time: string; // HH:mm, cinema local time
  gridRows: number;
  gridCols: number;
}

export interface SeatMap {
  showtimeId: string;
  serverTime: string;
  bookable: boolean;
  showtime: SeatMapShowtime;
  seats: SeatMapSeat[];
}

export interface HoldItem {
  seatId: string;
  seatTypeId: string;
  seatType: SeatType;
  unitPrice: string;
}

export interface Hold {
  holdId: string;
  showtimeId: string;
  expiresAt: string;
  serverTime: string;
  remainingSeconds: number;
  items: HoldItem[];
  totalAmount: string;
}

export interface HoldStatus extends Hold {
  status: 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONVERTED';
}

const id = encodeURIComponent;

/** Endpoint 1: public seat map; the session cookie only adds `heldByMe`. */
export const fetchSeatMap = (showtimeId: string) =>
  apiRequest<SeatMap>(`/showtimes/${id(showtimeId)}/seat-map`);

/** Endpoint 2: atomic hold of 1-8 seats for 10 minutes (UC07 step 7). */
export const createHold = (showtimeId: string, seatIds: string[], idempotencyKey: string) =>
  apiRequest<Hold>(`/showtimes/${id(showtimeId)}/holds`, {
    method: 'POST',
    body: { seatIds, idempotencyKey },
  });

/** Endpoint 3: restores a hold after a reload; the deadline is never extended. */
export const fetchHold = (holdId: string) => apiRequest<HoldStatus>(`/holds/${id(holdId)}`);

/** Endpoint 4 (POST alias of DELETE /holds/:holdId): releases the seats at once (UC07 A3). */
export const releaseHold = (holdId: string, idempotencyKey: string) =>
  apiRequest<{ holdId: string; releasedSeatIds: string[]; status: string }>(
    `/holds/${id(holdId)}/release`,
    { method: 'POST', body: { idempotencyKey } },
  );
