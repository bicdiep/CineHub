import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { formatShowtime, roomLabel } from '../../shared/utils/format.js';
import {
  activateAdminRoom,
  deactivateAdminRoom,
  getAdminRoomDetail,
  listAdminRooms,
  parseRoomAdminError,
  SCREEN_TYPES,
} from './roomAdminApi.js';
import type {
  AffectedShowtimeView,
  RoomDetailView,
  RoomStatus,
  RoomSummaryView,
  ScreenType,
  SeatTypePriceInfo,
} from './roomAdminApi.js';
import { SeatLayoutEditor } from './SeatLayoutEditor.js';

interface Props {
  onSessionExpired: () => void;
}

type StatusFilter = 'ALL' | RoomStatus;
type ScreenFilter = 'ALL' | ScreenType;

export function RoomsManagementPanel({ onSessionExpired }: Props) {
  const [rooms, setRooms] = useState<RoomSummaryView[]>([]);
  const [counts, setCounts] = useState({ all: 0, active: 0, inactive: 0 });
  const [seatTypes, setSeatTypes] = useState<SeatTypePriceInfo[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [screenFilter, setScreenFilter] = useState<ScreenFilter>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);

  const [conflictBanner, setConflictBanner] = useState<{
    roomName: string;
    message: string;
    affectedShowtimes: AffectedShowtimeView[];
  } | null>(null);

  const [toast, setToast] = useState<{
    id: number;
    message: string;
    variant: 'success' | 'error' | 'warning' | 'info';
  } | null>(null);

  const [editorState, setEditorState] = useState<
    { mode: 'create' } | { mode: 'edit'; detail: RoomDetailView } | null
  >(null);

  const editRequestIdRef = useRef(0);
  const showToast = useCallback(
    (message: string, variant: 'success' | 'error' | 'warning' | 'info') => {
      setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message, variant }));
    },
    [],
  );
  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  useEffect(() => {
    return () => {
      editRequestIdRef.current += 1;
    };
  }, []);

  const refreshRooms = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await listAdminRooms({
        status: statusFilter,
        screenType: screenFilter,
        q: appliedSearch,
      });
      setRooms(response.rooms);
      setCounts(response.counts);
      setSeatTypes(response.seatTypes);
    } catch (err) {
      const parsed = parseRoomAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      setLoadError(parsed.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, screenFilter, appliedSearch, onSessionExpired]);

  useEffect(() => {
    let active = true;
    listAdminRooms({
      status: statusFilter,
      screenType: screenFilter,
      q: appliedSearch,
    })
      .then((response) => {
        if (!active) return;
        setRooms(response.rooms);
        setCounts(response.counts);
        setSeatTypes(response.seatTypes);
        setLoadError('');
      })
      .catch((err: unknown) => {
        if (!active) return;
        const parsed = parseRoomAdminError(err);
        if (parsed.isSessionExpired) {
          onSessionExpired();
          return;
        }
        setLoadError(parsed.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, screenFilter, appliedSearch, onSessionExpired]);

  const totalVisibleBookableSeats = useMemo(
    () =>
      rooms.filter((r) => r.status === 'ACTIVE').reduce((acc, item) => acc + item.totalSeats, 0),
    [rooms],
  );

  async function handleOpenEdit(roomId: string) {
    const reqId = ++editRequestIdRef.current;
    setActionBusyId(roomId);
    setConflictBanner(null);
    try {
      const detail = await getAdminRoomDetail(roomId);
      if (editRequestIdRef.current !== reqId) return;
      setEditorState({ mode: 'edit', detail });
    } catch (err) {
      if (editRequestIdRef.current !== reqId) return;
      const parsed = parseRoomAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      showToast(parsed.message, 'error');
    } finally {
      if (editRequestIdRef.current === reqId) {
        setActionBusyId(null);
      }
    }
  }

  async function handleDeactivate(room: RoomSummaryView) {
    setActionBusyId(room.id);
    setConflictBanner(null);
    try {
      const updated = await deactivateAdminRoom(room.id);
      setConfirmDeactivateId(null);
      showToast(`Đã vô hiệu hóa ${roomLabel(updated.name)}.`, 'success');
      await refreshRooms();
    } catch (err) {
      const parsed = parseRoomAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      setConfirmDeactivateId(null);
      if (parsed.affectedShowtimes.length > 0) {
        setConflictBanner({
          roomName: room.name,
          message: parsed.message,
          affectedShowtimes: parsed.affectedShowtimes,
        });
      } else {
        showToast(parsed.message, 'error');
      }
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleActivate(room: RoomSummaryView) {
    setActionBusyId(room.id);
    setConflictBanner(null);
    try {
      const updated = await activateAdminRoom(room.id);
      showToast(`Đã kích hoạt lại ${roomLabel(updated.name)}.`, 'success');
      await refreshRooms();
    } catch (err) {
      const parsed = parseRoomAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      showToast(parsed.message, 'error');
    } finally {
      setActionBusyId(null);
    }
  }

  function handleSaved(saved: RoomDetailView, mode: 'create' | 'edit') {
    editRequestIdRef.current += 1;
    setEditorState(null);
    if (mode === 'create') {
      showToast(
        `Đã tạo ${roomLabel(saved.name)} (${saved.totalSeats} ghế mở bán, Sơ đồ v${saved.layoutVersion}).`,
        'success',
      );
    } else if (saved.layoutRevisionCreated && (saved.preservedShowtimeCount ?? 0) > 0) {
      showToast(
        `Đã lưu ${roomLabel(saved.name)} (Sơ đồ v${saved.layoutVersion}). ${saved.preservedShowtimeCount} suất chiếu hiện hữu vẫn giữ nguyên sơ đồ cũ.`,
        'success',
      );
    } else {
      showToast(`Đã cập nhật ${roomLabel(saved.name)} (Sơ đồ v${saved.layoutVersion}).`, 'success');
    }
    void refreshRooms();
  }

  if (editorState) {
    return (
      <>
        <SeatLayoutEditor
          mode={editorState.mode}
          initialRoom={editorState.mode === 'edit' ? editorState.detail : undefined}
          seatTypes={seatTypes}
          onCancel={() => {
            editRequestIdRef.current += 1;
            setEditorState(null);
          }}
          onSaved={handleSaved}
          onSessionExpired={onSessionExpired}
        />
        {toast && (
          <Toast
            key={toast.id}
            message={toast.message}
            variant={toast.variant}
            onDismiss={dismissToast}
          />
        )}
      </>
    );
  }

  return (
    <section className="room-list-panel" aria-labelledby="rooms-mgmt-heading">
      {/* Compact Header with Focused Actions */}
      <header className="room-command-bar">
        <div className="room-command-title">
          <h1 id="rooms-mgmt-heading" className="room-page-title">
            Quản lý Phòng chiếu
          </h1>
          <p className="room-page-subtitle">
            Thiết lập phòng 2D, 3D, IMAX và bố trí sơ đồ ghế ngồi.
          </p>
        </div>

        <div className="room-header-toolbar" role="toolbar" aria-label="Thao tác phòng chiếu">
          <button
            type="button"
            className="room-icon-btn is-primary"
            onClick={() => {
              editRequestIdRef.current += 1;
              setActionBusyId(null);
              setConflictBanner(null);
              setEditorState({ mode: 'create' });
            }}
          >
            <svg className="room-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
              <line
                x1="12"
                y1="5"
                x2="12"
                y2="19"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <line
                x1="5"
                y1="12"
                x2="19"
                y2="12"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
            <span>Thêm phòng</span>
          </button>

          <button
            type="button"
            className="room-icon-btn is-square"
            disabled={loading}
            onClick={() => void refreshRooms()}
            aria-label="Làm mới danh sách phòng"
            title="Làm mới"
          >
            <svg className="room-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* Compact Overview Strip */}
      <div className="room-kpi-grid" aria-label="Chỉ số tổng quan phòng chiếu">
        <div className="room-kpi-card">
          <span>Tổng số phòng</span>
          <strong>{counts.all}</strong>
        </div>
        <div className="room-kpi-card is-active-kpi">
          <span>Đang hoạt động</span>
          <strong>{counts.active}</strong>
        </div>
        <div className="room-kpi-card is-inactive-kpi">
          <span>Ngừng hoạt động</span>
          <strong>{counts.inactive}</strong>
        </div>
        <div className="room-kpi-card">
          <span>Ghế mở bán</span>
          <strong>{totalVisibleBookableSeats}</strong>
        </div>
      </div>

      {/* Unified Status Tabs + Screen Filter + Search */}
      <div className="room-card room-filters-card">
        <div className="room-tabs" role="tablist" aria-label="Lọc theo trạng thái phòng">
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'ALL'}
            className={`room-tab-btn ${statusFilter === 'ALL' ? 'is-active' : ''}`}
            onClick={() => {
              if (statusFilter !== 'ALL') setLoading(true);
              setStatusFilter('ALL');
            }}
          >
            <span>Tất cả</span>
            <span className="room-tab-badge">{counts.all}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'ACTIVE'}
            className={`room-tab-btn ${statusFilter === 'ACTIVE' ? 'is-active' : ''}`}
            onClick={() => {
              if (statusFilter !== 'ACTIVE') setLoading(true);
              setStatusFilter('ACTIVE');
            }}
          >
            <span>Đang hoạt động</span>
            <span className="room-tab-badge">{counts.active}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'INACTIVE'}
            className={`room-tab-btn ${statusFilter === 'INACTIVE' ? 'is-active' : ''}`}
            onClick={() => {
              if (statusFilter !== 'INACTIVE') setLoading(true);
              setStatusFilter('INACTIVE');
            }}
          >
            <span>Ngừng hoạt động</span>
            <span className="room-tab-badge">{counts.inactive}</span>
          </button>
        </div>

        <div className="room-filter-row">
          <div className="room-screen-chips" role="group" aria-label="Lọc theo loại màn hình">
            <button
              type="button"
              className={`room-chip ${screenFilter === 'ALL' ? 'is-selected' : ''}`}
              aria-pressed={screenFilter === 'ALL'}
              onClick={() => {
                if (screenFilter !== 'ALL') setLoading(true);
                setScreenFilter('ALL');
              }}
            >
              Mọi màn hình
            </button>
            {SCREEN_TYPES.map((st) => (
              <button
                key={st}
                type="button"
                className={`room-chip ${screenFilter === st ? 'is-selected' : ''}`}
                aria-pressed={screenFilter === st}
                onClick={() => {
                  if (screenFilter !== st) setLoading(true);
                  setScreenFilter(st);
                }}
              >
                {st}
              </button>
            ))}
          </div>

          <form
            className="room-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              const nextQ = searchInput.trim();
              if (nextQ !== appliedSearch) setLoading(true);
              setAppliedSearch(nextQ);
            }}
          >
            <input
              type="search"
              placeholder="Tìm theo tên phòng chiếu…"
              aria-label="Tìm kiếm tên phòng chiếu"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (e.target.value === '' && appliedSearch !== '') {
                  setLoading(true);
                  setAppliedSearch('');
                }
              }}
            />
            <button type="submit" className="room-icon-btn">
              <svg className="room-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                <line
                  x1="20"
                  y1="20"
                  x2="16.2"
                  y2="16.2"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span>Tìm</span>
            </button>
          </form>
        </div>
      </div>

      {conflictBanner && (
        <div className="notice notice-error room-conflict-banner" role="alert">
          <div className="room-conflict-header">
            <strong>
              <span aria-hidden="true">(!) </span>Không thể vô hiệu hóa{' '}
              {roomLabel(conflictBanner.roomName)}: {conflictBanner.message}
            </strong>
            <button
              type="button"
              className="room-chip"
              onClick={() => setConflictBanner(null)}
              aria-label="Đóng cảnh báo suất chiếu sắp tới"
            >
              Đóng
            </button>
          </div>
          <ul className="room-affected-list">
            {conflictBanner.affectedShowtimes.map((st) => (
              <li key={st.id}>
                <strong>{st.movieTitle}</strong> — {formatShowtime(st.startTime)} ({st.soldCount} vé
                đã bán
                {st.heldCount > 0 ? `, ${st.heldCount} ghế đang giữ` : ''})
              </li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <div className="room-card center-note" role="status">
          Đang tải danh sách phòng chiếu…
        </div>
      ) : loadError ? (
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>
            {loadError}
          </strong>
          <div className="room-error-retry">
            <Button type="button" variant="outline" onClick={() => void refreshRooms()}>
              Thử tải lại
            </Button>
          </div>
        </div>
      ) : rooms.length === 0 ? (
        <div className="room-card room-empty-state" role="status">
          <h2>Chưa có phòng chiếu phù hợp bộ lọc</h2>
          <p>
            Hãy xóa bộ lọc tìm kiếm hoặc nhấn «Thêm phòng» để thiết lập phòng chiếu mới cùng sơ đồ
            ghế.
          </p>
        </div>
      ) : (
        <ul className="room-cards-grid" aria-label="Danh sách phòng chiếu">
          {rooms.map((room) => {
            const isBusy = actionBusyId === room.id;
            const isConfirming = confirmDeactivateId === room.id;
            return (
              <li key={room.id} className="room-card room-item-card">
                <div className="room-item-top">
                  <div className="room-item-title-wrap">
                    <h2 className="room-item-title">{roomLabel(room.name)}</h2>
                    <div className="room-badges-row">
                      <span className="room-badge is-screen">{room.screenType}</span>
                      <span className="room-badge is-version">
                        Sơ đồ v{room.layoutVersion} ({room.gridRows}×{room.gridCols})
                      </span>
                      <span
                        className={`room-badge ${
                          room.status === 'ACTIVE' ? 'is-status-active' : 'is-status-inactive'
                        }`}
                      >
                        {room.status === 'ACTIVE' ? 'Đang hoạt động' : 'Ngừng hoạt động'}
                      </span>
                    </div>
                  </div>
                  <div className="room-capacity-pill">
                    <strong>{room.totalSeats}</strong>
                    <span>ghế</span>
                  </div>
                </div>

                <div className="room-seat-pills">
                  <span className="room-seat-pill is-standard">
                    Thường: <strong>{room.seatTypeCounts.STANDARD}</strong>
                  </span>
                  <span className="room-seat-pill is-vip">
                    VIP: <strong>{room.seatTypeCounts.VIP}</strong>
                  </span>
                  <span className="room-seat-pill is-couple">
                    Ghế đôi: <strong>{room.seatTypeCounts.COUPLE}</strong>
                  </span>
                  {room.blockedSeats > 0 && (
                    <span className="room-seat-pill is-blocked">
                      Khóa: <strong>{room.blockedSeats}</strong>
                    </span>
                  )}
                </div>

                <p className="room-upcoming-meta">
                  {room.upcomingShowtimeCount > 0 ? (
                    <>
                      <strong>{room.upcomingShowtimeCount} suất chiếu sắp tới</strong> (
                      {room.upcomingSoldSeatCount} vé đã bán
                      {room.upcomingHeldSeatCount > 0
                        ? `, ${room.upcomingHeldSeatCount} ghế đang giữ`
                        : ''}
                      )
                    </>
                  ) : (
                    'Chưa có suất chiếu sắp tới đang lên lịch'
                  )}
                </p>

                <div className="room-item-actions">
                  <button
                    type="button"
                    className="room-action-icon is-primary"
                    disabled={isBusy && !isConfirming}
                    onClick={() => void handleOpenEdit(room.id)}
                  >
                    <svg className="room-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                      <rect
                        x="3"
                        y="3"
                        width="7"
                        height="7"
                        rx="1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <rect
                        x="14"
                        y="3"
                        width="7"
                        height="7"
                        rx="1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <rect
                        x="3"
                        y="14"
                        width="7"
                        height="7"
                        rx="1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <rect
                        x="14"
                        y="14"
                        width="7"
                        height="7"
                        rx="1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                    </svg>
                    <span>{isBusy && !isConfirming ? 'Đang mở…' : 'Sửa sơ đồ'}</span>
                  </button>

                  {room.status === 'ACTIVE' ? (
                    isConfirming ? (
                      <div
                        className="room-confirm-inline"
                        role="group"
                        aria-label="Xác nhận vô hiệu hóa"
                      >
                        <button
                          type="button"
                          className="btn room-btn-danger"
                          disabled={isBusy}
                          onClick={() => void handleDeactivate(room)}
                        >
                          {isBusy ? 'Đang xử lý…' : 'Xác nhận'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={isBusy}
                          onClick={() => setConfirmDeactivateId(null)}
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="room-action-icon"
                        disabled={isBusy}
                        onClick={() => setConfirmDeactivateId(room.id)}
                      >
                        <svg className="room-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            d="M18.36 6.64a9 9 0 1 1-12.73 0"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                          <line
                            x1="12"
                            y1="2"
                            x2="12"
                            y2="12"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </svg>
                        <span>Vô hiệu hóa</span>
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="room-action-icon"
                      disabled={isBusy}
                      onClick={() => void handleActivate(room)}
                    >
                      <svg className="room-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                        <polyline
                          points="20 6 9 17 4 12"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>Kích hoạt lại</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          variant={toast.variant}
          onDismiss={dismissToast}
        />
      )}
    </section>
  );
}
