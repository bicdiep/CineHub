import { useEffect, useId, useMemo, useRef } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { validatePosterFile } from './filmValidation.js';

interface Props {
  posterUrl: string | null;
  posterFile: File | null;
  error?: string;
  disabled?: boolean;
  onSelectFile: (file: File | null, validationError?: string) => void;
  onClearPoster: () => void;
}

export function PosterUploader({
  posterUrl,
  posterFile,
  error,
  disabled = false,
  onSelectFile,
  onClearPoster,
}: Props) {
  const inputId = useId();
  const errId = `${inputId}-err`;
  const inputRef = useRef<HTMLInputElement | null>(null);

  const objectPreviewUrl = useMemo(
    () => (posterFile ? URL.createObjectURL(posterFile) : null),
    [posterFile],
  );

  useEffect(() => {
    return () => {
      if (objectPreviewUrl) URL.revokeObjectURL(objectPreviewUrl);
    };
  }, [objectPreviewUrl]);

  const previewSrc = objectPreviewUrl ?? posterUrl;

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const validationError = validatePosterFile(file);
    if (validationError) {
      onSelectFile(null, validationError);
      return;
    }
    onSelectFile(file);
  }

  return (
    <div className="field">
      <label htmlFor={inputId}>Poster phim</label>
      <div className={`poster-upload-box${error ? ' has-error' : ''}`}>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,.jpg,.jpeg,.png"
          className="poster-upload-input"
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          onChange={handleFileChange}
        />

        {previewSrc ? (
          <div className="poster-preview-wrap">
            <img
              src={previewSrc}
              alt="Xem trước poster phim"
              className="poster-preview-img"
              width={240}
              height={360}
            />
            <div className="poster-preview-actions">
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => inputRef.current?.click()}
              >
                Đổi ảnh poster
              </Button>
              <Button type="button" variant="outline" disabled={disabled} onClick={onClearPoster}>
                Xóa ảnh
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="poster-drop-trigger"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <span className="poster-upload-icon" aria-hidden="true">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 16V4" />
                <path d="m7 9 5-5 5 5" />
                <path d="M4 20h16" />
              </svg>
            </span>
            <span className="poster-upload-title">Tải poster lên</span>
            <span className="poster-upload-hint">Hỗ trợ JPG hoặc PNG, tối đa 5 MB</span>
          </button>
        )}
      </div>
      {error && (
        <p id={errId} className="field-error" role="alert">
          <span aria-hidden="true">(!) </span>
          {error}
        </p>
      )}
    </div>
  );
}
