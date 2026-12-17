# Deploying Leo's app (API + Postgres, optionally the web app)

Host-agnostic: anything that runs a Docker container (or Node 24 directly) plus a PostgreSQL 15+ database.
The repo layout is `api/` and `web/` side by side. `web/` is the React + Vite PWA.

## Two ways to put web/ and api/ together

1. **Same origin (recommended).** Build `web/`, copy `web/dist` into the API image as `/app/web-dist`, and set
   `WEB_DIST_DIR=/app/web-dist`. The API serves the app at `/` with an SPA fallback (everything except `/api` and `/health`),
   hashed `/assets/*` files as `immutable`, and `index.html`, the service worker and the manifest as `no-cache`.
   No CORS, and the session cookie is first-party. One service to deploy.
   In `api/Dockerfile`, uncomment `COPY web-dist ./web-dist` and copy the web build there before building,
   or build from the repo root with a small wrapper Dockerfile once `web/` exists.
2. **Separate origins.** Deploy `web/` as static hosting and the API elsewhere. Set `CORS_ORIGIN` on the API to the web origin
   (comma-separated list, https in production). Cross-site cookies need `SameSite=None`, which this API does not use
   (it uses `SameSite=Lax`), so separate origins only work if both are on the same site. Prefer option 1 or a reverse proxy
   that serves `/api` from the web origin.

### Build note for when web/ exists (`build:all`)

```bash
# from the repo root, once web/ exists
npm --prefix web ci && npm --prefix web run build      # outputs web/dist
npm --prefix api ci && npm --prefix api run build      # outputs api/dist
# same-origin image:
rm -rf api/web-dist && cp -r web/dist api/web-dist
docker build -t leo-app ./api                           # with the COPY web-dist line enabled
```
The repository root `Dockerfile` does this in one image and sets `WEB_DIST_DIR=/app/web-dist`.
`render.yaml` deploys that image with a managed Postgres database (`leo-app-db`).
A root `package.json` script `build:all` runs the two builds; nothing in the API depends on it.

## Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | yes in prod | `production` enables Secure cookies and strict config checks |
| `DATABASE_URL` | yes in prod | `postgres://user:pass@host:5432/db?sslmode=require`. `sslmode`: `disable`, `require` (TLS, no cert check), `verify-full` (TLS + cert check). `DATABASE_SSL_CA` can hold a PEM CA |
| `SESSION_SECRET` | yes in prod | at least 32 random chars: `openssl rand -hex 32`. Startup fails in production if missing, short or a placeholder |
| `PORT` | no | default 3000 (many hosts set it) |
| `CORS_ORIGIN` | separate origins only | comma-separated https origins. `*` is rejected in production |
| `TRUST_PROXY` | behind a proxy | `true`, a hop count, or proxy IPs. Default: true in production |
| `WEB_DIST_DIR` | same-origin mode | path to the built web app |
| `COOKIE_SECURE` | no | defaults to true in production; `false` is rejected in production |
| `SEED_ON_START` | first run | `true` runs the idempotent seed at startup |
| `SEED_EMAIL`, `SEED_PASSWORD` | with seeding | Leo's login. Password must be at least 12 chars in production |
| `SEED_NAME` | no | default `Leo` |
| `SESSION_TTL_DAYS`, `SESSION_ABSOLUTE_DAYS` | no | defaults 30 (sliding) and 90 (absolute) |

The server refuses to start in production with an unsafe config and prints `Config error: ...`.

## Run with Docker Compose

```bash
export POSTGRES_PASSWORD=... SESSION_SECRET=$(openssl rand -hex 32)
SEED_ON_START=true SEED_EMAIL=leo@example.com SEED_PASSWORD=... \
  docker compose -f docker-compose.prod.yml up -d --build
```
The API container runs migrations on every start, seeds if `SEED_ON_START=true`, then starts the server.
Health: `GET /health` (checks the database, 503 if unreachable). The image has a Docker `HEALTHCHECK` on it.

Without Docker: `cd api && npm ci && npm run build && node dist/start.js` with the same env vars.

## First-run seeding

Set `SEED_ON_START=true`, `SEED_EMAIL` and `SEED_PASSWORD`, start once, then set `SEED_ON_START=false` and remove `SEED_PASSWORD`.
The seed is idempotent: it creates the owner only if missing (it never changes an existing password) and ensures the Swedish
default categories exist (Mat, Restaurang, Transport, Boende, Hälsa, Nöje, Övrigt, Lön). It also renames older English defaults in place.
Alternatively run it once: `node dist/db/seed.js` (needs `SEED_EMAIL` and `SEED_PASSWORD`).

## Managed Postgres options

Any managed PostgreSQL 15+ works: Neon, Supabase, Render, Railway, Fly Postgres, AWS RDS, Google Cloud SQL, Azure.
Use the provider's connection string as `DATABASE_URL`, usually with `?sslmode=require`. Allow the API host to connect
(some providers restrict by IP). The DB user needs permission to create the `pgcrypto` and `citext` extensions on first migration
(most managed providers allow this; otherwise create them once as admin).

## Phone only (GitHub Pages, no server)

`.github/workflows/deploy-pages.yml` builds `web/` with `VITE_STORAGE_MODE=local` and `VITE_BASE_PATH=/Leo-app/` and deploys `web/dist` with GitHub Pages. The same build is committed under `docs/` (with `docs/.nojekyll`). The site is https://leogabous2-dotcom.github.io/Leo-app/. Data never leaves the phone (`localStorage`). The gear on Idag opens Säkerhetskopia: “Sparat lokalt på den här enheten.”, Exportera data and Importera data. Import confirms with “Ersätt all data på den här enheten?” before replacing the phone’s data. A copy of `index.html` is written to `404.html` so a refresh on `/Leo-app/team` still opens the app. Leave `VITE_STORAGE_MODE` unset to keep the `/api/v1` client for the Docker/Render deploy.

## Backups (pg_dump cron)

Daily compressed dump, keeping 14 days, from any machine with `pg_dump` 17 and access to the database:

```cron
15 3 * * * DATABASE_URL=postgres://... /path/to/backup.sh >> /var/log/leo-backup.log 2>&1
```

`backup.sh`:
```bash
#!/usr/bin/env bash
set -euo pipefail
DIR=${BACKUP_DIR:-/var/backups/leo-app}
mkdir -p "$DIR"
pg_dump --format=custom --no-owner "$DATABASE_URL" > "$DIR/leo-app-$(date +%F-%H%M).dump"
find "$DIR" -name 'leo-app-*.dump' -mtime +14 -delete
```
Copy backups off the host (object storage). Restore: `pg_restore --clean --no-owner -d "$DATABASE_URL" file.dump`.
Many managed providers also offer automated backups / point-in-time recovery; enable them as well.
