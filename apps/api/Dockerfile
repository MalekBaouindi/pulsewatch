# syntax=docker/dockerfile:1

# One image, two processes: `node dist/server.js` (default) or `node dist/worker.js`.
FROM node:26-alpine AS base
WORKDIR /app

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# The official image ships an unprivileged `node` user (uid 1000).
USER node
# 3000: HTTP API (server). 9100: Prometheus listener (worker).
EXPOSE 3000 9100
CMD ["node", "dist/server.js"]
