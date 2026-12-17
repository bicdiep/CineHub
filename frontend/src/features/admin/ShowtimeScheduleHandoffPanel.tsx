import { useEffect, useState } from 'react';
import { navigate, useLocation } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { formatDuration } from '../../shared/utils/format.js';
import {
  buildAdminScheduleUrl,
  extractShowtimeRequestErrorMessage,
  fetchShowtimeRequestHandoff,
  formatAdminDateTimeVi,
  formatDateRangeVi,
  isSafePosterUrl,
  isSessionExpiredError,
} from './adminApi.js';
import type { ShowtimeDraftContext } from './adminApi.js';
import { LinkedShowtimesList, RoomAvailabilityList } from './ShowtimeRequestsPanel.js';

const REQUEST_ID_RE = /^[1-9]\d*$/;

interface HandoffState {
  requestId: string | null;
  tick: number;
  data: ShowtimeDraftContext | null;
  errorMessage: string;
}

const INITIAL_HANDOFF_STATE: HandoffState = {
  requestId: null,
  tick: -1,
  data: null,
  errorMessage: '',
};

function mapHandoffError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'SHOWTIME_REQUEST_NOT_FOUND' || error.status === 404) {
      return 'Không tìm thấy yêu cầu suất chiếu được chọn.';
    }
    if (error.code === 'REQUEST_NOT_ACCEPTED' || error.status === 409) {
      return 'Yêu cầu suất chiếu này hiện không ở trạng thái Đã chấp nhận nên không thể chuyển sang lập lịch.';
    }
    if (error.code === 'MOVIE_NOT_APPROVED' || error.status === 422) {
      return 'Phim của yêu cầu này không còn ở trạng thái Đã duyệt nên không thể lập lịch suất chiếu.';
    }
    if (error.code === 'DISTRIBUTOR_NOT_ACTIVE') {
      return 'Nhà phát hành của phim này hiện không ở trạng thái hoạt động nên không thể lập lịch suất chiếu.';
    }
    if (error.code === 'FORBIDDEN' || error.status === 403) {
      return 'Tài khoản không có quyền truy cập thông tin bàn giao lập lịch suất chiếu.';
    }
  }
  return extractShowtimeRequestErrorMessage(
    error,
    'Không thể tải thông tin bàn giao lập lịch. Vui lòng thử lại.',
  );
}

export function ShowtimeScheduleHandoffPanel() {
  const { clearSession } = useAuth();
  const { path, search } = useLocation();
  const [reloadTick, setReloadTick] = useState(0);
  const [state, setState] = useState<HandoffState>(INITIAL_HANDOFF_STATE);

  const rawRequestId = new URLSearchParams(search).get('requestId')?.trim() ?? '';
  const validRequestId = rawRequestId && REQUEST_ID_RE.test(rawRequestId) ? rawRequestId : null;
  const nextLoginPath = `${path}${search}`;

  useEffect(() => {
    if (!validRequestId) return;
    let active = true;
    fetchShowtimeRequestHandoff(validRequestId)
      .then((data) => {
        if (!active) return;
        setState({ requestId: validRequestId, tick: reloadTick, data, errorMessage: '' });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent(nextLoginPath)}`, true);
          return;
        }
        setState({
          requestId: validRequestId,
          tick: reloadTick,
          data: null,
          errorMessage: mapHandoffError(error),
        });
      });
    return () => {
      active = false;
    };
  }, [validRequestId, reloadTick, clearSession, nextLoginPath]);

  const isLoading =
    validRequestId !== null && (state.requestId !== validRequestId || state.tick !== reloadTick);
  const draft = !isLoading && state.requestId === validRequestId ? state.data : null;
  const errorMessage = !isLoading && state.requestId === validRequestId ? state.errorMessage : '';

  const invalidParamMessage = !rawRequestId
    ? 'Thiếu mã yêu cầu suất chiếu để chuyển sang lập lịch. Vui lòng chọn một yêu cầu ở trạng thái Đã chấp nhận.'
    : !validRequestId
      ? 'Mã yêu cầu suất chiếu trên đường dẫn không hợp lệ. Vui lòng quay lại danh sách và chọn lại yêu cầu.'
      : '';

  return (
    <section className="admin-panel" aria-labelledby="uc19-handoff-heading">
      <div className="admin-toolbar">
        <h2 id="uc19-handoff-heading" className="section-title">
          Bàn giao lập lịch suất chiếu (UC20)
        </h2>
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate('/admin/showtime-requests')}
        >
          Quay lại danh sách yêu cầu suất chiếu
        </Button>
      </div>

      {invalidParamMessage && (
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể mở thông tin lập lịch
          </strong>
          <p>{invalidParamMessage}</p>
          <div className="admin-actions">
            <Button
              type="button"
              variant="primary"
              onClick={() => navigate('/admin/showtime-requests')}
            >
              Quay lại danh sách yêu cầu suất chiếu
            </Button>
          </div>
        </div>
      )}

      {!invalidParamMessage && isLoading && (
        <p className="center-note" role="status">
          Đang tải thông tin bàn giao lập lịch suất chiếu…
        </p>
      )}

      {!invalidParamMessage && !isLoading && errorMessage && (
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể tải ngữ cảnh lập lịch
          </strong>
          <p>{errorMessage}</p>
          <div className="admin-actions">
            <Button type="button" variant="outline" onClick={() => setReloadTick((n) => n + 1)}>
              Thử lại
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => navigate('/admin/showtime-requests')}
            >
              Quay lại danh sách yêu cầu suất chiếu
            </Button>
          </div>
        </div>
      )}

      {draft && (
        <>
          <div className="notice notice-info" role="status">
            <strong>
              <span aria-hidden="true">i </span>Sẵn sàng lập lịch chiếu (UC20)
            </strong>
            <p>
              Ngữ cảnh yêu cầu đã chấp nhận và lịch phòng hiện hành đã được tải sẵn từ hệ thống. Bạn
              có thể chuyển trực tiếp sang màn hình Lập lịch chiếu (UC20) để tạo suất chiếu và kiểm
              tra trùng phòng cho yêu cầu này.
            </p>
          </div>

          <section className="admin-handoff-card" aria-label="Thông tin bàn giao lập lịch">
            <div className="admin-detail-head">
              <h3 className="admin-detail-title">{draft.movieTitle}</h3>
              <span className="admin-badge admin-badge-approved">
                <span aria-hidden="true">✓</span>
                <span>Đã chấp nhận</span>
              </span>
            </div>

            <div className="admin-movie-hero">
              <MoviePoster
                key={`${draft.requestId}:${draft.moviePosterUrl ?? ''}`}
                src={isSafePosterUrl(draft.moviePosterUrl) ? draft.moviePosterUrl : null}
                title={draft.movieTitle}
                className="admin-detail-poster"
              />
              <div className="admin-movie-summary">
                <p className="admin-item-meta">Mã yêu cầu: #{draft.requestId}</p>
                <p className="admin-item-meta">Nhà phát hành: {draft.distributorName}</p>
                <p className="admin-item-meta">
                  Thời lượng phim: {formatDuration(draft.movieDurationMin)}
                </p>
                <p className="admin-item-meta">
                  Người chấp nhận:{' '}
                  {draft.reviewedByName ??
                    (draft.reviewedBy ? `Quản trị #${draft.reviewedBy}` : '—')}
                </p>
                <p className="admin-item-meta">
                  Thời gian chấp nhận:{' '}
                  {draft.reviewedAt ? formatAdminDateTimeVi(draft.reviewedAt) : '—'}
                </p>
              </div>
            </div>

            <dl className="admin-meta-grid">
              <div className="admin-meta-row">
                <dt>Khoảng ngày mong muốn</dt>
                <dd>{formatDateRangeVi(draft.dateFrom, draft.dateTo)}</dd>
              </div>
              <div className="admin-meta-row">
                <dt>Số suất chiếu / ngày</dt>
                <dd>{draft.screeningsPerDay} suất/ngày</dd>
              </div>
              <div className="admin-meta-row">
                <dt>Khung giờ mong muốn</dt>
                <dd>
                  {draft.preferredTimes.length > 0 ? (
                    <ul className="tag-list admin-tag-list-inline" aria-label="Khung giờ mong muốn">
                      {draft.preferredTimes.map((slot, idx) => (
                        <li key={`${slot}-${idx}`} className="tag">
                          {slot}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    'Linh hoạt (không chỉ định)'
                  )}
                </dd>
              </div>
              <div className="admin-meta-row">
                <dt>Thời gian dọn phòng mặc định</dt>
                <dd>{draft.cleaningMinutesDefault} phút</dd>
              </div>
            </dl>

            <div className="admin-synopsis-block">
              <h4 className="admin-synopsis-title">Ghi chú từ Nhà phát hành</h4>
              <p className="admin-synopsis-text">
                {draft.notes?.trim() ? draft.notes : 'Không có ghi chú.'}
              </p>
            </div>

            <RoomAvailabilityList
              rooms={draft.roomAvailability}
              cleaningMinutesDefault={draft.cleaningMinutesDefault}
              dateFrom={draft.dateFrom}
              dateTo={draft.dateTo}
            />

            <LinkedShowtimesList showtimes={draft.scheduledShowtimes} />

            <div className="admin-actions">
              <Button
                type="button"
                variant="primary"
                onClick={() => navigate(buildAdminScheduleUrl(draft.requestId))}
              >
                Mở màn hình Lập lịch chiếu (UC20)
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate('/admin/showtime-requests')}
              >
                Quay lại danh sách yêu cầu suất chiếu
              </Button>
              <Button type="button" variant="outline" onClick={() => setReloadTick((n) => n + 1)}>
                Làm mới dữ liệu
              </Button>
            </div>
          </section>
        </>
      )}
    </section>
  );
}
