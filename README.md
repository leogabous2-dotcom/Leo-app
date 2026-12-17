# Leo

Private Swedish PWA for one team leader: today's tasks and shifts, the team schedule, notes, and a personal budget in SEK. The UI is `sv-SE` (Monday-first weeks, 24-hour time, Europe/Stockholm). Money is integer öre (`amountMinor`).

```
api/     Fastify + Postgres REST API
web/     React + Vite PWA
```

Design: [`design/spec.md`](design/spec.md). API: [`backend-spec/api-contract.md`](backend-spec/api-contract.md) and [`api/openapi.json`](api/openapi.json). Deploy: [`DEPLOY.md`](DEPLOY.md) and [`render.yaml`](render.yaml).

## Local development

Postgres 17 (the API also runs on 15+):

```bash
cd api && docker compose up -d
cp .env.example .env
npm ci && npm run migrate && npm run seed && npm run dev
```

The API listens on port 3000. In another terminal:

```bash
cd web && npm ci && npm run dev
```

Vite serves the app at `http://localhost:5173` and proxies `/api` to `http://localhost:3000` without rewriting the Host header, so the session cookie stays first-party.

## Production

The root `Dockerfile` builds `web/` and `api/`, copies `web/dist` to `/app/web-dist`, and starts `node dist/start.js` (migrations, optional seed, then the server). The API serves the PWA at `/` and `/health`.

On Render, apply [`render.yaml`](render.yaml): a free web service (`leo-app`, Docker) and a free Postgres 17 database (`leo-app-db` / `leo_app`). Set `SEED_EMAIL` and `SEED_PASSWORD` (at least 12 characters) when the Blueprint asks. The free web service sleeps after inactivity and the free database expires after 30 days — move both off the free plan if Leo needs them to stay up.

## Phone, no server (GitHub Pages)

Pushing to `main` runs [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml). It builds `web/` with `VITE_STORAGE_MODE=local` and `VITE_BASE_PATH=/Leo-app/` and publishes `web/dist` to GitHub Pages:

https://leogabous2-dotcom.github.io/Leo-app/

There is no login and no database. Idag, Team, Anteckningar and Ekonomi stay in the phone's `localStorage`. On Ekonomi, under the private badge, a line says the data is on this device, and **Säkerhetskopia** at the bottom exports or imports a JSON file. Import asks `Ersätt all data på den här enheten?` before it replaces anything. In the repository, set Settings → Pages → Source to **GitHub Actions** once, before the first deploy. The default `npm --prefix web run build` (no `VITE_STORAGE_MODE`) still talks to `/api/v1`.

## Checks

```bash
npm --prefix web ci && npm --prefix web test && npm --prefix web run build
npm --prefix api ci && npm --prefix api run build && npm --prefix api test
```
