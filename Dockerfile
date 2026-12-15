# Stage 1: Build standalone React SPA bundle without Cloudflare workerd dependency
FROM oven/bun:1-alpine AS builder

WORKDIR /app

COPY package.json bun.lock .npmrc ./
RUN bun install --frozen-lockfile

COPY index.html tsconfig.json vite.config.ts components.json ./
COPY public ./public
COPY src ./src

ENV NEKOFM_STANDALONE=true
RUN bun run build:client

# Stage 2: Minimal Bun runtime serving Hono API + built static SPA + SQLite KV
FROM oven/bun:1-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    STORAGE_BACKEND=sqlite \
    SQLITE_PATH=/data/nekofm.sqlite \
    STATIC_DIR=/app/dist/client

COPY package.json bun.lock .npmrc ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src
COPY --from=builder /app/dist/client ./dist/client

RUN mkdir -p /data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "src/server.ts"]
