# syntax=docker/dockerfile:1
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/app/data
RUN addgroup -S boloza && adduser -S boloza -G boloza
COPY --from=build /app/public ./public
COPY --from=build --chown=boloza:boloza /app/.next/standalone ./
COPY --from=build --chown=boloza:boloza /app/.next/static ./.next/static
# Migration runner + SQL (pg is already in the standalone node_modules)
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/db ./db
RUN mkdir -p /app/data && chown boloza:boloza /app/data
USER boloza
EXPOSE 3000
CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
