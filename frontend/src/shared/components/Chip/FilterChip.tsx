interface Props extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  active?: boolean;
}

/** design_rules.md §4: pill chip with default / active / disabled / hover states. */
export function FilterChip({ active = false, className, children, ...rest }: Props) {
  return (
    <button
      type="button"
      className={`chip${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      aria-pressed={active}
      {...rest}
    >
      {children}
    </button>
  );
}
