import { resolve } from 'node:path';
import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import app from './index';
import { SqliteKvStore } from './services/sqliteKv';

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST?.trim() || '0.0.0.0';
const storageBackend = (process.env.STORAGE_BACKEND?.trim().toLowerCase() || 'sqlite') as
  | 'sqlite'
  | 'memory';
const sqlitePath = process.env.SQLITE_PATH?.trim() || resolve(process.cwd(), 'data/nekofm.sqlite');
const staticDir = resolve(process.cwd(), process.env.STATIC_DIR?.trim() || 'dist/client');

const sqliteKv = storageBackend === 'sqlite' ? new SqliteKvStore(sqlitePath) : null;

// Build an env object compatible with Hono's CloudflareBindings while reusing process.env secrets
const serverEnv: Record<string, unknown> = {
  ...process.env,
  ...(sqliteKv ? { NEKOFM_KV: sqliteKv } : {}),
};

const serverApp = new Hono<{ Bindings: CloudflareBindings }>();

// Health check endpoint for Docker and reverse proxy probes
serverApp.get('/healthz', (c) =>
  c.json({
    status: 'ok',
    runtime: 'bun',
    storage: sqliteKv ? 'sqlite' : 'memory',
  })
);

// Request timing middleware for ListenBrainz ingestion endpoints
serverApp.use('/api/listenbrainz/*', async (c, next) => {
  const startedAt = Date.now();
  await next();
  console.log('[http:listenbrainz]', {
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    elapsedMs: Date.now() - startedAt,
  });
});

// Mount shared API router and prevent unmatched /api/* paths from falling through to the SPA
serverApp.route('/', app);
serverApp.all('/api', (c) => c.text('Not Found', 404));
serverApp.all('/api/*', (c) => c.text('Not Found', 404));

// Restrict non-API routes to read-only methods
serverApp.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    return c.text('Method Not Allowed', 405);
  }
  await next();
});

// Serve built static assets from dist/client
serverApp.get(
  '*',
  serveStatic({
    root: staticDir,
    onFound: (filePath, c) => {
      if (c.req.path.startsWith('/assets/')) {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (filePath.endsWith('/index.html') || filePath.endsWith('\\index.html')) {
        c.header('Cache-Control', 'no-cache');
      }
    },
  })
);

// SPA fallback to index.html for client-side routes
serverApp.get(
  '*',
  serveStatic({
    root: staticDir,
    path: 'index.html',
    onFound: (_filePath, c) => {
      c.header('Cache-Control', 'no-cache');
    },
  })
);

// Return 503 if the client SPA bundle has not been built yet
serverApp.get('*', (c) =>
  c.text('Client bundle not found. Run `bun run build:client` first.', 503)
);

const server = Bun.serve({
  hostname,
  port: Number.isFinite(port) && port > 0 ? port : 3000,
  fetch: (req) => serverApp.fetch(req, serverEnv),
});

const pruneTimer = sqliteKv
  ? setInterval(() => {
      sqliteKv.pruneExpired();
    }, 10 * 60 * 1000)
  : null;

console.log(
  `[nekofm] Listening on http://${server.hostname}:${server.port} (storage=${sqliteKv ? `sqlite:${sqlitePath}` : 'memory'})`
);

function shutdown(signal: string): void {
  console.log(`[nekofm] Received ${signal}, shutting down...`);
  if (pruneTimer) {
    clearInterval(pruneTimer);
  }
  server.stop();
  sqliteKv?.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
