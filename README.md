# Ticket Booking System

A full-stack booking platform for movie screenings and events. Customers can view a live seat map, hold seats for a limited time, book or cancel tickets, and join category-based waitlists. Organizers manage movies and event schedules; administrators manage venues and users.

## Live deployment

- **Frontend:** [ticket-booking-wheat-mu.vercel.app](https://ticket-booking-wheat-mu.vercel.app)
- **Backend:** [ticket-booking-ckvl.onrender.com](https://ticket-booking-ckvl.onrender.com)
- **Backend health:** [API health check](https://ticket-booking-ckvl.onrender.com/api/health)

The checkout uses Razorpay **test mode only**: live keys are rejected and no real charges are made. Configure `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` with Razorpay test credentials to run checkout. The app does not connect to BookMyShow seat inventory. Email delivery requires a configured email provider.

## Features

### Customers

- Register and sign in; browse, search, and filter movies/events by city.
- View event details and an interactive seat grid showing available, held, and booked seats.
- Hold up to 10 seats, see the hold countdown, confirm a booking, and view booking history.
- Cancel eligible bookings; released seats can be offered to the next matching waitlist customer.
- Join a waitlist by seat category, view queue status, and complete an active time-limited offer.
- Open a signed QR ticket and view notifications and profile settings.

### Organizers

- Register as an organizer and sign in.
- Create movies and schedule events with venue, start/end time, and prices by seat category.
- View booking counts and confirmed revenue by event, with occupancy and waitlist summaries.
- Optionally import external movie/event listings through the scraper integration.

### Administrators

- Create and manage venues, including row/seat counts and configurable Premium/Standard/Economy row bands.
- Manage users and organizer roles, review bookings and audit data, and configure supported system settings.
- Public registration cannot create administrator accounts.

### Booking reliability

- Database-conditional seat transitions and transactions prevent two customers from claiming the same available seat.
- Normal holds and waitlist offers have separate persisted expiry times.
- A 30-second cleanup scheduler releases abandoned holds; a database-backed interval continues cleanup without Redis.
- Seat changes are broadcast to event rooms with Socket.IO.
- Confirmed bookings receive a QR ticket with a signed booking reference; the same QR is attached to the confirmation email.
- Waitlist offers reserve a specific seat for the next eligible customer, notify them, and cascade to the next entry on expiry.

Other modules include coupons, reviews, notifications, audit logs, dashboards, email jobs, QR verification, and scraper caching.

## Technology

| Layer | Stack |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Backend | Node.js, Express |
| Database | PostgreSQL with Prisma |
| Coordination/jobs | Redis and BullMQ when configured; database cleanup fallback |
| Live updates | Socket.IO |
| Authentication | JWT access and refresh tokens with role-based middleware |
| Email | Resend, Brevo, SMTP, or Ethereal development inbox |
| Tests | Jest and Supertest |

## Local setup

Requirements: Node.js 20.19+ (or a supported newer release), npm, PostgreSQL, and optionally Redis. Docker Compose files are provided in `ticket-booking/`.

1. Install backend and frontend dependencies:

   ```powershell
   Set-Location ticket-booking\backend
   npm install
   npx prisma generate
   Set-Location ..\frontend
   npm install
   ```

2. From the `ticket-booking` directory, copy `.env.example` to `backend\.env` and set the database URL, distinct JWT secrets, frontend URL, and any email/Redis configuration.

3. Start PostgreSQL and Redis (Redis is optional for basic booking; it enables distributed locks and BullMQ jobs):

   ```powershell
   Set-Location ticket-booking
   docker compose up -d postgres redis
   ```

4. Apply migrations and optionally create local sample data:

   ```powershell
   Set-Location backend
   npx prisma migrate dev
   npm run prisma:seed
   ```

   Seeding is for a **local development database only**. It creates demo users and sample event data. Never run it against production. The Render deployment applies migrations and does not seed users automatically.

5. In separate terminals, start the API and frontend:

   ```powershell
   Set-Location ticket-booking\backend
   npm run dev
   ```

   ```powershell
   Set-Location ticket-booking\frontend
   npm run dev
   ```

   The frontend runs at `http://localhost:3000`; the API runs at `http://localhost:4000`.

## Configuration

The sample backend environment file is [ticket-booking/.env.example](./ticket-booking/.env.example). Important values:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Distinct signing secrets; use random values in production |
| `FRONTEND_URL` | Public frontend origin and email-link base |
| `REDIS_URL` | Optional Redis connection for cross-instance locks and BullMQ |
| `SEAT_HOLD_TTL_MINUTES` | Customer seat hold duration (default 10) |
| `WAITLIST_OFFER_TTL_MINUTES` | Waitlist offer duration (default 15) |
| `RESEND_API_KEY`, `BREVO_API_KEY`, or `SMTP_*` | Optional email provider credentials |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL` | Frontend API and Socket.IO URLs |

Do not commit real credentials. Production startup requires PostgreSQL and safe, distinct JWT secrets.

## Data model and key flows

- Venue capacity and category row bands are stored on `Venue`. Each scheduled event receives its own `Seat` rows with category, price, status, and hold timestamps.
- Booking creation checks that every requested seat is held by the customer and unexpired, then atomically marks seats booked and creates the booking record.
- Cancellation changes the booking status and releases its seats in one transaction before starting waitlist promotion.
- Waitlist records store their offered seat and deadline. Expiry is enforced both by delayed jobs and database cleanup.
- QR tokens are HMAC-signed; ticket verification checks the signature and booking status and records the verification.

See [SYSTEM_DESIGN.md](./ticket-booking/SYSTEM_DESIGN.md) for the design write-up, [API.md](./ticket-booking/API.md) for HTTP endpoints, [DB_SCHEMA.md](./ticket-booking/DB_SCHEMA.md) for the database model, and [docs/SETUP.md](./ticket-booking/docs/SETUP.md) for detailed setup instructions.

## Tests and builds

Run backend tests:

```powershell
npm --prefix ticket-booking\backend test
```

Build the frontend:

```powershell
npm --prefix ticket-booking\frontend run build
```

## Demo accounts

Local seed data includes Admin, Organizer, and Customer demo roles. Their email addresses and fixed development passwords are defined in [seed.js](./ticket-booking/backend/prisma/seed.js). These accounts are not automatically present in production, and the fixed passwords must never be used on a public deployment.

## Source layout

```text
ticket-booking/
  backend/
    prisma/       Prisma schema, migrations, and local seed
    src/modules/  auth, venues, movies, events, seats, bookings, waitlist, QR, and dashboards
    src/queues/   email, cleanup, and waitlist workers
    src/sockets/  live event updates
  frontend/
    src/app/      customer, organizer, and admin pages
    src/components/ shared UI, including the seat map
  docs/           setup, deployment, and architecture guides
  API.md
  DB_SCHEMA.md
  SYSTEM_DESIGN.md
```