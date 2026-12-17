const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => pad(i)); // 00 … 23
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i)); // 00 … 59

/**
 * A 24-hour time of day, 00:00 to 23:59. It replaces `<input type="time">`, which shows a 12-hour
 * clock with AM/PM on many devices (so "00:15" had to be entered as "12:15 AM").
 *
 * `value` is "HH:mm", or "" while nothing is chosen. Choosing the hour or the minute first fills
 * the other part with 00, so the value is always complete.
 */
export function TimeInput24h({
  id,
  value,
  onChange,
  disabled,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  const hour = match?.[1] ?? '';
  const minute = match?.[2] ?? '';

  return (
    <div className="sr-time-24h" role="group" aria-label="Giờ chiếu mong muốn (00:00 đến 23:59)">
      <select
        id={id}
        className={className}
        aria-label="Giờ (00 đến 23)"
        value={hour}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? `${e.target.value}:${minute || '00'}` : '')}
      >
        <option value="">Giờ</option>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span aria-hidden="true">:</span>
      <select
        className={className}
        aria-label="Phút (00 đến 59)"
        value={minute}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? `${hour || '00'}:${e.target.value}` : '')}
      >
        <option value="">Phút</option>
        {MINUTES.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </div>
  );
}
