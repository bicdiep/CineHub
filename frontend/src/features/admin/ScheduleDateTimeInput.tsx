import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

function parseValue(text: string, kind: 'date' | 'time'): string | null {
  if (kind === 'time') return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : null;
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(text)) return null;
  const iso = text.split('/').reverse().join('-');
  const date = new Date(`${iso}T00:00:00Z`);
  return Number(iso.slice(0, 4)) > 0 &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

const displayValue = (value: string, kind: 'date' | 'time') =>
  kind === 'date' ? value.split('-').reverse().join('/') : value;

function highlightDigit(
  input: HTMLInputElement,
  kind: 'date' | 'time',
  at = input.selectionStart ?? 0,
) {
  const positions = kind === 'date' ? [0, 1, 3, 4, 6, 7, 8, 9] : [0, 1, 3, 4];
  const next = positions.find((index) => index >= at && index < input.value.length);
  const start = next ?? input.value.length;
  input.setSelectionRange(start, next === undefined ? start : start + 1);
}

/** Highlight the next overwrite digit, with optional native calendar/clock pickers. */
export function ScheduleDateTimeInput({
  kind,
  label,
  ariaLabel,
  value,
  onChange,
  min,
  describedBy,
}: {
  kind: 'date' | 'time';
  label: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  describedBy?: string;
}) {
  const id = useId();
  const textRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [entry, setEntry] = useState({ source: value, text: displayValue(value, kind) });
  if (entry.source !== value) setEntry({ source: value, text: displayValue(value, kind) });
  const parsed = parseValue(entry.text, kind);
  const invalid = !!entry.text && (!parsed || (!!min && parsed < min));
  const error =
    kind === 'date'
      ? `Nhập ngày có thật theo DD/MM/YYYY${min ? ', không trước ngày bắt đầu' : ''}.`
      : 'Nhập giờ từ 00:00 đến 23:59 theo HH:mm.';
  const name = ariaLabel ?? label;
  useEffect(() => {
    textRef.current?.setCustomValidity(invalid ? error : '');
  }, [invalid, error]);
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    if (textRef.current) highlightDigit(textRef.current, kind, pendingCaret.current);
    pendingCaret.current = null;
  }, [entry, kind]);

  function commitText(text: string, caret?: number) {
    const next = parseValue(text, kind);
    const accepted = next !== null && (!min || next >= min);
    textRef.current?.setCustomValidity(accepted ? '' : text ? error : '');
    if (caret !== undefined) pendingCaret.current = caret;
    setEntry({ source: accepted ? next : value, text });
    if (accepted) onChange(next);
  }

  function overwrite(input: HTMLInputElement, digits: string, deletion?: 'Backspace' | 'Delete') {
    const mask = kind === 'date' ? '__/__/____' : '__:__';
    const positions = [...mask].flatMap((char, index) => (char === '_' ? [index] : []));
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? start;
    const chars = [...mask].map((char, index) =>
      char === '_' && /\d/.test(input.value[index] ?? '') ? input.value[index]! : char,
    );
    if (deletion && start === 0 && end === input.value.length) {
      commitText('', 0);
      return;
    }
    if (end > start) {
      for (const index of positions) if (index >= start && index < end) chars[index] = '_';
    }
    let caret = start;
    if (deletion) {
      if (start === end) {
        const index =
          deletion === 'Backspace'
            ? positions.filter((p) => p < start).at(-1)
            : positions.find((p) => p >= start);
        if (index === undefined) return;
        chars[index] = '_';
        caret = index;
      }
    } else {
      for (const digit of digits) {
        const index = positions.find((p) => p >= caret);
        if (index === undefined) break;
        chars[index] = digit;
        caret = positions.find((p) => p > index) ?? mask.length;
      }
    }
    commitText(chars.join(''), caret);
  }
  return (
    <div className="schedule-editable-field">
      <label htmlFor={id}>{label}</label>
      <div className="schedule-editable-control">
        <input
          id={id}
          ref={textRef}
          type="text"
          inputMode="numeric"
          maxLength={kind === 'date' ? 10 : 5}
          required
          aria-label={name}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          placeholder={kind === 'date' ? 'DD/MM/YYYY' : 'HH:mm'}
          pattern={kind === 'date' ? '[0-9]{2}/[0-9]{2}/[0-9]{4}' : '([01][0-9]|2[0-3]):[0-5][0-9]'}
          value={entry.text}
          onFocus={(event) => highlightDigit(event.currentTarget, kind)}
          onClick={(event) => {
            const input = event.currentTarget;
            // Preserve a deliberately dragged selection; clicks select the next overwrite digit.
            if ((input.selectionEnd ?? 0) - (input.selectionStart ?? 0) <= 1)
              highlightDigit(input, kind);
          }}
          onChange={(event) => commitText(event.target.value)}
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing)
              return;
            if (!event.shiftKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
              event.preventDefault();
              const input = event.currentTarget;
              const positions = (kind === 'date' ? [0, 1, 3, 4, 6, 7, 8, 9] : [0, 1, 3, 4]).filter(
                (index) => index < input.value.length,
              );
              const current = input.selectionStart ?? 0;
              const target =
                event.key === 'Home'
                  ? positions[0]
                  : event.key === 'End'
                    ? positions.at(-1)
                    : event.key === 'ArrowLeft'
                      ? (positions.filter((index) => index < current).at(-1) ?? positions[0])
                      : (positions.find((index) => index > current) ?? input.value.length);
              highlightDigit(input, kind, target ?? 0);
              return;
            }
            if (/^\d$/.test(event.key)) {
              event.preventDefault();
              overwrite(event.currentTarget, event.key);
            } else if (event.key === 'Backspace' || event.key === 'Delete') {
              event.preventDefault();
              overwrite(event.currentTarget, '', event.key);
            }
          }}
          onBeforeInput={(event) => {
            // Mobile keyboards may send beforeinput without a digit keydown.
            if (!event.data || !/^\d+$/.test(event.data)) return;
            event.preventDefault();
            overwrite(event.currentTarget, event.data);
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text').trim();
            if (!/^[\d/:\s]+$/.test(text)) return;
            event.preventDefault();
            overwrite(event.currentTarget, text.replace(/\D/g, ''));
          }}
        />
        <button
          type="button"
          className="schedule-picker-button"
          aria-label={`Mở ${kind === 'date' ? 'lịch' : 'bộ chọn giờ'}: ${name}`}
          onClick={() => {
            try {
              if (!pickerRef.current?.showPicker) {
                textRef.current?.focus();
                return;
              }
              pickerRef.current.showPicker();
            } catch {
              textRef.current?.focus();
            }
          }}
        >
          {kind === 'date' ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M7 3v4M17 3v4M3 11h18" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
          )}
        </button>
        <input
          ref={pickerRef}
          type={kind}
          value={parsed ?? value}
          min={min}
          step={kind === 'time' ? 60 : undefined}
          className="schedule-native-picker"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const next = event.target.value;
            if (!next) return;
            textRef.current?.setCustomValidity('');
            setEntry({ source: next, text: displayValue(next, kind) });
            onChange(next);
          }}
        />
      </div>
    </div>
  );
}
