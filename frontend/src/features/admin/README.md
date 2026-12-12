# Cinema Administration feature

Owns cinema staff operations for review workflows, room layouts, ticket pricing, showtime
scheduling, and cinema-wide sales reporting (UC15, UC16, UC17, UC18, UC19, UC20, UC21, UC25, UC26).

## Responsibilities

- Review and approve/reject distributor registrations with mandatory reason (UC15).
- Review and approve/reject submitted films for catalog publication (UC16).
- Screening room management, seat map configuration, and room deactivation (UC17).
- Ticket type pricing management across Standard, VIP, and Couple seat types (UC18).
- Review showtime requests from distributors (UC19).
- Showtime scheduling with automatic conflict checking and 15-minute room cleaning interval (UC20,
  UC27).
- Cinema-wide sales statistics, revenue reports, and chart analytics (UC21).
- Search and audit sold tickets with customer and QR status details (UC25).
- UC25 ticket browsing intentionally uses continuous scrolling, loading 20 records per API request
  as the administrator scrolls. The list remains a single scrollable area to help locate tickets
  without page navigation; this is a UI/UX choice pending reviewer approval because UCS specifies
  20 items per page.
- Edit or cancel upcoming showtimes that have no held or sold seats (UC26).
