# Database Schema

PostgreSQL is managed with Prisma. The authoritative schema and migration history are in [backend/prisma/schema.prisma](./backend/prisma/schema.prisma) and [backend/prisma/migrations/](./backend/prisma/migrations/). The summaries below describe the current models.

## Identity and access

- **User**: UUID, name, unique email, `passwordHash`, role, email-verification state/token, refresh token, password-reset token/expiry, timestamps. Roles are `CUSTOMER`, `ORGANIZER`, and `ADMIN`. Public registration permits customer and organizer roles; admin accounts must be provisioned administratively.
- **UserSession**: user ID, request/device metadata, login/logout/last-active timestamps, and optional token hash.

## Venue, movie, event, and seats

- **Venue**: name, address, city, total rows, seats per row, and `premiumRows`/`standardRows`. Remaining rows are Economy. Category bands apply to events created after the venue configuration is changed.
- **Movie**: title, description, poster, language, category, optional CTA, venue ID, organizer ID, status, timestamps.
- **Event**: movie ID, start/end timestamps, status, timestamps.
- **Seat**: event ID, seat number, row/column, category, price, status, `heldBy`, `heldAt`, `heldUntil`, and version. `(eventId, seatNumber)` is unique. Seat states are `AVAILABLE`, `HELD`, and `BOOKED`.

An event receives its own seat rows from its venue layout. Seat category and price are stored on each event seat, so each event can use different per-category pricing. `heldUntil` is the authoritative hold deadline; a legacy `heldAt` fallback supports rows created before the deadline field was added.

## Booking and ticketing

- **Booking**: user ID, event ID, status, total amount, optional unique idempotency key, timestamps.
- **BookingSeat**: booking ID, seat ID, and the booked price; `(bookingId, seatId)` is unique.
- **Payment**: one record per booking with amount, method, status, paid timestamp, and optional unique Razorpay order/payment/refund IDs. New bookings are created only after the backend verifies the Razorpay payment. Refunds can be `REFUNDED` or `REFUND_PENDING` while the provider processes them.
- **TicketVerification**: booking ID, optional verifier, verification status, and scan timestamp. QR tokens are signed using HMAC; the token itself is generated from booking data rather than persisted as a schema field.

Booking states are `PENDING`, `CONFIRMED`, `CANCELLED`, and `REFUNDED`. Payment status is stored as a string.

## Waitlist, notifications, and operations

- **WaitlistEntry**: user ID, event ID, seat category, queue position, status, optional `offeredSeatId`, optional `offerExpiresAt`, timestamps. Statuses are `WAITING`, `PROMOTED`, `EXPIRED`, `CANCELLED`, and `FULFILLED`.
- **Notification**: user ID, notification type, title/message, optional booking ID, read timestamp, creation timestamp.
- **EmailLog**: optional user/booking IDs, recipient, subject, status, error, and creation timestamp.
- **AuditLog**: optional user ID, action, entity identifiers, JSON metadata, IP/user-agent, creation timestamp.
- **IdempotencyKey**: key and user, request method/route, processing/result data, expiry, timestamps. User/key pairs are unique.
- **SystemConfig**: unique key/value settings with update timestamp.
- **ScraperCache**: unique city/type cache entry with JSON data and expiry.
- **Coupon**: unique code, discount configuration, optional limits/minimum/expiry, active state, usage count.
- **Review**: user/movie rating and comment; a user can review a movie once.

## Main relationships

```text
User 1—N Movie (organizer)
User 1—N Booking
User 1—N WaitlistEntry
Venue 1—N Movie
Movie 1—N Event
Event 1—N Seat
Event 1—N Booking
Event 1—N WaitlistEntry
Booking 1—N BookingSeat
Booking 1—1 Payment
Booking 1—N Notification / EmailLog / TicketVerification
```

## Indexes and integrity

Unique constraints protect user email, venue/event seat numbers, booking idempotency keys, payment-per-booking, coupon codes, and one review per user/movie. Status, event, category, expiry, and foreign-key lookup indexes support booking, cleanup, and waitlist queries.
