import type { ComponentType } from 'react';
import type { Booking } from './bookingApi.js';

export interface BookingActionProps {
  booking: Booking;
  /** Reloads the booking after an action changed it, so UC09 shows the new state. */
  reload: () => void;
}

/**
 * UC09 extension point "Booking details displayed" (after step 5).
 *
 * UC10 Cancel Ticket extends UC09 here: it adds a component with its "Cancel Booking" button
 * (offered for a VALID booking only) using `BOOKING_ACTIONS.push(CancelBookingAction)`. Control
 * returns to UC09 by calling `reload()` after the cancellation. Components are rendered by React,
 * so they may use hooks. UC09 itself defines no action, so nothing is shown until UC10 adds one.
 */
export const BOOKING_ACTIONS: ComponentType<BookingActionProps>[] = [];
