import { apiRequest } from '../../shared/api/http.js';

export interface ShowtimeDraft {
  movieId: string;
  roomId: string;
  startTime: string;
  requestId?: string;
}
export interface Showtime {
  showtimeId: string;
  movieId: string;
  movieTitle: string;
  roomId: string;
  roomName: string;
  requestId: string | null;
  startTime: string;
  filmEndTime: string;
  occupiedUntil: string;
  cleaningMinutes: number;
  version?: string;
  status?: 'SCHEDULED' | 'CANCELLED';
}
export interface Overview {
  movies: { id: string; title: string; durationMin: number }[];
  rooms: { id: string; name: string; screenType: string }[];
  showtimes: Showtime[];
  cancelledShowtimes?: Showtime[];
  cleaningMinutesDefault: number;
  serverTime: string;
}
export interface RequestContext {
  requestId: string;
  movieId: string;
  movieTitle: string;
  dateFrom: string;
  dateTo: string;
  preferredTimes: string[];
  screeningsPerDay: number;
  notes: string | null;
  scheduledShowtimes: { id: string; startTime: string; status: 'SCHEDULED' | 'CANCELLED' }[];
}
export interface ConflictResult {
  status: string;
  conflictingShowtimes: Showtime[];
  conflictingCandidateIndexes: number[];
  nearestAvailableStartTimes: string[];
}
export interface BatchResult {
  status: 'CREATED' | 'REJECTED';
  showtimes: Showtime[];
  failures: { candidateIndex: number; result: ConflictResult }[];
}
export const getSchedule = (dateFrom: string, dateTo: string) =>
  apiRequest<{ data: Overview }>(
    `/admin/showtimes?${new URLSearchParams({ dateFrom, dateTo })}`,
  ).then((r) => r.data);
export const getScheduleRequest = (id: string) =>
  apiRequest<{ data: RequestContext }>(`/admin/scheduling/requests/${encodeURIComponent(id)}`).then(
    (r) => r.data,
  );
export const saveSchedule = (drafts: ShowtimeDraft[]) =>
  apiRequest<{ data: BatchResult }>('/admin/showtimes', { method: 'POST', body: { drafts } }).then(
    (r) => r.data,
  );

export interface ShowtimeDetail {
  showtime: Showtime;
  held: number;
  sold: number;
  canModify: boolean;
}
export const getShowtime = (id: string) =>
  apiRequest<{ data: ShowtimeDetail }>(`/admin/showtimes/${encodeURIComponent(id)}`).then(
    (r) => r.data,
  );
export const editShowtime = (
  id: string,
  body: { movieId: string; roomId: string; startTime: string; expectedVersion: string },
) =>
  apiRequest<{ data: { showtime: Showtime } }>(`/admin/showtimes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  }).then((r) => r.data);
export const cancelShowtime = (id: string, reason: string, expectedVersion: string) =>
  apiRequest<{ data: { showtime: Showtime } }>(
    `/admin/showtimes/${encodeURIComponent(id)}/cancel`,
    { method: 'POST', body: { reason, expectedVersion } },
  ).then((r) => r.data);

export function repeatDrafts(
  movieId: string,
  roomId: string,
  dateFrom: string,
  dateTo: string,
  times: string[],
  requestId?: string,
): ShowtimeDraft[] {
  if (
    !movieId ||
    !roomId ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateTo) ||
    dateTo < dateFrom ||
    !times.length ||
    times.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))
  )
    throw new Error('Chọn phim, phòng, khoảng ngày và giờ theo HH:mm.');
  const first = Date.parse(`${dateFrom}T00:00:00Z`),
    last = Date.parse(`${dateTo}T00:00:00Z`);
  const count = (last - first) / 86400000 + 1;
  if (!Number.isFinite(count) || count < 1 || count * times.length > 366)
    throw new Error('Mỗi lần tạo tối đa 366 suất.');
  const drafts: ShowtimeDraft[] = [];
  for (let day = first; day <= last; day += 86400000)
    for (const time of times)
      drafts.push({
        movieId,
        roomId,
        startTime: `${new Date(day).toISOString().slice(0, 10)}T${time}:00+07:00`,
        ...(requestId ? { requestId } : {}),
      });
  return drafts;
}
export const formatScheduleTime = (value: string) =>
  new Intl.DateTimeFormat('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(value));
