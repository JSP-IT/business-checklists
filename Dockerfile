# syntax=docker/dockerfile:1

# The build stages run on the build machine: the client bundle, the compiled server and the server's runtime
# dependencies are plain JavaScript (no native modules), so multi-arch images need no emulation.

# 1. Build the web client and the server.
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

# 2. Runtime dependencies of the server only (the client is bundled into client/dist).
FROM --platform=$BUILDPLATFORM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace=server --no-audit --no-fund \
 && mkdir -p /out/data

# 3. Runtime image. It has no RUN steps, so it builds for any platform without emulation.
FROM node:24-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/data/business-checklists.db \
    CLIENT_DIR=/app/client/dist
WORKDIR /app/server
COPY --from=deps /app/package.json /app/
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/server/package.json ./
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/client/dist /app/client/dist
COPY --from=deps --chown=node:node /out/data /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/index.js"]
