import { useCallback, useEffect, useState } from 'react';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from '../../shared/components/Skeleton/Skeleton.js';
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

type Editing = 'info' | 'password' | null;

type Load =
  { state: 'loading' } | { state: 'ready'; profile: Profile } | { state: 'error'; message: string };

/** UC03 Manage Profile for Customer, Distributor and Administrator. Needs a signed-in user. */
export function ProfilePage() {
  const { updateHeaderProfile } = useAuth();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Which form is open; none while the profile is only being read.
  const [editing, setEditing] = useState<Editing>(null);
  const closeForm = useCallback(() => setEditing(null), []);
  // The place under the title, where the information form puts the member card.
  const [cardSlot, setCardSlot] = useState<HTMLDivElement | null>(null);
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
        <SkeletonRegion label="Đang tải hồ sơ…">
          <SkeletonBlock
            height="12rem"
            className="skeleton-gap"
            style={{ borderRadius: 'var(--radius-card)' }}
          />
          <SkeletonText lines={3} />
        </SkeletonRegion>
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
    <section className="auth-card wide profile-card has-card" aria-labelledby="profile-title">
      <h1 id="profile-title">Hồ sơ của tôi</h1>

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

      <div className="member-column" ref={setCardSlot} />

      {editing === null && (
        <>
          <ProfileDetails profile={profile} />
          <div className="checkout-actions">
            <Button type="button" onClick={() => setEditing('info')}>
              Chỉnh sửa hồ sơ
            </Button>
            <Button type="button" variant="outline" onClick={() => setEditing('password')}>
              Đổi mật khẩu
            </Button>
          </div>
        </>
      )}
      {/* Both forms stay mounted: the information form also draws the card. */}
      <div hidden={editing !== 'info'}>
        <ProfileInfoForm
          profile={profile}
          onSaved={setProfile}
          notify={notify}
          cardSlot={cardSlot}
          editing={editing === 'info'}
          onClose={closeForm}
        />
      </div>
      <div hidden={editing !== 'password'}>
        <PasswordSection notify={notify} onClose={closeForm} />
      </div>

      {toast && <Toast variant={toast.variant} message={toast.message} onDismiss={dismissToast} />}
    </section>
  );
}

/** What the card does not show; the forms show it while they are open. */
function ProfileDetails({ profile }: { profile: Profile }) {
  const genres = profile.genreOptions
    .filter((genre) => profile.preferredGenreIds.includes(genre.id))
    .map((genre) => genre.name);
  const rows: [string, string][] = profile.distributor
    ? [
        ['Tên công ty / cá nhân', profile.distributor.companyName],
        ['Mã số thuế', profile.distributor.taxCode],
      ]
    : profile.role === 'CUSTOMER'
      ? [['Thể loại phim yêu thích', genres.join(', ') || 'Chưa chọn']]
      : [];
  if (rows.length === 0) return null;
  return (
    <dl className="profile-details">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
