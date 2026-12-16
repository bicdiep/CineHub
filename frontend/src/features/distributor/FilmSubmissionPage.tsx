import { useEffect, useId, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { DistributorStatusNotice } from '../auth/StatusNotice.js';
import { Button } from '../../shared/components/Button/Button.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { TextField } from '../../shared/components/Input/TextField.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { formatViDateTime } from '../../shared/utils/format.js';
import {
  createDistributorMovie,
  extractDistributorErrorMessage,
  fetchDistributorGenres,
  fetchOwnMovie,
  isSessionExpiredError,
  updateDistributorMovie,
  uploadPoster,
} from './distributorApi.js';
import type { AgeRating, DistributorMovie, GenreOption } from './distributorApi.js';
import { AGE_RATING_OPTIONS, validateFilmForm } from './filmValidation.js';
import type { FilmFormErrors, FilmFormState } from './filmValidation.js';
import { PosterUploader } from './PosterUploader.js';

interface Props {
  movieId?: string;
}

interface ToastState {
  variant: 'error' | 'success' | 'warning' | 'info';
  message: string;
}

const INITIAL_FORM: FilmFormState = {
  title: '',
  durationMin: '',
  ageRating: 'P',
  genreIds: [],
  synopsis: '',
  trailerUrl: '',
  posterUrl: null,
  posterFile: null,
};

export function FilmSubmissionPage({ movieId }: Props) {
  const { session, clearSession } = useAuth();
  const status = session?.distributorStatus;
  const isActiveDistributor = status === 'ACTIVE';

  const [genres, setGenres] = useState<GenreOption[]>([]);
  const [form, setForm] = useState<FilmFormState>(INITIAL_FORM);
  const [existingMovie, setExistingMovie] = useState<DistributorMovie | null>(null);
  const [errors, setErrors] = useState<FilmFormErrors>({});
  const [loading, setLoading] = useState(isActiveDistributor);
  const [loadError, setLoadError] = useState('');
  const [submittingMode, setSubmittingMode] = useState<'draft' | 'submit' | null>(null);
  const [toast, setToast] = useState<ToastState | null>(() => {
    const saved = new URLSearchParams(window.location.search).get('saved');
    if (saved === 'draft') {
      return {
        variant: 'success',
        message: 'Đã lưu bản nháp hồ sơ phim thành công.',
      };
    }
    return null;
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('saved')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [movieId]);

  const ageRatingId = useId();
  const synopsisId = useId();
  const synopsisErrId = `${synopsisId}-err`;
  const genresErrId = useId();

  useEffect(() => {
    if (!isActiveDistributor) {
      return;
    }

    let active = true;

    const loadTask = movieId
      ? Promise.all([fetchDistributorGenres(), fetchOwnMovie(movieId)])
      : fetchDistributorGenres().then((items) => [items, null] as const);

    loadTask
      .then(([genreItems, movie]) => {
        if (!active) return;
        setLoadError('');
        setGenres(genreItems);
        if (movie) {
          setExistingMovie(movie);
          setForm({
            title: movie.title,
            durationMin: String(movie.durationMin),
            ageRating: movie.ageRating,
            genreIds: movie.genreIds,
            synopsis: movie.synopsis,
            trailerUrl: movie.trailerUrl ?? '',
            posterUrl: movie.posterUrl,
            posterFile: null,
          });
        } else {
          setExistingMovie(null);
          setForm(INITIAL_FORM);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          const here = window.location.pathname + window.location.search;
          navigate(`/login?next=${encodeURIComponent(here)}`, true);
          return;
        }
        setLoadError(extractDistributorErrorMessage(error, 'Không thể tải dữ liệu biểu mẫu phim.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isActiveDistributor, movieId, clearSession]);

  if (!isActiveDistributor) {
    return (
      <section className="distributor-shell">
        <div className="distributor-card">
          <header className="distributor-form-header">
            <Link to="/distributor" className="back-link">
              <svg
                className="back-link-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
              <span>Cổng Nhà phát hành</span>
            </Link>
            <h1 className="page-title">Gửi phim mới</h1>
          </header>
          {status && <DistributorStatusNotice status={status} />}
          <p className="distributor-note">
            Chỉ tài khoản Nhà phát hành đã được quản trị viên phê duyệt mới có thể lưu nháp hoặc gửi
            hồ sơ phim.
          </p>
        </div>
      </section>
    );
  }

  const isLockedMovie =
    existingMovie !== null &&
    (existingMovie.status === 'PENDING' || existingMovie.status === 'APPROVED');

  function toggleGenre(genreId: string) {
    setForm((prev) => {
      const exists = prev.genreIds.includes(genreId);
      const genreIds = exists
        ? prev.genreIds.filter((id) => id !== genreId)
        : [...prev.genreIds, genreId];
      return { ...prev, genreIds };
    });
    setErrors((prev) => ({ ...prev, genreIds: undefined }));
  }

  async function handleSave(isDraft: boolean) {
    if (isLockedMovie) {
      setToast({
        variant: 'error',
        message: 'Không thể chỉnh sửa phim đang ở trạng thái Chờ duyệt hoặc Đã duyệt.',
      });
      return;
    }

    const validationErrors = validateFilmForm(form, isDraft);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      setToast({
        variant: 'error',
        message: 'Vui lòng kiểm tra và hoàn thiện các trường thông tin bị đánh dấu lỗi.',
      });
      return;
    }

    setSubmittingMode(isDraft ? 'draft' : 'submit');
    try {
      let resolvedPosterUrl = form.posterUrl;
      if (form.posterFile) {
        const uploaded = await uploadPoster(form.posterFile);
        resolvedPosterUrl = uploaded.posterUrl;
        setForm((prev) => ({ ...prev, posterUrl: uploaded.posterUrl, posterFile: null }));
      }

      const payload = {
        title: form.title.trim(),
        durationMin: Number(form.durationMin),
        ageRating: form.ageRating,
        genreIds: form.genreIds,
        synopsis: form.synopsis.trim(),
        trailerUrl: form.trailerUrl.trim() ? form.trailerUrl.trim() : null,
        posterUrl: resolvedPosterUrl,
        isDraft,
      };

      const saved = movieId
        ? await updateDistributorMovie(movieId, payload)
        : await createDistributorMovie(payload);

      const wasRejected = existingMovie?.status === 'REJECTED';
      setExistingMovie(saved);
      setErrors({});

      if (!movieId && isDraft) {
        navigate(`/distributor/movies/${saved.id}/edit?saved=draft`, true);
      } else if (!isDraft) {
        navigate(`/distributor?submitted=1&title=${encodeURIComponent(saved.title)}`, true);
      } else {
        setToast({
          variant: 'success',
          message: wasRejected
            ? `Đã lưu thay đổi cho "${saved.title}".`
            : `Đã lưu bản nháp "${saved.title}" thành công.`,
        });
      }
    } catch (error: unknown) {
      if (isSessionExpiredError(error)) {
        clearSession();
        const here = window.location.pathname + window.location.search;
        navigate(`/login?next=${encodeURIComponent(here)}`, true);
        return;
      }
      const message = extractDistributorErrorMessage(
        error,
        isDraft ? 'Không thể lưu bản nháp phim.' : 'Không thể gửi hồ sơ phim.',
      );
      setToast({ variant: 'error', message });
    } finally {
      setSubmittingMode(null);
    }
  }

  return (
    <section className="distributor-shell" aria-label="Biểu mẫu gửi hồ sơ phim">
      <div className="distributor-card">
        <header className="distributor-form-header">
          <Link to="/distributor" className="back-link">
            <svg
              className="back-link-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>Cổng Nhà phát hành</span>
          </Link>
          <h1 className="page-title">{movieId ? 'Chỉnh sửa hồ sơ phim' : 'Gửi phim mới'}</h1>
          <p className="page-tagline">
            Điền đầy đủ thông tin phim, tải poster (JPG/PNG tối đa 5 MB) và gắn liên kết trailer để
            gửi duyệt hoặc lưu nháp.
          </p>
        </header>

        {loading && (
          <p className="center-note" role="status">
            Đang tải dữ liệu…
          </p>
        )}

        {!loading && loadError && (
          <div className="distributor-error-box" role="alert">
            <p>
              <span aria-hidden="true">(!) </span>
              {loadError}
            </p>
            <Button type="button" variant="outline" onClick={() => navigate('/distributor')}>
              Quay lại Cổng Nhà phát hành
            </Button>
          </div>
        )}

        {!loading && !loadError && (
          <>
            {existingMovie?.status === 'REJECTED' && existingMovie.rejectionReason && (
              <div className="distributor-rejection-banner" role="alert">
                <h2>Lý do từ chối từ Quản trị viên</h2>
                <p>{existingMovie.rejectionReason}</p>
                {(existingMovie.reviewedByName || existingMovie.reviewedAt) && (
                  <p className="distributor-rejection-meta">
                    {existingMovie.reviewedByName
                      ? `Người duyệt: ${existingMovie.reviewedByName}`
                      : ''}
                    {existingMovie.reviewedByName && existingMovie.reviewedAt ? ', ' : ''}
                    {existingMovie.reviewedAt
                      ? `Ngày duyệt: ${formatViDateTime(existingMovie.reviewedAt)}`
                      : ''}
                  </p>
                )}
              </div>
            )}

            {isLockedMovie && (
              <div className="distributor-locked-banner" role="alert">
                <span aria-hidden="true">(!) </span>
                Phim đang ở trạng thái{' '}
                <strong>{existingMovie?.status === 'PENDING' ? 'Chờ duyệt' : 'Đã duyệt'}</strong> và
                không thể chỉnh sửa.
              </div>
            )}

            <form
              className="distributor-film-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void handleSave(false);
              }}
            >
              <div className="distributor-form-grid">
                <div className="distributor-poster-col">
                  <PosterUploader
                    posterUrl={form.posterUrl}
                    posterFile={form.posterFile}
                    error={errors.posterUrl}
                    disabled={isLockedMovie || submittingMode !== null}
                    onSelectFile={(file, validationError) => {
                      if (validationError) {
                        setErrors((prev) => ({ ...prev, posterUrl: validationError }));
                        setToast({ variant: 'error', message: validationError });
                        return;
                      }
                      setForm((prev) => ({ ...prev, posterFile: file }));
                      setErrors((prev) => ({ ...prev, posterUrl: undefined }));
                    }}
                    onClearPoster={() => {
                      setForm((prev) => ({ ...prev, posterFile: null, posterUrl: null }));
                      setErrors((prev) => ({ ...prev, posterUrl: undefined }));
                    }}
                  />
                </div>

                <div className="distributor-fields-col">
                  <TextField
                    label="Tên phim"
                    value={form.title}
                    placeholder="Nhập tên phim"
                    maxLength={255}
                    required
                    disabled={isLockedMovie || submittingMode !== null}
                    error={errors.title}
                    onChange={(value) => {
                      setForm((prev) => ({ ...prev, title: value }));
                      setErrors((prev) => ({ ...prev, title: undefined }));
                    }}
                  />

                  <div className="distributor-form-row">
                    <TextField
                      label="Thời lượng (phút)"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={600}
                      step={1}
                      placeholder="Ví dụ: 112"
                      value={form.durationMin}
                      required
                      disabled={isLockedMovie || submittingMode !== null}
                      error={errors.durationMin}
                      onChange={(value) => {
                        setForm((prev) => ({ ...prev, durationMin: value }));
                        setErrors((prev) => ({ ...prev, durationMin: undefined }));
                      }}
                    />

                    <div className="field">
                      <label htmlFor={ageRatingId}>Phân loại độ tuổi</label>
                      <select
                        id={ageRatingId}
                        className="distributor-select"
                        value={form.ageRating}
                        disabled={isLockedMovie || submittingMode !== null}
                        onChange={(event) => {
                          setForm((prev) => ({
                            ...prev,
                            ageRating: event.target.value as AgeRating,
                          }));
                        }}
                      >
                        {AGE_RATING_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="field">
                    <span className="field-label">Thể loại</span>
                    {genres.length > 0 ? (
                      <div
                        className="distributor-genre-list"
                        role="group"
                        aria-label="Chọn thể loại phim"
                        aria-describedby={errors.genreIds ? genresErrId : undefined}
                      >
                        {genres.map((genre) => (
                          <FilterChip
                            key={genre.id}
                            active={form.genreIds.includes(genre.id)}
                            disabled={isLockedMovie || submittingMode !== null}
                            onClick={() => toggleGenre(genre.id)}
                          >
                            {genre.name}
                          </FilterChip>
                        ))}
                      </div>
                    ) : (
                      <p className="distributor-note">
                        Chưa có danh mục thể loại trong cơ sở dữ liệu. Vui lòng chạy seed hoặc liên
                        hệ Quản trị viên.
                      </p>
                    )}
                    {errors.genreIds && (
                      <p id={genresErrId} className="field-error" role="alert">
                        <span aria-hidden="true">(!) </span>
                        {errors.genreIds}
                      </p>
                    )}
                  </div>

                  <div className="field">
                    <label htmlFor={synopsisId}>Tóm tắt nội dung</label>
                    <textarea
                      id={synopsisId}
                      className="distributor-textarea"
                      rows={5}
                      maxLength={5000}
                      placeholder="Nhập mô tả tóm tắt nội dung phim (không tiết lộ kết thúc)…"
                      value={form.synopsis}
                      disabled={isLockedMovie || submittingMode !== null}
                      aria-invalid={errors.synopsis ? true : undefined}
                      aria-describedby={errors.synopsis ? synopsisErrId : undefined}
                      onChange={(event) => {
                        setForm((prev) => ({ ...prev, synopsis: event.target.value }));
                        setErrors((prev) => ({ ...prev, synopsis: undefined }));
                      }}
                    />
                    {errors.synopsis && (
                      <p id={synopsisErrId} className="field-error" role="alert">
                        <span aria-hidden="true">(!) </span>
                        {errors.synopsis}
                      </p>
                    )}
                  </div>

                  <TextField
                    label="Liên kết trailer (YouTube / URL)"
                    type="url"
                    placeholder="https://www.youtube.com/watch?v=…"
                    value={form.trailerUrl}
                    maxLength={1000}
                    disabled={isLockedMovie || submittingMode !== null}
                    error={errors.trailerUrl}
                    onChange={(value) => {
                      setForm((prev) => ({ ...prev, trailerUrl: value }));
                      setErrors((prev) => ({ ...prev, trailerUrl: undefined }));
                    }}
                  />
                </div>
              </div>

              <div className="distributor-sticky-bar">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isLockedMovie || submittingMode !== null}
                  loading={submittingMode === 'draft'}
                  onClick={() => void handleSave(true)}
                >
                  Lưu nháp
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={isLockedMovie || submittingMode !== null}
                  loading={submittingMode === 'submit'}
                >
                  {existingMovie?.status === 'REJECTED' ? 'Gửi lại hồ sơ' : 'Gửi duyệt'}
                </Button>
              </div>
            </form>
          </>
        )}
      </div>

      {toast && (
        <Toast variant={toast.variant} message={toast.message} onDismiss={() => setToast(null)} />
      )}
    </section>
  );
}
