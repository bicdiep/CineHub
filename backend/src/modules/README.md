# Back-end domain modules

The back-end is one Express modular monolith. Add each domain as a folder here and keep its route,
controller, service, repository, validation and DTO code within that module. The service owns
business rules and transaction boundaries; repositories issue parameterized SQL using the supplied
transaction client.

Planned domains from the CineHub architecture:

- `accounts-permissions` - registration, authentication, sessions, roles and profiles.
- `movie-catalog` - movie browsing, search, details and showtime queries.
- `booking-ticketing` - seat holds, checkout, tickets, history and cancellation.
- `distributor-admin` - film submissions, approvals, rooms, seat maps, prices and reporting.
- `scheduling` - showtime creation, edits and room-conflict checks.
- `ai-assistant` - summaries and recommendations through the server-side AI provider adapter.

`health/` is an infrastructure example that demonstrates the route/controller/service/repository
pattern. It is not a business domain.
