import { z } from 'zod';

export const AGE_RATINGS = ['P', 'T13', 'T16', 'T18'] as const;
export type AgeRating = (typeof AGE_RATINGS)[number];

export const DISTRIBUTOR_MOVIE_STATUSES = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type DistributorMovieStatus = (typeof DISTRIBUTOR_MOVIE_STATUSES)[number];

export interface GenreOption {
  id: string;
  name: string;
}

export interface DistributorMovie {
  id: string;
  distributorId: string;
  title: string;
  durationMin: number;
  ageRating: AgeRating;
  genreIds: string[];
  genres: string[];
  synopsis: string;
  trailerUrl: string | null;
  posterUrl: string | null;
  status: DistributorMovieStatus;
  rejectionReason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FilmSubmissionErrorCode =
  | 'VALIDATION_ERROR'
  | 'DISTRIBUTOR_NOT_ACTIVE'
  | 'MOVIE_NOT_FOUND'
  | 'MOVIE_TITLE_DUPLICATE'
  | 'CANNOT_EDIT_LOCKED_MOVIE'
  | 'INVALID_GENRE'
  | 'INVALID_POSTER'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE';

export class FilmSubmissionError extends Error {
  constructor(
    readonly status: number,
    readonly code: FilmSubmissionErrorCode,
    message: string,
    readonly fields?: string[],
  ) {
    super(message);
    this.name = 'FilmSubmissionError';
  }
}

const BIGINT_ID = /^[1-9]\d{0,18}$/;
const MAX_BIGINT = 9223372036854775807n;

export const movieIdSchema = z
  .string()
  .regex(BIGINT_ID, 'ID phim không hợp lệ')
  .refine((v) => !BIGINT_ID.test(v) || BigInt(v) <= MAX_BIGINT, 'ID phim không hợp lệ');

const genreIdSchema = z
  .string()
  .regex(BIGINT_ID, 'ID thể loại không hợp lệ')
  .refine((v) => !BIGINT_ID.test(v) || BigInt(v) <= MAX_BIGINT, 'ID thể loại không hợp lệ');

export function isValidTrailerUrl(value: string): boolean {
  const trimmed = value.trim();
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

const filmSubmissionBodySchema = z
  .object({
    title: z.string().trim().min(1, 'Vui lòng nhập tên phim').max(255, 'Tên phim tối đa 255 ký tự'),
    durationMin: z
      .number({ message: 'Thời lượng phải là số nguyên dương' })
      .int('Thời lượng phải là số nguyên dương')
      .min(1, 'Thời lượng phải lớn hơn 0 phút')
      .max(600, 'Thời lượng tối đa 600 phút'),
    ageRating: z.enum(AGE_RATINGS, { message: 'Phân loại độ tuổi không hợp lệ' }),
    genreIds: z.array(genreIdSchema).max(10, 'Chọn tối đa 10 thể loại'),
    synopsis: z.string().trim().max(5000, 'Tóm tắt nội dung tối đa 5000 ký tự'),
    trailerUrl: z.string().trim().max(1000, 'Link trailer quá dài').nullable().optional(),
    posterUrl: z.string().trim().max(500, 'Đường dẫn poster không hợp lệ').nullable().optional(),
    isDraft: z.boolean(),
  })
  .strict();

export interface ValidatedFilmSubmissionInput {
  title: string;
  durationMin: number;
  ageRating: AgeRating;
  genreIds: string[];
  synopsis: string;
  trailerUrl: string | null;
  posterUrl: string | null;
  isDraft: boolean;
}

/**
 * Parses and validates UC11 film payload.
 * - Draft (`isDraft: true`): requires title, positive durationMin, valid ageRating; synopsis,
 *   genreIds, trailerUrl and posterUrl may be incomplete, though any supplied trailerUrl must
 *   still be a valid http(s) URL.
 * - Submit (`isDraft: false`): requires all UC11 fields (title, durationMin, ageRating, >=1 genre,
 *   non-empty synopsis, valid trailerUrl, and uploaded server posterUrl).
 */
export function parseFilmSubmissionInput(raw: unknown): ValidatedFilmSubmissionInput {
  const parsed = filmSubmissionBodySchema.safeParse(raw);
  if (!parsed.success) {
    const fields = Array.from(
      new Set(
        parsed.error.issues
          .map((issue) => String(issue.path[0] ?? 'body'))
          .filter((field) => field.length > 0),
      ),
    );
    const firstMessage = parsed.error.issues[0]?.message ?? 'Dữ liệu hồ sơ phim không hợp lệ.';
    throw new FilmSubmissionError(400, 'VALIDATION_ERROR', firstMessage, fields);
  }

  const data = parsed.data;
  const genreIds = Array.from(new Set(data.genreIds));
  const trailerUrl = data.trailerUrl && data.trailerUrl.length > 0 ? data.trailerUrl : null;
  const posterUrl = data.posterUrl && data.posterUrl.length > 0 ? data.posterUrl : null;

  const invalidFields: string[] = [];
  if (trailerUrl !== null && !isValidTrailerUrl(trailerUrl)) {
    invalidFields.push('trailerUrl');
  }

  if (!data.isDraft) {
    if (genreIds.length === 0) invalidFields.push('genreIds');
    if (data.synopsis.length === 0) invalidFields.push('synopsis');
    if (trailerUrl === null) invalidFields.push('trailerUrl');
    if (posterUrl === null) invalidFields.push('posterUrl');
  }

  if (invalidFields.length > 0) {
    const uniqueFields = Array.from(new Set(invalidFields));
    const message = uniqueFields.includes('posterUrl')
      ? 'Vui lòng tải poster (JPG hoặc PNG, tối đa 5 MB) trước khi gửi duyệt.'
      : uniqueFields.includes('trailerUrl')
        ? 'Vui lòng nhập đường dẫn trailer hợp lệ (bắt đầu bằng http:// hoặc https://).'
        : uniqueFields.includes('genreIds')
          ? 'Vui lòng chọn ít nhất 1 thể loại phim.'
          : 'Vui lòng nhập đầy đủ thông tin bắt buộc trước khi gửi duyệt.';
    throw new FilmSubmissionError(400, 'VALIDATION_ERROR', message, uniqueFields);
  }

  return {
    title: data.title,
    durationMin: data.durationMin,
    ageRating: data.ageRating,
    genreIds,
    synopsis: data.synopsis,
    trailerUrl,
    posterUrl,
    isDraft: data.isDraft,
  };
}

export function parseMovieId(raw: unknown): string {
  const parsed = movieIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new FilmSubmissionError(400, 'VALIDATION_ERROR', 'ID phim không hợp lệ.', ['id']);
  }
  return parsed.data;
}
