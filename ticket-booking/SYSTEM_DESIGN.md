# Ticket Booking System — System Design

## Seat holds, expiry, and concurrency

Each event has persisted seats with a category, price, status, holder, hold start, and `heldUntil` timestamp. A normal customer hold uses `SEAT_HOLD_TTL_MINUTES` (10 minutes by default); a waitlist offer uses its own `WAITLIST_OFFER_TTL_MINUTES` (15 minutes by default).

The database is the source of truth. A hold runs in a Prisma transaction and conditionally changes each requested seat only when its event matches and its status is `AVAILABLE`. If any seat cannot be claimed, the transaction rolls back the complete batch. Redis per-seat locks reduce contention when Redis is available, but correctness does not depend on Redis. Booking similarly requires the seat to remain `HELD` by that customer and not be past `heldUntil`; conditional updates inside the transaction prevent a second booking from winning. The `version` field is incremented for change tracking, not used as the concurrency guard.

The API returns the expiry time and the frontend displays a countdown. Expired holds are released by a 30-second BullMQ scheduler when Redis is available and by a database-scanning interval as a fallback. Cleanup uses conditional updates so it cannot make a seat available after another operation has booked or re-held it. Seat changes are broadcast through Socket.IO to event rooms.

## Waitlist promotion

Customers can join a queue for a seat category only when that event has no available seats in that category. Entries are ordered by queue position, then creation time. On cancellation or hold expiry, promotion reserves an available seat and marks the first waiting entry `PROMOTED` in a transaction. The entry records its offered seat and expiry; the seat's `heldUntil` is set to the offer deadline.

The promoted customer receives an in-app notification, a Socket.IO event, and an email containing a booking link with the offer ID. The authenticated `/waitlist/my` endpoint returns the customer's active offer and seat ID. Opening the link after login restores the held seat and countdown; login redirects preserve the offer URL. Other event viewers receive the seat-status update but do not gain the promoted customer's hold.

BullMQ schedules offer expiry when available. The database cleanup is the fallback and uses the same expiry rules. Expiring an offer marks its entry `EXPIRED`, releases the seat, notifies the customer, and attempts to promote the next entry. A successful booking marks its matching offer `FULFILLED`. Explicit release of an offered seat cancels that offer and passes the seat to the next eligible customer.

## Tickets and email

Confirmed bookings generate a QR image containing a booking URL and an HMAC-signed token. The same signed QR image is attached to the confirmation email. The ticket page verifies the token against the booking, rejects cancelled bookings, and records verification attempts. Email can use Resend, Brevo, SMTP, or a development Ethereal inbox; production delivery requires valid provider configuration. Email jobs use BullMQ when Redis is available and direct sending otherwise.
