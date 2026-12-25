# syntax=docker/dockerfile:1

# The build stages run on the build machine: everything they make is plain JavaScript, so images for other processors
# need no emulation.

# 1. The web client and the server.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY scripts ./scripts
COPY server ./server
COPY client ./client
RUN npm run build

# 2. The packages that the server needs at run time.
FROM --platform=$BUILDPLATFORM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace=server --no-audit --no-fund

# 3. The image. It keeps nothing on its own disk: the data is in PostgreSQL.
FROM node:24-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    CLIENT_DIR=/app/client/dist
WORKDIR /app/server
COPY --from=deps /app/package.json /app/
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/server/package.json ./
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/client/dist /app/client/dist
COPY LICENSE /app/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
  CMD wget -qO- http://127.0.0.1:${PORT:-3000}/api/health || exit 1
CMD ["node", "dist/index.js"]
