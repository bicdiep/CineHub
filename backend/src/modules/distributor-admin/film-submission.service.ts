import type { Pool } from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import type { IFilmSubmissionRepository } from './film-submission.repository.js';
import {
  FilmSubmissionError,
  parseFilmSubmissionInput,
  parseMovieId,
} from './film-submission.types.js';
import type { DistributorMovie, GenreOption } from './film-submission.types.js';
import {
  detectPosterKind,
  isPosterOwnedByDistributor,
  POSTER_MAX_BYTES,
  PosterStorage,
} from './poster.storage.js';

const UNIQUE_VIOLATION = '23505';
const TITLE_UNIQUE_INDEX = 'ux_movies_distributor_title';

function isTitleUniqueError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const pgError = error as { code?: string; constraint?: string };
  return (
    pgError.code === UNIQUE_VIOLATION &&
    (pgError.constraint === TITLE_UNIQUE_INDEX ||
      pgError.constraint === 'movies_distributor_id_title_release_date_key')
  );
}

export class FilmSubmissionService {
  constructor(
    private readonly pool: Pool,
    private readonly repo: IFilmSubmissionRepository,
    private readonly posters: PosterStorage,
  ) {}

  private assertActiveDistributor(actor: AuthContext): void {
    if (actor.role !== 'DISTRIBUTOR' || actor.distributorStatus !== 'ACTIVE') {
      throw new FilmSubmissionError(
        403,
        'DISTRIBUTOR_NOT_ACTIVE',
        'Tài khoản Nhà phát hành cần được quản trị viên phê duyệt (Active) trước khi sử dụng chức năng này.',
      );
    }
  }

  async listGenres(actor: AuthContext): Promise<GenreOption[]> {
    this.assertActiveDistributor(actor);
    return this.repo.listGenres(this.pool);
  }

  async listOwnMovies(actor: AuthContext): Promise<DistributorMovie[]> {
    this.assertActiveDistributor(actor);
    return this.repo.listDistributorMovies(this.pool, actor.userId);
  }

  async getOwnMovie(actor: AuthContext, rawMovieId: unknown): Promise<DistributorMovie> {
    this.assertActiveDistributor(actor);
    const movieId = parseMovieId(rawMovieId);
    const movie = await this.repo.findDistributorMovieById(this.pool, actor.userId, movieId);
    if (!movie) {
      throw new FilmSubmissionError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
    }
    return movie;
  }

  /**
   * Uploads a poster file (JPG or PNG, <= 5 MB) to the CineHub server for the active distributor.
   * Returns a server URL `/api/v1/posters/<distributorId>-<uuid>.<ext>` to attach on movie submit/save.
   */
  async uploadPoster(actor: AuthContext, body: unknown): Promise<{ posterUrl: string }> {
    this.assertActiveDistributor(actor);
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new FilmSubmissionError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Chỉ hỗ trợ tệp ảnh JPG hoặc PNG (tối đa 5 MB).',
      );
    }
    if (body.length > POSTER_MAX_BYTES) {
      throw new FilmSubmissionError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Ảnh poster vượt quá dung lượng tối đa 5 MB.',
      );
    }
    const kind = detectPosterKind(body);
    if (!kind) {
      throw new FilmSubmissionError(
        400,
        'INVALID_POSTER',
        'Tệp ảnh không hợp lệ. Vui lòng chọn ảnh JPG hoặc PNG tối đa 5 MB.',
        ['posterUrl'],
      );
    }
    const saved = await this.posters.save(actor.userId, body, kind);
    return { posterUrl: saved.posterUrl };
  }

  async readPoster(fileName: string): Promise<{ data: Buffer; mimeType: string } | null> {
    return this.posters.read(fileName);
  }

  private async validatePosterUrl(
    distributorId: string,
    posterUrl: string | null,
    existingPosterPath: string | null,
  ): Promise<string | null> {
    if (posterUrl === null) return null;
    if (existingPosterPath !== null && posterUrl === existingPosterPath) {
      return existingPosterPath;
    }
    if (!isPosterOwnedByDistributor(posterUrl, distributorId)) {
      throw new FilmSubmissionError(
        400,
        'INVALID_POSTER',
        'Đường dẫn poster không hợp lệ. Vui lòng tải poster lên lại.',
        ['posterUrl'],
      );
    }
    const exists = await this.posters.exists(posterUrl);
    if (!exists) {
      throw new FilmSubmissionError(
        400,
        'INVALID_POSTER',
        'Không tìm thấy tệp poster trên máy chủ. Vui lòng tải poster lên lại.',
        ['posterUrl'],
      );
    }
    return posterUrl;
  }

  /** UC11 Basic Flow & A3: create a new film as DRAFT or PENDING. */
  async createMovie(actor: AuthContext, rawBody: unknown): Promise<DistributorMovie> {
    this.assertActiveDistributor(actor);
    const input = parseFilmSubmissionInput(rawBody);
    const posterPath = await this.validatePosterUrl(actor.userId, input.posterUrl, null);

    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');

      if (input.genreIds.length > 0) {
        const existingGenres = await this.repo.findExistingGenreIds(tx, input.genreIds);
        if (existingGenres.length !== input.genreIds.length) {
          throw new FilmSubmissionError(
            400,
            'INVALID_GENRE',
            'Thể loại phim đã chọn không tồn tại trong hệ thống.',
            ['genreIds'],
          );
        }
      }

      if (await this.repo.hasDuplicateTitle(tx, actor.userId, input.title)) {
        throw new FilmSubmissionError(
          409,
          'MOVIE_TITLE_DUPLICATE',
          'Bạn đã có một bộ phim với tên này. Vui lòng chọn tên khác.',
          ['title'],
        );
      }

      const nextStatus: 'DRAFT' | 'PENDING' = input.isDraft ? 'DRAFT' : 'PENDING';
      const movieId = await this.repo.insertMovie(tx, {
        distributorId: actor.userId,
        title: input.title,
        durationMin: input.durationMin,
        ageRating: input.ageRating,
        synopsis: input.synopsis,
        trailerUrl: input.trailerUrl,
        posterPath,
        status: nextStatus,
      });

      await this.repo.replaceMovieGenres(tx, movieId, input.genreIds);

      await this.repo.insertAuditLog(tx, {
        actorId: actor.userId,
        entityId: movieId,
        action: nextStatus === 'PENDING' ? 'MOVIE_SUBMITTED' : 'MOVIE_DRAFT_CREATED',
        oldValue: null,
        newValue: {
          title: input.title,
          durationMin: input.durationMin,
          ageRating: input.ageRating,
          status: nextStatus,
        },
      });

      // UC11 step 6 vs A3: notify Admin ONLY when submitted (PENDING), never on Draft.
      if (nextStatus === 'PENDING') {
        const adminIds = await this.repo.listActiveAdminIds(tx);
        await this.repo.insertAdminNotifications(
          tx,
          adminIds,
          movieId,
          'FILM_SUBMITTED',
          `Nhà phát hành vừa gửi hồ sơ phim "${input.title}" chờ phê duyệt.`,
        );
      }

      const created = await this.repo.findDistributorMovieById(tx, actor.userId, movieId);
      await tx.query('COMMIT');
      if (!created) {
        throw new FilmSubmissionError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
      }
      return created;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      if (isTitleUniqueError(error)) {
        throw new FilmSubmissionError(
          409,
          'MOVIE_TITLE_DUPLICATE',
          'Bạn đã có một bộ phim với tên này. Vui lòng chọn tên khác.',
          ['title'],
        );
      }
      throw error;
    } finally {
      tx.release();
    }
  }

  /**
   * UC11 A5 & Special Requirement: edit a DRAFT or REJECTED film.
   * - PENDING or APPROVED films are locked (400 CANNOT_EDIT_LOCKED_MOVIE).
   * - DRAFT + isDraft=true stays DRAFT; DRAFT + isDraft=false becomes PENDING and notifies Admin.
   * - REJECTED + isDraft=false becomes PENDING (clears rejection_reason) and notifies Admin.
   * - REJECTED + isDraft=true keeps status REJECTED and its rejection_reason until resubmitted.
   */
  async updateMovie(
    actor: AuthContext,
    rawMovieId: unknown,
    rawBody: unknown,
  ): Promise<DistributorMovie> {
    this.assertActiveDistributor(actor);
    const movieId = parseMovieId(rawMovieId);
    const input = parseFilmSubmissionInput(rawBody);

    let oldPosterToDelete: string | null = null;

    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');

      const locked = await this.repo.lockOwnMovieForUpdate(tx, actor.userId, movieId);
      if (!locked) {
        throw new FilmSubmissionError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
      }

      if (locked.status === 'PENDING' || locked.status === 'APPROVED') {
        throw new FilmSubmissionError(
          400,
          'CANNOT_EDIT_LOCKED_MOVIE',
          'Không thể chỉnh sửa phim đang ở trạng thái Chờ duyệt hoặc Đã duyệt.',
        );
      }

      const posterPath = await this.validatePosterUrl(
        actor.userId,
        input.posterUrl,
        locked.poster_path,
      );

      if (input.genreIds.length > 0) {
        const existingGenres = await this.repo.findExistingGenreIds(tx, input.genreIds);
        if (existingGenres.length !== input.genreIds.length) {
          throw new FilmSubmissionError(
            400,
            'INVALID_GENRE',
            'Thể loại phim đã chọn không tồn tại trong hệ thống.',
            ['genreIds'],
          );
        }
      }

      if (await this.repo.hasDuplicateTitle(tx, actor.userId, input.title, movieId)) {
        throw new FilmSubmissionError(
          409,
          'MOVIE_TITLE_DUPLICATE',
          'Bạn đã có một bộ phim khác với tên này. Vui lòng chọn tên khác.',
          ['title'],
        );
      }

      const nextStatus: 'DRAFT' | 'PENDING' | 'REJECTED' = input.isDraft
        ? locked.status === 'REJECTED'
          ? 'REJECTED'
          : 'DRAFT'
        : 'PENDING';
      const clearReview = locked.status === 'REJECTED' && nextStatus === 'PENDING';

      await this.repo.updateMovie(tx, {
        movieId,
        title: input.title,
        durationMin: input.durationMin,
        ageRating: input.ageRating,
        synopsis: input.synopsis,
        trailerUrl: input.trailerUrl,
        posterPath,
        status: nextStatus,
        clearReview,
      });

      await this.repo.replaceMovieGenres(tx, movieId, input.genreIds);

      const action =
        nextStatus === 'PENDING'
          ? locked.status === 'REJECTED'
            ? 'MOVIE_RESUBMITTED'
            : 'MOVIE_SUBMITTED'
          : 'MOVIE_DRAFT_UPDATED';

      await this.repo.insertAuditLog(tx, {
        actorId: actor.userId,
        entityId: movieId,
        action,
        oldValue: {
          title: locked.title,
          status: locked.status,
          rejectionReason: locked.rejection_reason,
        },
        newValue: {
          title: input.title,
          durationMin: input.durationMin,
          ageRating: input.ageRating,
          status: nextStatus,
        },
      });

      if (nextStatus === 'PENDING') {
        const adminIds = await this.repo.listActiveAdminIds(tx);
        const message =
          locked.status === 'REJECTED'
            ? `Nhà phát hành vừa chỉnh sửa và gửi duyệt lại phim "${input.title}".`
            : `Nhà phát hành vừa gửi hồ sơ phim "${input.title}" chờ phê duyệt.`;
        await this.repo.insertAdminNotifications(
          tx,
          adminIds,
          movieId,
          locked.status === 'REJECTED' ? 'FILM_RESUBMITTED' : 'FILM_SUBMITTED',
          message,
        );
      }

      const updated = await this.repo.findDistributorMovieById(tx, actor.userId, movieId);
      await tx.query('COMMIT');

      if (locked.poster_path && locked.poster_path !== posterPath) {
        oldPosterToDelete = locked.poster_path;
      }

      if (!updated) {
        throw new FilmSubmissionError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
      }
      return updated;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      if (isTitleUniqueError(error)) {
        throw new FilmSubmissionError(
          409,
          'MOVIE_TITLE_DUPLICATE',
          'Bạn đã có một bộ phim khác với tên này. Vui lòng chọn tên khác.',
          ['title'],
        );
      }
      throw error;
    } finally {
      tx.release();
      if (oldPosterToDelete) {
        await this.posters.removeByUrl(oldPosterToDelete);
      }
    }
  }
}
