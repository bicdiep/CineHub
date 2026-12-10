import { useEffect, useRef, useState } from 'react';
import { navigate } from '../../app/router.js';
import { ApiError } from '../../shared/api/http.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { useAuth } from '../auth/AuthContext.js';
import { fetchMovieAiSummary } from './aiApi.js';
import type { MovieSummaryResponse, SummaryFallbackReason } from './aiApi.js';

interface Props {
  movieId: string;
  movieSynopsis: string;
  onMovieUnavailable: () => void;
}

type SummaryState =
  { status: 'idle' } | { status: 'loading' } | { status: 'ready'; data: MovieSummaryResponse };

type ToastState = { variant: 'warning' | 'error'; message: string } | null;

function defaultFallbackMessage(reason: SummaryFallbackReason | null): string {
  switch (reason) {
    case 'DAILY_LIMIT_REACHED':
      return 'Bạn đã sử dụng hết lượt tạo tóm tắt AI trong ngày. Đang hiển thị mô tả gốc.';
    case 'SYSTEM_LIMIT_REACHED':
      return 'Hệ thống AI đã đạt giới hạn lượt gọi trong ngày. Đang hiển thị mô tả gốc.';
    case 'AI_TIMEOUT':
      return 'Yêu cầu tóm tắt AI đã quá thời gian chờ. Đang hiển thị mô tả gốc từ nhà phát hành.';
    case 'MISSING_SYNOPSIS':
      return 'Phim hiện chưa có mô tả gốc để tạo tóm tắt AI.';
    case 'INVALID_OUTPUT':
      return 'Nội dung tóm tắt AI chưa đạt yêu cầu kiểm duyệt. Đang hiển thị mô tả gốc.';
    case 'STORAGE_ERROR':
      return 'Hệ thống tạm thời gặp sự cố lưu trữ. Đang hiển thị mô tả gốc.';
    case 'AI_UNAVAILABLE':
    default:
      return 'Dịch vụ AI tạm thời không khả dụng. Đang hiển thị mô tả gốc từ nhà phát hành.';
  }
}

/**
 * UC22: View AI Spoiler-free Summary (extends UC06 Movie Details after step 3).
 * Shows loading indicator, AI-generated badge or labeled Original Synopsis fallback,
 * and handles unavailable/limit/session/abandonment alternative flows.
 */
export function MovieAiSummary({ movieId, movieSynopsis, onMovieUnavailable }: Props) {
  const { session, clearSession } = useAuth();
  const [state, setState] = useState<SummaryState>({ status: 'idle' });
  const [toast, setToast] = useState<ToastState>(null);
  const [roleNotice, setRoleNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      // UC22 A4: abort in-flight request when leaving so stale results never appear elsewhere.
      activeRef.current = false;
      abortRef.current?.abort();
    };
  }, [movieId]);

  async function handleRequestSummary() {
    if (state.status === 'loading') return;

    if (!session) {
      const here = window.location.pathname + window.location.search;
      navigate(`/login?next=${encodeURIComponent(here)}`, true);
      return;
    }

    if (session.role !== 'CUSTOMER') {
      const msg = 'Tính năng tóm tắt AI chỉ dành cho tài khoản Khách hàng.';
      setRoleNotice(msg);
      setToast({ variant: 'warning', message: msg });
      return;
    }

    setRoleNotice(null);
    setToast(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ status: 'loading' });

    try {
      const data = await fetchMovieAiSummary(movieId, { signal: controller.signal });
      if (!activeRef.current || controller.signal.aborted) return;

      setState({ status: 'ready', data });
      if (data.isFallback || data.label === 'ORIGINAL_SYNOPSIS') {
        const msg = data.message ?? defaultFallbackMessage(data.fallbackReason);
        setToast({ variant: 'warning', message: msg });
      }
    } catch (error: unknown) {
      if (!activeRef.current || controller.signal.aborted) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;

      if (error instanceof ApiError) {
        if (error.status === 401) {
          // UC22 A3: expired session redirects to Login.
          clearSession();
          const here = window.location.pathname + window.location.search;
          navigate(`/login?next=${encodeURIComponent(here)}`, true);
          return;
        }
        if (error.status === 404) {
          // UC22 A3: unpublished/unavailable movie returns Customer to UC04.
          onMovieUnavailable();
          return;
        }
        if (error.status === 403) {
          const msg = 'Tính năng tóm tắt AI chỉ dành cho tài khoản Khách hàng.';
          setState({ status: 'idle' });
          setRoleNotice(msg);
          setToast({ variant: 'warning', message: msg });
          return;
        }
      }

      // UC22 A1: AI unavailable / network failure -> fallback to original synopsis.
      const fallbackMessage =
        'Dịch vụ AI tạm thời không khả dụng. Đang hiển thị mô tả gốc từ nhà phát hành.';
      setState({
        status: 'ready',
        data: {
          movieId,
          summary: movieSynopsis,
          label: 'ORIGINAL_SYNOPSIS',
          isFallback: true,
          fallbackReason: 'AI_UNAVAILABLE',
          message: fallbackMessage,
        },
      });
      setToast({ variant: 'error', message: fallbackMessage });
    }
  }

  const isLoading = state.status === 'loading';
  const isReady = state.status === 'ready';
  const summaryData = isReady ? state.data : null;
  const isFallback = summaryData
    ? summaryData.isFallback || summaryData.label === 'ORIGINAL_SYNOPSIS'
    : false;
  const fallbackNotice =
    summaryData && isFallback
      ? (summaryData.message ?? defaultFallbackMessage(summaryData.fallbackReason))
      : null;

  return (
    <section className="details-ai-summary" aria-label="Tóm tắt AI không tiết lộ nội dung">
      {!isReady && (
        <div className="details-ai-actions">
          <button
            type="button"
            className={`btn details-ai-btn${isLoading ? ' is-loading' : ''}`}
            onClick={handleRequestSummary}
            disabled={isLoading}
            aria-busy={isLoading}
            aria-label={
              isLoading ? 'Đang tạo tóm tắt nội dung bằng AI…' : 'Tóm tắt nội dung bằng AI'
            }
            title={isLoading ? 'Đang tạo tóm tắt…' : 'Tóm tắt nội dung bằng AI'}
          >
            {isLoading ? (
              <span className="details-ai-spinner" aria-hidden="true" />
            ) : (
              <>
                <svg
                  className="details-ai-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
                  <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
                </svg>
                <span className="details-ai-btn-label">Tóm tắt nội dung bằng AI</span>
              </>
            )}
          </button>
        </div>
      )}

      {roleNotice && !isLoading && (
        <p className="details-ai-notice" role="alert">
          <span aria-hidden="true">(!)</span>
          <span>{roleNotice}</span>
        </p>
      )}

      {summaryData && (
        <div className="details-ai-card" aria-live="polite">
          <div className="details-ai-card-head">
            <span className={`details-ai-badge ${isFallback ? 'is-fallback' : 'is-ai'}`}>
              {isFallback ? (
                <>
                  <span aria-hidden="true">(!)</span>
                  <span>Mô tả gốc từ nhà phát hành</span>
                </>
              ) : (
                <>
                  <svg
                    className="details-ai-badge-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
                  </svg>
                  <span>Tóm tắt do AI tạo</span>
                </>
              )}
            </span>
          </div>

          {fallbackNotice && (
            <p className="details-ai-notice" role="alert">
              <span aria-hidden="true">(!)</span>
              <span>{fallbackNotice}</span>
            </p>
          )}

          {summaryData.summary.trim().length > 0 && (
            <p className="details-ai-text">{summaryData.summary}</p>
          )}
        </div>
      )}

      {toast && (
        <Toast variant={toast.variant} message={toast.message} onDismiss={() => setToast(null)} />
      )}
    </section>
  );
}
