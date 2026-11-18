import { DistributorStatusNotice } from './StatusNotice.js';
import { useAuth } from './AuthContext.js';

const FUNCTIONS = [
  'UC11 · Gửi hồ sơ phim',
  'UC12 · Yêu cầu suất chiếu',
  'UC13 · Theo dõi trạng thái duyệt',
  'UC14 · Doanh thu phim',
];

/** Placeholder shell: real UC11–UC14 screens land in later tickets, but the lock rule lives here. */
export function DistributorPortalPage() {
  const { session } = useAuth();
  const status = session?.distributorStatus;
  const locked = status !== 'ACTIVE';
  return (
    <section className="auth-card wide">
      <h1>Cổng Nhà phân phối</h1>
      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}
      <ul className="portal-menu">
        {FUNCTIONS.map((label) => (
          <li key={label}>
            <button
              type="button"
              className="btn btn-outline"
              disabled={locked}
              aria-disabled={locked}
              title={locked ? 'Chức năng bị khóa cho đến khi tài khoản được duyệt' : undefined}
            >
              {label}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
