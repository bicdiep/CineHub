import { useEffect, useRef, useState } from 'react';
import { navigate } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { formatShowtime } from '../../shared/utils/format.js';
import {
  ADMIN_PAGE_SIZE,
  ALREADY_REVIEWED_MESSAGE,
  extractAdminErrorMessage,
  fetchAdminDistributors,
  formatIsoDateVi,
  isSessionExpiredError,
  reviewDistributor,
} from './adminApi.js';
import type {
  AdminDistributorItem,
  AdminToastMessage,
  DistributorApprovalStatus,
  DistributorStatusCounts,
  ReviewAction,
} from './adminApi.js';
import { ReviewDecisionActions } from './ReviewDecisionActions.js';

const STATUS_OPTIONS: {
  value: DistributorApprovalStatus;
  label: string;
  emptyText: string;
}[] = [
  {
    value: 'PENDING_APPROVAL',
    label: 'Chờ duyệt',
    emptyText: 'Không có đăng ký Nhà phát hành nào đang chờ duyệt.',
  },
  { value: 'ACTIVE', label: 'Đã duyệt', emptyText: 'Chưa có Nhà phát hành nào được phê duyệt.' },
  {
    value: 'REJECTED',
    label: 'Từ chối',
    emptyText: 'Chưa có hồ sơ Nhà phát hành nào bị từ chối.',
  },
];

const BADGE_CONFIG: Record<
  DistributorApprovalStatus,
  { icon: string; text: string; className: string }
> = {
  PENDING_APPROVAL: {
    icon: '⏳',
    text: 'Chờ duyệt',
    className: 'admin-badge admin-badge-pending',
  },
  ACTIVE: { icon: '✓', text: 'Đã duyệt', className: 'admin-badge admin-badge-approved' },
  REJECTED: { icon: '✕', text: 'Từ chối', className: 'admin-badge admin-badge-rejected' },
};

const EMPTY_COUNTS: DistributorStatusCounts = { PENDING_APPROVAL: 0, ACTIVE: 0, REJECTED: 0 };

type LoadState = 'loading' | 'ready' | 'error';

interface Props {
  onToast: (toast: AdminToastMessage) => void;
}

export function DistributorApprovalsPanel({ onToast }: Props) {
  const { clearSession } = useAuth();
  const [status, setStatus] = useState<DistributorApprovalStatus>('PENDING_APPROVAL');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [items, setItems] = useState<AdminDistributorItem[]>([]);
  const [counts, setCounts] = useState<DistributorStatusCounts>(EMPTY_COUNTS);
  const [totalItems, setTotalItems] = useState(0);
  const [pageSize, setPageSize] = useState(ADMIN_PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [rejectMode, setRejectMode] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [submittingAction, setSubmittingAction] = useState<ReviewAction | null>(null);
  const detailCardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchAdminDistributors(status, page, ADMIN_PAGE_SIZE)
      .then((res) => {
        if (!active) return;
        const resolvedSize = res.size || ADMIN_PAGE_SIZE;
        const maxPage = Math.max(1, Math.ceil(res.totalItems / resolvedSize));
        if (res.items.length === 0 && res.totalItems > 0 && page > maxPage) {
          setCounts(res.counts);
          setTotalItems(res.totalItems);
          setPageSize(resolvedSize);
          setPage(maxPage);
          return;
        }
        setItems(res.items);
        setCounts(res.counts);
        setTotalItems(res.totalItems);
        setPageSize(resolvedSize);
        setErrorMessage('');
        setSelectedId((prev) =>
          prev && res.items.some((d) => d.userId === prev) ? prev : (res.items[0]?.userId ?? null),
        );
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`, true);
          return;
        }
        const msg = extractAdminErrorMessage(error, 'Không thể tải danh sách Nhà phát hành.');
        setErrorMessage(msg);
        setLoadState('error');
      });
    return () => {
      active = false;
    };
  }, [status, page, reloadTick, clearSession]);

  function resetRejectForm() {
    setRejectMode(false);
    setReason('');
    setReasonError('');
  }

  function triggerReload(targetPage = page) {
    setLoadState('loading');
    setErrorMessage('');
    if (targetPage !== page) {
      setPage(targetPage);
    } else {
      setReloadTick((n) => n + 1);
    }
  }

  function handleSelectStatus(nextStatus: DistributorApprovalStatus) {
    if (nextStatus === status) return;
    setLoadState('loading');
    setErrorMessage('');
    setStatus(nextStatus);
    setPage(1);
    setSelectedId(null);
    resetRejectForm();
  }

  function handleSelectItem(userId: string) {
    setSelectedId(userId);
    resetRejectForm();
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      requestAnimationFrame(() => {
        detailCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  const selected = items.find((item) => item.userId === selectedId) ?? null;
  const activeMeta = STATUS_OPTIONS.find((opt) => opt.value === status) ?? STATUS_OPTIONS[0]!;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  async function submitDecision(action: ReviewAction) {
    if (!selected || submittingAction !== null) return;
    const trimmedReason = reason.trim();
    if (action === 'REJECT' && !trimmedReason) {
      setReasonError('Vui lòng nhập lý do từ chối.');
      return;
    }

    setSubmittingAction(action);
    setReasonError('');
    try {
      await reviewDistributor(
        selected.userId,
        action === 'APPROVE' ? { action: 'APPROVE' } : { action: 'REJECT', reason: trimmedReason },
      );
      resetRejectForm();
      onToast({
        variant: 'success',
        message:
          action === 'APPROVE'
            ? 'Đã phê duyệt hồ sơ Nhà phát hành.'
            : 'Đã từ chối hồ sơ Nhà phát hành.',
      });
      triggerReload(items.length === 1 && page > 1 ? page - 1 : page);
    } catch (error: unknown) {
      if (isSessionExpiredError(error)) {
        clearSession();
        navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`, true);
        return;
      }
      if (error instanceof ApiError && error.status === 409 && error.code === 'ALREADY_REVIEWED') {
        resetRejectForm();
        onToast({ variant: 'warning', message: ALREADY_REVIEWED_MESSAGE });
        triggerReload(page);
        return;
      }
      if (error instanceof ApiError && error.code === 'REJECTION_REASON_MANDATORY') {
        setReasonError('Vui lòng nhập lý do từ chối.');
        return;
      }
      onToast({
        variant: 'error',
        message: extractAdminErrorMessage(error, 'Không thể xử lý hồ sơ. Vui lòng thử lại.'),
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  return (
    <section className="admin-panel" aria-labelledby="uc15-heading">
      <div className="admin-toolbar">
        <h2 id="uc15-heading" className="section-title">
          Danh sách đăng ký Nhà phát hành
        </h2>
      </div>

      <div className="chip-row" role="group" aria-label="Lọc trạng thái Nhà phát hành">
        {STATUS_OPTIONS.map((opt) => (
          <FilterChip
            key={opt.value}
            active={status === opt.value}
            disabled={submittingAction !== null}
            onClick={() => handleSelectStatus(opt.value)}
          >
            {opt.label} ({counts[opt.value]})
          </FilterChip>
        ))}
      </div>

      {loadState === 'loading' && (
        <p className="center-note" role="status">
          Đang tải hồ sơ Nhà phát hành…
        </p>
      )}

      {loadState === 'error' && (
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Lỗi tải dữ liệu
          </strong>
          <p>{errorMessage}</p>
          <div className="admin-actions">
            <Button type="button" variant="outline" onClick={() => triggerReload(page)}>
              Thử lại
            </Button>
          </div>
        </div>
      )}

      {loadState === 'ready' && items.length === 0 && (
        <div className="empty-state" role="status">
          <p>{activeMeta.emptyText}</p>
        </div>
      )}

      {loadState === 'ready' && items.length > 0 && (
        <div className="admin-split">
          <div className="admin-list-col">
            <ul className="admin-list" aria-label="Hồ sơ Nhà phát hành">
              {items.map((item) => {
                const badge = BADGE_CONFIG[item.approvalStatus];
                const isSelected = item.userId === selected?.userId;
                return (
                  <li key={item.userId}>
                    <button
                      type="button"
                      className={`admin-list-item${isSelected ? ' is-selected' : ''}`}
                      aria-pressed={isSelected}
                      disabled={submittingAction !== null}
                      onClick={() => handleSelectItem(item.userId)}
                    >
                      <div className="admin-list-text">
                        <p className="admin-item-title">{item.companyName}</p>
                        <p className="admin-item-meta">Đại diện: {item.representativeName}</p>
                        <p className="admin-item-meta">
                          MST: {item.taxCode} · Đăng ký: {formatIsoDateVi(item.createdAt)}
                        </p>
                      </div>
                      <span className={badge.className}>
                        <span aria-hidden="true">{badge.icon}</span>
                        <span>{badge.text}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {totalPages > 1 && (
              <div className="admin-pagination">
                <Button
                  type="button"
                  variant="outline"
                  disabled={page <= 1 || submittingAction !== null}
                  onClick={() => triggerReload(Math.max(1, page - 1))}
                >
                  Trang trước
                </Button>
                <p className="admin-page-info">
                  Trang {page} / {totalPages}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={page >= totalPages || submittingAction !== null}
                  onClick={() => triggerReload(page + 1)}
                >
                  Trang sau
                </Button>
              </div>
            )}
          </div>

          {selected && (
            <section
              ref={detailCardRef}
              className="admin-detail-card"
              aria-label="Chi tiết Nhà phát hành"
            >
              <div className="admin-detail-head">
                <h3 className="admin-detail-title">{selected.companyName}</h3>
                <span className={BADGE_CONFIG[selected.approvalStatus].className}>
                  <span aria-hidden="true">{BADGE_CONFIG[selected.approvalStatus].icon}</span>
                  <span>{BADGE_CONFIG[selected.approvalStatus].text}</span>
                </span>
              </div>

              <dl className="admin-meta-grid">
                <div className="admin-meta-row">
                  <dt>Tên công ty / cá nhân</dt>
                  <dd>{selected.companyName}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Người đại diện</dt>
                  <dd>{selected.representativeName}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Mã số thuế</dt>
                  <dd>{selected.taxCode}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Email</dt>
                  <dd>{selected.email}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Số điện thoại</dt>
                  <dd>{selected.phone ?? 'Chưa cập nhật'}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Ngày đăng ký</dt>
                  <dd>{formatIsoDateVi(selected.createdAt)}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Trạng thái</dt>
                  <dd>{BADGE_CONFIG[selected.approvalStatus].text}</dd>
                </div>
                {selected.approvalStatus !== 'PENDING_APPROVAL' && (
                  <>
                    <div className="admin-meta-row">
                      <dt>Người duyệt</dt>
                      <dd>
                        {selected.reviewedByName ??
                          (selected.reviewedBy ? `Quản trị #${selected.reviewedBy}` : '—')}
                      </dd>
                    </div>
                    <div className="admin-meta-row">
                      <dt>Thời gian duyệt</dt>
                      <dd>{selected.reviewedAt ? formatShowtime(selected.reviewedAt) : '—'}</dd>
                    </div>
                  </>
                )}
              </dl>

              {selected.approvalStatus === 'REJECTED' && selected.rejectionReason && (
                <div className="notice notice-error" role="status">
                  <strong>
                    <span aria-hidden="true">(!) </span>Lý do từ chối
                  </strong>
                  <p>{selected.rejectionReason}</p>
                </div>
              )}

              {selected.approvalStatus === 'PENDING_APPROVAL' && (
                <ReviewDecisionActions
                  submittingAction={submittingAction}
                  rejectMode={rejectMode}
                  reason={reason}
                  reasonError={reasonError}
                  onOpenReject={() => {
                    setRejectMode(true);
                    setReasonError('');
                  }}
                  onCancelReject={resetRejectForm}
                  onReasonChange={(value) => {
                    setReason(value);
                    if (reasonError && value.trim()) setReasonError('');
                  }}
                  onApprove={() => void submitDecision('APPROVE')}
                  onSubmitReject={() => void submitDecision('REJECT')}
                />
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
