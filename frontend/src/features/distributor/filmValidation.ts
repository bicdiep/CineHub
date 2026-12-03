import type { AgeRating } from './distributorApi.js';

export const POSTER_MAX_BYTES = 5 * 1024 * 1024;
export const POSTER_ALLOWED_TYPES = new Set(['image/jpeg', 'image/png']);
export const AGE_RATING_OPTIONS: { value: AgeRating; label: string }[] = [
  { value: 'P', label: 'P · Mọi lứa tuổi' },
  { value: 'T13', label: 'T13 · Từ 13 tuổi' },
  { value: 'T16', label: 'T16 · Từ 16 tuổi' },
  { value: 'T18', label: 'T18 · Từ 18 tuổi' },
];

export interface FilmFormState {
  title: string;
  durationMin: string;
  ageRating: AgeRating;
  genreIds: string[];
  synopsis: string;
  trailerUrl: string;
  posterUrl: string | null;
  posterFile: File | null;
}

export interface FilmFormErrors {
  title?: string;
  durationMin?: string;
  ageRating?: string;
  genreIds?: string;
  synopsis?: string;
  trailerUrl?: string;
  posterUrl?: string;
}

export function validatePosterFile(file: File): string | null {
  if (!POSTER_ALLOWED_TYPES.has(file.type)) {
    return 'Chỉ chấp nhận tệp ảnh JPG hoặc PNG.';
  }
  if (file.size === 0 || file.size > POSTER_MAX_BYTES) {
    return 'Ảnh poster phải có dung lượng tối đa 5 MB.';
  }
  return null;
}

export function isValidTrailerLink(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function validateFilmForm(state: FilmFormState, isDraft: boolean): FilmFormErrors {
  const errors: FilmFormErrors = {};
  const title = state.title.trim();
  if (!title) {
    errors.title = 'Vui lòng nhập tên phim.';
  } else if (title.length > 255) {
    errors.title = 'Tên phim tối đa 255 ký tự.';
  }

  const duration = Number(state.durationMin);
  if (!state.durationMin.trim() || !Number.isInteger(duration) || duration < 1 || duration > 600) {
    errors.durationMin = 'Thời lượng phải là số nguyên dương (1 – 600 phút).';
  }

  const trailer = state.trailerUrl.trim();
  if (trailer && !isValidTrailerLink(trailer)) {
    errors.trailerUrl = 'Link trailer phải là URL hợp lệ bắt đầu bằng http:// hoặc https://.';
  }

  if (state.posterFile) {
    const posterError = validatePosterFile(state.posterFile);
    if (posterError) errors.posterUrl = posterError;
  }

  if (!isDraft) {
    if (state.genreIds.length === 0) {
      errors.genreIds = 'Vui lòng chọn ít nhất 1 thể loại phim.';
    }
    if (!state.synopsis.trim()) {
      errors.synopsis = 'Vui lòng nhập tóm tắt nội dung phim.';
    } else if (state.synopsis.trim().length > 5000) {
      errors.synopsis = 'Tóm tắt nội dung tối đa 5000 ký tự.';
    }
    if (!trailer) {
      errors.trailerUrl = 'Vui lòng nhập đường dẫn trailer (YouTube / URL).';
    }
    if (!state.posterFile && !state.posterUrl) {
      errors.posterUrl = 'Vui lòng tải poster phim (JPG hoặc PNG, tối đa 5 MB).';
    }
  }

  return errors;
}
