import { useEffect } from 'react';
import { AdminPortalPage } from '../features/admin/AdminPortalPage.js';
import { AdminPricingPage } from '../features/admin/AdminPricingPage.js';
import { AdminRoomsPage } from '../features/admin/AdminRoomsPage.js';
import { AuthProvider, useAuth } from '../features/auth/AuthContext.js';
import { DistributorPortalPage } from '../features/auth/DistributorPortalPage.js';
import { LoginPage } from '../features/auth/LoginPage.js';
import { avatarSrc } from '../features/auth/profileApi.js';
import { ProfilePage } from '../features/auth/ProfilePage.js';
import { RegisterPage } from '../features/auth/RegisterPage.js';
import { UserAvatar } from '../features/auth/UserAvatar.js';
import { BookingDetailsPage } from '../features/booking/BookingDetailsPage.js';
import { BookingHistoryPage } from '../features/booking/BookingHistoryPage.js';
import { CheckoutPage } from '../features/booking/CheckoutPage.js';
import { ETicketPage } from '../features/booking/ETicketPage.js';
import { SeatSelectionPage } from '../features/booking/SeatSelectionPage.js';
import { HomePage } from '../features/catalog/HomePage.js';
import { MovieDetailsPage } from '../features/catalog/MovieDetailsPage.js';
import { SearchPage } from '../features/catalog/SearchPage.js';
import { ShowtimesPage } from '../features/catalog/ShowtimesPage.js';
import { FilmSubmissionPage } from '../features/distributor/FilmSubmissionPage.js';
import { Link } from './Link.js';
import { matchPath, navigate, usePath } from './router.js';

function Header() {
  const { session, signOut } = useAuth();
  return (
    <header className="app-header">
      <Link to="/" className="brand">
        CINE<span>HUB</span>
      </Link>
      <nav>
        {session ? (
          <>
            {/* UC03 step 1: the profile opens from the avatar / name. */}
            <Link to="/profile" className="header-user">
              <UserAvatar
                className="avatar-small"
                src={session.avatarVersion ? avatarSrc(session.avatarVersion) : null}
                name={session.displayName ?? session.email ?? ''}
                alt="Ảnh đại diện"
              />
              <span className="who">{session.displayName ?? session.email ?? 'Tài khoản'}</span>
            </Link>
            <Link to="/search">Tìm phim</Link>
            <Link to="/profile">Hồ sơ</Link>
            {session.role === 'CUSTOMER' && <Link to="/history">Vé của tôi</Link>}
            {session.role === 'DISTRIBUTOR' && <Link to="/distributor">Cổng Nhà phân phối</Link>}
            {session.role === 'ADMIN' && (
              <>
                <Link to="/admin">Quản trị duyệt</Link>
                <Link to="/admin/rooms">Quản lý phòng chiếu</Link>
                <Link to="/admin/pricing">Quản lý giá vé</Link>
              </>
            )}
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void signOut().then(() => navigate('/login', true))}
            >
              Đăng xuất
            </button>
          </>
        ) : (
          <>
            <Link to="/search">Tìm phim</Link>
            <Link to="/login">Đăng nhập</Link>
            <Link to="/register" className="btn btn-primary">
              Đăng ký
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}

function Routes() {
  const path = usePath();
  const { session, loading } = useAuth();
  const checkout = /^\/checkout\/(\d+)$/.exec(path);
  const ticket = /^\/tickets\/(\d+)$/.exec(path);
  const history = path === '/history' || path === '/history/';
  const historyDetail = /^\/history\/(\d+)$/.exec(path);
  const adminRooms = path === '/admin/rooms' || path === '/admin/rooms/';
  const adminPricing = path === '/admin/pricing' || path === '/admin/pricing/';
  const adminApprovals =
    !adminRooms && !adminPricing && (path === '/admin' || path.startsWith('/admin/'));
  const distributorNewMovie =
    path === '/distributor/movies/new' || path === '/distributor/movies/new/';
  const distributorEditMovie = matchPath('/distributor/movies/:id/edit', path);
  const distributorRoute =
    path === '/distributor' ||
    path === '/distributor/' ||
    distributorNewMovie ||
    Boolean(distributorEditMovie);
  // UC03: every signed-in role has a profile, so this page needs a session but no particular role.
  const profile = path === '/profile' || path === '/profile/';
  const requiredRole =
    adminRooms || adminPricing || adminApprovals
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
      <p className="center-note" role="status">
        Đang tải…
      </p>
    );
  if (path === '/login')
    return <LoginPage registered={window.location.search.includes('registered=1')} />;
  if (path === '/register') return <RegisterPage />;
  // UC05: search and filter movies (no login needed).
  if (path === '/search' || path === '/search/') return <SearchPage />;
  if (adminRooms) {
    return guarded ? null : <AdminRoomsPage />;
  }
  if (adminPricing) {
    return guarded ? null : <AdminPricingPage />;
  }
  if (adminApprovals) {
    return guarded ? null : <AdminPortalPage />;
  }
  if (distributorNewMovie) {
    return guarded ? null : <FilmSubmissionPage />;
  }
  if (distributorEditMovie) {
    return guarded ? null : (
      <FilmSubmissionPage key={distributorEditMovie.id} movieId={distributorEditMovie.id!} />
    );
  }
  if (path === '/distributor' || path === '/distributor/') {
    return guarded ? null : <DistributorPortalPage />;
  }
  if (checkout) return guarded ? null : <CheckoutPage holdId={checkout[1]} />;
  if (history) return guarded ? null : <BookingHistoryPage />;
  if (historyDetail)
    return guarded ? null : (
      <BookingDetailsPage key={historyDetail[1]} bookingId={historyDetail[1]} />
    );
  if (profile) return guarded ? null : <ProfilePage />;
  if (ticket) return guarded ? null : <ETicketPage bookingId={ticket[1]} />;

  // UC06: movie details (step 1/5) and showtimes (step 2/5); keyed so each movie loads fresh.
  const details = matchPath('/movies/:id', path);
  if (details) return <MovieDetailsPage key={details.id} movieId={details.id!} />;
  const showtimes = matchPath('/movies/:id/showtimes', path);
  if (showtimes) return <ShowtimesPage key={showtimes.id} movieId={showtimes.id!} />;
  const seats = matchPath('/showtimes/:id/seats', path);
  if (seats) return <SeatSelectionPage key={seats.id} showtimeId={seats.id!} />;
  // UC04: the home page is the movie list.
  return <HomePage />;
}

export function App() {
  return (
    <AuthProvider>
      <Header />
      <main className="app-main">
        <Routes />
      </main>
    </AuthProvider>
  );
}
