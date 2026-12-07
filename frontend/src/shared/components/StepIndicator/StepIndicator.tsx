const STEPS = ['Phim', 'Suất chiếu', 'Ghế', 'Thanh toán', 'Vé'] as const;

const STEP_GUIDES: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'Xem thông tin phim và nhấn «Chọn suất chiếu» để bắt đầu đặt vé.',
  2: 'Chọn ngày và khung giờ chiếu phù hợp để tiếp tục chọn ghế.',
  3: 'Chọn vị trí ghế mong muốn trên sơ đồ (hệ thống giữ ghế tối đa 10 phút).',
  4: 'Kiểm tra lại thông tin đơn vé và chọn phương thức thanh toán.',
  5: 'Đặt vé thành công! Lưu hoặc xuất trình mã QR tại quầy để vào rạp.',
};

/** Booking flow indicator shown on screens 04-08 (UI prototype, Design Conventions; NFR6). */
export function StepIndicator({ current }: { current: 1 | 2 | 3 | 4 | 5 }) {
  return (
    <div className="steps-container">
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
      <p className="steps-guide" role="status">
        <span className="steps-guide-badge">Bước {current}/5</span>
        <span className="steps-guide-text">{STEP_GUIDES[current]}</span>
      </p>
    </div>
  );
}
