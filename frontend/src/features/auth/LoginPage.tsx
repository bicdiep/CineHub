import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { PasswordField } from '../../shared/components/Input/PasswordField.js';
import { TextField } from '../../shared/components/Input/TextField.js';
import { Link } from '../../app/Link.js';
import { navigate, safeNextPath } from '../../app/router.js';
import { useAuth } from './AuthContext.js';
import { validateLogin } from './validation.js';
import type { Errors } from './validation.js';

const SERVER_MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  ACCOUNT_NOT_ACTIVE: 'Tài khoản đã bị khóa. Vui lòng liên hệ Quản trị viên.',
  NETWORK_ERROR: 'Không thể kết nối máy chủ. Vui lòng thử lại.',
};

const REGISTERED_NOTICE_MS = 5000;

export function LoginPage({ registered = false }: { registered?: boolean }) {
  const { signIn } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const [remember, setRemember] = useState(false);
  const [errors, setErrors] = useState<Errors<typeof form>>({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  // The "registered" notice is a one-off confirmation: it fades away after a few seconds
  // instead of staying for as long as the ?registered=1 address is open.
  const [showRegistered, setShowRegistered] = useState(registered);

  useEffect(() => {
    if (!registered) return;
    setShowRegistered(true);
    const timer = window.setTimeout(() => setShowRegistered(false), REGISTERED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [registered]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError('');
    setShowRegistered(false);
    const v = validateLogin(form);
    setErrors(v);
    if (Object.keys(v).length > 0) return;
    setBusy(true);
    try {
      const s = await signIn(form.email.trim(), form.password, remember);
      // Role redirect (UC02). Distributor non-ACTIVE still lands on /distributor and sees the notice.
      // A Customer who was sent here from a showtime continues the booking (UC06 A4).
      const next = safeNextPath(new URLSearchParams(window.location.search).get('next'));
      const adminTarget =
        next && (next === '/admin' || next.startsWith('/admin/')) ? next : '/admin';
      const distributorTarget =
        next && (next === '/distributor' || next.startsWith('/distributor/'))
          ? next
          : '/distributor';
      navigate(
        s.role === 'ADMIN'
          ? adminTarget
          : s.role === 'DISTRIBUTOR'
            ? distributorTarget
            : (next ?? '/'),
        true,
      );
    } catch (err) {
      setServerError(
        err instanceof ApiError
          ? (SERVER_MESSAGES[err.code] ?? 'Đã có lỗi xảy ra. Vui lòng thử lại.')
          : 'Đã có lỗi xảy ra. Vui lòng thử lại.',
      );
    } finally {
      setBusy(false);
    }
  }

  const nextParam = safeNextPath(new URLSearchParams(window.location.search).get('next'));

  return (
    <section className="auth-card auth-entry">
      <h1>Đăng nhập</h1>
      {nextParam && !registered && (
        <p className="notice notice-info" role="status">
          {nextParam === '/admin' || nextParam.startsWith('/admin/')
            ? 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản Quản trị viên.'
            : nextParam === '/distributor' || nextParam.startsWith('/distributor/')
              ? 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản Nhà phát hành.'
              : 'Vui lòng đăng nhập để tiếp tục đặt vé.'}
        </p>
      )}
      {registered && showRegistered && (
        <p className="notice notice-success" role="status">
          <span aria-hidden="true">✓ </span>Đăng ký thành công. Vui lòng đăng nhập.
        </p>
      )}
      {serverError && (
        <p className="notice notice-error" role="alert">
          <span aria-hidden="true">(!) </span>
          {serverError}
        </p>
      )}
      <form onSubmit={onSubmit} noValidate>
        <fieldset className="auth-fields" disabled={busy}>
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={form.email}
            error={errors.email}
            onChange={(email) => setForm({ ...form, email })}
          />
          <PasswordField
            label="Mật khẩu"
            autoComplete="current-password"
            value={form.password}
            error={errors.password}
            onChange={(password) => setForm({ ...form, password })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Ghi nhớ đăng nhập
          </label>
          <Button type="submit" loading={busy}>
            Đăng nhập
          </Button>
        </fieldset>
      </form>
      <p className="auth-alt">
        Chưa có tài khoản? <Link to="/register">Đăng ký</Link>
      </p>
    </section>
  );
}
