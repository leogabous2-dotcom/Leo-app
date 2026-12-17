# Leo's Team Leader & Budget API

REST API for the mobile PWA. Node 20+, TypeScript, Fastify, PostgreSQL, Drizzle ORM, Zod.
Implements `../backend-spec/schema.sql` and `../backend-spec/api-contract.md`.

## Run locally

```bash
cd api
cp .env.example .env          # set SESSION_SECRET and SEED_PASSWORD
docker compose up -d          # Postgres 17 on localhost:5432 (creates leo_app and leo_app_test)
npm install
npm run migrate               # applies drizzle/ migrations (includes CREATE EXTENSION pgcrypto, citext)
npm run seed                  # owner from SEED_EMAIL/SEED_PASSWORD + default categories
npm run dev                   # http://localhost:3000/api/v1
```

Without Docker: point `DATABASE_URL` at any PostgreSQL 15+ server.

Production: `npm run build && npm run migrate && npm run seed && npm start`.
In production `SESSION_SECRET` (>= 32 chars) is required and the session cookie is `Secure`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start with reload (tsx watch) |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run compiled server |
| `npm run migrate` | Apply Drizzle migrations |
| `npm run seed` | Create owner user + default categories (idempotent) |
| `npm run openapi` | Regenerate `openapi.json` |
| `npm test` | Integration tests (vitest) against `TEST_DATABASE_URL` |
| `npm run db:generate` | Generate a new migration after editing `src/db/schema.ts` (re-add the extension lines if regenerating 0000) |

Default categories: expense Mat, Restaurang, Transport, Boende, Hälsa, Nöje, Övrigt; income Lön. API error messages are in Swedish; error `code` values stay English. No shift templates are seeded.

## API

- Base path `/api/v1`. OpenAPI 3.1 spec: `GET /api/v1/openapi.json`, also written to `api/openapi.json`.
- `GET /health` (no auth) returns `{ "status": "ok" }`.
- Auth: `POST /auth/login` sets the `sid` cookie (httpOnly, SameSite=Lax, Secure in production) containing a random token. The server stores only its SHA-256 in `sessions`. Sessions expire after 30 days of inactivity, and at most 90 days after login. Login revokes a session cookie presented with it. `POST /auth/logout` revokes the current session; `POST /auth/logout-all` revokes all of the user's sessions. `npm run sessions:cleanup` deletes expired sessions.
  All other routes, including `GET /auth/me`, need it. `POST /auth/logout` clears it.
- Every query is scoped to the logged-in owner.
- JSON is camelCase; money is integer `amountMinor` (öre); timestamps are ISO 8601 UTC; dates are `YYYY-MM-DD`.
- Lists: `?limit=` (1-200, default 50) and `?cursor=`, returning `{ items, nextCursor }`.
- Errors: `{ error: { code, message, fields? } }`. 422 for validation, 401 unauthenticated, 404 not found/not owned, 409 conflicts.
- Timestamps in responses are UTC with milliseconds, e.g. `2026-12-17T08:00:00.000Z`.
- `/today` and `/summary` default to the current day/month in Europe/Stockholm. Range filters (`from`, `to`, `dueFrom`, `dueTo`)
  accept a timestamp or a `YYYY-MM-DD` date, which means that day in Europe/Stockholm (both ends inclusive).
  `from`/`to` on events and shifts select items that overlap the range.
- Employees are never hard-deleted: `DELETE /employees/:id` (204) and `POST /employees/:id/archive` set `active=false`.
- `DELETE /categories/:id` archives the category if transactions or budgets reference it, otherwise deletes it.
- Cross-site writes that send an `Origin` header from another site are rejected (403) unless the origin is listed in `CORS_ORIGIN`.

## Tests

`npm test` connects to `TEST_DATABASE_URL` (default `postgres://postgres:postgres@localhost:5432/leo_app_test`),
creates the database if needed, drops and recreates the `public` schema, runs the migrations, and runs the suite.
It needs a Postgres role that can create databases.

## Deployment

See [`../DEPLOY.md`](../DEPLOY.md): Dockerfile (`api/Dockerfile`), `dist/start.js` entrypoint (migrations, optional seed, server), `docker-compose.prod.yml`, env vars and same-origin mode via `WEB_DIST_DIR`.
