# syntax=docker/dockerfile:1
#
# Multi-stage build for MSM Accounting Software.
#   build   -> installs deps once, builds the Vite SPA (dist/) and Next.js API (.next)
#   backend -> Next.js API runtime (also carries the Prisma CLI + seed tooling)
#   web     -> Caddy serving the SPA and reverse-proxying /api to the backend
#
# Debian slim (not Alpine) is used on purpose: Prisma, sharp and tesseract.js
# all ship native binaries that fight musl/Alpine.

########################  Build stage (shared)  ########################
FROM node:20-bookworm-slim AS build
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Install deps first for layer caching. `postinstall` runs `prisma generate`,
# so the schema must be present before `npm ci`.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

# Application source (host node_modules/.next/dist are excluded via .dockerignore)
COPY . .

# Frontend config is inlined by Vite AT BUILD TIME. Change SITE_HOST later and
# you must rebuild the `web` image so VITE_API_URL points at the new origin.
ARG VITE_API_URL
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}

# Vite SPA -> /app/dist ; Next.js API -> /app/.next
RUN npm run build \
 && npm run backend:build

########################  Backend runtime (Next.js API)  ########################
FROM node:20-bookworm-slim AS backend
WORKDIR /app

# Use the PostgreSQL project's signed repository for tools matching postgres:16.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates curl \
 && curl --fail --silent --show-error --location https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      --output /usr/share/keyrings/postgresql-pgdg.asc \
 && printf '%s\n' 'deb [signed-by=/usr/share/keyrings/postgresql-pgdg.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main' \
      > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-16 awscli openssh-client \
 && rm -rf /var/lib/apt/lists/* \
 && pg_dump --version && pg_restore --version && openssl version && aws --version

ENV NODE_ENV=production

# Copy the fully-built app, including node_modules. This keeps the Prisma CLI and
# the tsx seed runner available so `docker compose run backend npx prisma migrate deploy`
# and `npm run db:seed` work against the running database.
COPY --from=build /app ./

EXPOSE 3000
# `backend:start` runs `prisma generate` then `next start` on :3000.
CMD ["npm", "run", "backend:start"]

########################  Web runtime (Caddy: static SPA + reverse proxy)  ########################
FROM caddy:2 AS web
COPY --from=build /app/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
