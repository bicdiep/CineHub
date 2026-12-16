import { useState } from 'react';
import type { FormEvent } from 'react';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { PasswordField } from '../../shared/components/Input/PasswordField.js';
import { changePassword } from './profileApi.js';
import {
  invalidFields,
  isSessionEnded,
  profileErrorCode,
  profileErrorMessage,
  PROFILE_LOGIN_PATH,
} from './profileErrors.js';
import type { Notify } from './profileErrors.js';
import { PROFILE_MSG, validatePassword } from './profileValidation.js';
import type { PasswordFields } from './profileValidation.js';
import { useUnsavedChanges } from './unsavedChanges.js';
import type { Errors } from './validation.js';

const EMPTY: PasswordFields = { currentPassword: '', newPassword: '', confirmPassword: '' };

/** UC03 A2: Change Password tab. The server signs the account out of every other device. */
export function PasswordSection({ notify, onClose }: { notify: Notify; onClose: () => void }) {
  const [form, setForm] = useState<PasswordFields>(EMPTY);
  const [errors, setErrors] = useState<Errors<PasswordFields>>({});
  const [busy, setBusy] = useState(false);
  // UC24 A3: typed but not yet saved passwords also count as unsaved changes.
  useUnsavedChanges(
    'profile-password',
    Object.values(form).some((value) => value.length > 0),
  );
  const set = (key: keyof PasswordFields) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = validatePassword(form);
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;

    setBusy(true);
    try {
      await changePassword(form);
      setForm(EMPTY);
      notify('success', PROFILE_MSG.passwordChanged);
      onClose();
    } catch (err) {
      if (isSessionEnded(err)) return navigate(PROFILE_LOGIN_PATH, true);
      const code = profileErrorCode(err);
      if (code === 'CURRENT_PASSWORD_INCORRECT')
        setErrors({ currentPassword: PROFILE_MSG.currentPasswordWrong });
      else if (code === 'PASSWORD_UNCHANGED')
        setErrors({ newPassword: PROFILE_MSG.passwordUnchanged });
      else {
        const fe: Errors<PasswordFields> = {};
        for (const name of invalidFields(err))
          if (name in form) fe[name as keyof PasswordFields] = PROFILE_MSG.invalidValue;
        setErrors(fe);
        notify('error', profileErrorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate aria-labelledby="profile-password-title">
      <fieldset className="auth-fields" disabled={busy}>
        <h2 id="profile-password-title" className="profile-section-title">
          Đổi mật khẩu
        </h2>
        <PasswordField
          label="Mật khẩu hiện tại"
          autoComplete="current-password"
          value={form.currentPassword}
          error={errors.currentPassword}
          onChange={set('currentPassword')}
        />
        <PasswordField
          label="Mật khẩu mới"
          autoComplete="new-password"
          value={form.newPassword}
          error={errors.newPassword}
          onChange={set('newPassword')}
        />
        <PasswordField
          label="Xác nhận mật khẩu mới"
          autoComplete="new-password"
          value={form.confirmPassword}
          error={errors.confirmPassword}
          onChange={set('confirmPassword')}
        />
        <div className="checkout-actions">
          <Button type="submit" loading={busy}>
            Cập nhật mật khẩu
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setForm(EMPTY);
              setErrors({});
              onClose();
            }}
          >
            Hủy
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
