import type { DistributorStatus } from './authApi.js';

/** UC02 step 7 / A2: shown to a Distributor whose account is not ACTIVE. */
export function DistributorStatusNotice({
  status,
}: {
  status: Exclude<DistributorStatus, 'ACTIVE'>;
}) {
  const pending = status === 'PENDING_APPROVAL';
  return (
    <div className="notice notice-warning" role="status">
      <strong>{pending ? 'Tài khoản đang chờ duyệt' : 'Tài khoản đã bị từ chối'}</strong>
      <p>
        {pending
          ? 'Hồ sơ nhà phân phối của bạn đang chờ Quản trị viên phê duyệt. Các chức năng của Cổng Nhà phân phối tạm thời bị khóa.'
          : 'Hồ sơ nhà phân phối của bạn đã bị từ chối. Các chức năng của Cổng Nhà phân phối bị khóa. Vui lòng liên hệ Quản trị viên để biết thêm chi tiết.'}
      </p>
    </div>
  );
}
