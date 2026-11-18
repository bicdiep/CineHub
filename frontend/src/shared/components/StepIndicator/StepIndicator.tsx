const STEPS = ['Phim', 'Suất chiếu', 'Ghế', 'Thanh toán', 'Vé'] as const;

/** Booking flow indicator shown on screens 04-08 (UI prototype, Design Conventions; NFR6). */
export function StepIndicator({ current }: { current: 1 | 2 | 3 | 4 | 5 }) {
  return (
    <ol className="steps" aria-label={`Bước ${current}/5: ${STEPS[current - 1]}`}>
      {STEPS.map((label, i) => {
        const step = i + 1;
        const state = step < current ? 'is-done' : step === current ? 'is-current' : '';
        return (
          <li
            key={label}
            className={`step ${state}`}
            aria-current={step === current ? 'step' : undefined}
          >
            <span className="step-dot" aria-hidden="true">
              {step < current ? '✓' : step}
            </span>
            <span className="step-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
