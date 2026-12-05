import { useRef } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { avatarSrc } from './profileApi.js';
import type { Profile } from './profileApi.js';
import { AVATAR_ACCEPT, validateAvatar } from './profileValidation.js';

/** What the user has chosen for the avatar but not saved yet (UC03: it is saved with "Save"). */
export type AvatarChange =
  { kind: 'keep' } | { kind: 'replace'; file: File; previewUrl: string } | { kind: 'remove' };

const initialOf = (name: string) => (name.trim().split(/\s+/).pop() ?? '?').charAt(0).toUpperCase();

/**
 * UC03 steps 2-4: choose a new avatar (jpg/jpeg/png/webp, up to 5 MB) or remove the current one.
 * Nothing is sent here: the parent form uploads the file when the user selects "Save".
 */
export function AvatarPicker({
  profile,
  change,
  error,
  onChange,
  onInvalid,
  disabled,
}: {
  profile: Profile;
  change: AvatarChange;
  error: string;
  onChange: (change: AvatarChange) => void;
  /** UC03 A1: the chosen file is not valid; the previous avatar is kept. */
  onInvalid: (message: string) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // picking the same file again must fire onChange again
    if (!file) return;
    const problem = validateAvatar(file);
    if (problem) return onInvalid(problem);
    onChange({ kind: 'replace', file, previewUrl: URL.createObjectURL(file) });
  }

  const shown =
    change.kind === 'replace'
      ? change.previewUrl
      : change.kind === 'keep' && profile.avatarVersion
        ? avatarSrc(profile.id, profile.avatarVersion)
        : null;
  const hasAvatar = shown !== null;

  return (
    <div className="avatar-block">
      {shown ? (
        <img className="avatar" src={shown} alt="Ảnh đại diện" width={96} height={96} />
      ) : (
        <span className="avatar avatar-initials" aria-hidden="true">
          {initialOf(profile.fullName)}
        </span>
      )}
      <div className="avatar-actions">
        <input
          ref={input}
          type="file"
          accept={AVATAR_ACCEPT}
          hidden
          aria-label="Chọn ảnh đại diện"
          onChange={onPick}
        />
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          {hasAvatar ? 'Đổi ảnh đại diện' : 'Tải ảnh đại diện'}
        </Button>
        {hasAvatar && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange({ kind: 'remove' })}
          >
            Xóa ảnh
          </Button>
        )}
        <p className="field-hint">
          Ảnh JPG, PNG hoặc WEBP dưới 5MB. Ảnh được lưu khi bạn chọn “Lưu thay đổi”.
        </p>
        {error && (
          <p className="field-error" role="alert">
            <span aria-hidden="true">(!) </span>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
