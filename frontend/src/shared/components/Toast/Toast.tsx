import { useEffect } from 'react';

type Variant = 'error' | 'success' | 'warning' | 'info';
const ICON: Record<Variant, string> = { error: '(!)', warning: '(!)', success: '✓', info: 'i' };

interface Props {
  message: string;
  variant?: Variant;
  /** When given, the toast closes itself after 4.5 s (docs/design_rules.md §4). */
  onDismiss?: () => void;
}

export function Toast({ message, variant = 'info', onDismiss }: Props) {
  useEffect(() => {
    if (!onDismiss) return;
    const timer = setTimeout(onDismiss, 4500);
    return () => clearTimeout(timer);
  }, [onDismiss, message]);
  return (
    <div className={`toast toast-${variant}`} role="alert">
      <span aria-hidden="true">{ICON[variant]}</span>
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          className="toast-close"
          onClick={onDismiss}
          aria-label="Đóng thông báo"
        >
          ✕
        </button>
      )}
    </div>
  );
}
