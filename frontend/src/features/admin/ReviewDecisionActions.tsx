import { useId } from 'react';
import type { FormEvent } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import type { ReviewAction, ShowtimeRequestReviewAction } from './adminApi.js';

interface Props {
  submittingAction: ReviewAction | ShowtimeRequestReviewAction | null;
  rejectMode: boolean;
  reason: string;
  reasonError: string;
  approveLabel?: string;
  approveDisabled?: boolean;
  rejectPlaceholder?: string;
  onOpenReject: () => void;
  onCancelReject: () => void;
  onReasonChange: (value: string) => void;
  onApprove: () => void;
  onSubmitReject: () => void;
}

export function ReviewDecisionActions({
  submittingAction,
  rejectMode,
  reason,
  reasonError,
  approveLabel = 'Phê duyệt',
  approveDisabled = false,
  rejectPlaceholder = 'Nhập lý do từ chối hồ sơ để gửi thông báo...',
  onOpenReject,
  onCancelReject,
  onReasonChange,
  onApprove,
  onSubmitReject,
}: Props) {
  const reasonId = useId();
  const reasonErrId = `${reasonId}-err`;
  const busy = submittingAction !== null;
  const isApproving = submittingAction === 'APPROVE' || submittingAction === 'ACCEPT';
  const isRejecting = submittingAction === 'REJECT';

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmitReject();
  }

  return (
    <>
      <div className="admin-actions">
        <Button
          type="button"
          variant="primary"
          loading={isApproving}
          disabled={busy || approveDisabled}
          onClick={onApprove}
        >
          {approveLabel}
        </Button>
        {!rejectMode && (
          <Button type="button" variant="outline" disabled={busy} onClick={onOpenReject}>
            Từ chối
          </Button>
        )}
      </div>

      {rejectMode && (
        <form className="admin-reject-form" onSubmit={handleFormSubmit} noValidate>
          <div className="field">
            <label htmlFor={reasonId}>Lý do từ chối (bắt buộc)</label>
            <textarea
              id={reasonId}
              className="admin-textarea"
              rows={3}
              maxLength={2000}
              value={reason}
              disabled={busy}
              placeholder={rejectPlaceholder}
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={reasonError ? reasonErrId : undefined}
              onChange={(event) => onReasonChange(event.target.value)}
            />
            {reasonError && (
              <p id={reasonErrId} className="field-error" role="alert">
                <span aria-hidden="true">(!) </span>
                {reasonError}
              </p>
            )}
          </div>
          <div className="admin-actions">
            <Button type="submit" variant="primary" loading={isRejecting} disabled={busy}>
              Xác nhận từ chối
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onCancelReject}>
              Hủy
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
