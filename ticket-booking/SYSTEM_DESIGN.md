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

## Razorpay sandbox checkout

The browser requests a payment order for currently held seats. The backend computes the INR amount from database seat prices, creates the Razorpay order with the authenticated user/event/seat selection in its notes, and returns only the public test key ID. The checkout callback is verified using the Razorpay HMAC signature; the backend also fetches the order/payment and accepts only matching INR amounts with a captured payment. Only then does the booking transaction mark seats BOOKED and persist the provider IDs.

Backend configuration accepts only `rzp_test_` key IDs. If a captured payment cannot be converted into a booking, the backend requests a refund; cancellation of a Razorpay booking also requests a refund. A pending refund is recorded separately from a processed refund. Sandbox credentials are required to exercise checkout; no live payment keys are accepted.
