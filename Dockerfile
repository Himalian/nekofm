# Stage 1: Build standalone React SPA and single-file Bun server bundle
FROM oven/bun:1-alpine AS builder

WORKDIR /app

COPY package.json bun.lock .npmrc ./
RUN bun install --frozen-lockfile

COPY index.html tsconfig.json vite.config.ts components.json ./
COPY public ./public
COPY src ./src

ENV NEKOFM_STANDALONE=true
RUN bun run build:client && bun run build:server

# Stage 2: Minimal Bun runtime (no node_modules; only dist/server.js + dist/client)
FROM oven/bun:1-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    STORAGE_BACKEND=sqlite \
    SQLITE_PATH=/data/nekofm.sqlite \
    STATIC_DIR=/app/dist/client

COPY --from=builder /app/dist/server.js ./dist/server.js
COPY --from=builder /app/dist/client ./dist/client

RUN mkdir -p /data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/healthz" > /dev/null || exit 1

CMD ["bun", "run", "dist/server.js"]
