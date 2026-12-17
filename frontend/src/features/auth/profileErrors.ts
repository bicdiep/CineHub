import { ApiError } from '../../shared/api/http.js';
import { PROFILE_MSG } from './profileValidation.js';

export type NotifyVariant = 'success' | 'error';
export type Notify = (variant: NotifyVariant, message: string) => void;

const MESSAGES: Record<string, string> = {
  NETWORK_ERROR: 'Không thể kết nối máy chủ. Vui lòng thử lại.',
  INVALID_GENRE: 'Có thể loại không còn hợp lệ. Vui lòng tải lại trang và chọn lại.',
  INVALID_IMAGE: PROFILE_MSG.avatarInvalid,
  UNSUPPORTED_MEDIA_TYPE: PROFILE_MSG.avatarInvalid,
  PAYLOAD_TOO_LARGE: PROFILE_MSG.avatarInvalid,
  AVATAR_STORAGE_TIMEOUT: 'Tải ảnh đại diện lên quá lâu. Vui lòng thử lại hoặc chọn ảnh nhẹ hơn.',
  AVATAR_STORAGE_UNAVAILABLE: 'Không thể lưu ảnh đại diện lúc này. Vui lòng thử lại sau.',
  CURRENT_PASSWORD_INCORRECT: PROFILE_MSG.currentPasswordWrong,
  PASSWORD_UNCHANGED: PROFILE_MSG.passwordUnchanged,
};

export const profileErrorCode = (error: unknown) =>
  error instanceof ApiError ? error.code : 'UNKNOWN';

export const profileErrorMessage = (error: unknown) =>
  MESSAGES[profileErrorCode(error)] ?? 'Đã có lỗi xảy ra. Vui lòng thử lại.';

/** The session ended (or the CSRF token no longer matches it): the user must sign in again. */
export const isSessionEnded = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || error.code === 'CSRF_INVALID');

export const PROFILE_LOGIN_PATH = `/login?next=${encodeURIComponent('/profile')}`;

/** Field names the API reported as invalid, e.g. ['phone']. */
export const invalidFields = (error: unknown): string[] =>
  error instanceof ApiError && error.code === 'VALIDATION_FAILED' ? error.fields : [];
