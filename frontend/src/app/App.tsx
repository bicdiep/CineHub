import { useEffect } from 'react';
import { AuthProvider, useAuth } from '../features/auth/AuthContext.js';
import { DistributorPortalPage } from '../features/auth/DistributorPortalPage.js';
import { LoginPage } from '../features/auth/LoginPage.js';
import { RegisterPage } from '../features/auth/RegisterPage.js';
import { Link } from './Link.js';
import { navigate, usePath } from './router.js';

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
            <span className="who">{session.email ?? 'Tài khoản'}</span>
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
  const guarded = path === '/distributor' && !loading && session?.role !== 'DISTRIBUTOR';
  useEffect(() => {
    if (guarded) navigate('/login', true);
  }, [guarded]);
  if (loading)
    return (
      <p className="center-note" role="status">
        Đang tải…
      </p>
    );
  if (path === '/login')
    return <LoginPage registered={window.location.search.includes('registered=1')} />;
  if (path === '/register') return <RegisterPage />;
  if (path === '/distributor') {
    return guarded ? null : <DistributorPortalPage />;
  }
  return (
    <section className="auth-card wide">
      <h1>CineHub</h1>
      <p>{session ? 'Bạn đã đăng nhập.' : 'Đăng nhập để đặt vé xem phim.'}</p>
    </section>
  );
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
