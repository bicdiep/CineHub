import type { ComponentType } from 'react';
import type { Booking } from './bookingApi.js';
import { CancelBookingAction } from './CancelBookingAction.js';

export interface BookingActionProps {
  booking: Booking;
  /** Reloads the booking after an action changed it, so UC09 shows the new state. */
  reload: () => void;
}

/**
 * UC09 extension point "Booking details displayed" (after step 5).
 *
 * UC10 Cancel Ticket extends UC09 here with `CancelBookingAction`: its "Hủy đơn vé" button (offered
 * for a VALID booking only) and the confirmation. It calls `reload()` after the cancellation so
 * UC09 shows the booking as cancelled. Another use case adds its component to this list.
 * Components are rendered by React, so they may use hooks.
 */
export const BOOKING_ACTIONS: ComponentType<BookingActionProps>[] = [CancelBookingAction];
