import { apiRequest } from '../../shared/api/http.js';
import type { RevenueReport, SalesFigures, ShowtimeOption } from '../distributor/revenueApi.js';

export interface RoomSales extends SalesFigures {
  roomId: string;
  roomName: string;
}

export interface CinemaSalesReport extends RevenueReport {
  roomId: string | null;
  distributorId: string | null;
  ticketType: 'STANDARD' | 'VIP' | 'COUPLE' | null;
  byRoom: RoomSales[];
  options: {
    movies: { movieId: string; title: string }[];
    rooms: { roomId: string; roomName: string }[];
    distributors: { distributorId: string; distributorName: string }[];
    showtimes: ShowtimeOption[];
  };
}

export interface CinemaSalesQuery {
  from: string;
  to: string;
  movieId: string;
  roomId: string;
  showtimeId: string;
  distributorId: string;
  ticketType: '' | 'STANDARD' | 'VIP' | 'COUPLE';
}

export type TicketAuditStatus = 'VALID' | 'CANCELLED';

export interface AdminTicketItem {
  ticketId: string;
  bookingId: string;
  bookingCode: string;
  customerName: string;
  customerEmail: string;
  movieId: string;
  movieTitle: string;
  showtimeId: string;
  startTime: string;
  roomId: string;
  roomName: string;
  screenType: string;
  seatLabel: string;
  seatType: 'STANDARD' | 'VIP' | 'COUPLE';
  unitPrice: string;
  qrCode: string;
  status: TicketAuditStatus;
  paidAt: string;
  cancelledAt: string | null;
}

export interface AdminTicketDetail extends AdminTicketItem {
  customerPhone: string | null;
  bookingTotalAmount: string;
  bookingStatus: TicketAuditStatus;
  ticketStatus: TicketAuditStatus;
  endTime: string;
  paymentMethod: string | null;
  paymentStatus: 'SUCCESS' | 'FAILURE' | 'CANCELLED' | null;
  refund: { amount: string; status: 'PENDING' | 'COMPLETED'; createdAt: string } | null;
}

export interface AdminTicketsPage {
  items: AdminTicketItem[];
  page: number;
  size: number;
  totalItems: number;
  counts: {
    VALID: number;
    CANCELLED: number;
  };
  options: {
    movies: { movieId: string; title: string }[];
    rooms: { roomId: string; roomName: string }[];
  };
}

export interface AdminTicketsQuery {
  keyword: string;
  status: '' | TicketAuditStatus;
  from: string;
  to: string;
  page: number;
  movieId?: string;
  roomId?: string;
  showtimeId?: string;
  distributorId?: string;
  ticketType?: '' | 'STANDARD' | 'VIP' | 'COUPLE';
}

/** UC21: cinema-wide sales statistics. Empty filters are omitted. */
export function fetchCinemaSales(query: CinemaSalesQuery): Promise<CinemaSalesReport> {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== ''));
  return apiRequest<{ data: CinemaSalesReport }>(`/admin/reports/sales?${params}`).then(
    (res) => res.data,
  );
}

/** UC25: read-only sold tickets list, 20 per page. */
export function fetchAdminTickets(query: AdminTicketsQuery): Promise<AdminTicketsPage> {
  const params = new URLSearchParams();
  if (query.keyword.trim()) params.set('keyword', query.keyword.trim());
  if (query.status) params.set('status', query.status);
  for (const key of ['movieId', 'roomId', 'showtimeId', 'distributorId'] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  if (query.ticketType) params.set('ticketType', query.ticketType);
  if (query.from && query.to) {
    params.set('from', query.from);
    params.set('to', query.to);
  }
  params.set('page', String(query.page));
  params.set('size', '20');
  return apiRequest<{ data: AdminTicketsPage }>(`/admin/tickets?${params}`).then((res) => res.data);
}

/** UC25: read-only single ticket audit detail. */
export function fetchAdminTicketDetail(ticketId: string): Promise<AdminTicketDetail> {
  return apiRequest<{ data: AdminTicketDetail }>(
    `/admin/tickets/${encodeURIComponent(ticketId)}`,
  ).then((res) => res.data);
}
