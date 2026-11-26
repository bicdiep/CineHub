import type { PoolClient } from 'pg';

export const SCREEN_TYPES = ['2D', '3D', 'IMAX'] as const;
export type ScreenType = (typeof SCREEN_TYPES)[number];

export const ROOM_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const SEAT_TYPES = ['STANDARD', 'VIP', 'COUPLE'] as const;
export type SeatTypeCode = (typeof SEAT_TYPES)[number];

export const MAX_ROOM_NAME_LEN = 100;
export const MAX_GRID_ROWS = 26;
export const MAX_GRID_COLS = 30;

const MAX_BIGINT = 9223372036854775807n;

export type RoomAdminErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_ROOM_ID'
  | 'EMPTY_SEAT_MAP'
  | 'DUPLICATE_SEAT_LABEL'
  | 'SEAT_GRID_OVERLAP'
  | 'SEAT_OUT_OF_BOUNDS'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_NAME_EXISTS'
  | 'ROOM_HAS_UPCOMING_SHOWTIMES'
  | 'ROOM_HAS_PROTECTED_SEATS'
  | 'SEAT_TYPES_UNINITIALIZED'
  | 'SESSION_INVALID'
  | 'FORBIDDEN';

export class RoomAdminError extends Error {
  constructor(
    readonly status: number,
    readonly code: RoomAdminErrorCode,
    message: string,
    readonly fields: string[] = [],
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'RoomAdminError';
  }
}

export interface AdminActor {
  userId: string;
}

export interface NormalizedSeatInput {
  rowLabel: string;
  seatNumber: number;
  label: string;
  seatType: SeatTypeCode;
  gridRow: number;
  gridCol: number;
  colSpan: 1 | 2;
  isBlocked: boolean;
}

export interface NormalizedRoomUpsertInput {
  name: string;
  screenType: ScreenType;
  status: RoomStatus;
  statusExplicit: boolean;
  gridRows: number;
  gridCols: number;
  seats: NormalizedSeatInput[];
}

export interface RoomListFilters {
  status: 'ALL' | RoomStatus;
  screenType: 'ALL' | ScreenType;
  q: string;
}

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

/** SAD §4.4 ICinemaSetupQuery cross-component read contract for Catalog (4.2) & Scheduling (4.5). */
export interface RoomSeatSummary {
  roomId: string;
  roomName: string;
  screenType: ScreenType;
  status: RoomStatus;
  layoutId: string | null;
  layoutVersion: number;
  gridRows: number;
  gridCols: number;
  totalSeats: number;
  seatTypes: SeatTypeCode[];
}

export interface ICinemaSetupQuery {
  getSeatLayout(roomIds: string[]): Promise<RoomSeatSummary[]>;
  getCurrentRoomLayout(roomId: string): Promise<RoomSeatSummary | null>;
  getSeatTypePrices(at?: Date): Promise<SeatTypePriceInfo[]>;
}

/** SAD §4.3/§4.4 IBookingSeatGuard contract protecting sold/held seats on upcoming showtimes. */
export interface IBookingSeatGuard {
  hasSoldSeats(roomId: string, now?: Date): Promise<boolean>;
  hasHeldSeats(roomId: string, now?: Date): Promise<boolean>;
  getProtectedSeatIds(roomId: string, now?: Date, tx?: PoolClient): Promise<string[]>;
}

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function parseDatabaseId(raw: unknown, field = 'id'): string {
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) {
    throw new RoomAdminError(400, 'INVALID_ROOM_ID', `Mã phòng chiếu không hợp lệ (${field}).`, [
      field,
    ]);
  }
  const value = BigInt(raw);
  if (value <= 0n || value > MAX_BIGINT) {
    throw new RoomAdminError(400, 'INVALID_ROOM_ID', `Mã phòng chiếu vượt giới hạn (${field}).`, [
      field,
    ]);
  }
  return raw;
}

export function parseRoomListFilters(query: Record<string, unknown>): RoomListFilters {
  const rawStatus = typeof query.status === 'string' ? query.status.trim().toUpperCase() : 'ALL';
  if (rawStatus !== 'ALL' && !ROOM_STATUSES.includes(rawStatus as RoomStatus)) {
    throw new RoomAdminError(400, 'VALIDATION_ERROR', 'Bộ lọc trạng thái phòng không hợp lệ.', [
      'status',
    ]);
  }
  const rawScreen =
    typeof query.screenType === 'string' ? query.screenType.trim().toUpperCase() : 'ALL';
  if (rawScreen !== 'ALL' && !SCREEN_TYPES.includes(rawScreen as ScreenType)) {
    throw new RoomAdminError(400, 'VALIDATION_ERROR', 'Bộ lọc loại màn hình không hợp lệ.', [
      'screenType',
    ]);
  }
  const rawQ = typeof query.q === 'string' ? query.q.trim() : '';
  if (rawQ.length > MAX_ROOM_NAME_LEN || hasControlChar(rawQ)) {
    throw new RoomAdminError(400, 'VALIDATION_ERROR', 'Từ khóa tìm kiếm không hợp lệ.', ['q']);
  }
  return {
    status: rawStatus as 'ALL' | RoomStatus,
    screenType: rawScreen as 'ALL' | ScreenType,
    q: rawQ,
  };
}

function rowLabelToIndex(rowLabel: string): number | null {
  if (/^[A-Z]$/.test(rowLabel)) {
    return rowLabel.charCodeAt(0) - 64;
  }
  return null;
}

function parseLabelParts(label: string): { rowLabel: string; seatNumber: number } | null {
  const match = /^([A-Z]{1,3})([1-9]\d{0,2})$/.exec(label.trim().toUpperCase());
  if (!match) return null;
  return { rowLabel: match[1]!, seatNumber: Number(match[2]!) };
}

function toPositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) {
    return value;
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 1) return parsed;
  }
  return null;
}

export function normalizeRoomUpsertInput(raw: unknown): NormalizedRoomUpsertInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RoomAdminError(400, 'VALIDATION_ERROR', 'Dữ liệu phòng chiếu không hợp lệ.');
  }
  const body = raw as Record<string, unknown>;

  const rawName = typeof body.name === 'string' ? body.name.trim() : '';
  if (!rawName || rawName.length > MAX_ROOM_NAME_LEN || hasControlChar(rawName)) {
    throw new RoomAdminError(
      400,
      'VALIDATION_ERROR',
      `Tên phòng chiếu phải từ 1 đến ${MAX_ROOM_NAME_LEN} ký tự hợp lệ.`,
      ['name'],
    );
  }

  const rawScreenType =
    typeof body.screenType === 'string' ? body.screenType.trim().toUpperCase() : '';
  if (!SCREEN_TYPES.includes(rawScreenType as ScreenType)) {
    throw new RoomAdminError(400, 'VALIDATION_ERROR', 'Loại màn hình phải là 2D, 3D hoặc IMAX.', [
      'screenType',
    ]);
  }

  const statusExplicit = body.status !== undefined && body.status !== null && body.status !== '';
  const rawStatus = statusExplicit
    ? typeof body.status === 'string'
      ? body.status.trim().toUpperCase()
      : ''
    : 'ACTIVE';
  if (!ROOM_STATUSES.includes(rawStatus as RoomStatus)) {
    throw new RoomAdminError(
      400,
      'VALIDATION_ERROR',
      'Trạng thái phòng chiếu phải là ACTIVE hoặc INACTIVE.',
      ['status'],
    );
  }

  const gridRows = toPositiveInt(body.gridRows ?? body.rows);
  if (gridRows === null || gridRows > MAX_GRID_ROWS) {
    throw new RoomAdminError(
      400,
      'VALIDATION_ERROR',
      `Số hàng ghế phải là số nguyên từ 1 đến ${MAX_GRID_ROWS}.`,
      ['gridRows'],
    );
  }

  const gridCols = toPositiveInt(body.gridCols ?? body.columns);
  if (gridCols === null || gridCols > MAX_GRID_COLS) {
    throw new RoomAdminError(
      400,
      'VALIDATION_ERROR',
      `Số cột ghế phải là số nguyên từ 1 đến ${MAX_GRID_COLS}.`,
      ['gridCols'],
    );
  }

  if (!Array.isArray(body.seats) || body.seats.length === 0) {
    throw new RoomAdminError(
      400,
      'EMPTY_SEAT_MAP',
      'Sơ đồ ghế không được để trống (cần ít nhất 1 ghế mở bán).',
      ['seats'],
    );
  }

  const blockedLabelSet = new Set<string>();
  const extraBlockedLabels: string[] = [];
  if (body.blockedOrAisles !== undefined) {
    if (!Array.isArray(body.blockedOrAisles)) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        'Danh sách vị trí khóa / lối đi không hợp lệ.',
        ['blockedOrAisles'],
      );
    }
    for (const entry of body.blockedOrAisles) {
      if (typeof entry !== 'string' || !entry.trim() || hasControlChar(entry)) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          'Nhãn ghế khóa trong blockedOrAisles không hợp lệ.',
          ['blockedOrAisles'],
        );
      }
      const norm = entry.trim().toUpperCase();
      if (!parseLabelParts(norm)) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          `Nhãn ghế khóa "${norm}" trong blockedOrAisles không đúng định dạng (ví dụ A1, E2).`,
          ['blockedOrAisles'],
        );
      }
      blockedLabelSet.add(norm);
      extraBlockedLabels.push(norm);
    }
  }

  const normalizedSeats: NormalizedSeatInput[] = [];
  const seenLabels = new Set<string>();
  const occupiedCells = new Set<string>();

  for (let idx = 0; idx < body.seats.length; idx += 1) {
    const rawSeat = body.seats[idx];
    if (!rawSeat || typeof rawSeat !== 'object' || Array.isArray(rawSeat)) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Dữ liệu ghế thứ ${idx + 1} không hợp lệ.`,
        ['seats'],
      );
    }
    const s = rawSeat as Record<string, unknown>;
    const parsedFromLabel = typeof s.label === 'string' ? parseLabelParts(s.label) : null;

    const rawRowLabel =
      typeof s.rowLabel === 'string'
        ? s.rowLabel.trim().toUpperCase()
        : typeof s.row === 'string'
          ? s.row.trim().toUpperCase()
          : (parsedFromLabel?.rowLabel ?? '');

    if (!/^[A-Z]{1,3}$/.test(rawRowLabel)) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Nhãn hàng ghế thứ ${idx + 1} không hợp lệ (chỉ dùng chữ cái in hoa A–Z).`,
        ['seats'],
      );
    }

    const gridCol = toPositiveInt(s.gridCol ?? s.column);
    if (gridCol === null) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Cột lưới của ghế thứ ${idx + 1} không hợp lệ.`,
        ['seats'],
      );
    }

    let seatNumber: number;
    if (s.seatNumber !== undefined) {
      const explicitNum = toPositiveInt(s.seatNumber);
      if (explicitNum === null || explicitNum > 999) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          `Số ghế của hàng ${rawRowLabel} phải là số nguyên từ 1 đến 999.`,
          ['seats'],
        );
      }
      seatNumber = explicitNum;
    } else {
      seatNumber = parsedFromLabel?.seatNumber ?? gridCol;
      if (seatNumber < 1 || seatNumber > 999) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          `Số ghế của hàng ${rawRowLabel} phải từ 1 đến 999.`,
          ['seats'],
        );
      }
    }

    if (typeof s.label === 'string' && s.label.trim()) {
      const expectedLabel = `${rawRowLabel}${seatNumber}`;
      if (s.label.trim().toUpperCase() !== expectedLabel) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          `Nhãn ghế "${s.label}" không khớp với hàng ${rawRowLabel} và số ghế ${seatNumber}.`,
          ['seats'],
        );
      }
    }

    let gridRow: number;
    if (s.gridRow !== undefined) {
      const explicitGridRow = toPositiveInt(s.gridRow);
      if (explicitGridRow === null) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          `Ghế ${rawRowLabel}${seatNumber} có gridRow không hợp lệ.`,
          ['seats'],
        );
      }
      gridRow = explicitGridRow;
    } else {
      const inferredGridRow = rowLabelToIndex(rawRowLabel);
      if (inferredGridRow === null) {
        throw new RoomAdminError(
          400,
          'VALIDATION_ERROR',
          `Ghế ${rawRowLabel}${seatNumber} cần chỉ rõ gridRow hợp lệ.`,
          ['seats'],
        );
      }
      gridRow = inferredGridRow;
    }

    const rawSeatType = typeof s.seatType === 'string' ? s.seatType.trim().toUpperCase() : '';
    if (!SEAT_TYPES.includes(rawSeatType as SeatTypeCode)) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Loại ghế của ${rawRowLabel}${seatNumber} phải là STANDARD, VIP hoặc COUPLE.`,
        ['seats'],
      );
    }
    const seatType = rawSeatType as SeatTypeCode;
    const expectedSpan: 1 | 2 = seatType === 'COUPLE' ? 2 : 1;
    if (s.colSpan !== undefined && s.colSpan !== expectedSpan) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Ghế ${rawRowLabel}${seatNumber} (${seatType}) phải có độ rộng ${expectedSpan} cột.`,
        ['seats'],
      );
    }

    if (gridRow < 1 || gridRow > gridRows || gridCol < 1 || gridCol + expectedSpan - 1 > gridCols) {
      throw new RoomAdminError(
        400,
        'SEAT_OUT_OF_BOUNDS',
        `Ghế ${rawRowLabel}${seatNumber} nằm ngoài kích thước lưới ${gridRows}x${gridCols}.`,
        ['seats'],
      );
    }

    const label = `${rawRowLabel}${seatNumber}`;
    if (seenLabels.has(label)) {
      throw new RoomAdminError(
        400,
        'DUPLICATE_SEAT_LABEL',
        `Nhãn ghế "${label}" bị trùng lặp trong cùng một phòng chiếu.`,
        ['seats'],
        { duplicateLabel: label },
      );
    }
    seenLabels.add(label);

    for (let c = gridCol; c < gridCol + expectedSpan; c += 1) {
      const cellKey = `${gridRow}:${c}`;
      if (occupiedCells.has(cellKey)) {
        throw new RoomAdminError(
          400,
          'SEAT_GRID_OVERLAP',
          `Ghế ${label} chồng lấn ô lưới hàng ${gridRow}, cột ${c} với một ghế khác.`,
          ['seats'],
          { gridRow, gridCol: c, seatLabel: label },
        );
      }
      occupiedCells.add(cellKey);
    }

    if (s.isBlocked !== undefined && typeof s.isBlocked !== 'boolean') {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Trạng thái khóa (isBlocked) của ghế ${label} phải là kiểu boolean.`,
        ['seats'],
      );
    }
    const explicitBlocked = s.isBlocked === true;
    normalizedSeats.push({
      rowLabel: rawRowLabel,
      seatNumber,
      label,
      seatType,
      gridRow,
      gridCol,
      colSpan: expectedSpan,
      isBlocked: explicitBlocked || blockedLabelSet.has(label),
    });
  }

  // Support api-specification.md shorthand where blockedOrAisles lists blocked seat labels
  // that were omitted from `seats` (e.g. ["E1", "E2"]).
  for (const blockedLabel of extraBlockedLabels) {
    if (seenLabels.has(blockedLabel)) continue;
    const parsed = parseLabelParts(blockedLabel);
    const inferredRow = parsed ? rowLabelToIndex(parsed.rowLabel) : null;
    if (!parsed || inferredRow === null) {
      throw new RoomAdminError(
        400,
        'VALIDATION_ERROR',
        `Nhãn ghế khóa "${blockedLabel}" trong blockedOrAisles không hợp lệ (hàng A–Z).`,
        ['blockedOrAisles'],
      );
    }
    if (
      inferredRow < 1 ||
      inferredRow > gridRows ||
      parsed.seatNumber < 1 ||
      parsed.seatNumber > gridCols
    ) {
      throw new RoomAdminError(
        400,
        'SEAT_OUT_OF_BOUNDS',
        `Vị trí khóa "${blockedLabel}" nằm ngoài kích thước lưới ${gridRows}x${gridCols}.`,
        ['blockedOrAisles'],
      );
    }
    const cellKey = `${inferredRow}:${parsed.seatNumber}`;
    if (occupiedCells.has(cellKey)) {
      throw new RoomAdminError(
        400,
        'SEAT_GRID_OVERLAP',
        `Vị trí khóa "${blockedLabel}" chồng lấn ô lưới đã có ghế khác.`,
        ['blockedOrAisles'],
        { gridRow: inferredRow, gridCol: parsed.seatNumber, seatLabel: blockedLabel },
      );
    }
    seenLabels.add(blockedLabel);
    occupiedCells.add(cellKey);
    normalizedSeats.push({
      rowLabel: parsed.rowLabel,
      seatNumber: parsed.seatNumber,
      label: blockedLabel,
      seatType: 'STANDARD',
      gridRow: inferredRow,
      gridCol: parsed.seatNumber,
      colSpan: 1,
      isBlocked: true,
    });
  }

  normalizedSeats.sort((a, b) => a.gridRow - b.gridRow || a.gridCol - b.gridCol);

  const bookableCount = normalizedSeats.filter((s) => !s.isBlocked).length;
  if (bookableCount === 0) {
    throw new RoomAdminError(
      400,
      'EMPTY_SEAT_MAP',
      'Sơ đồ ghế phải có ít nhất 1 ghế mở bán (không bị khóa).',
      ['seats'],
    );
  }

  return {
    name: rawName,
    screenType: rawScreenType as ScreenType,
    status: rawStatus as RoomStatus,
    statusExplicit,
    gridRows,
    gridCols,
    seats: normalizedSeats,
  };
}

export function areSeatLayoutsEqual(
  currentGridRows: number,
  currentGridCols: number,
  currentSeats: ReadonlyArray<{
    rowLabel: string;
    seatNumber: number;
    seatType: SeatTypeCode;
    gridRow: number;
    gridCol: number;
    colSpan: number;
    isBlocked: boolean;
  }>,
  next: Pick<NormalizedRoomUpsertInput, 'gridRows' | 'gridCols' | 'seats'>,
): boolean {
  if (currentGridRows !== next.gridRows || currentGridCols !== next.gridCols) return false;
  if (currentSeats.length !== next.seats.length) return false;
  const sortedCurrent = [...currentSeats].sort(
    (a, b) => a.gridRow - b.gridRow || a.gridCol - b.gridCol,
  );
  const sortedNext = [...next.seats].sort((a, b) => a.gridRow - b.gridRow || a.gridCol - b.gridCol);
  for (let i = 0; i < sortedCurrent.length; i += 1) {
    const cur = sortedCurrent[i]!;
    const nxt = sortedNext[i]!;
    if (
      cur.rowLabel !== nxt.rowLabel ||
      cur.seatNumber !== nxt.seatNumber ||
      cur.seatType !== nxt.seatType ||
      cur.gridRow !== nxt.gridRow ||
      cur.gridCol !== nxt.gridCol ||
      cur.colSpan !== nxt.colSpan ||
      cur.isBlocked !== nxt.isBlocked
    ) {
      return false;
    }
  }
  return true;
}
