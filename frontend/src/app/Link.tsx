import { navigate } from './router.js';

export function Link({
  to,
  children,
  className,
  tabIndex,
  ariaHidden,
  ariaLabel,
}: {
  to: string;
  children: React.ReactNode;
  className?: string;
  tabIndex?: number;
  ariaHidden?: boolean;
  ariaLabel?: string;
}) {
  return (
    <a
      href={to}
      className={className}
      tabIndex={tabIndex}
      aria-hidden={ariaHidden || undefined}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
