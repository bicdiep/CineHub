// TODO(UCS v1.2): replace the placeholder texts below with the exact wording of UC01 A2 / UC02 A1.
export const MSG = {
  required: 'Vui lòng nhập thông tin bắt buộc.',
  email: 'Email không hợp lệ.',
  phone: 'Số điện thoại phải gồm 10 chữ số và bắt đầu bằng 0.',
  passwordShort: 'Mật khẩu phải có ít nhất 8 ký tự.',
  passwordLong: 'Mật khẩu không được vượt quá 72 byte.',
  confirm: 'Mật khẩu xác nhận không khớp.',
  taxCode: 'Mã số thuế chỉ gồm chữ số và dấu gạch ngang.',
} as const;

export type Errors<T> = Partial<Record<keyof T, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^0[0-9]{9}$/; // matches users.phone CHECK in db/migrations/001
const TAX = /^[0-9-]+$/; // matches distributor_profiles.tax_code CHECK

const required = (v: string) => v.trim().length === 0;

export function validateRegister(
  f: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    confirmPassword: string;
    companyName?: string;
    representativeName?: string;
    taxCode?: string;
  },
  distributor: boolean,
): Errors<typeof f> {
  const e: Errors<typeof f> = {};
  if (required(f.fullName)) e.fullName = MSG.required;
  if (required(f.email)) e.email = MSG.required;
  else if (!EMAIL.test(f.email.trim())) e.email = MSG.email;
  if (required(f.phone)) e.phone = MSG.required;
  else if (!PHONE.test(f.phone.trim())) e.phone = MSG.phone;
  if (f.password.length === 0) e.password = MSG.required;
  else if (f.password.length < 8) e.password = MSG.passwordShort;
  else if (new TextEncoder().encode(f.password).length > 72) e.password = MSG.passwordLong;
  if (f.confirmPassword.length === 0) e.confirmPassword = MSG.required;
  else if (f.confirmPassword !== f.password) e.confirmPassword = MSG.confirm;
  if (distributor) {
    if (required(f.companyName ?? '')) e.companyName = MSG.required;
    if (required(f.representativeName ?? '')) e.representativeName = MSG.required;
    if (required(f.taxCode ?? '')) e.taxCode = MSG.required;
    else if (!TAX.test((f.taxCode ?? '').trim())) e.taxCode = MSG.taxCode;
  }
  return e;
}

export function validateLogin(f: { email: string; password: string }): Errors<typeof f> {
  const e: Errors<typeof f> = {};
  if (required(f.email)) e.email = MSG.required;
  else if (!EMAIL.test(f.email.trim())) e.email = MSG.email;
  if (f.password.length === 0) e.password = MSG.required;
  return e;
}
