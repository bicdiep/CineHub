import { useCallback, useEffect, useState } from 'react';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { useAuth } from './AuthContext.js';
import { headerProfile } from './authApi.js';
import { PasswordSection } from './PasswordSection.js';
import { ProfileInfoForm } from './ProfileInfoForm.js';
import { getProfile } from './profileApi.js';
import type { Profile } from './profileApi.js';
import { isSessionEnded, profileErrorMessage, PROFILE_LOGIN_PATH } from './profileErrors.js';
import type { Notify, NotifyVariant } from './profileErrors.js';
import { DistributorStatusNotice } from './StatusNotice.js';

type Tab = 'info' | 'password';

type Load =
  { state: 'loading' } | { state: 'ready'; profile: Profile } | { state: 'error'; message: string };

const ROLE_LABEL: Record<Profile['role'], string> = {
  CUSTOMER: 'Khách hàng',
  DISTRIBUTOR: 'Nhà phát hành',
  ADMIN: 'Quản trị viên',
};

/** UC03 Manage Profile for Customer, Distributor and Administrator. Needs a signed-in user. */
export function ProfilePage() {
  const { updateHeaderProfile } = useAuth();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('info');
  const [toast, setToast] = useState<{ variant: NotifyVariant; message: string } | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const notify: Notify = useCallback((variant, message) => setToast({ variant, message }), []);

  useEffect(() => {
    let active = true;
    getProfile()
      .then((profile) => active && setLoad({ state: 'ready', profile }))
      .catch((error: unknown) => {
        if (!active) return;
        // UC03: the session ended, so sign in again and come back here.
        if (isSessionEnded(error)) navigate(PROFILE_LOGIN_PATH, true);
        else setLoad({ state: 'error', message: profileErrorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const setProfile = (profile: Profile) => {
    setLoad({ state: 'ready', profile });
    updateHeaderProfile(headerProfile(profile));
  };

  if (load.state === 'loading')
    return (
      <section className="auth-card wide profile-card" aria-labelledby="profile-title">
        <h1 id="profile-title">Hồ sơ của tôi</h1>
        <p className="center-note" role="status">
          Đang tải hồ sơ…
        </p>
      </section>
    );

  if (load.state === 'error')
    return (
      <section className="auth-card wide profile-card" aria-labelledby="profile-title">
        <h1 id="profile-title">Hồ sơ của tôi</h1>
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể tải hồ sơ
          </strong>
          <p>{load.message}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setLoad({ state: 'loading' });
            setAttempt((n) => n + 1);
          }}
        >
          Thử lại
        </Button>
      </section>
    );

  const { profile } = load;
  const status = profile.distributor?.approvalStatus;
  return (
    <section className="auth-card wide profile-card" aria-labelledby="profile-title">
      <h1 id="profile-title">Hồ sơ của tôi</h1>
      <p className="profile-role">{ROLE_LABEL[profile.role]}</p>

      {status && status !== 'ACTIVE' && (
        <>
          <DistributorStatusNotice status={status} />
          {status === 'REJECTED' && profile.distributor?.rejectionReason && (
            <p className="notice notice-warning">
              Lý do từ chối: {profile.distributor.rejectionReason}
            </p>
          )}
          <p className="notice notice-info" role="status">
            Bạn vẫn có thể cập nhật thông tin hồ sơ của mình trong khi chờ xử lý.
          </p>
        </>
      )}

      <div className="tabs" role="tablist" aria-label="Cài đặt hồ sơ">
        {(['info', 'password'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`profile-tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`profile-panel-${t}`}
            className={`tab ${tab === t ? 'is-active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'info' ? 'Thông tin hồ sơ' : 'Đổi mật khẩu'}
          </button>
        ))}
      </div>
      {/* Both panels stay mounted so that what has been typed survives a switch of tab. */}
      <div
        role="tabpanel"
        id="profile-panel-info"
        aria-labelledby="profile-tab-info"
        hidden={tab !== 'info'}
      >
        <ProfileInfoForm profile={profile} onSaved={setProfile} notify={notify} />
      </div>
      <div
        role="tabpanel"
        id="profile-panel-password"
        aria-labelledby="profile-tab-password"
        hidden={tab !== 'password'}
      >
        <PasswordSection notify={notify} />
      </div>

      {toast && <Toast variant={toast.variant} message={toast.message} onDismiss={dismissToast} />}
    </section>
  );
}
