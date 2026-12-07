import { QrCode } from '../../shared/components/QrCode/QrCode.js';
import { formatVnd, seatTypeLabel } from '../../shared/utils/format.js';
import type { Ticket } from './bookingApi.js';

/**
 * One QR e-ticket per seat unit (a Couple seat is one ticket). The QR code of a cancelled ticket
 * is not shown because it is no longer valid. Shared by the e-ticket page (UC08 step 9) and the
 * booking details (UC09 step 5).
 */
export function TicketList({ tickets }: { tickets: Ticket[] }) {
  return (
    <ul className="ticket-list">
      {tickets.map((ticket) => (
        <li key={ticket.ticketId} className="ticket-card">
          <div className="ticket-stub-info">
            <p className="ticket-seat">Ghế {ticket.seatLabel}</p>
            <p className="checkout-meta">
              {seatTypeLabel(ticket.seatType)} · {formatVnd(ticket.unitPrice)}
            </p>
            {ticket.status !== 'VALID' && (
              <p className="field-error">
                <span aria-hidden="true">(✕) </span>Vé đã hủy
              </p>
            )}
          </div>
          {ticket.status === 'VALID' && (
            <div className="ticket-stub-qr">
              <QrCode value={ticket.qrCode} label={`Mã QR vé ghế ${ticket.seatLabel}`} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
