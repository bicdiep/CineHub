import { useMemo, useReducer, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { formatShowtime, formatVnd, roomLabel } from '../../shared/utils/format.js';
import {
  applyToolToCell,
  applyToolToRow,
  createAdminRoom,
  createTemplateLayout,
  findSeatAtCell,
  indexToRowLabel,
  MAX_GRID_COLS,
  MAX_GRID_ROWS,
  MAX_ROOM_NAME_LEN,
  parseRoomAdminError,
  renumberSeatsSequentially,
  ROOM_STATUSES,
  SCREEN_TYPES,
  sortDraftSeats,
  updateAdminRoom,
  validateDraftRoom,
} from './roomAdminApi.js';
import type {
  AffectedShowtimeView,
  DraftSeatCell,
  EditorTool,
  RoomDetailView,
  RoomStatus,
  ScreenType,
  SeatTypePriceInfo,
  StarterTemplateId,
} from './roomAdminApi.js';

interface Props {
  mode: 'create' | 'edit';
  initialRoom?: RoomDetailView;
  seatTypes: SeatTypePriceInfo[];
  onCancel: () => void;
  onSaved: (saved: RoomDetailView, mode: 'create' | 'edit') => void;
  onSessionExpired: () => void;
}

const TOOL_OPTIONS: ReadonlyArray<{
  id: EditorTool;
  label: string;
  badge: string;
  swatchClass: string;
}> = [
  { id: 'STANDARD', label: 'Ghế thường', badge: '□', swatchClass: 'is-standard' },
  { id: 'VIP', label: 'Ghế VIP', badge: '★', swatchClass: 'is-vip' },
  { id: 'COUPLE', label: 'Ghế đôi (2 cột)', badge: '♥', swatchClass: 'is-couple' },
  { id: 'BLOCKED', label: 'Khóa vị trí', badge: '⊘', swatchClass: 'is-blocked' },
  { id: 'AISLE', label: 'Lối đi / Trống', badge: '·', swatchClass: 'is-aisle' },
];

interface GridEditorState {
  seats: DraftSeatCell[];
  editorHint: string;
  errorMessage: string;
}

type GridEditorAction =
  | { type: 'SET_ERROR'; message: string }
  | { type: 'SET_HINT'; hint: string }
  | { type: 'CLEAR_MESSAGES' }
  | { type: 'REPLACE_SEATS'; seats: DraftSeatCell[]; hint?: string; error?: string }
  | {
      type: 'PAINT_CELL';
      gridRows: number;
      gridCols: number;
      gridRow: number;
      gridCol: number;
      tool: EditorTool;
    }
  | { type: 'PAINT_ROW'; gridRows: number; gridCols: number; gridRow: number; tool: EditorTool }
  | { type: 'RENUMBER' }
  | {
      type: 'RENAME_SEAT';
      gridRow: number;
      gridCol: number;
      rowLabel: string;
      seatNumber: number;
    };

function gridEditorReducer(state: GridEditorState, action: GridEditorAction): GridEditorState {
  switch (action.type) {
    case 'SET_ERROR':
      return { ...state, errorMessage: action.message, editorHint: '' };
    case 'SET_HINT':
      return { ...state, editorHint: action.hint, errorMessage: '' };
    case 'CLEAR_MESSAGES':
      return { ...state, editorHint: '', errorMessage: '' };
    case 'REPLACE_SEATS':
      return {
        seats: action.seats,
        editorHint: action.hint ?? '',
        errorMessage: action.error ?? '',
      };
    case 'PAINT_CELL': {
      const result = applyToolToCell(
        state.seats,
        action.gridRows,
        action.gridCols,
        action.gridRow,
        action.gridCol,
        action.tool,
      );
      if (result.blockedReason) {
        return { ...state, errorMessage: result.blockedReason, editorHint: '' };
      }
      return { seats: result.seats, errorMessage: '', editorHint: '' };
    }
    case 'PAINT_ROW': {
      const result = applyToolToRow(
        state.seats,
        action.gridRows,
        action.gridCols,
        action.gridRow,
        action.tool,
      );
      const rowName = indexToRowLabel(action.gridRow);
      return {
        seats: result.seats,
        errorMessage: '',
        editorHint:
          result.skippedProtectedCount > 0
            ? `Đã cập nhật hàng ${rowName} (giữ nguyên ${result.skippedProtectedCount} ghế đang có khách đặt/giữ chỗ).`
            : `Đã áp dụng công cụ cho toàn bộ hàng ${rowName}.`,
      };
    }
    case 'RENUMBER': {
      const result = renumberSeatsSequentially(state.seats);
      return {
        seats: result.seats,
        errorMessage: '',
        editorHint:
          result.skippedProtectedCount > 0
            ? `Đã đánh số lại tuần tự theo từng hàng (giữ nguyên ${result.skippedProtectedCount} ghế đang được bảo vệ).`
            : 'Đã đánh số lại nhãn ghế tuần tự từ trái sang phải cho từng hàng.',
      };
    }
    case 'RENAME_SEAT': {
      const target = findSeatAtCell(state.seats, action.gridRow, action.gridCol);
      if (!target || target.isProtected) return state;
      const nextLabel = `${action.rowLabel}${action.seatNumber}`;
      const duplicate = state.seats.find(
        (s) =>
          !(s.gridRow === target.gridRow && s.gridCol === target.gridCol) &&
          s.label.toUpperCase() === nextLabel,
      );
      if (duplicate) {
        return {
          ...state,
          editorHint: '',
          errorMessage: `Nhãn ghế "${nextLabel}" đã tồn tại ở hàng ${duplicate.gridRow}, cột ${duplicate.gridCol} (UC17 A4).`,
        };
      }
      return {
        seats: sortDraftSeats(
          state.seats.map((s) =>
            s.gridRow === target.gridRow && s.gridCol === target.gridCol
              ? { ...s, rowLabel: action.rowLabel, seatNumber: action.seatNumber, label: nextLabel }
              : s,
          ),
        ),
        errorMessage: '',
        editorHint: `Đã cập nhật nhãn ghế thành ${nextLabel}.`,
      };
    }
  }
}

export function SeatLayoutEditor({
  mode,
  initialRoom,
  seatTypes,
  onCancel,
  onSaved,
  onSessionExpired,
}: Props) {
  const starter = useMemo(() => createTemplateLayout('STANDARD_3D'), []);

  const [name, setName] = useState(initialRoom?.name ?? '');
  const [screenType, setScreenType] = useState<ScreenType>(
    initialRoom?.screenType ?? starter.screenType,
  );
  const [status, setStatus] = useState<RoomStatus>(initialRoom?.status ?? 'ACTIVE');
  const [gridRows, setGridRows] = useState<number>(initialRoom?.gridRows ?? starter.gridRows);
  const [gridCols, setGridCols] = useState<number>(initialRoom?.gridCols ?? starter.gridCols);
  const [pendingRows, setPendingRows] = useState<string>(
    String(initialRoom?.gridRows ?? starter.gridRows),
  );
  const [pendingCols, setPendingCols] = useState<string>(
    String(initialRoom?.gridCols ?? starter.gridCols),
  );
  const [gridState, dispatchGrid] = useReducer(gridEditorReducer, undefined, () => ({
    seats: initialRoom
      ? sortDraftSeats(
          initialRoom.seats.map((s) => ({
            id: s.id,
            rowLabel: s.rowLabel,
            seatNumber: s.seatNumber,
            label: s.label,
            seatType: s.seatType,
            gridRow: s.gridRow,
            gridCol: s.gridCol,
            colSpan: s.colSpan,
            isBlocked: s.isBlocked,
            isProtected: s.isProtected,
            soldCount: s.soldCount,
            heldCount: s.heldCount,
          })),
        )
      : starter.seats,
    editorHint: '',
    errorMessage: '',
  }));
  const { seats, editorHint, errorMessage } = gridState;

  const [activeTool, setActiveTool] = useState<EditorTool>('STANDARD');
  const [clickMode, setClickMode] = useState<'PAINT' | 'LABEL'>('PAINT');
  const [selectedCell, setSelectedCell] = useState<{ gridRow: number; gridCol: number } | null>(
    null,
  );
  const [customRowLabel, setCustomRowLabel] = useState('');
  const [customSeatNumber, setCustomSeatNumber] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [affectedShowtimes, setAffectedShowtimes] = useState<AffectedShowtimeView[]>([]);
  const [saving, setSaving] = useState(false);

  const hasProtectedSeats = useMemo(() => seats.some((s) => s.isProtected), [seats]);
  const upcomingCount = initialRoom?.upcomingShowtimes.length ?? 0;

  const priceByType = useMemo(() => {
    const source = initialRoom?.seatTypes.length ? initialRoom.seatTypes : seatTypes;
    const map = new Map<string, string | null>();
    for (const item of source) {
      map.set(item.seatType, item.price);
    }
    return map;
  }, [initialRoom, seatTypes]);

  const stats = useMemo(() => {
    let bookable = 0;
    let blocked = 0;
    let occupiedCells = 0;
    const byType = { STANDARD: 0, VIP: 0, COUPLE: 0 };
    for (const s of seats) {
      occupiedCells += s.colSpan;
      if (s.isBlocked) {
        blocked += 1;
      } else {
        bookable += 1;
        byType[s.seatType] += 1;
      }
    }
    const totalCells = gridRows * gridCols;
    return {
      bookable,
      blocked,
      aisleCells: Math.max(0, totalCells - occupiedCells),
      totalCells,
      byType,
    };
  }, [seats, gridRows, gridCols]);

  const inspectedSeat = useMemo(() => {
    if (!selectedCell) return undefined;
    return findSeatAtCell(seats, selectedCell.gridRow, selectedCell.gridCol);
  }, [seats, selectedCell]);

  const hasPendingDimensions =
    pendingRows.trim() !== String(gridRows) || pendingCols.trim() !== String(gridCols);

  function handleApplyGridSize() {
    dispatchGrid({ type: 'CLEAR_MESSAGES' });
    const rowsTrimmed = pendingRows.trim();
    const colsTrimmed = pendingCols.trim();
    const nextRows = /^[1-9]\d*$/.test(rowsTrimmed) ? Number(rowsTrimmed) : NaN;
    const nextCols = /^[1-9]\d*$/.test(colsTrimmed) ? Number(colsTrimmed) : NaN;
    if (!Number.isInteger(nextRows) || nextRows < 1 || nextRows > MAX_GRID_ROWS) {
      setFieldErrors((prev) => ({
        ...prev,
        gridRows: `Số hàng phải là số nguyên từ 1 đến ${MAX_GRID_ROWS}.`,
      }));
      return;
    }
    if (!Number.isInteger(nextCols) || nextCols < 1 || nextCols > MAX_GRID_COLS) {
      setFieldErrors((prev) => ({
        ...prev,
        gridCols: `Số cột phải là số nguyên từ 1 đến ${MAX_GRID_COLS}.`,
      }));
      return;
    }

    const clippedProtected = seats.filter(
      (s) => s.isProtected && (s.gridRow > nextRows || s.gridCol + s.colSpan - 1 > nextCols),
    );
    if (clippedProtected.length > 0) {
      dispatchGrid({
        type: 'SET_ERROR',
        message: `Không thể thu nhỏ lưới vì các ghế đang có khách đặt/giữ chỗ sẽ bị cắt mất: ${clippedProtected
          .map((s) => s.label)
          .join(', ')} (UC17 A2).`,
      });
      return;
    }

    const nextSeats = sortDraftSeats(
      seats.filter((s) => s.gridRow <= nextRows && s.gridCol + s.colSpan - 1 <= nextCols),
    );
    setFieldErrors((prev) => {
      const copy = { ...prev };
      delete copy.gridRows;
      delete copy.gridCols;
      return copy;
    });
    setGridRows(nextRows);
    setGridCols(nextCols);
    setPendingRows(String(nextRows));
    setPendingCols(String(nextCols));
    setSelectedCell(null);
    dispatchGrid({
      type: 'REPLACE_SEATS',
      seats: nextSeats,
      hint: `Đã áp dụng kích thước lưới ${nextRows} hàng × ${nextCols} cột.`,
    });
  }

  function handleApplyTemplate(templateId: StarterTemplateId) {
    if (hasProtectedSeats) {
      dispatchGrid({
        type: 'SET_ERROR',
        message:
          'Phòng chiếu đang có ghế được bảo vệ theo suất chiếu sắp tới nên không thể ghi đè toàn bộ bằng mẫu nhanh (UC17 A2).',
      });
      return;
    }
    const tpl = createTemplateLayout(templateId);
    setScreenType(tpl.screenType);
    setGridRows(tpl.gridRows);
    setGridCols(tpl.gridCols);
    setPendingRows(String(tpl.gridRows));
    setPendingCols(String(tpl.gridCols));
    setSelectedCell(null);
    setAffectedShowtimes([]);
    dispatchGrid({
      type: 'REPLACE_SEATS',
      seats: tpl.seats,
      hint: `Đã nạp mẫu nhanh ${tpl.screenType} (${tpl.gridRows}×${tpl.gridCols}) — bạn có thể tiếp tục chỉnh từng ô.`,
    });
  }

  function handleCellClick(gridRow: number, gridCol: number) {
    if (clickMode === 'LABEL') {
      const seat = findSeatAtCell(seats, gridRow, gridCol);
      if (!seat) {
        dispatchGrid({
          type: 'SET_HINT',
          hint: 'Ô lối đi trống chưa có ghế — chuyển sang chế độ «Tô sơ đồ» để thêm ghế.',
        });
        return;
      }
      if (seat.isProtected) {
        dispatchGrid({
          type: 'SET_ERROR',
          message: `Ghế ${seat.label} đang có vé bán hoặc giữ chỗ ở suất chiếu sắp tới nên không thể đổi nhãn (UC17 A2).`,
        });
        return;
      }
      dispatchGrid({ type: 'CLEAR_MESSAGES' });
      setSelectedCell({ gridRow: seat.gridRow, gridCol: seat.gridCol });
      setCustomRowLabel(seat.rowLabel);
      setCustomSeatNumber(String(seat.seatNumber));
      return;
    }

    dispatchGrid({
      type: 'PAINT_CELL',
      gridRows,
      gridCols,
      gridRow,
      gridCol,
      tool: activeTool,
    });
  }

  function handlePaintRow(gridRow: number) {
    dispatchGrid({
      type: 'PAINT_ROW',
      gridRows,
      gridCols,
      gridRow,
      tool: activeTool,
    });
  }

  function handleRenumberAll() {
    dispatchGrid({ type: 'RENUMBER' });
  }

  function handleSaveCustomLabel(e: FormEvent) {
    e.preventDefault();
    if (!inspectedSeat || inspectedSeat.isProtected) return;
    const normRow = customRowLabel.trim().toUpperCase();
    const numTrimmed = customSeatNumber.trim();
    const parsedNum = /^[1-9]\d*$/.test(numTrimmed) ? Number(numTrimmed) : NaN;
    if (!/^[A-Z]{1,3}$/.test(normRow)) {
      dispatchGrid({
        type: 'SET_ERROR',
        message: 'Nhãn hàng phải gồm 1–3 chữ cái in hoa (A–Z).',
      });
      return;
    }
    if (!Number.isInteger(parsedNum) || parsedNum < 1 || parsedNum > 999) {
      dispatchGrid({
        type: 'SET_ERROR',
        message: 'Số thứ tự ghế phải là số nguyên từ 1 đến 999.',
      });
      return;
    }
    dispatchGrid({
      type: 'RENAME_SEAT',
      gridRow: inspectedSeat.gridRow,
      gridCol: inspectedSeat.gridCol,
      rowLabel: normRow,
      seatNumber: parsedNum,
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    dispatchGrid({ type: 'CLEAR_MESSAGES' });
    setAffectedShowtimes([]);

    if (hasPendingDimensions) {
      dispatchGrid({
        type: 'SET_ERROR',
        message:
          'Bạn đã thay đổi số hàng/số cột nhưng chưa nhấn «Áp dụng lưới». Vui lòng áp dụng kích thước trước khi lưu.',
      });
      return;
    }

    const validation = validateDraftRoom({ name, gridRows, gridCols, seats });
    setFieldErrors(validation.fieldErrors);
    if (Object.keys(validation.fieldErrors).length > 0 || validation.seatError) {
      if (validation.seatError) {
        dispatchGrid({ type: 'SET_ERROR', message: validation.seatError });
      }
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        screenType,
        status,
        gridRows,
        gridCols,
        seats: seats.map((s) => ({
          rowLabel: s.rowLabel,
          seatNumber: s.seatNumber,
          label: s.label,
          seatType: s.seatType,
          gridRow: s.gridRow,
          gridCol: s.gridCol,
          colSpan: s.colSpan,
          isBlocked: s.isBlocked,
        })),
      };
      const saved =
        mode === 'create'
          ? await createAdminRoom(payload)
          : await updateAdminRoom(initialRoom!.id, payload);
      onSaved(saved, mode);
    } catch (err) {
      const parsed = parseRoomAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      if (parsed.fields.includes('name')) {
        setFieldErrors((prev) => ({ ...prev, name: parsed.message }));
      }
      dispatchGrid({ type: 'SET_ERROR', message: parsed.message });
      setAffectedShowtimes(parsed.affectedShowtimes);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="room-editor" aria-labelledby="room-editor-heading">
      <div className="room-editor-topbar">
        <button type="button" className="btn btn-outline room-back-btn" onClick={onCancel}>
          ← Danh sách phòng
        </button>
        <div className="room-editor-heading-group">
          <h1 id="room-editor-heading" className="room-page-title">
            {mode === 'create'
              ? 'Thêm phòng chiếu mới'
              : `Chỉnh sửa ${roomLabel(initialRoom?.name ?? name)}`}
          </h1>
          {mode === 'edit' && initialRoom && (
            <p className="room-page-subtitle">
              Phiên bản sơ đồ hiện tại: <strong>v{initialRoom.layoutVersion}</strong> · Lưới{' '}
              {initialRoom.gridRows}×{initialRoom.gridCols}
            </p>
          )}
        </div>
      </div>

      {mode === 'edit' && upcomingCount > 0 && (
        <div className="notice notice-info" role="status">
          <strong>
            <span aria-hidden="true">i </span>Bảo toàn suất chiếu hiện hữu & ghế đã đặt (UC17 A2):
          </strong>
          <p>
            Phòng này đang có <strong>{upcomingCount} suất chiếu sắp tới</strong>. Khi lưu thay đổi
            sơ đồ, hệ thống tự động tạo phiên bản sơ đồ mới cho các suất chiếu lập lịch sau này mà{' '}
            <strong>không làm xáo trộn suất chiếu hiện hữu</strong>. Các ghế gắn biểu tượng{' '}
            <span aria-hidden="true">🔒</span> ({initialRoom?.protectedSeats.length ?? 0} ghế) đang
            có vé bán hoặc khách giữ chỗ nên được khóa bảo vệ.
          </p>
        </div>
      )}

      <form className="room-editor-layout" onSubmit={handleSubmit} noValidate>
        <div className="room-editor-main">
          <div className="room-card">
            <h2 className="room-section-title">1. Thông tin phòng & kích thước lưới</h2>
            <div className="room-form-grid">
              <div className="field">
                <label htmlFor="room-name-input">Tên phòng chiếu</label>
                <input
                  id="room-name-input"
                  type="text"
                  maxLength={MAX_ROOM_NAME_LEN}
                  placeholder="Ví dụ: Phòng Chiếu 01 - IMAX Laser"
                  value={name}
                  aria-invalid={fieldErrors.name ? 'true' : undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (fieldErrors.name) {
                      setFieldErrors((prev) => {
                        const copy = { ...prev };
                        delete copy.name;
                        return copy;
                      });
                    }
                  }}
                />
                {fieldErrors.name && (
                  <p className="field-error" role="alert">
                    <span aria-hidden="true">(!) </span>
                    {fieldErrors.name}
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor="room-screen-select">Loại màn hình</label>
                <select
                  id="room-screen-select"
                  className="room-select"
                  value={screenType}
                  onChange={(e) => setScreenType(e.target.value as ScreenType)}
                >
                  {SCREEN_TYPES.map((st) => (
                    <option key={st} value={st}>
                      Màn hình {st}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="room-status-select">Trạng thái vận hành</label>
                <select
                  id="room-status-select"
                  className="room-select"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as RoomStatus)}
                >
                  {ROOM_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st === 'ACTIVE' ? 'Đang hoạt động (ACTIVE)' : 'Ngừng hoạt động (INACTIVE)'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="room-dimensions-bar">
              <div className="field room-dim-field">
                <label htmlFor="room-rows-input">Số hàng (A–Z, tối đa {MAX_GRID_ROWS})</label>
                <input
                  id="room-rows-input"
                  type="number"
                  min={1}
                  max={MAX_GRID_ROWS}
                  value={pendingRows}
                  aria-invalid={fieldErrors.gridRows ? 'true' : undefined}
                  onChange={(e) => setPendingRows(e.target.value)}
                />
                {fieldErrors.gridRows && <p className="field-error">{fieldErrors.gridRows}</p>}
              </div>

              <div className="field room-dim-field">
                <label htmlFor="room-cols-input">Số cột (1–{MAX_GRID_COLS})</label>
                <input
                  id="room-cols-input"
                  type="number"
                  min={1}
                  max={MAX_GRID_COLS}
                  value={pendingCols}
                  aria-invalid={fieldErrors.gridCols ? 'true' : undefined}
                  onChange={(e) => setPendingCols(e.target.value)}
                />
                {fieldErrors.gridCols && <p className="field-error">{fieldErrors.gridCols}</p>}
              </div>

              <button
                type="button"
                className="btn btn-outline room-dim-apply"
                onClick={handleApplyGridSize}
              >
                Áp dụng lưới
              </button>
            </div>

            {hasPendingDimensions && (
              <p className="notice notice-warning room-compact-notice" role="status">
                <span aria-hidden="true">(!) </span>Kích thước lưới chưa được áp dụng — hãy nhấn «Áp
                dụng lưới» để cập nhật sơ đồ trước khi lưu.
              </p>
            )}

            <div className="room-templates-bar">
              <span className="room-templates-label"> Khởi tạo / tiện ích nhanh:</span>
              <button
                type="button"
                className="room-chip"
                disabled={hasProtectedSeats}
                onClick={() => handleApplyTemplate('SMALL_2D')}
              >
                Mẫu 2D (4×8)
              </button>
              <button
                type="button"
                className="room-chip"
                disabled={hasProtectedSeats}
                onClick={() => handleApplyTemplate('STANDARD_3D')}
              >
                Mẫu 3D (6×10)
              </button>
              <button
                type="button"
                className="room-chip"
                disabled={hasProtectedSeats}
                onClick={() => handleApplyTemplate('IMAX_LARGE')}
              >
                Mẫu IMAX (8×14)
              </button>
              <button type="button" className="room-chip" onClick={handleRenumberAll}>
                Đánh số lại ghế theo hàng
              </button>
            </div>
          </div>

          <div className="room-card">
            <div className="room-matrix-header">
              <h2 className="room-section-title">2. Sơ đồ ghế & lối đi</h2>
              <div className="room-mode-switch" role="group" aria-label="Chế độ thao tác trên lưới">
                <button
                  type="button"
                  className={`room-chip ${clickMode === 'PAINT' ? 'is-selected' : ''}`}
                  aria-pressed={clickMode === 'PAINT'}
                  onClick={() => {
                    setClickMode('PAINT');
                    setSelectedCell(null);
                  }}
                >
                  ✎ Tô sơ đồ ghế
                </button>
                <button
                  type="button"
                  className={`room-chip ${clickMode === 'LABEL' ? 'is-selected' : ''}`}
                  aria-pressed={clickMode === 'LABEL'}
                  onClick={() => setClickMode('LABEL')}
                >
                  ♯ Đổi nhãn ghế
                </button>
              </div>
            </div>

            {clickMode === 'PAINT' ? (
              <div
                className="room-toolbar"
                role="radiogroup"
                aria-label="Chọn loại ghế hoặc lối đi để tô lên sơ đồ"
              >
                {TOOL_OPTIONS.map((tool) => {
                  const checked = activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      className={`room-tool-btn ${tool.swatchClass} ${checked ? 'is-active' : ''}`}
                      onClick={() => setActiveTool(tool.id)}
                    >
                      <span className="room-tool-icon" aria-hidden="true">
                        {tool.badge}
                      </span>
                      <span>{tool.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="room-inspector-bar">
                {inspectedSeat ? (
                  <div className="room-inspector-controls">
                    <span>
                      Đang chọn ô (Hàng {inspectedSeat.gridRow}, Cột {inspectedSeat.gridCol}) — Nhãn
                      hiện tại: <strong>{inspectedSeat.label}</strong>
                    </span>
                    <label className="room-inline-input">
                      Hàng:
                      <input
                        type="text"
                        maxLength={3}
                        value={customRowLabel}
                        onChange={(e) => setCustomRowLabel(e.target.value.toUpperCase())}
                        aria-label="Nhãn chữ của hàng ghế"
                      />
                    </label>
                    <label className="room-inline-input">
                      Số ghế:
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={customSeatNumber}
                        onChange={(e) => setCustomSeatNumber(e.target.value)}
                        aria-label="Số thứ tự ghế"
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-primary room-inline-save"
                      onClick={handleSaveCustomLabel}
                    >
                      Cập nhật nhãn
                    </button>
                  </div>
                ) : (
                  <p className="room-hint-text">
                    Nhấp vào một ghế bất kỳ bên dưới để chỉnh sửa nhãn hàng và số ghế tùy chỉnh.
                  </p>
                )}
              </div>
            )}

            {editorHint && (
              <p className="notice notice-info room-compact-notice" role="status">
                <span aria-hidden="true">✓ </span>
                {editorHint}
              </p>
            )}

            <div className="seat-screen" aria-hidden="true">
              <div className="seat-screen-curve" />
              <span>MÀN HÌNH · {screenType}</span>
            </div>

            <div className="room-matrix-scroll" role="region" aria-label="Ma trận sơ đồ ghế">
              <div
                className="room-matrix-grid"
                style={{
                  gridTemplateColumns: `auto repeat(${gridCols}, var(--seat-size))`,
                }}
              >
                <div className="room-col-corner" aria-hidden="true">
                  Hàng \ Cột
                </div>
                {Array.from({ length: gridCols }, (_, idx) => (
                  <div key={`col-hdr-${idx + 1}`} className="room-col-header" aria-hidden="true">
                    {idx + 1}
                  </div>
                ))}

                {Array.from({ length: gridRows }, (_, rIdx) => {
                  const r = rIdx + 1;
                  const rowCode = indexToRowLabel(r);
                  const rowItems: Array<
                    | { kind: 'seat'; col: number; seat: DraftSeatCell }
                    | { kind: 'aisle'; col: number }
                  > = [];
                  let cursor = 1;
                  while (cursor <= gridCols) {
                    const seat = findSeatAtCell(seats, r, cursor);
                    if (seat && seat.gridCol === cursor) {
                      rowItems.push({ kind: 'seat', col: cursor, seat });
                      cursor += seat.colSpan;
                    } else {
                      rowItems.push({ kind: 'aisle', col: cursor });
                      cursor += 1;
                    }
                  }

                  return [
                    <button
                      key={`row-btn-${r}`}
                      type="button"
                      className="room-row-paint-btn"
                      style={{ gridRow: r + 1, gridColumn: 1 }}
                      title={`Tô nhanh toàn bộ hàng ${rowCode} bằng công cụ đang chọn`}
                      aria-label={`Tô nhanh hàng ${rowCode}`}
                      onClick={() => handlePaintRow(r)}
                    >
                      <span>{rowCode}</span>
                      <small aria-hidden="true">Tô</small>
                    </button>,
                    ...rowItems.map((item) => {
                      if (item.kind === 'seat') {
                        const { seat, col } = item;
                        const isInspected =
                          selectedCell?.gridRow === seat.gridRow &&
                          selectedCell?.gridCol === seat.gridCol;
                        const typeBadge = seat.isProtected
                          ? '🔒'
                          : seat.isBlocked
                            ? '⊘'
                            : seat.seatType === 'VIP'
                              ? '★'
                              : seat.seatType === 'COUPLE'
                                ? '♥'
                                : '';
                        const seatClass = [
                          'seat',
                          'room-editor-seat',
                          seat.isBlocked
                            ? 'is-blocked-seat'
                            : `seat-${seat.seatType.toLowerCase()}`,
                          seat.isProtected ? 'is-protected-seat' : '',
                          isInspected ? 'is-selected' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');

                        return (
                          <button
                            key={`cell-${r}-${col}`}
                            type="button"
                            className={seatClass}
                            style={{
                              gridRow: r + 1,
                              gridColumn: `${col + 1} / span ${seat.colSpan}`,
                            }}
                            aria-label={`Ghế ${seat.label}, ${
                              seat.isBlocked
                                ? 'đang khóa'
                                : seat.seatType === 'COUPLE'
                                  ? 'ghế đôi 2 cột'
                                  : seat.seatType === 'VIP'
                                    ? 'ghế VIP'
                                    : 'ghế thường'
                            }${seat.isProtected ? ', đang bảo vệ do có khách đặt vé' : ''}`}
                            onClick={() => handleCellClick(r, col)}
                          >
                            {typeBadge && (
                              <span className="room-seat-badge" aria-hidden="true">
                                {typeBadge}
                              </span>
                            )}
                            <span>{seat.label}</span>
                          </button>
                        );
                      }

                      return (
                        <button
                          key={`aisle-${r}-${item.col}`}
                          type="button"
                          className="room-aisle-cell"
                          style={{ gridRow: r + 1, gridColumn: item.col + 1 }}
                          aria-label={`Ô lối đi trống hàng ${rowCode} cột ${item.col} — nhấp để đặt ghế`}
                          onClick={() => handleCellClick(r, item.col)}
                        >
                          <span aria-hidden="true">+</span>
                        </button>
                      );
                    }),
                  ];
                })}
              </div>
            </div>

            <div className="seat-legend room-editor-legend" aria-label="Chú thích sơ đồ ghế">
              <ul>
                <li>
                  <span className="legend-swatch seat-standard" aria-hidden="true" />
                  Ghế thường
                </li>
                <li>
                  <span className="legend-swatch seat-vip" aria-hidden="true">
                    ★
                  </span>
                  Ghế VIP
                </li>
                <li>
                  <span className="legend-swatch seat-couple" aria-hidden="true">
                    ♥
                  </span>
                  Ghế đôi (2 ô = 1 đơn vị vé)
                </li>
                <li>
                  <span className="legend-swatch is-blocked-swatch" aria-hidden="true">
                    ⊘
                  </span>
                  Vị trí khóa (không mở bán)
                </li>
                <li>
                  <span className="legend-swatch is-aisle-swatch" aria-hidden="true">
                    +
                  </span>
                  Lối đi / Ô trống
                </li>
                {hasProtectedSeats && (
                  <li>
                    <span className="legend-swatch is-protected-swatch" aria-hidden="true">
                      🔒
                    </span>
                    Đang có vé bán / giữ chỗ (bảo vệ UC17 A2)
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>

        <aside className="room-editor-sidebar" aria-label="Tổng hợp sức chứa và lưu phòng chiếu">
          <div className="room-card room-summary-sticky">
            <h2 className="room-section-title">Tổng hợp cấu hình</h2>
            <div className="room-capacity-highlight">
              <span>Tổng sức chứa mở bán</span>
              <strong>{stats.bookable} ghế</strong>
              <small>
                Lưới {gridRows}×{gridCols} ({stats.totalCells} ô) · Màn hình {screenType}
              </small>
            </div>

            <ul className="room-breakdown-list">
              <li>
                <span>Ghế thường (STANDARD)</span>
                <strong>
                  {stats.byType.STANDARD} ghế
                  {priceByType.get('STANDARD')
                    ? ` · ${formatVnd(priceByType.get('STANDARD')!)}`
                    : ''}
                </strong>
              </li>
              <li>
                <span>
                  <span aria-hidden="true">★ </span>Ghế VIP
                </span>
                <strong>
                  {stats.byType.VIP} ghế
                  {priceByType.get('VIP') ? ` · ${formatVnd(priceByType.get('VIP')!)}` : ''}
                </strong>
              </li>
              <li>
                <span>
                  <span aria-hidden="true">♥ </span>Ghế đôi (COUPLE · 2 cột)
                </span>
                <strong>
                  {stats.byType.COUPLE} đôi
                  {priceByType.get('COUPLE') ? ` · ${formatVnd(priceByType.get('COUPLE')!)}` : ''}
                </strong>
              </li>
              <li>
                <span>
                  <span aria-hidden="true">⊘ </span>Vị trí khóa (Blocked)
                </span>
                <strong>{stats.blocked} vị trí</strong>
              </li>
              <li>
                <span>Lối đi / Ô trống</span>
                <strong>{stats.aisleCells} ô</strong>
              </li>
            </ul>

            {errorMessage && (
              <div className="notice notice-error" role="alert">
                <strong>
                  <span aria-hidden="true">(!) </span>
                  {errorMessage}
                </strong>
                {affectedShowtimes.length > 0 && (
                  <ul className="room-affected-list">
                    {affectedShowtimes.map((st) => (
                      <li key={st.id}>
                        <strong>{st.movieTitle}</strong> — {formatShowtime(st.startTime)} (
                        {st.soldCount} vé đã bán
                        {st.heldCount > 0 ? `, ${st.heldCount} ghế đang giữ` : ''}
                        {st.protectedSeatLabels.length > 0
                          ? ` · Ghế: ${st.protectedSeatLabels.join(', ')}`
                          : ''}
                        )
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="room-summary-actions">
              <Button type="submit" loading={saving}>
                {mode === 'create' ? 'Lưu phòng chiếu mới' : 'Lưu thay đổi phòng chiếu'}
              </Button>
              <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
                Hủy & Quay lại
              </Button>
            </div>
          </div>
        </aside>
      </form>
    </section>
  );
}
