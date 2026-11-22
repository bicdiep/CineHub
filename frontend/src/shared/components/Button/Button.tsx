interface Props extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline';
  loading?: boolean;
}

export function Button({ variant = 'primary', loading, disabled, children, ...rest }: Props) {
  return (
    <button
      className={`btn btn-${variant}`}
      disabled={disabled || loading}
      // design_rules.md §6.2: disabled and loading buttons also announce aria-disabled.
      aria-disabled={disabled || loading || undefined}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? 'Đang xử lý…' : children}
    </button>
  );
}
