# HTTP API

The API is served by the backend on port `4000` by default. Deployed base URL: `https://ticket-booking-ckvl.onrender.com/api`.

Most endpoints return `{ "success": true, "message": "...", "data": ... }`. Organizer report endpoints return their JSON object directly. Errors return a non-2xx status and a human-readable `message`.

## Authentication

Protected endpoints require `Authorization: Bearer <accessToken>`.

| Method and path | Access | Purpose |
|---|---|---|
| `POST /auth/register` | Public | Create a customer or organizer. `role` may be `CUSTOMER` or `ORGANIZER`; admin registration is rejected. |
| `POST /auth/login` | Public | Authenticate with email/password. |
| `POST /auth/refresh` | Public | Rotate a refresh token. |
| `GET /auth/me` | Authenticated | Read the current profile. |
| `PATCH /auth/me` | Authenticated | Update profile details/password. |
| `POST /auth/forgot-password` | Public | Request a reset email. |
| `POST /auth/reset-password/:token` | Public | Set a password with a valid reset token. |
| `POST /auth/verify-email/:token` | Public | Verify an email address. |
| `POST /auth/resend-verification` | Authenticated | Send another verification email. |

## Movies, venues, and events

| Method and path | Access | Purpose |
|---|---|---|
| `GET /venues` | Public | List venues; optional `?city=` filter. |
| `GET /venues/cities` | Public | List supported cities. |
| `GET /venues/:id` | Public | Read venue details. |
| `POST /venues` | Admin | Create a venue. |
| `PATCH /venues/:id` | Admin | Update venue details/layout. |
| `DELETE /venues/:id` | Admin | Delete a venue when database relations allow it. |
| `GET /movies` | Public | Browse/filter movies; supports city, category, search, and status query filters. |
| `GET /movies/mine` | Organizer/Admin | List the caller's movies and scheduled events. |
| `GET /movies/:id` | Public | Read movie details and events. |
| `POST /movies` | Organizer/Admin | Create a movie for a venue. |
| `PATCH /movies/:id` | Organizer/Admin | Update a movie subject to ownership checks in the service. |
| `DELETE /movies/:id` | Organizer/Admin | Delete a movie subject to ownership checks in the service. |
| `POST /events` | Organizer/Admin | Create an event and generate its seats. |
| `GET /events/:id` | Authenticated | Read event details. |
| `PATCH /events/:id` | Organizer/Admin | Update an owned event. |
| `DELETE /events/:id` | Organizer/Admin | Cancel an owned event. |

Venue creation accepts `name`, `address`, `city`, `totalRows`, `seatsPerRow`, `premiumRows`, and `standardRows`. Remaining rows are Economy; Premium plus Standard rows cannot exceed total rows. Layout changes affect events created after the change.

Event creation accepts `movieId`, ISO `startTime`/`endTime`, and optional category prices:

```json
{
  "movieId": "uuid",
  "startTime": "2026-12-20T14:00:00.000Z",
  "endTime": "2026-12-20T17:00:00.000Z",
  "seatPricing": { "PREMIUM": 500, "STANDARD": 300, "ECONOMY": 180 }
}
```

## Seat map and booking

The seat map and hold routes are nested under an event:

| Method and path | Access | Purpose |
|---|---|---|
| `GET /events/:eventId/seats` | Public | Read the seat grid and current statuses. |
| `POST /events/:eventId/seats/hold` | Authenticated | Hold `seatIds` that are available. Maximum 10 seats; the configured server TTL applies. |
| `POST /events/:eventId/seats/release` | Authenticated | Release seats held by the caller. |
| `POST /bookings/:eventId` | Authenticated | Create a Razorpay test order for held `seatIds`; send an `Idempotency-Key` header. Returns `keyId`, `orderId`, `amount` (paise), and `currency`. |
| `POST /bookings/:eventId/verify-payment` | Authenticated | Verify the Razorpay checkout signature and captured payment, then confirm the booking. Body includes `seatIds`, `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature`. |
| `GET /bookings` | Authenticated | List the caller's booking history. |
| `GET /bookings/:id` | Authenticated | Read a booking owned by the caller. |
| `POST /bookings/:id/cancel` | Authenticated | Cancel an eligible booking, request a Razorpay refund when applicable, and release its seats. |

Hold body:

```json
{ "seatIds": ["seat-uuid-1", "seat-uuid-2"] }
```

Payment-order body:

```json
{ "seatIds": ["seat-uuid-1", "seat-uuid-2"] }
```

The backend derives the amount from held seats, verifies the provider signature and captured status, then conditionally changes seat state in a transaction. Live Razorpay keys are rejected; checkout is sandbox-only.

## Waitlist and tickets

| Method and path | Access | Purpose |
|---|---|---|
| `POST /waitlist/join` | Authenticated | Join a sold-out event/category queue. Body: `{ "eventId": "uuid", "category": "PREMIUM" }`. |
| `GET /waitlist/my` | Authenticated | List the caller's entries and active offer details. |
| `GET /waitlist/event/:eventId` | Authenticated | Read the caller's entries for an event. |
| `DELETE /waitlist/event/:eventId` | Authenticated | Leave a waiting category; body includes `category`. |
| `DELETE /waitlist/:id` | Authenticated | Cancel an owned waiting entry. |
| `GET /qr/:bookingId/qr` | Authenticated | Generate a signed QR image for a booking. |
| `GET /qr/:bookingId/verify?token=...` | Public | Validate a signed ticket and record verification. |

Promoted offers are limited by `WAITLIST_OFFER_TTL_MINUTES`; the booking URL includes the offer ID, and the authenticated waitlist endpoint verifies the current active offer.

## Organizer, admin, notifications, and other features

| Method and path | Access | Purpose |
|---|---|---|
| `GET /dashboard/organizer` | Organizer/Admin | Booking, occupancy, and revenue dashboard. |
| `GET /organizer/events` | Organizer | List owned events. |
| `GET /organizer/events/:id` | Organizer | Read event seats and occupancy. |
| `GET /organizer/movies` | Organizer | List owned movies. |
| `GET /organizer/revenue` | Organizer | Confirmed revenue totals and per-event breakdown. |
| `GET /dashboard/admin` | Admin | Administrative dashboard data. |
| `GET /admin/users` | Admin | List users. |
| `PATCH /admin/users/:id/role` | Admin | Change a permitted user role. |
| `DELETE /admin/users/:id` | Admin | Delete a non-admin user. |
| `GET /admin/bookings` | Admin | List bookings. |
| `GET /admin/audit-logs` | Admin | Read audit logs. |
| `GET /notifications` | Authenticated | List notifications. |
| `GET /notifications/unread-count` | Authenticated | Read unread count. |
| `PATCH /notifications/:id/read` | Authenticated | Mark one notification read. |
| `PATCH /notifications/read-all` | Authenticated | Mark all notifications read. |
| `GET /search?q=...` | Public | Search movies/events/venues. |
| `GET /scraper/movies?city=...` | Public | Read cached/external movie listings. |
| `GET /scraper/events?city=...` | Public | Read cached/external event listings. |
| `GET /scraper/movie-details?city=...&event_code=...` | Public | Read an external listing detail. |
| `POST /scraper/import-scraper-movie` | Organizer | Import a listing as local movie/event/venue data. |
| `POST /scraper/refresh-cache` | Organizer | Refresh cached scraper listings. |
| `GET /reviews/movie/:movieId` | Public | Read movie reviews. |
| `POST /reviews/movie/:movieId` | Authenticated | Create a review. |
| `PUT /reviews/:id` | Authenticated | Update an owned review. |
| `DELETE /reviews/:id` | Authenticated | Delete an owned review. |
| `GET /coupons` | Admin | List coupons. |
| `POST /coupons` | Admin | Create a coupon. |
| `PUT /coupons/:id` | Admin | Update a coupon. |
| `DELETE /coupons/:id` | Admin | Delete a coupon. |
| `POST /coupons/validate` | Authenticated | Validate a coupon. |
| `GET /admin/config` | Admin | Read system configuration. |
| `PUT /admin/config` | Admin | Update a setting. |
| `GET /admin/email-config` | Admin | Read configured email-provider status. |
| `POST /admin/test-email` | Admin | Send a diagnostic email. |
| `GET /health` | Public | Health check (full path: `/api/health`). |

The source route definitions are under [backend/src/modules/](./backend/src/modules/) and [backend/src/routes/index.js](./backend/src/routes/index.js).
