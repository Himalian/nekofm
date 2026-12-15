import { existsSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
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

/**
 * Resolves a safe file path inside staticDir, preventing path traversal outside dist/client.
 */
function resolveStaticAsset(pathname: string): string | null {
  const decoded = decodeURIComponent(pathname);
  const relative = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^\/+/, '');
  if (!relative) {
    return null;
  }

  const candidate = resolve(staticDir, relative);
  if (!candidate.startsWith(`${staticDir}/`) && candidate !== staticDir) {
    return null;
  }

  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return candidate;
  }
  return null;
}

const server = Bun.serve({
  hostname,
  port: Number.isFinite(port) && port > 0 ? port : 3000,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === '/healthz') {
      return Response.json({
        status: 'ok',
        runtime: 'bun',
        storage: sqliteKv ? 'sqlite' : 'memory',
      });
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      if (url.pathname.startsWith('/api/listenbrainz/')) {
        const startedAt = Date.now();
        const res = await app.fetch(req, serverEnv);
        console.log('[http:listenbrainz]', {
          method: req.method,
          path: url.pathname,
          status: res.status,
          elapsedMs: Date.now() - startedAt,
        });
        return res;
      }
      return app.fetch(req, serverEnv);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const assetPath = resolveStaticAsset(url.pathname);
    if (assetPath) {
      const headers = new Headers();
      if (url.pathname.startsWith('/assets/')) {
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      }
      return new Response(Bun.file(assetPath), { headers });
    }

    const indexPath = join(staticDir, 'index.html');
    if (existsSync(indexPath)) {
      return new Response(Bun.file(indexPath), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      });
    }

    return new Response('Client bundle not found. Run `bun run build:client` first.', {
      status: 503,
    });
  },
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
