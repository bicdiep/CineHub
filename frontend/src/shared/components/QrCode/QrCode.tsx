import { useMemo } from 'react';
import { qrMatrix } from '../../utils/qr.js';

const QUIET_ZONE = 4; // modules; required by the QR spec for reliable scanning

/** Renders the ticket token as an SVG QR code. Colours come from design tokens only. */
export function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const matrix = qrMatrix(value);
    let d = '';
    matrix.forEach((row, r) =>
      row.forEach((dark, c) => {
        if (dark) d += `M${c + QUIET_ZONE} ${r + QUIET_ZONE}h1v1h-1z`;
      }),
    );
    return { size: matrix.length + QUIET_ZONE * 2, path: d };
  }, [value]);
  return (
    <svg
      className="qr-code"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="var(--color-bg-surface)" />
      <path d={path} fill="var(--color-text-deep)" />
    </svg>
  );
}
