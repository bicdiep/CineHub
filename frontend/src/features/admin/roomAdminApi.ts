import { ApiError, apiRequest } from '../../shared/api/http.js';

export const SCREEN_TYPES = ['2D', '3D', 'IMAX'] as const;
export type ScreenType = (typeof SCREEN_TYPES)[number];

export const ROOM_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const SEAT_TYPES = ['STANDARD', 'VIP', 'COUPLE'] as const;
export type SeatTypeCode = (typeof SEAT_TYPES)[number];

export type EditorTool = 'STANDARD' | 'VIP' | 'COUPLE' | 'BLOCKED' | 'AISLE';

export const MAX_ROOM_NAME_LEN = 100;
export const MAX_GRID_ROWS = 26;
export const MAX_GRID_COLS = 30;

export interface SeatTypePriceInfo {
  seatTypeId: string;
  seatType: SeatTypeCode;
  name: string;
  description: string | null;
  price: string | null;
}

export interface SeatTypeCounts {
  STANDARD: number;
  VIP: number;
  COUPLE: number;
}

export interface RoomSummaryView {
  id: string;
  name: string;
  screenType: ScreenType;
  status: RoomStatus;
  gridRows: number;
  gridCols: number;
  layoutId: string | null;
  layoutVersion: number;
  totalSeats: number;
  blockedSeats: number;
  seatTypeCounts: SeatTypeCounts;
  upcomingShowtimeCount: number;
  upcomingSoldSeatCount: number;
  upcomingHeldSeatCount: number;
}

export interface RoomListResponse {
  rooms: RoomSummaryView[];
  counts: {
    all: number;
    active: number;
    inactive: number;
  };
  seatTypes: SeatTypePriceInfo[];
}

export interface RoomSeatView {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  seatType: SeatTypeCode;
  gridRow: number;
  gridCol: number;
  colSpan: 1 | 2;
  isBlocked: boolean;
  isProtected: boolean;
  soldCount: number;
  heldCount: number;
}

export interface AffectedShowtimeView {
  id: string;
  movieId: string;
  movieTitle: string;
  startTime: string;
  localDate: string;
  localTime: string;
  layoutId: string | null;
  soldCount: number;
  heldCount: number;
  protectedSeatLabels: string[];
}

export interface ProtectedSeatView {
  seatId: string;
  layoutId: string | null;
  label: string;
  rowLabel: string;
  seatNumber: number;
  seatType: SeatTypeCode;
  gridRow: number;
  gridCol: number;
  colSpan: 1 | 2;
  soldCount: number;
  heldCount: number;
  showtimeIds: string[];
}

export interface LayoutRevisionSummary {
  id: string;
  version: number;
  gridRows: number;
  gridCols: number;
  isCurrent: boolean;
  totalSeats: number;
  blockedSeats: number;
  createdAt: string;
}

export interface RoomDetailView extends RoomSummaryView {
  seats: RoomSeatView[];
  upcomingShowtimes: AffectedShowtimeView[];
  protectedSeats: ProtectedSeatView[];
  layoutHistory: LayoutRevisionSummary[];
  seatTypes: SeatTypePriceInfo[];
  layoutRevisionCreated?: boolean;
  preservedShowtimeCount?: number;
}

export interface DraftSeatCell {
  id?: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  seatType: SeatTypeCode;
  gridRow: number;
  gridCol: number;
  colSpan: 1 | 2;
  isBlocked: boolean;
  isProtected?: boolean;
  soldCount?: number;
  heldCount?: number;
}

export interface RoomUpsertPayload {
  name: string;
  screenType: ScreenType;
  status: RoomStatus;
  gridRows: number;
  gridCols: number;
  seats: Array<{
    rowLabel: string;
    seatNumber: number;
    label: string;
    seatType: SeatTypeCode;
    gridRow: number;
    gridCol: number;
    colSpan: 1 | 2;
    isBlocked: boolean;
  }>;
}

export interface RoomListQuery {
  status?: 'ALL' | RoomStatus;
  screenType?: 'ALL' | ScreenType;
  q?: string;
}

export async function listAdminRooms(query: RoomListQuery = {}): Promise<RoomListResponse> {
  const params = new URLSearchParams();
  if (query.status && query.status !== 'ALL') params.set('status', query.status);
  if (query.screenType && query.screenType !== 'ALL') params.set('screenType', query.screenType);
  if (query.q && query.q.trim()) params.set('q', query.q.trim());
  const qs = params.toString();
  const res = await apiRequest<{ data: RoomListResponse }>(`/admin/rooms${qs ? `?${qs}` : ''}`);
  return res.data;
}

export async function getAdminRoomDetail(roomId: string): Promise<RoomDetailView> {
  const res = await apiRequest<{ data: RoomDetailView }>(
    `/admin/rooms/${encodeURIComponent(roomId)}`,
  );
  return res.data;
}

export async function createAdminRoom(payload: RoomUpsertPayload): Promise<RoomDetailView> {
  const res = await apiRequest<{ data: RoomDetailView }>('/admin/rooms', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminRoom(
  roomId: string,
  payload: RoomUpsertPayload,
): Promise<RoomDetailView> {
  const res = await apiRequest<{ data: RoomDetailView }>(
    `/admin/rooms/${encodeURIComponent(roomId)}`,
    {
      method: 'PUT',
      body: payload,
    },
  );
  return res.data;
}

export async function deactivateAdminRoom(roomId: string): Promise<RoomSummaryView> {
  const res = await apiRequest<{ data: RoomSummaryView }>(
    `/admin/rooms/${encodeURIComponent(roomId)}/deactivate`,
    { method: 'PATCH' },
  );
  return res.data;
}

export async function activateAdminRoom(roomId: string): Promise<RoomSummaryView> {
  const res = await apiRequest<{ data: RoomSummaryView }>(
    `/admin/rooms/${encodeURIComponent(roomId)}/activate`,
    { method: 'PATCH' },
  );
  return res.data;
}

const ERROR_MESSAGES: Record<string, string> = {
  ROOM_NAME_EXISTS: 'Tên phòng chiếu đã tồn tại. Vui lòng chọn tên khác.',
  ROOM_HAS_UPCOMING_SHOWTIMES:
    'Không thể vô hiệu hóa phòng chiếu khi vẫn còn suất chiếu sắp tới đang lên lịch.',
  ROOM_HAS_PROTECTED_SEATS:
    'Không thể xóa, dời, khóa hoặc đổi loại ghế đã có vé bán hoặc đang giữ chỗ ở suất chiếu sắp tới.',
  EMPTY_SEAT_MAP: 'Sơ đồ ghế phải có ít nhất 1 ghế mở bán (không bị khóa).',
  DUPLICATE_SEAT_LABEL: 'Nhãn ghế bị trùng lặp trong cùng một phòng chiếu.',
  SEAT_GRID_OVERLAP: 'Có ghế chồng lấn vị trí ô lưới trong sơ đồ.',
  SEAT_OUT_OF_BOUNDS: 'Có ghế vượt ra ngoài kích thước hàng/cột của phòng chiếu.',
  ROOM_NOT_FOUND: 'Không tìm thấy phòng chiếu (có thể đã bị thay đổi).',
  INVALID_ROOM_ID: 'Mã phòng chiếu không hợp lệ.',
  VALIDATION_ERROR: 'Dữ liệu cấu hình phòng chiếu chưa hợp lệ. Vui lòng kiểm tra lại.',
  NETWORK_ERROR: 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại.',
};

function isAffectedShowtime(item: unknown): item is AffectedShowtimeView {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return typeof candidate.id === 'string' && typeof candidate.movieTitle === 'string';
}

export interface ParsedRoomAdminError {
  isSessionExpired: boolean;
  code: string;
  message: string;
  fields: string[];
  affectedShowtimes: AffectedShowtimeView[];
}

export function parseRoomAdminError(err: unknown): ParsedRoomAdminError {
  if (err instanceof ApiError) {
    if (
      err.status === 401 ||
      err.code === 'UNAUTHENTICATED' ||
      err.code === 'SESSION_INVALID' ||
      err.code === 'CSRF_INVALID'
    ) {
      return {
        isSessionExpired: true,
        code: err.code,
        message: 'Phiên làm việc Quản trị viên đã hết hạn. Vui lòng đăng nhập lại.',
        fields: err.fields,
        affectedShowtimes: [],
      };
    }
    if (err.status === 403 || err.code === 'FORBIDDEN') {
      return {
        isSessionExpired: false,
        code: err.code,
        message: 'Tài khoản hiện tại không có quyền Quản trị viên (ADMIN).',
        fields: err.fields,
        affectedShowtimes: [],
      };
    }
    const rawAffected = err.details.affectedShowtimes;
    const affectedShowtimes = Array.isArray(rawAffected)
      ? rawAffected.filter(isAffectedShowtime)
      : [];
    const serverMsg =
      typeof err.details.message === 'string' && err.details.message.trim()
        ? err.details.message.trim()
        : undefined;
    return {
      isSessionExpired: false,
      code: err.code,
      message:
        ERROR_MESSAGES[err.code] ?? serverMsg ?? 'Đã xảy ra lỗi khi lưu thông tin phòng chiếu.',
      fields: err.fields,
      affectedShowtimes,
    };
  }
  return {
    isSessionExpired: false,
    code: 'UNKNOWN',
    message: 'Đã xảy ra lỗi không xác định. Vui lòng thử lại.',
    fields: [],
    affectedShowtimes: [],
  };
}

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function indexToRowLabel(gridRow: number): string {
  const clamped = Math.max(1, Math.min(MAX_GRID_ROWS, Math.trunc(gridRow)));
  return String.fromCharCode(64 + clamped);
}

export function findSeatAtCell(
  seats: readonly DraftSeatCell[],
  gridRow: number,
  gridCol: number,
): DraftSeatCell | undefined {
  return seats.find(
    (s) => s.gridRow === gridRow && gridCol >= s.gridCol && gridCol < s.gridCol + s.colSpan,
  );
}

function nextAvailableSeatNumber(
  seats: readonly DraftSeatCell[],
  rowLabel: string,
  preferred: number,
): number {
  const used = new Set(
    seats
      .filter((s) => s.rowLabel.toUpperCase() === rowLabel.toUpperCase())
      .map((s) => s.seatNumber),
  );
  if (preferred >= 1 && preferred <= 999 && !used.has(preferred)) {
    return preferred;
  }
  for (let candidate = 1; candidate <= 999; candidate += 1) {
    if (!used.has(candidate)) return candidate;
  }
  return 1;
}

export function sortDraftSeats(seats: readonly DraftSeatCell[]): DraftSeatCell[] {
  return [...seats].sort((a, b) => a.gridRow - b.gridRow || a.gridCol - b.gridCol);
}

export type StarterTemplateId = 'SMALL_2D' | 'STANDARD_3D' | 'IMAX_LARGE';

export function createTemplateLayout(template: StarterTemplateId): {
  gridRows: number;
  gridCols: number;
  screenType: ScreenType;
  seats: DraftSeatCell[];
} {
  if (template === 'SMALL_2D') {
    const gridRows = 4;
    const gridCols = 8;
    const seats: DraftSeatCell[] = [];
    for (let r = 1; r <= gridRows; r += 1) {
      const rowLabel = indexToRowLabel(r);
      if (r === 4) {
        let num = 1;
        for (let c = 1; c + 1 <= gridCols; c += 2) {
          seats.push({
            rowLabel,
            seatNumber: num,
            label: `${rowLabel}${num}`,
            seatType: 'COUPLE',
            gridRow: r,
            gridCol: c,
            colSpan: 2,
            isBlocked: false,
          });
          num += 1;
        }
      } else {
        const seatType: SeatTypeCode = r === 3 ? 'VIP' : 'STANDARD';
        for (let c = 1; c <= gridCols; c += 1) {
          seats.push({
            rowLabel,
            seatNumber: c,
            label: `${rowLabel}${c}`,
            seatType,
            gridRow: r,
            gridCol: c,
            colSpan: 1,
            isBlocked: false,
          });
        }
      }
    }
    return { gridRows, gridCols, screenType: '2D', seats };
  }

  if (template === 'IMAX_LARGE') {
    const gridRows = 8;
    const gridCols = 14;
    const seats: DraftSeatCell[] = [];
    for (let r = 1; r <= gridRows; r += 1) {
      const rowLabel = indexToRowLabel(r);
      let num = 1;
      if (r === 8) {
        for (let c = 1; c + 1 <= gridCols; c += 2) {
          if (c === 3 || c === 11) continue; // side aisles
          seats.push({
            rowLabel,
            seatNumber: num,
            label: `${rowLabel}${num}`,
            seatType: 'COUPLE',
            gridRow: r,
            gridCol: c,
            colSpan: 2,
            isBlocked: false,
          });
          num += 1;
        }
      } else {
        const seatType: SeatTypeCode = r >= 4 ? 'VIP' : 'STANDARD';
        for (let c = 1; c <= gridCols; c += 1) {
          if (c === 4 || c === 11) continue; // twin vertical aisles
          seats.push({
            rowLabel,
            seatNumber: num,
            label: `${rowLabel}${num}`,
            seatType,
            gridRow: r,
            gridCol: c,
            colSpan: 1,
            isBlocked: false,
          });
          num += 1;
        }
      }
    }
    return { gridRows, gridCols, screenType: 'IMAX', seats };
  }

  // STANDARD_3D: 6 rows x 10 cols
  const gridRows = 6;
  const gridCols = 10;
  const seats: DraftSeatCell[] = [];
  for (let r = 1; r <= gridRows; r += 1) {
    const rowLabel = indexToRowLabel(r);
    let num = 1;
    if (r === 6) {
      for (let c = 1; c + 1 <= gridCols; c += 2) {
        seats.push({
          rowLabel,
          seatNumber: num,
          label: `${rowLabel}${num}`,
          seatType: 'COUPLE',
          gridRow: r,
          gridCol: c,
          colSpan: 2,
          isBlocked: false,
        });
        num += 1;
      }
    } else {
      const seatType: SeatTypeCode = r >= 3 ? 'VIP' : 'STANDARD';
      for (let c = 1; c <= gridCols; c += 1) {
        seats.push({
          rowLabel,
          seatNumber: num,
          label: `${rowLabel}${num}`,
          seatType,
          gridRow: r,
          gridCol: c,
          colSpan: 1,
          isBlocked: false,
        });
        num += 1;
      }
    }
  }
  return { gridRows, gridCols, screenType: '3D', seats };
}

export function applyToolToCell(
  seats: readonly DraftSeatCell[],
  gridRows: number,
  gridCols: number,
  gridRow: number,
  gridCol: number,
  tool: EditorTool,
): { seats: DraftSeatCell[]; blockedReason?: string } {
  if (gridRow < 1 || gridRow > gridRows || gridCol < 1 || gridCol > gridCols) {
    return { seats: [...seats], blockedReason: 'Vị trí ô nằm ngoài kích thước lưới hiện tại.' };
  }

  const existingAtCell = findSeatAtCell(seats, gridRow, gridCol);
  if (existingAtCell?.isProtected) {
    return {
      seats: [...seats],
      blockedReason: `Ghế ${existingAtCell.label} đang có khách đặt hoặc giữ chỗ ở suất chiếu sắp tới nên không thể thay đổi (UC17 A2).`,
    };
  }

  if (tool === 'AISLE') {
    if (!existingAtCell) return { seats: [...seats] };
    return {
      seats: sortDraftSeats(
        seats.filter(
          (s) => !(s.gridRow === existingAtCell.gridRow && s.gridCol === existingAtCell.gridCol),
        ),
      ),
    };
  }

  const rowLabel = existingAtCell?.rowLabel ?? indexToRowLabel(gridRow);

  if (tool === 'BLOCKED') {
    if (existingAtCell) {
      return {
        seats: sortDraftSeats(
          seats.map((s) =>
            s.gridRow === existingAtCell.gridRow && s.gridCol === existingAtCell.gridCol
              ? { ...s, isBlocked: !s.isBlocked }
              : s,
          ),
        ),
      };
    }
    const seatNumber = nextAvailableSeatNumber(seats, rowLabel, gridCol);
    return {
      seats: sortDraftSeats([
        ...seats,
        {
          rowLabel,
          seatNumber,
          label: `${rowLabel}${seatNumber}`,
          seatType: 'STANDARD',
          gridRow,
          gridCol,
          colSpan: 1,
          isBlocked: true,
        },
      ]),
    };
  }

  if (tool === 'COUPLE') {
    if (gridCol + 1 > gridCols) {
      return {
        seats: [...seats],
        blockedReason: 'Ghế đôi chiếm 2 cột liền kề nên không thể đặt bắt đầu từ cột cuối cùng.',
      };
    }
    const existingRight = findSeatAtCell(seats, gridRow, gridCol + 1);
    if (existingRight?.isProtected) {
      return {
        seats: [...seats],
        blockedReason: `Ô kế bên thuộc ghế ${existingRight.label} đang được bảo vệ do có khách đặt/giữ chỗ (UC17 A2).`,
      };
    }
    const remaining = seats.filter(
      (s) =>
        !(
          s.gridRow === gridRow &&
          ((existingAtCell && s.gridCol === existingAtCell.gridCol) ||
            (existingRight && s.gridCol === existingRight.gridCol))
        ),
    );
    const preferred = existingAtCell?.seatNumber ?? Math.ceil(gridCol / 2);
    const seatNumber = nextAvailableSeatNumber(remaining, rowLabel, preferred);
    return {
      seats: sortDraftSeats([
        ...remaining,
        {
          rowLabel,
          seatNumber,
          label: `${rowLabel}${seatNumber}`,
          seatType: 'COUPLE',
          gridRow,
          gridCol,
          colSpan: 2,
          isBlocked: false,
        },
      ]),
    };
  }

  // STANDARD or VIP (1 column)
  const remaining = existingAtCell
    ? seats.filter(
        (s) => !(s.gridRow === existingAtCell.gridRow && s.gridCol === existingAtCell.gridCol),
      )
    : [...seats];
  const preferred = existingAtCell?.seatNumber ?? gridCol;
  const seatNumber = nextAvailableSeatNumber(remaining, rowLabel, preferred);
  return {
    seats: sortDraftSeats([
      ...remaining,
      {
        rowLabel,
        seatNumber,
        label: `${rowLabel}${seatNumber}`,
        seatType: tool,
        gridRow,
        gridCol: existingAtCell && existingAtCell.colSpan === 1 ? existingAtCell.gridCol : gridCol,
        colSpan: 1,
        isBlocked: false,
      },
    ]),
  };
}

export function applyToolToRow(
  seats: readonly DraftSeatCell[],
  gridRows: number,
  gridCols: number,
  gridRow: number,
  tool: EditorTool,
): { seats: DraftSeatCell[]; skippedProtectedCount: number } {
  if (gridRow < 1 || gridRow > gridRows || gridCols < 1) {
    return { seats: [...seats], skippedProtectedCount: 0 };
  }
  const protectedInRow = seats.filter((s) => s.gridRow === gridRow && s.isProtected);
  const protectedCols = new Set<number>();
  for (const p of protectedInRow) {
    for (let c = p.gridCol; c < p.gridCol + p.colSpan; c += 1) {
      protectedCols.add(c);
    }
  }
  const skippedProtectedCount = protectedInRow.length;

  // Keep seats in other rows + protected seats in this row
  const baseSeats = seats.filter((s) => s.gridRow !== gridRow || s.isProtected);
  if (tool === 'AISLE') {
    return { seats: sortDraftSeats(baseSeats), skippedProtectedCount };
  }

  const rowLabel = indexToRowLabel(gridRow);
  const additions: DraftSeatCell[] = [];
  let working = [...baseSeats];

  if (tool === 'COUPLE') {
    let c = 1;
    let preferred = 1;
    while (c + 1 <= gridCols) {
      if (protectedCols.has(c) || protectedCols.has(c + 1)) {
        c += 1;
        continue;
      }
      const seatNumber = nextAvailableSeatNumber(working, rowLabel, preferred);
      const added: DraftSeatCell = {
        rowLabel,
        seatNumber,
        label: `${rowLabel}${seatNumber}`,
        seatType: 'COUPLE',
        gridRow,
        gridCol: c,
        colSpan: 2,
        isBlocked: false,
      };
      additions.push(added);
      working = [...working, added];
      preferred += 1;
      c += 2;
    }
    return { seats: sortDraftSeats([...baseSeats, ...additions]), skippedProtectedCount };
  }

  for (let c = 1; c <= gridCols; c += 1) {
    if (protectedCols.has(c)) continue;
    const seatNumber = nextAvailableSeatNumber(working, rowLabel, c);
    const added: DraftSeatCell = {
      rowLabel,
      seatNumber,
      label: `${rowLabel}${seatNumber}`,
      seatType: tool === 'BLOCKED' ? 'STANDARD' : tool,
      gridRow,
      gridCol: c,
      colSpan: 1,
      isBlocked: tool === 'BLOCKED',
    };
    additions.push(added);
    working = [...working, added];
  }
  return { seats: sortDraftSeats([...baseSeats, ...additions]), skippedProtectedCount };
}

export function renumberSeatsSequentially(seats: readonly DraftSeatCell[]): {
  seats: DraftSeatCell[];
  skippedProtectedCount: number;
} {
  const byRow = new Map<number, DraftSeatCell[]>();
  for (const seat of sortDraftSeats(seats)) {
    const list = byRow.get(seat.gridRow) ?? [];
    list.push(seat);
    byRow.set(seat.gridRow, list);
  }

  // Reserve numbers from ALL protected seats across every row grouped by rowLabel
  // so an API-created protected seat with a custom rowLabel never collides on renumber.
  const globalReservedByLabel = new Map<string, Set<number>>();
  let skippedProtectedCount = 0;
  for (const s of seats) {
    if (!s.isProtected) continue;
    skippedProtectedCount += 1;
    const key = s.rowLabel.toUpperCase();
    const set = globalReservedByLabel.get(key) ?? new Set<number>();
    set.add(s.seatNumber);
    globalReservedByLabel.set(key, set);
  }

  const updated: DraftSeatCell[] = [];

  for (const [gridRow, rowSeats] of byRow.entries()) {
    const defaultRowLabel = indexToRowLabel(gridRow);
    const usedNumbers = new Set<number>(globalReservedByLabel.get(defaultRowLabel) ?? []);
    let nextNum = 1;
    for (const s of rowSeats) {
      if (s.isProtected) {
        updated.push(s);
        continue;
      }
      while (usedNumbers.has(nextNum)) nextNum += 1;
      usedNumbers.add(nextNum);
      updated.push({
        ...s,
        rowLabel: defaultRowLabel,
        seatNumber: nextNum,
        label: `${defaultRowLabel}${nextNum}`,
      });
      nextNum += 1;
    }
  }
  return { seats: sortDraftSeats(updated), skippedProtectedCount };
}

export function validateDraftRoom(draft: {
  name: string;
  gridRows: number;
  gridCols: number;
  seats: readonly DraftSeatCell[];
}): { fieldErrors: Record<string, string>; seatError?: string } {
  const fieldErrors: Record<string, string> = {};
  const trimmedName = draft.name.trim();
  if (!trimmedName) {
    fieldErrors.name = 'Vui lòng nhập tên phòng chiếu.';
  } else if (trimmedName.length > MAX_ROOM_NAME_LEN || hasControlChar(trimmedName)) {
    fieldErrors.name = `Tên phòng chiếu tối đa ${MAX_ROOM_NAME_LEN} ký tự hợp lệ.`;
  }

  if (!Number.isInteger(draft.gridRows) || draft.gridRows < 1 || draft.gridRows > MAX_GRID_ROWS) {
    fieldErrors.gridRows = `Số hàng phải từ 1 đến ${MAX_GRID_ROWS}.`;
  }
  if (!Number.isInteger(draft.gridCols) || draft.gridCols < 1 || draft.gridCols > MAX_GRID_COLS) {
    fieldErrors.gridCols = `Số cột phải từ 1 đến ${MAX_GRID_COLS}.`;
  }

  if (draft.seats.length === 0) {
    return {
      fieldErrors,
      seatError: 'Sơ đồ ghế đang trống. Vui lòng bố trí ít nhất 1 ghế mở bán (UC17 A4).',
    };
  }

  const bookableCount = draft.seats.filter((s) => !s.isBlocked).length;
  if (bookableCount === 0) {
    return {
      fieldErrors,
      seatError: 'Sơ đồ ghế phải có ít nhất 1 ghế mở bán (không thể khóa toàn bộ ghế).',
    };
  }

  const seenLabels = new Set<string>();
  const seenCells = new Set<string>();

  for (const s of draft.seats) {
    if (!/^[A-Z]{1,3}$/.test(s.rowLabel) || s.seatNumber < 1 || s.seatNumber > 999) {
      return {
        fieldErrors,
        seatError: `Nhãn ghế "${s.label}" không hợp lệ (hàng A–Z, số ghế 1–999).`,
      };
    }
    const label = `${s.rowLabel}${s.seatNumber}`;
    if (seenLabels.has(label)) {
      return {
        fieldErrors,
        seatError: `Nhãn ghế "${label}" bị trùng lặp trong cùng phòng chiếu (UC17 A4).`,
      };
    }
    seenLabels.add(label);

    if (
      s.gridRow < 1 ||
      s.gridRow > draft.gridRows ||
      s.gridCol < 1 ||
      s.gridCol + s.colSpan - 1 > draft.gridCols
    ) {
      return {
        fieldErrors,
        seatError: `Ghế ${label} nằm ngoài kích thước lưới ${draft.gridRows}×${draft.gridCols}.`,
      };
    }

    for (let c = s.gridCol; c < s.gridCol + s.colSpan; c += 1) {
      const key = `${s.gridRow}:${c}`;
      if (seenCells.has(key)) {
        return {
          fieldErrors,
          seatError: `Ghế ${label} chồng lấn vị trí ô hàng ${s.gridRow}, cột ${c}.`,
        };
      }
      seenCells.add(key);
    }
  }

  return { fieldErrors };
}
