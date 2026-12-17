import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { TextField } from '../../shared/components/Input/TextField.js';
import { AvatarPicker } from './AvatarPicker.js';
import type { AvatarChange } from './AvatarPicker.js';
import { MemberCard } from './MemberCard.js';
import { avatarSrc, removeAvatar, updateProfile, uploadAvatar } from './profileApi.js';
import type { Profile, ProfileChanges } from './profileApi.js';
import {
  invalidFields,
  isSessionEnded,
  profileErrorMessage,
  PROFILE_LOGIN_PATH,
} from './profileErrors.js';
import type { Notify } from './profileErrors.js';
import { PROFILE_MSG, validateInfo } from './profileValidation.js';
import type { InfoForm } from './profileValidation.js';
import { useUnsavedChanges } from './unsavedChanges.js';
import { formatPhone, phoneDigits } from './validation.js';
import type { Errors } from './validation.js';

const KEEP: AvatarChange = { kind: 'keep' };

const fieldsOf = (p: Profile): InfoForm => ({
  fullName: p.fullName,
  phone: formatPhone(p.phone ?? ''),
  representativeName: p.distributor?.representativeName ?? '',
});

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * UC03 main flow (steps 2-6) for the three roles. What can be edited follows step 2:
 * - Customer: full name, phone, avatar, preferred genres (email read-only);
 * - Distributor: representative name, company phone, avatar (email, company name and tax code
 *   read-only). A Distributor who is Pending Approval or Rejected edits exactly the same way;
 * - Administrator: display name, avatar (email and role read-only).
 * "Lưu thay đổi" saves the changed text fields first, then the avatar (UC03 A1: a rejected avatar
 * keeps the previous one and the user returns to step 3).
 */
export function ProfileInfoForm({
  profile,
  onSaved,
  notify,
  cardSlot,
  editing,
  onClose,
}: {
  profile: Profile;
  onSaved: (profile: Profile) => void;
  notify: Notify;
  cardSlot: HTMLElement | null;
  /** False while the profile is only being read: the avatar buttons are hidden. */
  editing: boolean;
  onClose: () => void;
}) {
  const customer = profile.role === 'CUSTOMER';
  const distributor = profile.role === 'DISTRIBUTOR';
  const admin = profile.role === 'ADMIN';
  const [form, setForm] = useState<InfoForm>(() => fieldsOf(profile));
  const [genres, setGenres] = useState<string[]>(profile.preferredGenreIds);
  const [avatar, setAvatar] = useState<AvatarChange>(KEEP);
  const [avatarError, setAvatarError] = useState('');
  const [errors, setErrors] = useState<Errors<InfoForm>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: keyof InfoForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  // Object URLs of the chosen file must be released; `preview` mirrors the one in `avatar`.
  const preview = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (preview.current) URL.revokeObjectURL(preview.current);
    },
    [],
  );
  function chooseAvatar(next: AvatarChange) {
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = next.kind === 'replace' ? next.previewUrl : null;
    setAvatar(next);
    setAvatarError('');
  }

  const saved = fieldsOf(profile);
  const fieldsDirty =
    form.fullName !== saved.fullName ||
    phoneDigits(form.phone) !== phoneDigits(saved.phone) ||
    form.representativeName !== saved.representativeName ||
    (customer && !sameSet(genres, profile.preferredGenreIds));
  const dirty = fieldsDirty || avatar.kind !== 'keep';
  useUnsavedChanges('profile-info', dirty); // UC24 A3: log out warns while this is true

  function toggleGenre(id: string) {
    setGenres((current) =>
      current.includes(id) ? current.filter((g) => g !== id) : [...current, id],
    );
  }

  function reset() {
    setForm(fieldsOf(profile));
    setGenres(profile.preferredGenreIds);
    setErrors({});
    chooseAvatar(KEEP);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    // A change of the avatar alone must not be blocked by (or resend) the text fields: an account
    // without a phone number, such as the seeded ones, could otherwise never save an avatar.
    const problems = fieldsDirty ? validateInfo(form, profile.role) : {};
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;

    const changes: ProfileChanges = {};
    if (customer) {
      changes.fullName = form.fullName.trim();
      changes.phone = phoneDigits(form.phone);
      changes.preferredGenreIds = genres;
    } else if (distributor) {
      changes.representativeName = form.representativeName.trim();
      changes.phone = phoneDigits(form.phone);
    } else {
      changes.fullName = form.fullName.trim();
    }

    setBusy(true);
    let next = profile;
    if (fieldsDirty) {
      try {
        next = await updateProfile(changes);
        onSaved(next);
        setForm(fieldsOf(next));
        setGenres(next.preferredGenreIds);
      } catch (err) {
        setBusy(false);
        if (isSessionEnded(err)) return navigate(PROFILE_LOGIN_PATH, true);
        const fe: Errors<InfoForm> = {};
        for (const name of invalidFields(err))
          if (name in form) fe[name as keyof InfoForm] = PROFILE_MSG.invalidValue;
        setErrors(fe);
        return notify('error', profileErrorMessage(err));
      }
    }

    try {
      if (avatar.kind === 'replace')
        next = { ...next, avatarVersion: (await uploadAvatar(avatar.file)).avatarVersion };
      else if (avatar.kind === 'remove') {
        await removeAvatar();
        next = { ...next, avatarVersion: null };
      }
      chooseAvatar(KEEP);
      onSaved(next);
      notify('success', PROFILE_MSG.profileUpdated);
      onClose();
    } catch (err) {
      if (isSessionEnded(err)) return navigate(PROFILE_LOGIN_PATH, true);
      // UC03 A1: the avatar change is cancelled and the previous avatar is kept.
      chooseAvatar(KEEP);
      const message = profileErrorMessage(err);
      setAvatarError(message);
      notify('error', message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate aria-labelledby="profile-info-title">
      <fieldset className="auth-fields" disabled={busy}>
        <h2 id="profile-info-title" className="profile-section-title">
          {distributor ? 'Thông tin nhà phát hành' : 'Thông tin cá nhân'}
        </h2>
        {/* Outside the form on screen, but its values and the chosen avatar stay here. */}
        {cardSlot &&
          createPortal(
            <>
              <MemberCard
                role={profile.role}
                name={distributor ? form.representativeName : form.fullName}
                email={profile.email}
                phone={admin ? '' : form.phone}
                avatar={
                  avatar.kind === 'replace'
                    ? avatar.previewUrl
                    : avatar.kind === 'keep' && profile.avatarVersion
                      ? avatarSrc(profile.avatarVersion)
                      : null
                }
              />
              {editing && (
                <AvatarPicker
                  profile={profile}
                  change={avatar}
                  error={avatarError}
                  disabled={busy}
                  onChange={chooseAvatar}
                  onInvalid={setAvatarError}
                />
              )}
            </>,
            cardSlot,
          )}
        {!distributor && (
          <TextField
            label={admin ? 'Tên hiển thị' : 'Họ và tên'}
            autoComplete="name"
            value={form.fullName}
            error={errors.fullName}
            onChange={set('fullName')}
          />
        )}
        {distributor && profile.distributor && (
          <>
            <TextField
              label="Tên công ty / cá nhân"
              value={profile.distributor.companyName}
              readOnly
              onChange={() => undefined}
            />
            <TextField
              label="Người đại diện"
              value={form.representativeName}
              error={errors.representativeName}
              onChange={set('representativeName')}
            />
          </>
        )}
        <TextField
          label="Email"
          type="email"
          value={profile.email}
          readOnly
          aria-describedby="profile-email-hint"
          onChange={() => undefined}
        />
        <p id="profile-email-hint" className="field-hint profile-hint-tight">
          Email là tên đăng nhập nên không thể thay đổi.
        </p>
        {!admin && (
          <TextField
            label={distributor ? 'Số điện thoại công ty' : 'Số điện thoại'}
            type="tel"
            autoComplete="tel"
            inputMode="numeric"
            maxLength={12}
            value={form.phone}
            error={errors.phone}
            onChange={(v) => set('phone')(formatPhone(v))}
          />
        )}
        {distributor && profile.distributor && (
          <>
            <TextField
              label="Mã số thuế"
              value={profile.distributor.taxCode}
              readOnly
              aria-describedby="profile-tax-hint"
              onChange={() => undefined}
            />
            <p id="profile-tax-hint" className="field-hint profile-hint-tight">
              Mã số thuế không thể tự thay đổi trên biểu mẫu này. Liên hệ Quản trị viên nếu cần.
            </p>
          </>
        )}
        {customer && (
          <fieldset className="genre-picker">
            <legend>Thể loại phim yêu thích (không bắt buộc)</legend>
            <p className="field-hint">
              Chúng tôi dùng các thể loại này để gợi ý phim phù hợp với bạn.
            </p>
            {profile.genreOptions.length === 0 ? (
              <p className="field-hint">Hiện chưa có thể loại nào để chọn.</p>
            ) : (
              <div className="chip-row">
                {profile.genreOptions.map((genre) => (
                  <FilterChip
                    key={genre.id}
                    active={genres.includes(genre.id)}
                    onClick={() => toggleGenre(genre.id)}
                  >
                    {genre.name}
                  </FilterChip>
                ))}
              </div>
            )}
          </fieldset>
        )}
        <div className="checkout-actions">
          <Button type="submit" loading={busy} disabled={!dirty}>
            Lưu thay đổi
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              reset();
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
