# syntax=docker/dockerfile:1
# Same-origin image: build web/ and api/, serve the PWA from the API.
# Build context is the repository root.

FROM node:24-slim AS web
WORKDIR /src
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci
COPY web ./web
RUN npm --prefix web run build

FROM node:24-slim AS api-build
WORKDIR /src
COPY api/package.json api/package-lock.json ./api/
RUN npm --prefix api ci
COPY api/tsconfig.json ./api/tsconfig.json
COPY api/src ./api/src
RUN npm --prefix api run build

FROM node:24-slim AS api-deps
WORKDIR /src
COPY api/package.json api/package-lock.json ./api/
RUN npm --prefix api ci --omit=dev && npm cache clean --force

FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    WEB_DIST_DIR=/app/web-dist
WORKDIR /app
COPY --from=api-deps /src/api/node_modules ./node_modules
COPY --from=api-build /src/api/dist ./dist
COPY api/package.json ./package.json
COPY api/drizzle ./drizzle
COPY --from=web /src/web/dist ./web-dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations, optional seed (SEED_ON_START=true), then the server.
CMD ["node", "dist/start.js"]
