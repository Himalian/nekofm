import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { KVLike } from './kv';

interface KvRow {
  value: string;
  expires_at: number | null;
}

/**
 * SQLite-backed implementation of NekoFM's KVLike interface for Docker / standalone Bun deployments.
 * Supports optional expirationTtl (in seconds) matching Cloudflare KV semantics.
 */
export class SqliteKvStore implements KVLike {
  private readonly db: Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }

    this.db = new Database(dbPath, { create: true });
    this.db.run('PRAGMA journal_mode = WAL;');
    this.db.run('PRAGMA busy_timeout = 5000;');
    this.db.run(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER
      );
    `);
    this.db.run('CREATE INDEX IF NOT EXISTS idx_kv_store_expires_at ON kv_store (expires_at);');
    this.pruneExpired();
  }

  async get(key: string): Promise<string | null> {
    const row = this.db
      .query<KvRow, [string]>('SELECT value, expires_at FROM kv_store WHERE key = ?1')
      .get(key);

    if (!row) {
      return null;
    }

    if (row.expires_at !== null && Date.now() >= row.expires_at) {
      this.db.run('DELETE FROM kv_store WHERE key = ?1', [key]);
      return null;
    }

    return row.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const ttl = options?.expirationTtl;
    const expiresAt =
      typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0
        ? Date.now() + Math.ceil(ttl) * 1000
        : null;

    this.db.run(
      `
        INSERT INTO kv_store (key, value, expires_at)
        VALUES (?1, ?2, ?3)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          expires_at = excluded.expires_at
      `,
      [key, value, expiresAt]
    );
  }

  async delete(key: string): Promise<void> {
    this.db.run('DELETE FROM kv_store WHERE key = ?1', [key]);
  }

  pruneExpired(): number {
    const result = this.db.run(
      'DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at <= ?1',
      [Date.now()]
    );
    return result.changes;
  }

  close(): void {
    this.db.close();
  }
}
