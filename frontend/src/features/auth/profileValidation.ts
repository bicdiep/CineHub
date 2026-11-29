import { MSG, phoneDigits } from './validation.js';
import type { Errors } from './validation.js';
import type { Role } from './authApi.js';

// The UCS quotes the interface texts in English (they stand for the Vietnamese texts, NFR10);
// each text below is the Vietnamese rendering of the one in UC03 / UC01 A2.
export const PROFILE_MSG = {
  ...MSG,
  invalidValue: 'Giá trị không hợp lệ.',
  profileUpdated: 'Cập nhật hồ sơ thành công!', // UC03 step 6
  avatarInvalid: 'Tệp ảnh không hợp lệ. Vui lòng tải lên ảnh JPG/PNG/WEBP dưới 5MB.', // UC03 A1
  currentPasswordWrong: 'Mật khẩu hiện tại không đúng.', // UC03 A2
  passwordChanged: 'Đổi mật khẩu thành công! Vui lòng đăng nhập lại nếu được yêu cầu.', // UC03 A2
  // UC01 A2, which UC03 A2 refers to ("validates New Password strength").
  passwordWeak:
    'Mật khẩu phải có ít nhất 8 ký tự, gồm ít nhất 1 chữ hoa, 1 chữ số và 1 ký tự đặc biệt.',
  passwordUnchanged: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
} as const;

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const AVATAR_ACCEPT = AVATAR_TYPES.join(',');

const PHONE = /^0[0-9]{9}$/; // matches users.phone CHECK in db/migrations/001
const blank = (v: string) => v.trim().length === 0;

/** The three text inputs of UC03 step 2; which of them a role sees depends on the role. */
export interface InfoForm {
  fullName: string; // Customer: Full Name; Administrator: Display Name
  phone: string; // Customer: Phone; Distributor: Company Phone
  representativeName: string; // Distributor only
}

/** UC03 step 2: Customer edits name + phone, Distributor rep name + phone, Admin display name. */
export function validateInfo(f: InfoForm, role: Role): Errors<InfoForm> {
  const e: Errors<InfoForm> = {};
  if (role !== 'DISTRIBUTOR' && blank(f.fullName)) e.fullName = PROFILE_MSG.required;
  if (role === 'DISTRIBUTOR' && blank(f.representativeName))
    e.representativeName = PROFILE_MSG.required;
  if (role !== 'ADMIN') {
    if (blank(f.phone)) e.phone = PROFILE_MSG.required;
    else if (!PHONE.test(phoneDigits(f.phone))) e.phone = PROFILE_MSG.phone;
  }
  return e;
}

/** UC03 step 4 / A1: image file (jpg, jpeg, png, webp) of at most 5 MB. */
export function validateAvatar(file: { type: string; size: number }): string | null {
  const ok = AVATAR_TYPES.includes(file.type) && file.size > 0 && file.size <= AVATAR_MAX_BYTES;
  return ok ? null : PROFILE_MSG.avatarInvalid;
}

export interface PasswordFields {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/** Same rule as the server: 8+ characters, an uppercase letter, a number and a special character. */
export const isStrongPassword = (v: string) =>
  v.length >= 8 && /\p{Lu}/u.test(v) && /[0-9]/.test(v) && /[^\p{L}\p{N}\s]/u.test(v);

export function validatePassword(f: PasswordFields): Errors<PasswordFields> {
  const e: Errors<PasswordFields> = {};
  if (f.currentPassword.length === 0) e.currentPassword = PROFILE_MSG.required;
  if (f.newPassword.length === 0) e.newPassword = PROFILE_MSG.required;
  else if (new TextEncoder().encode(f.newPassword).length > 72)
    e.newPassword = PROFILE_MSG.passwordLong;
  else if (!isStrongPassword(f.newPassword)) e.newPassword = PROFILE_MSG.passwordWeak;
  else if (f.newPassword === f.currentPassword) e.newPassword = PROFILE_MSG.passwordUnchanged;
  if (f.confirmPassword.length === 0) e.confirmPassword = PROFILE_MSG.required;
  else if (f.confirmPassword !== f.newPassword) e.confirmPassword = PROFILE_MSG.confirm;
  return e;
}
