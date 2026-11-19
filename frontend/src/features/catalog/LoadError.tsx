/** UC04 A2 / UC06: error message with a "Thử lại" (Retry) option; icon + text, not color only. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="notice notice-error load-error" role="alert">
      <strong>(!) {message}</strong>
      <p>Vui lòng kiểm tra kết nối và thử lại.</p>
      <button type="button" className="btn btn-outline" onClick={onRetry}>
        Thử lại
      </button>
    </div>
  );
}
