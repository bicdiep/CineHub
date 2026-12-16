import { useEffect, useRef, useState } from 'react';
import { AdminPortalPage } from '../features/admin/AdminPortalPage.js';
import { AdminPricingPage } from '../features/admin/AdminPricingPage.js';
import { AdminRoomsPage } from '../features/admin/AdminRoomsPage.js';
import { AdminShowtimesPage } from '../features/admin/AdminShowtimesPage.js';
import { AdminStatisticsPage } from '../features/admin/AdminStatisticsPage.js';
import { AdminTicketsPage } from '../features/admin/AdminTicketsPage.js';
import { AuthLayout } from '../features/auth/AuthShowcase.js';
import { AuthProvider, useAuth } from '../features/auth/AuthContext.js';
import { DistributorPortalPage } from '../features/auth/DistributorPortalPage.js';
import { LoginPage } from '../features/auth/LoginPage.js';
import { avatarSrc } from '../features/auth/profileApi.js';
import { ProfilePage } from '../features/auth/ProfilePage.js';
import { RegisterPage } from '../features/auth/RegisterPage.js';
import { LOGOUT_MSG, useLogout } from '../features/auth/useLogout.js';
import { UserAvatar } from '../features/auth/UserAvatar.js';
import { BookingDetailsPage } from '../features/booking/BookingDetailsPage.js';
import { BookingHistoryPage } from '../features/booking/BookingHistoryPage.js';
import { CheckoutPage } from '../features/booking/CheckoutPage.js';
import { ETicketPage } from '../features/booking/ETicketPage.js';
import { SeatSelectionPage } from '../features/booking/SeatSelectionPage.js';
import { HomePage } from '../features/catalog/HomePage.js';
import { MovieDetailsPage } from '../features/catalog/MovieDetailsPage.js';
import { PolicyPage } from '../features/catalog/PolicyPage.js';
import { SearchPage } from '../features/catalog/SearchPage.js';
import { ShowtimesPage } from '../features/catalog/ShowtimesPage.js';
import { FilmSubmissionPage } from '../features/distributor/FilmSubmissionPage.js';
import { RevenuePage } from '../features/distributor/RevenuePage.js';
import { ShowtimeRequestPage } from '../features/distributor/ShowtimeRequestPage.js';
import { ConfirmDialog } from '../shared/components/ConfirmDialog/ConfirmDialog.js';
import { SkeletonRegion, SkeletonText } from '../shared/components/Skeleton/Skeleton.js';
import { Toast } from '../shared/components/Toast/Toast.js';
import { Link } from './Link.js';
import { matchPath, navigate, usePath } from './router.js';

const ROLE_LABELS: Record<'CUSTOMER' | 'DISTRIBUTOR' | 'ADMIN', string> = {
  CUSTOMER: 'Khách hàng',
  DISTRIBUTOR: 'Nhà phát hành',
  ADMIN: 'Quản trị viên',
};

function Header() {
  const { session } = useAuth();
  const logout = useLogout();
  const path = usePath();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuContext, setMenuContext] = useState({ path, session });
  const menuRef = useRef<HTMLDivElement>(null);
  const navClass = (active: boolean) => (active ? 'is-active' : undefined);

  if (menuContext.path !== path || menuContext.session !== session) {
    setMenuContext({ path, session });
    if (menuOpen) setMenuOpen(false);
  }

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="app-header">
      <Link to="/" className="brand" aria-label="CineHub Trang chủ">
        <span className="brand-wordmark" translate="no">
          CineHub
        </span>
      </Link>
      <nav aria-label="Điều hướng chính">
        {session?.role !== 'ADMIN' && (
          <>
            <Link
              to="/"
              className={navClass(path === '/')}
              aria-current={path === '/' ? 'page' : undefined}
            >
              Trang chủ
            </Link>
            <Link
              to="/search"
              className={navClass(path.startsWith('/search'))}
              aria-current={path.startsWith('/search') ? 'page' : undefined}
            >
              Tìm phim
            </Link>
          </>
        )}
        {session?.role === 'CUSTOMER' && (
          <Link
            to="/history"
            className={navClass(path.startsWith('/history'))}
            aria-current={path.startsWith('/history') ? 'page' : undefined}
          >
            Vé của tôi
          </Link>
        )}
        {session?.role === 'DISTRIBUTOR' && (
          <Link
            to="/distributor"
            className={navClass(path.startsWith('/distributor'))}
            aria-current={path.startsWith('/distributor') ? 'page' : undefined}
          >
            Cổng Nhà phát hành
          </Link>
        )}
        {session?.role === 'ADMIN' && (
          <>
            <Link
              to="/admin"
              className={navClass(
                path === '/admin' ||
                  (path.startsWith('/admin/') &&
                    !path.startsWith('/admin/rooms') &&
                    !path.startsWith('/admin/pricing') &&
                    !path.startsWith('/admin/showtimes') &&
                    !path.startsWith('/admin/reports') &&
                    !path.startsWith('/admin/statistics') &&
                    !path.startsWith('/admin/tickets')),
              )}
              aria-current={path === '/admin' ? 'page' : undefined}
            >
              Quản trị duyệt
            </Link>
            <Link
              to="/admin/rooms"
              className={navClass(path.startsWith('/admin/rooms'))}
              aria-current={path.startsWith('/admin/rooms') ? 'page' : undefined}
            >
              Quản lý phòng chiếu
            </Link>
            <Link
              to="/admin/pricing"
              className={navClass(path.startsWith('/admin/pricing'))}
              aria-current={path.startsWith('/admin/pricing') ? 'page' : undefined}
            >
              Quản lý giá vé
            </Link>
            <Link to="/admin/showtimes" className={navClass(path.startsWith('/admin/showtimes'))}>
              Lập lịch chiếu
            </Link>
            <Link
              to="/admin/reports"
              className={navClass(
                path.startsWith('/admin/reports') || path.startsWith('/admin/statistics'),
              )}
              aria-current={
                path.startsWith('/admin/reports') || path.startsWith('/admin/statistics')
                  ? 'page'
                  : undefined
              }
            >
              Thống kê
            </Link>
            <Link
              to="/admin/tickets"
              className={navClass(path.startsWith('/admin/tickets'))}
              aria-current={path.startsWith('/admin/tickets') ? 'page' : undefined}
            >
              Tra cứu vé
            </Link>
          </>
        )}
      </nav>
      <div className="header-actions">
        {session ? (
          <div className="user-menu" ref={menuRef}>
            <button
              type="button"
              className={`user-menu-trigger${menuOpen ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Tài khoản"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <UserAvatar
                className="avatar-small"
                src={session.avatarVersion ? avatarSrc(session.avatarVersion) : null}
                name={session.displayName ?? session.email ?? ''}
                alt="Ảnh đại diện"
              />
              <span className="user-role-tag">
                {session.displayName ?? ROLE_LABELS[session.role]}
              </span>
              <span className="user-menu-caret" aria-hidden="true">
                ▾
              </span>
            </button>
            {menuOpen && (
              <div className="user-menu-dropdown" role="menu" aria-label="Menu tài khoản">
                {session.email && (
                  <div className="user-menu-email" title={session.email}>
                    {session.email}
                  </div>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="user-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    navigate('/profile');
                  }}
                >
                  Hồ sơ
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="user-menu-item is-danger"
                  disabled={logout.busy}
                  onClick={() => {
                    setMenuOpen(false);
                    logout.request();
                  }}
                >
                  Đăng xuất
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {path !== '/login' && (
              <Link
                to="/login"
                className={`header-auth-link${path === '/login' ? ' is-active' : ''}`}
                aria-current={path === '/login' ? 'page' : undefined}
              >
                Đăng nhập
              </Link>
            )}
            {path !== '/register' && (
              <Link to="/register" className="btn btn-primary nav-cta">
                Đăng ký
              </Link>
            )}
          </>
        )}
      </div>
      {logout.confirming && (
        <ConfirmDialog
          message={LOGOUT_MSG.unsaved}
          cancelLabel="Ở lại"
          confirmLabel="Đăng xuất"
          onCancel={logout.stay}
          onConfirm={() => void logout.confirm()}
        />
      )}
    </header>
  );
}

/** App-wide message such as "Bạn đã đăng xuất." (UC24); closes itself after a few seconds. */
function AppNotice() {
  const { notice, dismissNotice } = useAuth();
  if (!notice) return null;
  return <Toast variant={notice.variant} message={notice.message} onDismiss={dismissNotice} />;
}

function Routes() {
  const path = usePath();
  const { session, loading } = useAuth();
  const checkout = matchPath('/checkout/:id', path);
  const ticket = matchPath('/tickets/:id', path);
  const history = path === '/history' || path === '/history/';
  const historyDetail = /^\/history\/(\d+)$/.exec(path);
  const adminRooms = path === '/admin/rooms' || path === '/admin/rooms/';
  const adminPricing = path === '/admin/pricing' || path === '/admin/pricing/';
  const adminShowtimes = path === '/admin/showtimes' || path === '/admin/showtimes/';
  const adminReports =
    path === '/admin/reports' ||
    path === '/admin/reports/' ||
    path === '/admin/statistics' ||
    path === '/admin/statistics/';
  const adminTickets = path === '/admin/tickets' || path === '/admin/tickets/';
  const adminApprovals =
    !adminRooms &&
    !adminPricing &&
    !adminShowtimes &&
    !adminReports &&
    !adminTickets &&
    (path === '/admin' || path.startsWith('/admin/'));
  const distributorNewMovie =
    path === '/distributor/movies/new' || path === '/distributor/movies/new/';
  const distributorNewShowtimeRequest =
    path === '/distributor/showtime-requests/new' || path === '/distributor/showtime-requests/new/';
  const distributorEditMovie = matchPath('/distributor/movies/:id/edit', path);
  const distributorRevenue = path === '/distributor/revenue' || path === '/distributor/revenue/';
  const distributorRoute =
    path === '/distributor' ||
    path === '/distributor/' ||
    distributorNewMovie ||
    distributorNewShowtimeRequest ||
    distributorRevenue ||
    Boolean(distributorEditMovie);
  // UC03: every signed-in role has a profile, so this page needs a session but no particular role.
  const profile = path === '/profile' || path === '/profile/';
  const requiredRole =
    adminRooms || adminPricing || adminShowtimes || adminReports || adminTickets || adminApprovals
      ? 'ADMIN'
      : distributorRoute
        ? 'DISTRIBUTOR'
        : checkout || ticket || history || historyDetail
          ? 'CUSTOMER'
          : null;
  const guarded =
    !loading &&
    ((requiredRole !== null && session?.role !== requiredRole) || (profile && !session));
  useEffect(() => {
    if (!guarded) return;
    // UC07 A4 / UC08 A6: a customer whose session ended comes back to the same page after login.
    const here = window.location.pathname + window.location.search;
    navigate(session ? '/login' : `/login?next=${encodeURIComponent(here)}`, true);
  }, [guarded, session]);
  if (loading)
    return (
      <SkeletonRegion label="Đang tải…" className="booking-page">
        <SkeletonText lines={4} />
      </SkeletonRegion>
    );
  if (path === '/login')
    return (
      <AuthLayout key="login" variant="login">
        <LoginPage registered={window.location.search.includes('registered=1')} />
      </AuthLayout>
    );
  if (path === '/register')
    return (
      <AuthLayout key="register" variant="register">
        <RegisterPage />
      </AuthLayout>
    );
  // UC05: search and filter movies (no login needed).
  if (path === '/search' || path === '/search/') return <SearchPage />;
  if (adminRooms) {
    return guarded ? null : <AdminRoomsPage />;
  }
  if (adminPricing) {
    return guarded ? null : <AdminPricingPage />;
  }
  if (adminShowtimes) return guarded ? null : <AdminShowtimesPage />;
  if (adminReports) return guarded ? null : <AdminStatisticsPage />;
  if (adminTickets) return guarded ? null : <AdminTicketsPage />;
  if (adminApprovals) {
    return guarded ? null : <AdminPortalPage />;
  }
  if (distributorRevenue) {
    return guarded ? null : <RevenuePage />;
  }
  if (distributorNewMovie) {
    return guarded ? null : <FilmSubmissionPage />;
  }
  if (distributorNewShowtimeRequest) {
    return guarded ? null : <ShowtimeRequestPage />;
  }
  if (distributorEditMovie) {
    return guarded ? null : (
      <FilmSubmissionPage key={distributorEditMovie.id} movieId={distributorEditMovie.id!} />
    );
  }
  if (path === '/distributor' || path === '/distributor/') {
    return guarded ? null : <DistributorPortalPage />;
  }
  if (checkout) return guarded ? null : <CheckoutPage holdId={checkout.id!} />;
  if (history) return guarded ? null : <BookingHistoryPage />;
  if (historyDetail)
    return guarded ? null : (
      <BookingDetailsPage key={historyDetail[1]} bookingId={historyDetail[1]} />
    );
  if (profile) return guarded ? null : <ProfilePage />;
  if (ticket) return guarded ? null : <ETicketPage bookingId={ticket.id!} />;

  // UC06: movie details (step 1/5) and showtimes (step 2/5); keyed so each movie loads fresh.
  const details = matchPath('/movies/:id', path);
  if (details) return <MovieDetailsPage key={details.id} movieId={details.id!} />;
  const showtimes = matchPath('/movies/:id/showtimes', path);
  if (showtimes) return <ShowtimesPage key={showtimes.id} movieId={showtimes.id!} />;
  const seats = matchPath('/showtimes/:id/seats', path);
  if (seats) return <SeatSelectionPage key={seats.id} showtimeId={seats.id!} />;
  if (path === '/terms' || path === '/terms/') return <PolicyPage kind="terms" />;
  if (path === '/privacy' || path === '/privacy/') return <PolicyPage kind="privacy" />;
  if (path === '/policy' || path === '/policy/') return <PolicyPage kind="policy" />;
  // UC04: the home page is the movie list.
  return <HomePage />;
}

function Footer() {
  const { session } = useAuth();
  return (
    <footer className="app-footer">
      <div className="app-footer-inner">
        <div className="app-footer-brand">
          <Link to="/" className="footer-logo" aria-label="CineHub Trang chủ">
            <span translate="no">CineHub</span>
          </Link>
          <p className="app-footer-desc">
            Đặt vé xem phim trực tuyến, chọn vị trí ghế trực quan theo thời gian thực và nhận vé QR
            ngay sau khi thanh toán.
          </p>
        </div>

        <nav className="app-footer-col" aria-label="Liên kết nhanh">
          <h2 className="app-footer-heading">Khám phá</h2>
          <ul className="app-footer-links">
            <li>
              <Link to="/">Trang chủ</Link>
            </li>
            <li>
              <Link to="/search">Tìm phim</Link>
            </li>
            {session?.role === 'CUSTOMER' && (
              <li>
                <Link to="/history">Vé của tôi</Link>
              </li>
            )}
            {session?.role === 'DISTRIBUTOR' && (
              <li>
                <Link to="/distributor">Cổng Nhà phát hành</Link>
              </li>
            )}
            {session?.role === 'ADMIN' && (
              <li>
                <Link to="/admin">Cổng Quản trị</Link>
              </li>
            )}
            {!session && (
              <li>
                <Link to="/login">Đăng nhập</Link>
              </li>
            )}
          </ul>
        </nav>

        <nav className="app-footer-col" aria-label="Điều khoản và chính sách">
          <h2 className="app-footer-heading">Điều khoản &amp; Chính sách</h2>
          <ul className="app-footer-links">
            <li>
              <Link to="/terms">Điều khoản sử dụng</Link>
            </li>
            <li>
              <Link to="/privacy">Chính sách bảo mật</Link>
            </li>
            <li>
              <Link to="/policy">Quy chế đặt &amp; hủy vé</Link>
            </li>
          </ul>
        </nav>
      </div>

      <div className="app-footer-bottom">
        <p>© 2026 CineHub. Nền tảng đặt vé xem phim trực tuyến.</p>
        <nav className="app-footer-legal" aria-label="Liên kết pháp lý">
          <Link to="/terms">Điều khoản</Link>
          <Link to="/privacy">Bảo mật</Link>
          <Link to="/policy">Quy chế vé</Link>
        </nav>
      </div>
    </footer>
  );
}

export function App() {
  return (
    <AuthProvider>
      <a href="#main-content" className="skip-to-content">
        Chuyển đến nội dung chính
      </a>
      <Header />
      <main id="main-content" className="app-main">
        <Routes />
      </main>
      <Footer />
      <AppNotice />
    </AuthProvider>
  );
}
