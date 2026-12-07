import { useMemo, useReducer, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { SeatIcon } from '../../shared/components/Seat/Seat.js';
import type { SeatIconName } from '../../shared/components/Seat/Seat.js';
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
  icon: SeatIconName;
  swatchClass: string;
}> = [
  { id: 'STANDARD', label: 'Ghế thường', icon: 'seat', swatchClass: 'is-standard' },
  { id: 'VIP', label: 'Ghế VIP', icon: 'star', swatchClass: 'is-vip' },
  { id: 'COUPLE', label: 'Ghế đôi (2 cột)', icon: 'heart', swatchClass: 'is-couple' },
  { id: 'BLOCKED', label: 'Khóa vị trí', icon: 'ban', swatchClass: 'is-blocked' },
  { id: 'AISLE', label: 'Lối đi / Trống', icon: 'aisle', swatchClass: 'is-aisle' },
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
          errorMessage: `Nhãn ghế "${nextLabel}" đã tồn tại ở hàng ${duplicate.gridRow}, cột ${duplicate.gridCol}.`,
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
          .join(', ')}.`,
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
          'Phòng chiếu đang có ghế được bảo vệ theo suất chiếu sắp tới nên không thể ghi đè toàn bộ bằng mẫu nhanh.',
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
          message: `Ghế ${seat.label} đang có vé bán hoặc giữ chỗ ở suất chiếu sắp tới nên không thể đổi nhãn.`,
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

  function handleSaveCustomLabel(e?: FormEvent) {
    e?.preventDefault();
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
    const firstFieldError = Object.values(validation.fieldErrors)[0];
    if (firstFieldError || validation.seatError) {
      dispatchGrid({
        type: 'SET_ERROR',
        message:
          validation.seatError ??
          firstFieldError ??
          'Vui lòng kiểm tra lại thông tin phòng chiếu trước khi lưu.',
      });
      if (validation.fieldErrors.name) {
        const nameInput = document.getElementById('room-name-input');
        nameInput?.focus();
        nameInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
            <span className="room-version-pill">
              Phiên bản <strong>v{initialRoom.layoutVersion}</strong> · Lưới {initialRoom.gridRows}×
              {initialRoom.gridCols}
            </span>
          )}
        </div>
      </div>

      {mode === 'edit' && upcomingCount > 0 && (
        <div className="notice notice-info room-preserve-banner" role="status">
          <SeatIcon name="lock" className="room-preserve-icon" />
          <p>
            <strong>{upcomingCount} suất chiếu sắp tới:</strong> Thay đổi sơ đồ sẽ tạo phiên bản
            mới cho suất sau mà không ảnh hưởng suất hiện hữu ({initialRoom?.protectedSeats.length ?? 0}{' '}
            ghế có vé được khóa bảo vệ).
          </p>
        </div>
      )}

      <form className="room-editor-layout" onSubmit={handleSubmit} noValidate>
        <div className="room-editor-main">
          <div className="room-card">
            <div className="room-matrix-header">
              <h2 className="room-section-title room-title-with-icon">
                <SeatIcon name="grid" className="room-section-icon" />
                <span>Sơ đồ ghế &amp; lối đi</span>
              </h2>
              <div className="room-matrix-actions">
                <div
                  className="room-mode-switch"
                  role="group"
                  aria-label="Chế độ thao tác trên lưới"
                >
                  <button
                    type="button"
                    className={`room-mode-btn ${clickMode === 'PAINT' ? 'is-selected' : ''}`}
                    aria-pressed={clickMode === 'PAINT'}
                    onClick={() => {
                      setClickMode('PAINT');
                      setSelectedCell(null);
                    }}
                  >
                    <SeatIcon name="brush" className="room-mode-icon" />
                    <span>Tô sơ đồ</span>
                  </button>
                  <button
                    type="button"
                    className={`room-mode-btn ${clickMode === 'LABEL' ? 'is-selected' : ''}`}
                    aria-pressed={clickMode === 'LABEL'}
                    onClick={() => setClickMode('LABEL')}
                  >
                    <SeatIcon name="tag" className="room-mode-icon" />
                    <span>Đổi nhãn</span>
                  </button>
                </div>
                <button
                  type="button"
                  className="room-chip room-renumber-btn"
                  title="Đánh số lại nhãn ghế tuần tự theo từng hàng"
                  onClick={handleRenumberAll}
                >
                  <SeatIcon name="renumber" className="room-mode-icon" />
                  <span>Đánh số lại</span>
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
                      <SeatIcon name={tool.icon} className="room-tool-svg" />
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
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveCustomLabel();
                          }
                        }}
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
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveCustomLabel();
                          }
                        }}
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
                      <SeatIcon name="brush" className="room-row-paint-icon" />
                    </button>,
                    ...rowItems.map((item) => {
                      if (item.kind === 'seat') {
                        const { seat, col } = item;
                        const isInspected =
                          selectedCell?.gridRow === seat.gridRow &&
                          selectedCell?.gridCol === seat.gridCol;
                        const typeIcon: SeatIconName | null = seat.isProtected
                          ? 'lock'
                          : seat.isBlocked
                            ? 'ban'
                            : seat.seatType === 'VIP'
                              ? 'star'
                              : seat.seatType === 'COUPLE'
                                ? 'heart'
                                : null;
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
                            {typeIcon && (
                              <SeatIcon name={typeIcon} className="room-seat-badge-icon" />
                            )}
                            <span className="room-editor-seat-label">{seat.label}</span>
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
                          <SeatIcon name="aisle" className="room-aisle-icon" />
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
                  <span className="legend-swatch seat-standard" aria-hidden="true">
                    <SeatIcon name="seat" />
                  </span>
                  Ghế thường
                </li>
                <li>
                  <span className="legend-swatch seat-vip" aria-hidden="true">
                    <SeatIcon name="star" />
                  </span>
                  Ghế VIP
                </li>
                <li>
                  <span className="legend-swatch seat-couple" aria-hidden="true">
                    <SeatIcon name="heart" />
                  </span>
                  Ghế đôi (2 ô = 1 vé)
                </li>
                <li>
                  <span className="legend-swatch is-blocked-swatch" aria-hidden="true">
                    <SeatIcon name="ban" />
                  </span>
                  Khóa (không bán)
                </li>
                <li>
                  <span className="legend-swatch is-aisle-swatch" aria-hidden="true">
                    <SeatIcon name="aisle" />
                  </span>
                  Lối đi
                </li>
                {hasProtectedSeats && (
                  <li>
                    <span className="legend-swatch is-protected-swatch" aria-hidden="true">
                      <SeatIcon name="lock" />
                    </span>
                    Có vé giữ/bán (bảo vệ)
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>

        <aside className="room-editor-sidebar" aria-label="Cấu hình phòng chiếu và lưu sơ đồ">
          <div className="room-card room-summary-sticky">
            <div className="room-sidebar-section">
              <h2 className="room-section-title room-title-with-icon">
                <SeatIcon name="sliders" className="room-section-icon" />
                <span>Cấu hình phòng</span>
              </h2>
              <div className="room-config-stack">
                <div className="field">
                  <label htmlFor="room-name-input">Tên phòng chiếu</label>
                  <input
                    id="room-name-input"
                    type="text"
                    maxLength={MAX_ROOM_NAME_LEN}
                    placeholder="Ví dụ: Phòng Chiếu 01 - IMAX"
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

                <div className="room-config-pair">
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
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="room-status-select">Trạng thái</label>
                    <select
                      id="room-status-select"
                      className="room-select"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as RoomStatus)}
                    >
                      {ROOM_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st === 'ACTIVE' ? 'Đang hoạt động' : 'Ngừng hoạt động'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>

            <div className="room-sidebar-section">
              <div className="room-sidebar-subhead">
                <SeatIcon name="grid" className="room-section-icon" />
                <span>Kích thước lưới &amp; mẫu nhanh</span>
              </div>

              <div className="room-dimensions-inline">
                <div className="field room-dim-compact">
                  <label htmlFor="room-rows-input">Hàng (1–{MAX_GRID_ROWS})</label>
                  <input
                    id="room-rows-input"
                    type="number"
                    min={1}
                    max={MAX_GRID_ROWS}
                    value={pendingRows}
                    aria-invalid={fieldErrors.gridRows ? 'true' : undefined}
                    onChange={(e) => setPendingRows(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyGridSize();
                      }
                    }}
                  />
                </div>

                <span className="room-dim-times" aria-hidden="true">
                  ×
                </span>

                <div className="field room-dim-compact">
                  <label htmlFor="room-cols-input">Cột (1–{MAX_GRID_COLS})</label>
                  <input
                    id="room-cols-input"
                    type="number"
                    min={1}
                    max={MAX_GRID_COLS}
                    value={pendingCols}
                    aria-invalid={fieldErrors.gridCols ? 'true' : undefined}
                    onChange={(e) => setPendingCols(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyGridSize();
                      }
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="btn btn-outline room-dim-apply"
                  onClick={handleApplyGridSize}
                >
                  Áp dụng
                </button>
              </div>

              {(fieldErrors.gridRows || fieldErrors.gridCols) && (
                <p className="field-error" role="alert">
                  {fieldErrors.gridRows ?? fieldErrors.gridCols}
                </p>
              )}

              {hasPendingDimensions && (
                <p className="notice notice-warning room-compact-notice" role="status">
                  <span aria-hidden="true">(!) </span>Nhấn «Áp dụng» để cập nhật lưới mới.
                </p>
              )}

              <div className="room-templates-compact" aria-label="Mẫu sơ đồ nhanh">
                <button
                  type="button"
                  className="room-chip"
                  disabled={hasProtectedSeats}
                  onClick={() => handleApplyTemplate('SMALL_2D')}
                >
                  2D (4×8)
                </button>
                <button
                  type="button"
                  className="room-chip"
                  disabled={hasProtectedSeats}
                  onClick={() => handleApplyTemplate('STANDARD_3D')}
                >
                  3D (6×10)
                </button>
                <button
                  type="button"
                  className="room-chip"
                  disabled={hasProtectedSeats}
                  onClick={() => handleApplyTemplate('IMAX_LARGE')}
                >
                  IMAX (8×14)
                </button>
              </div>
            </div>

            <div className="room-sidebar-section">
              <div className="room-capacity-highlight">
                <div className="room-capacity-top">
                  <span>Sức chứa mở bán</span>
                  <small>
                    {gridRows}×{gridCols} ({stats.totalCells} ô) · {screenType}
                  </small>
                </div>
                <strong>{stats.bookable} ghế</strong>
              </div>

              <div className="room-stat-tiles" aria-label="Thống kê loại ghế">
                <div className="room-stat-tile is-standard">
                  <SeatIcon name="seat" className="room-stat-icon" />
                  <div className="room-stat-info">
                    <span>Thường</span>
                    <strong>{stats.byType.STANDARD}</strong>
                    {priceByType.get('STANDARD') && (
                      <small>{formatVnd(priceByType.get('STANDARD')!)}</small>
                    )}
                  </div>
                </div>

                <div className="room-stat-tile is-vip">
                  <SeatIcon name="star" className="room-stat-icon" />
                  <div className="room-stat-info">
                    <span>VIP</span>
                    <strong>{stats.byType.VIP}</strong>
                    {priceByType.get('VIP') && <small>{formatVnd(priceByType.get('VIP')!)}</small>}
                  </div>
                </div>

                <div className="room-stat-tile is-couple">
                  <SeatIcon name="heart" className="room-stat-icon" />
                  <div className="room-stat-info">
                    <span>Đôi (2 cột)</span>
                    <strong>{stats.byType.COUPLE}</strong>
                    {priceByType.get('COUPLE') && (
                      <small>{formatVnd(priceByType.get('COUPLE')!)}</small>
                    )}
                  </div>
                </div>

                <div className="room-stat-tile is-muted">
                  <SeatIcon name="ban" className="room-stat-icon" />
                  <div className="room-stat-info">
                    <span>Khóa / Lối đi</span>
                    <strong>
                      {stats.blocked} / {stats.aisleCells}
                    </strong>
                    <small>không mở bán</small>
                  </div>
                </div>
              </div>
            </div>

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
                Hủy &amp; Quay lại
              </Button>
            </div>
          </div>
        </aside>
      </form>
    </section>
  );
}
