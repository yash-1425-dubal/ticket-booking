# Ticket Booking System

A full-stack ticket booking platform with real-time seat selection, waitlist management, QR ticket verification, and email notifications. Supports movies, concerts, theater shows, and events with role-based access for customers, organizers, and administrators.

## Live Demo

| Environment | URL |
|-------------|-----|
| **Frontend (Vercel)** | [https://ticket-booking-wheat-mu.vercel.app](https://ticket-booking-wheat-mu.vercel.app) |
| **Backend (Render)** | [https://ticket-booking-ckvl.onrender.com](https://ticket-booking-ckvl.onrender.com) |

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 16, React 19, TypeScript, TailwindCSS 3 |
| Backend | Node.js, Express 5 |
| Database ORM | Prisma 7 with PostgreSQL adapter |
| Database | PostgreSQL 16 |
| Cache / Distributed Locks | Redis 7 (ioredis) |
| Background Jobs | BullMQ (email, waitlist expiry, seat cleanup) |
| Real-time | Socket.IO (seat updates, notifications) |
| Authentication | JWT (access + refresh token rotation) |
| Payments | Razorpay Checkout, restricted to test keys |
| Validation | Zod 4 |
| Testing | Jest + Supertest |

## Features

### Role-Based Access
- **Customer**: Browse events, select seats, book tickets, manage bookings, join waitlists, leave reviews.
- **Organizer**: Create/manage movies and events, view dashboards with revenue/occupancy analytics, import events from BookMyShow scraper.
- **Admin**: Manage users, venues, coupons; view system-wide audit logs and booking data.

### Interactive Seat Map
- Visual grid layout with Premium, Standard, and Economy row bands configurable per venue.
- Real-time availability with color-coded seat states: available, held (by other), selected, booked.
- Max 10 seats per hold. Frontend countdown timer from hold expiry.

### Seat Holding with TTL
- Seats are held for a configurable period (default 10 minutes) after selection.
- `heldUntil` is stored in PostgreSQL and is authoritative; Redis expiry keys are only a cache.
- BullMQ recurring job (every 30s) and a Node.js `setInterval` fallback scan release expired holds conditionally.

### Concurrency Protection
- **Database conditional updates** -- a seat can transition from `AVAILABLE` to `HELD` only once, including when Redis is unavailable.
- **Prisma transactions** -- multi-seat holds and bookings roll back as a batch if any seat fails validation.
- **Expiry-aware booking** -- a customer can book only seats still held by them and before `heldUntil`.
- **Redis distributed locks** -- reduce cross-instance contention when Redis is configured; database conditions provide correctness.
- **Idempotency keys** -- stored in the database with 24-hour expiry; duplicate creation requests return cached responses instead of creating duplicates.
- `version` increments on seat transitions for change tracking; it is not the concurrency predicate.

### Waitlist Management
- FIFO queue per event + seat category; joining is allowed when no seats in that category remain available.
- Automatic promotion when seats become available via cancellation or hold expiry.
- Each offer stores its seat ID and its own expiry (default 15 minutes), separate from the ordinary seat-hold TTL.
- Promoted customers can recover their active offer from `/waitlist/my`, including after opening the link from email.
- Cascading promotion: expiry marks the current entry and attempts to offer the seat to the next waiting user.

### Payment processing
- Checkout orders are created server-side in INR from the customer's active seat holds.
- The backend verifies Razorpay's HMAC signature and confirms the provider reports a captured payment before booking seats.
- Live Razorpay keys are rejected; only `rzp_test_` keys are accepted, so checkout cannot charge real money.
- If payment succeeds but seat confirmation fails, the backend requests a refund. Cancelling a Razorpay booking also requests a refund.
- Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` on the backend to enable the sandbox. Without them, the API reports that checkout is unavailable.

### QR Ticketing
- HMAC-SHA256 signed QR tokens prevent forgery.
- The signed ticket QR is attached to the confirmation email and verifiable at the venue via a public endpoint.
- Verification is logged in the `TicketVerification` table for audit.

### Email Notifications
- BullMQ-backed background email queue, with direct provider fallback when Redis is unavailable.
- Providers supported: Resend, Brevo, SMTP, and Ethereal for development.
- Templates: booking confirmation, cancellation, waitlist promotion, waitlist expiry, password reset, email verification.
- Ethereal.email fallback for development when no credentials configured.

### Real-Time Updates
- Socket.IO rooms: `event:<eventId>` for seat status changes, `user:<userId>` for personal notifications.
- Events: `seatHeld`, `seatReleased`, `seatBooked`, `bookingCancelled`, `waitlistPromoted`, `notification`.

### Search
- Full-text search across movie titles, descriptions, categories, venue names, and cities.
- City filter support.

### Coupon System
- Admin-managed discount codes with percentage or fixed-amount discounts.
- Usage limits, minimum booking amounts, and expiration dates.

### Reviews & Ratings
- Customers can rate and review movies (one review per user per movie).
- Aggregate ratings shown with review count.

### Scraper Integration (BookMyShow / Parse API)
- Fetch now-showing movies and events from external API with DB caching.
- Import scraped data as movies/events/venues directly into the system.
- Configurable cache TTL (30 minutes) and manual refresh.

## Prerequisites

- **Node.js** 20.19+ (22 LTS recommended)
- **PostgreSQL** 16+
- **Redis** 7+ (optional -- queue/rate-limiting fallback to in-memory)
- **npm** 9+

## Quick Start

### 1. Clone the repository

```bash
git clone <repo-url>
cd ticket-booking
```

### 2. Install dependencies

```bash
# Backend
cd backend
npm install
npx prisma generate

# Frontend
cd ../frontend
npm install
```

### 3. Set up environment variables

```bash
cp .env.example backend/.env
```

Run from the `ticket-booking/` project directory. Edit `backend/.env` with your database URL, distinct JWT secrets, frontend URL, and email credentials (see reference table below).

### 4. Start infrastructure (PostgreSQL + Redis)

Using Docker Compose:

```bash
cd ..
docker compose up -d postgres redis
```

### 5. Run database migrations and optionally seed local demo data

```bash
cd backend
npx prisma migrate dev
npm run prisma:seed
```

Seed only a local development database. The script creates test users and event data with fixed development passwords documented in `backend/prisma/seed.js`. Never seed production; Render runs migrations only and does not create demo users automatically.

### 6. Start the backend

```bash
cd backend
npm run dev
```

Backend starts at http://localhost:4000.

### 7. Start the frontend

Open a new terminal:

```bash
cd frontend
npm run dev
```

Frontend starts at http://localhost:3000.

### 8. Background workers

The backend server starts BullMQ workers when Redis is available. `npm run worker:bullmq` is available when deploying workers as a separate process.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `4000` | Backend server port |
| `DATABASE_URL` | (required) | PostgreSQL connection string |
| `JWT_SECRET` | (required) | Secret key for signing access tokens |
| `JWT_REFRESH_SECRET` | (required) | Secret key for signing refresh tokens |
| `FRONTEND_URL` | `http://localhost:3000` | Frontend URL (used for CORS and email links) |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string |
| `RESEND_API_KEY` | (empty) | Resend API key for email (production) |
| `RESEND_FROM_EMAIL` | (empty) | Verified sender email in Resend |
| `BREVO_API_KEY` | (empty) | Brevo transactional email API key |
| `RAZORPAY_KEY_ID` | (empty) | Razorpay sandbox key ID; must start with `rzp_test_` |
| `RAZORPAY_KEY_SECRET` | (empty) | Razorpay sandbox secret; never expose to frontend |
| `SMTP_HOST` | `smtp.gmail.com` | SMTP server host (fallback) |
| `SMTP_PORT` | `587` | SMTP server port (fallback) |
| `SMTP_USER` | (empty) | SMTP authentication username (fallback) |
| `SMTP_PASS` | (empty) | SMTP authentication password (fallback) |
| `EMAIL_FROM` | `noreply@ticketbooking.com` | From address for outgoing emails |
| `BULLMQ_JOB_ATTEMPTS` | `3` | Max retry attempts for BullMQ jobs |
| `BULLMQ_BACKOFF_DELAY_MS` | `5000` | Delay between BullMQ job retries |
| `SEAT_HOLD_TTL_MINUTES` | `10` | Duration a seat remains held before release |
| `WAITLIST_OFFER_TTL_MINUTES` | `15` | Duration a promoted waitlist offer stays valid |
| `LOG_LEVEL` | `info` | Logging verbosity |
| `PARSE_API_KEY` | (empty) | API key for BookMyShow scraper (Parse.bot) |
| `PARSE_BASE_URL` | (empty) | Base URL for BookMyShow scraper API |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000/api` in development | Backend API base URL; required for production frontend deployments |
| `NEXT_PUBLIC_WS_URL` | `http://localhost:4000` in development | Backend Socket.IO URL; set for production real-time seat updates |

The backend exits before listening if `DATABASE_URL` is missing or is not a PostgreSQL URL, or if either JWT secret is missing. In production, set `FRONTEND_URL` and provide distinct, randomly generated JWT secrets of at least 32 characters. The frontend does not fall back to `localhost` in production: configure its public API and WebSocket URLs in the deployment environment.

## Architecture Overview

### Backend Module Structure

```
backend/src/
  config/         -- Environment, Prisma client, Redis client
  middleware/     -- Auth (JWT), RBAC, rate limiting, validation, idempotency
  modules/        -- Feature modules (auth, movies, venues, events, seats,
  |                  bookings, waitlist, admin, dashboard, notifications,
  |                  qr, coupons, reviews, search, scraper)
  queues/         -- BullMQ connection, queue definitions, workers (email,
  |                  waitlist expiry, seat cleanup), fallback cron
  sockets/        -- Socket.IO initialization and room management
  routes/         -- Central Express router mounting all module routes
  utils/          -- ApiError, response helpers, Redis distributed locks,
                     audit log helper, async handler
```

Each module follows the same pattern: `*.routes.js` (HTTP routing + middleware wiring), `*.controller.js` (thin request/response handling), `*.service.js` (business logic), `*.validation.js` (Zod schemas).

### Frontend Pages

```
frontend/src/app/
  page.tsx                -- Landing page
  movies/page.tsx         -- Browse all movies/events
  movies/[id]/page.tsx    -- Movie detail with event list
  movies/[id]/book/       -- Seat selection and booking page
  bookings/page.tsx       -- User booking history
  bookings/[id]/page.tsx  -- Single booking detail
  bookings/[id]/cancel/   -- Booking cancellation
  ticket/[bookingId]/     -- QR ticket display
  waitlist/page.tsx       -- User waitlist entries
  notifications/page.tsx  -- Notification center
  login/page.tsx          -- Login form
  register/page.tsx       -- Registration form
  forgot-password/page.tsx
  reset-password/[token]/
  verify-email/page.tsx
  profile/page.tsx        -- User profile and settings
  admin/dashboard/        -- Admin analytics dashboard
  admin/users/            -- User management
  admin/venues/           -- Venue management
  organizer/dashboard/    -- Organizer analytics
  organizer/events/       -- Event management
  organizer/movies/       -- Movie management
  movies/scraper/[...]/   -- BookMyShow scraper import UI
```

## Key Technical Flows

### Seat Hold & TTL Mechanism

1. **User selects seats** → clicks "Hold" → `POST /api/events/:eventId/seats/hold`.
2. The backend runs a transaction and conditionally updates each seat only if it still has `status=AVAILABLE`.
3. Each claimed row records `status=HELD`, `heldBy`, `heldAt`, `heldUntil`, and increments `version`.
4. Redis locks/TTL keys provide coordination and caching when available; the database conditional write remains the correctness guard.
5. The response includes `{ heldSeats, expiresAt, ttlMs }`, and the frontend starts a countdown.

**Concurrency Prevention**
- Database conditional transitions prevent two requests from claiming the same seat, including without Redis.
- Multi-seat operations run in transactions so a conflict rolls back the full batch.
- Booking requires each seat to remain held by that customer and not be past `heldUntil`.
- Redis per-seat locks reduce contention across instances when configured; `version` increments for change tracking only.

**TTL Expiration**
- BullMQ scheduler (when Redis is available) and a 30-second fallback scan release expired rows.
- Cleanup uses conditional updates so it cannot overwrite a booking or a refreshed hold.
- Released seats are broadcast through Socket.IO; an eligible waitlist entry can be promoted.

### Waitlist Auto-Assignment Flow

**Joining Waitlist**
```
Customer requests a category with no AVAILABLE seats
    ↓
Create WaitlistEntry: status=WAITING, position=MAX(position)+1
    ↓
Return queue position; notify customer
```

**Seat Freed (Cancel or Hold Expiry)**
```
Seat becomes AVAILABLE
    ↓
promoteWaitlist(eventId, seatId) called
    ↓
Find first WAITING entry for seat.category by position and creation time
    ↓
Transaction: seat → HELD for that user; entry records seat ID and 15-minute expiry
    ↓
Notify via Socket.IO, email link with offer ID, and Notification table
    ↓
BullMQ delayed expiry plus database cleanup fallback
```

**Offer Expiry**
```
If user doesn't book before the stored offer deadline:
    ↓
    Seat → AVAILABLE with a conditional database update
    ↓
    WaitlistEntry → EXPIRED
    ↓
    Notify user; active offers are returned only to their owner
    ↓
    Attempt to promote the next customer
```

### Time-Limited Offer Handling

| Component | Duration | Purpose |
|-----------|----------|---------|
| **Seat Hold TTL** | 10 minutes by default | Customer selection hold |
| **Waitlist Offer TTL** | 15 minutes by default | Separate hold for a promoted customer |
| **Access Token** | 15 minutes | JWT expiry, auto-refresh via refresh token |
| **Refresh Token** | 7 days | Long-lived, rotates on use |
| **Cleanup Scan** | Every 30s | Database fallback for expired holds and offers |

## Deployment

### Render (Backend + PostgreSQL + optional Redis)
1. Create a PostgreSQL database and optional Redis instance.
2. Add the backend service with root directory `ticket-booking/backend`.
3. Set `DATABASE_URL`, distinct secure JWT secrets, `FRONTEND_URL`, optional `REDIS_URL`, and an email-provider configuration.
4. Use the backend `npm start` command, which validates environment variables and applies Prisma migrations before starting the API.

### Vercel (Frontend)
1. Import GitHub repo → Root: `ticket-booking/frontend`
2. Variables: `NEXT_PUBLIC_API_URL=https://ticket-booking-ckvl.onrender.com/api`, `NEXT_PUBLIC_WS_URL=https://ticket-booking-ckvl.onrender.com`
3. Deploy

## Testing Checklist

- [ ] Register/Login → JWT tokens stored
- [ ] Browse movies → select event → seat map loads
- [ ] Select seats → Hold → countdown starts (10 min)
- [ ] Hold expires → seats released → alert shown
- [ ] Confirm booking → instant QR in response (no 2nd API call)
- [ ] Cancel booking → instant → waitlist promoted
- [ ] Join waitlist → instant → promotion email sent
- [ ] QR scan → `/ticket/:id` shows verified

## Project Structure

```
ticket-booking/
├── backend/
│   ├── prisma/schema.prisma      # DB schema
│   ├── src/
│   │   ├── config/               # env, prisma, redis
│   │   ├── middleware/           # auth, validation, idempotency
│   │   ├── modules/
│   │   │   ├── auth/             # JWT, register, login
│   │   │   ├── bookings/         # booking service/controller
│   │   │   ├── seats/            # hold, release, cleanup
│   │   │   ├── waitlist/         # join, promote, expire
│   │   │   ├── qr/               # QR generate/verify
│   │   │   └── ...
│   │   ├── queues/               # BullMQ workers (email, waitlist)
│   │   ├── sockets/              # Socket.IO real-time
│   │   ├── utils/                # ApiError, redisLock, etc.
│   │   ├── app.js                # Express app
│   │   └── server.js             # Entry point
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── app/                  # Next.js App Router pages
│   │   ├── components/           # SeatMap, UI components
│   │   ├── lib/                  # api client, auth context, socket
│   │   └── ...
│   └── package.json
└── README.md
```

## Key Features Implemented

| Feature | Status | Notes |
|---------|--------|-------|
| JWT Auth (access + refresh) | ✅ | Auto-refresh on 401 |
| Seat hold with TTL | ✅ | Persisted deadline, 10 min default, scheduler and database fallback |
| Concurrency protection | ✅ | Conditional database updates; Redis locks are an optimization |
| Waitlist with promotion | ✅ | Category FIFO, offer-specific deadline and cascading expiry |
| Signed QR confirmation | ✅ | Returned in response and attached to email |
| Real-time seat updates | ✅ | Socket.IO |
| Email delivery | ✅ | BullMQ with Resend, Brevo, SMTP, or development fallback |
| Queue dashboard | ✅ | Bull Board at `/admin/queues` |
| Idempotent bookings | ✅ | Header-based |
| Audit logging | ✅ | All critical actions |

## License

MIT License - © 2026 Yash Dubal