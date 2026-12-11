import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { PasswordField } from '../../shared/components/Input/PasswordField.js';
import { TextField } from '../../shared/components/Input/TextField.js';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { registerCustomer, registerDistributor } from './authApi.js';
import { formatPhone, phoneDigits, validateRegister } from './validation.js';
import type { Errors } from './validation.js';

type Tab = 'CUSTOMER' | 'DISTRIBUTOR';
const EMPTY = {
  fullName: '',
  email: '',
  phone: '',
  password: '',
  confirmPassword: '',
  companyName: '',
  representativeName: '',
  taxCode: '',
};
type Form = typeof EMPTY;

export function RegisterPage() {
  const [tab, setTab] = useState<Tab>('CUSTOMER');
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Errors<Form>>({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingDone, setPendingDone] = useState(false);
  const set = (k: keyof Form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const distributor = tab === 'DISTRIBUTOR';

  function switchTab(next: Tab) {
    setTab(next);
    setErrors({});
    setServerError('');
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError('');
    const v = validateRegister(form, distributor);
    setErrors(v);
    if (Object.keys(v).length > 0) return;
    setBusy(true);
    const base = {
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      phone: phoneDigits(form.phone),
      password: form.password,
      confirmPassword: form.confirmPassword,
    };
    try {
      if (distributor) {
        await registerDistributor({
          ...base,
          companyName: form.companyName.trim(),
          representativeName: form.representativeName.trim(),
          taxCode: form.taxCode.trim(),
        });
        setPendingDone(true); // status is PENDING_APPROVAL until an Admin approves
      } else {
        await registerCustomer(base);
        navigate('/login?registered=1');
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      if (code === 'EMAIL_ALREADY_REGISTERED' || code === 'TAX_CODE_ALREADY_REGISTERED') {
        // UC01 A1 – 'Duplicate Email or Tax Code'
        setServerError(
          code === 'EMAIL_ALREADY_REGISTERED'
            ? 'Email đã được đăng ký.'
            : 'Mã số thuế đã được đăng ký.',
        );
      } else if (code === 'VALIDATION_FAILED' && err instanceof ApiError) {
        const fe: Errors<Form> = {};
        for (const f of err.fields) fe[f as keyof Form] = 'Giá trị không hợp lệ.';
        setErrors(fe);
      } else {
        setServerError('Đã có lỗi xảy ra. Vui lòng thử lại.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (pendingDone)
    return (
      <section className="auth-card auth-entry">
        <h1>Đăng ký thành công</h1>
        <p className="notice notice-success" role="status">
          <span aria-hidden="true">✓ </span>Hồ sơ của bạn đang chờ Quản trị viên phê duyệt. Bạn có
          thể đăng nhập sau khi được duyệt.
        </p>
        <Link to="/login" className="btn btn-primary">
          Đến trang đăng nhập
        </Link>
      </section>
    );

  return (
    <section className="auth-card auth-entry">
      <h1>Đăng ký</h1>
      <div className="tabs" role="tablist" aria-label="Loại tài khoản">
        {(['CUSTOMER', 'DISTRIBUTOR'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            disabled={busy}
            className={`tab ${tab === t ? 'is-active' : ''}`}
            onClick={() => switchTab(t)}
          >
            {t === 'CUSTOMER' ? 'Khách hàng' : 'Nhà phát hành'}
          </button>
        ))}
      </div>
      {serverError && (
        <p className="notice notice-error" role="alert">
          <span aria-hidden="true">(!) </span>
          {serverError}
        </p>
      )}
      <form onSubmit={onSubmit} noValidate>
        <fieldset className="auth-fields" disabled={busy}>
          <TextField
            label="Họ và tên"
            autoComplete="name"
            value={form.fullName}
            error={errors.fullName}
            onChange={set('fullName')}
          />
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            value={form.email}
            error={errors.email}
            onChange={set('email')}
          />
          <TextField
            label="Số điện thoại"
            type="tel"
            autoComplete="tel"
            inputMode="numeric"
            maxLength={12}
            value={form.phone}
            error={errors.phone}
            onChange={(v) => set('phone')(formatPhone(v))}
          />
          {distributor && (
            <>
              <TextField
                label="Tên công ty / cá nhân"
                value={form.companyName}
                error={errors.companyName}
                onChange={set('companyName')}
              />
              <TextField
                label="Người đại diện"
                value={form.representativeName}
                error={errors.representativeName}
                onChange={set('representativeName')}
              />
              <TextField
                label="Mã số thuế"
                inputMode="numeric"
                value={form.taxCode}
                error={errors.taxCode}
                onChange={set('taxCode')}
              />
            </>
          )}
          <PasswordField
            label="Mật khẩu"
            autoComplete="new-password"
            value={form.password}
            error={errors.password}
            onChange={set('password')}
          />
          <PasswordField
            label="Xác nhận mật khẩu"
            autoComplete="new-password"
            value={form.confirmPassword}
            error={errors.confirmPassword}
            onChange={set('confirmPassword')}
          />
          <Button type="submit" loading={busy}>
            Đăng ký
          </Button>
        </fieldset>
      </form>
      <p className="auth-alt">
        Đã có tài khoản? <Link to="/login">Đăng nhập</Link>
      </p>
    </section>
  );
}
