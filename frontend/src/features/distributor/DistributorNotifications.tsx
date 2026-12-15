import { useEffect, useId, useState } from 'react';
import { navigate } from '../../app/router.js';
import { apiRequest } from '../../shared/api/http.js';
import { useAuth } from '../auth/AuthContext.js';
import { extractDistributorErrorMessage, isSessionExpiredError } from './distributorApi.js';

type Notice = { id: string; message: string; createdAt: string };
type NoticePage = { items: Notice[]; page: number; size: number; totalItems: number };

const noticeTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
  hourCycle: 'h23',
});

/** Remounted by owner ID so switching accounts never retains another owner's notices. */
export function DistributorNotifications() {
  const { clearSession } = useAuth();
  const heading = useId();
  const [page, setPage] = useState<NoticePage | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ size: '5', page: String(pageNumber) });
    apiRequest<NoticePage>(`/distributor/notifications?${query}`)
      .then((data) => {
        if (!active) return;
        setPage((old) => {
          const items = pageNumber > 1 ? [...(old?.items ?? []), ...data.items] : data.items;
          return { ...data, items: [...new Map(items.map((item) => [item.id, item])).values()] };
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(cause)) {
          clearSession();
          navigate('/login');
          return;
        }
        setError(
          extractDistributorErrorMessage(cause, 'Không tải được thông báo. Vui lòng thử lại.'),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pageNumber, revision, clearSession]);

  function refresh() {
    setLoading(true);
    setError('');
    setPageNumber(1);
    setRevision((value) => value + 1);
  }

  function retry() {
    setLoading(true);
    setError('');
    setRevision((value) => value + 1);
  }

  return (
    <section
      className="card distributor-notifications"
      aria-labelledby={heading}
      aria-busy={loading}
    >
      <div className="distributor-notifications-header">
        <h2 id={heading}>Thông báo</h2>
        <button type="button" className="btn btn-outline" disabled={loading} onClick={refresh}>
          Tải lại thông báo
        </button>
      </div>
      {error && (
        <div>
          <p role="alert">{error}</p>
          <button type="button" className="btn btn-outline" disabled={loading} onClick={retry}>
            Thử lại
          </button>
        </div>
      )}
      <p role="status" className="distributor-notifications-status">
        {loading
          ? 'Đang tải thông báo…'
          : !error && page?.items.length === 0
            ? 'Chưa có thông báo nào.'
            : !error && page
              ? `Đã tải ${page.items.length} thông báo.`
              : ''}
      </p>
      {page && page.items.length > 0 && (
        <ul className="distributor-notifications-list">
          {page.items.map((notice) => (
            <li key={notice.id}>
              <p>{notice.message}</p>
              <time dateTime={notice.createdAt}>
                {noticeTime.format(new Date(notice.createdAt))}
              </time>
            </li>
          ))}
        </ul>
      )}
      {!error && page && page.page * page.size < page.totalItems && (
        <button
          type="button"
          className="btn btn-outline"
          disabled={loading}
          onClick={() => {
            setLoading(true);
            setError('');
            setPageNumber(page.page + 1);
          }}
        >
          Xem thông báo cũ hơn
        </button>
      )}
    </section>
  );
}
