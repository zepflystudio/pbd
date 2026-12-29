# PBD ERP — single image: builds the Next.js PWA and runs the Node API that serves it.
# Optional dependencies must stay installed: sharp and @node-rs/argon2 ship their Linux binaries that way.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build -w web

FROM node:22-bookworm-slim
ENV NODE_ENV=production
# pg_dump must be at least as new as the server (Railway Postgres 18), so the client comes from the PostgreSQL apt repo.
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-common ca-certificates \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y && apt-get install -y --no-install-recommends postgresql-client-18 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
RUN npm prune --omit=dev && mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 4000
CMD ["node", "scripts/start.js"]
