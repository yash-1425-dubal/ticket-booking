# Ticket Booking System

A full-stack ticket booking application with a Next.js frontend, Express API, PostgreSQL, and real-time seat selection.

## Live Demo

- Frontend: https://ticket-booking-wheat-mu.vercel.app

## Demo Accounts

The backend seed script creates local demo accounts for these roles:

| Role | Demo email |
|---|---|
| Admin | `admin@ticketbook.com` |
| Organizer | `organizer@ticketbook.com` |
| Customer | `customer@ticketbook.com` |

To create them in a local development database, run `npm run prisma:seed` from `ticket-booking/backend`. The fixed development passwords are defined in `ticket-booking/backend/prisma/seed.js`; do not use them in production or run the seed script against the production database. Render deployments run database migrations but do not run the seed script, so these demo accounts are not automatically available on the live site.

See the [full project README](./ticket-booking/README.md) for setup, configuration, and deployment instructions.