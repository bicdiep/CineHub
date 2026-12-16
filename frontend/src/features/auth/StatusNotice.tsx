import { useAuth } from './AuthContext.js';
import type { DistributorStatus } from './authApi.js';

/**
 * UC02 step 7 / A2: shown to a Distributor whose account is not ACTIVE. A rejected account also
 * shows the reviewer's reason: `reason` when the page already has it (the profile), otherwise the
 * one the sign-in or /auth/me gave.
 */
export function DistributorStatusNotice({
  status,
  reason,
}: {
  status: Exclude<DistributorStatus, 'ACTIVE'>;
  reason?: string | null;
}) {
  const { session } = useAuth();
  const pending = status === 'PENDING_APPROVAL';
  const rejectionReason = pending ? null : (reason ?? session?.distributorRejectionReason ?? null);
  return (
    <div className="notice notice-warning" role="status">
      <strong>{pending ? 'Tài khoản đang chờ duyệt' : 'Tài khoản đã bị từ chối'}</strong>
      <p>
        {pending
          ? 'Hồ sơ nhà phát hành của bạn đang chờ Quản trị viên phê duyệt. Các chức năng của Cổng Nhà phát hành tạm thời bị khóa.'
          : 'Hồ sơ nhà phát hành của bạn đã bị từ chối. Các chức năng của Cổng Nhà phát hành bị khóa. Vui lòng liên hệ Quản trị viên để biết thêm chi tiết.'}
      </p>
      {rejectionReason && (
        <p>
          <strong>Lý do:</strong> {rejectionReason}
        </p>
      )}
    </div>
  );
}
