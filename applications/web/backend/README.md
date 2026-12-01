# CityPulse API Backend

> **Note:** This file covers the technical stack only: setup, configuration and modules. For the system flow, from camera image to slot occupancy, plate reading and traffic, see [OVERVIEW.md](OVERVIEW.md).

NestJS backend service for the CityPulse platform. It powers authentication, role-based access control, parking lots, cameras, bookings, payments, traffic and the link to the AI service, for the web portal and the Android app.

## Latest Updates

The backend now includes:

- JWT-based authentication with login, rotating refresh tokens, logout, password change and emailed reset code
- Permission-aware guards for protected routes
- Parking lots, slots, cameras and vehicle rates; lot photos kept in object storage
- Bookings: price quote, booking, check-in, extend, check-out with overstay, automatic clean-up
- Payments: payment start, signed gateway callback, payment history
- AI link: a scheduler reads every camera for slot occupancy, plate reading and a plate check against the booking
- Traffic status from the Google Routes API
- Security: rate limits, CORS allow list, security headers, upload type and size checks
- Health check at `/health`
- Swagger API documentation at `/docs`

## Tech Stack

- Node.js 22
- NestJS 11
- TypeScript
- Prisma 7
- PostgreSQL
- OpenAPI

## Prerequisites

- Node.js 22+
- npm
- PostgreSQL database

## Getting Started

1. Install dependencies

```bash
npm install
```

2. Create environment file

```bash
cp .env.example .env
```

3. Update the values in `.env` with your database and JWT configuration.

4. Generate Prisma client and run migrations

```bash
npx prisma generate
npx prisma migrate dev
```

5. Start the development server

```bash
npm run start:dev
```

The API will be available at:

- http://url
- Swagger UI: http://url/docs
- OpenAPI JSON: http://url/docs-json

** Please contact team for the live URL

## API Documentation (Swagger)

The backend exposes interactive Swagger documentation through NestJS Swagger.

- Open the Swagger UI at http://ur/docs
- Review the generated OpenAPI schema at http://url/docs-json
- Use the Authorize button in Swagger UI to test protected endpoints with a Bearer token
- Authentication endpoints such as login and refresh are exposed under the `/auth` route group

This documentation is configured in the NestJS bootstrap file and supports bearer-auth setup for protected routes.

## Available Scripts

| Command               | Description                                                             |
| --------------------- | ----------------------------------------------------------------------- |
| `npm run start:dev`   | Start the app in watch mode                                             |
| `npm run start:debug` | Start in debug mode                                                     |
| `npm run build`       | Build the NestJS application                                            |
| `npm run build:prod`  | Install dependencies, generate Prisma client, run migrations, and build |
| `npm run start:prod`  | Start the built application                                             |
| `npm run lint`        | Run ESLint                                                              |
| `npm run test`        | Run unit tests                                                          |
| `npm run test:e2e`    | Run end-to-end tests                                                    |

## Environment Variables

The backend reads the following values from `.env`:

- `DATABASE_URL` – PostgreSQL connection string
- `DIRECT_URL` – direct database URL for Prisma migrations
- `JWT_SECRET` – access token signing secret
- `JWT_REFRESH_SECRET` – refresh token signing secret
- `JWT_EXPIRES_IN` – access token lifetime
- `AI_INFERENCE_URL` – base URL of the AI inference service
- `AI_API_TOKEN` – bearer token used when calling the AI service
- `INFERENCE_INTERVAL_MS` – how often the scheduler reads the cameras
- `CAMERA_CONCURRENCY` – cameras read at the same time (defaults to `3`)
- `DEMO_VIDEO` – use the shared demo video for cameras without a picture (defaults to `true`)
- `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` – S3-compatible object storage
- `STORAGE_PHOTO_BUCKET` – bucket for lot photos (defaults to `parking-space-previews`)
- `GOOGLE_ROUTES_API_KEY`, `TRAFFIC_SLOW_RATIO`, `TRAFFIC_JAM_RATIO` – traffic status
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` – email for password reset
- `BOOKING_JOB_INTERVAL_MS` – how often booking clean-up runs
- `JOB_TOKEN` – secret for the booking job endpoint called by an outside scheduler
- `PAYMENT_WEBHOOK_SECRET` – checks the payment gateway callback
- `CORS_ORIGINS` – allowed origins for CORS
- `PORT` – server port (defaults to `3001`)

## Prisma

Useful commands:

```bash
npx prisma generate
npx prisma migrate dev
npx prisma migrate deploy
```

## Project Structure

```text
backend/
├── prisma/
│   ├── schema.prisma        # 23 tables, 18 enums
│   └── migrations/          # 8 migrations
├── src/
│   ├── auth/                # login, tokens, roles and permissions
│   ├── users/               # user accounts
│   ├── profiles/            # owner, driver and authority profiles
│   ├── admin/               # admin actions, lot approval
│   ├── spaces/              # lots, slots, cameras, photos, AI scheduler, plate check
│   ├── bookings/            # bookings, check-in and check-out, clean-up job
│   ├── payments/            # payments and gateway callback
│   ├── traffic/             # traffic status
│   ├── mail/                # email sending
│   ├── prisma/              # Prisma module/service
│   ├── generated/prisma/    # generated Prisma client
│   ├── app.module.ts
│   └── main.ts
├── test/                    # end-to-end tests
├── docs/                    # slides, ERD, system architecture, demo videos
├── uploads/                 # older lot photos kept on disk
├── .env.example
├── package.json
└── tsconfig.json
```

## Part of

CityPulse: Intelligent Parking & Traffic Control Platform

---

**README Updated:** 2026-12-02
