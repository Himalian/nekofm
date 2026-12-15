/**
 * Minimal interface representing a Cloudflare KV namespace binding.
 */
export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete?(key: string): Promise<void>;
}

interface MemoryEntry {
  value: string;
  expiresAt?: number;
}

const MIN_KV_TTL_SECONDS = 60;

// Module-level fallback store for local dev or test environments without KV bindings
const memoryStore = new Map<string, MemoryEntry>();

/**
 * Resolves the NEKOFM_KV namespace from the Cloudflare Worker environment if available.
 */
export function getKV(env?: unknown): KVLike | null {
  if (env && typeof env === 'object' && 'NEKOFM_KV' in env) {
    const kv = (env as Record<string, unknown>).NEKOFM_KV;
    if (kv && typeof kv === 'object' && 'get' in kv && 'put' in kv) {
      return kv as KVLike;
    }
  }
  return null;
}

/**
 * Reads a raw string value from KV or the in-memory fallback store.
 */
export async function kvGet(env: unknown, key: string): Promise<string | null> {
  const kv = getKV(env);
  if (kv) {
    return kv.get(key);
  }

  const entry = memoryStore.get(key);
  if (!entry) {
    return null;
  }
  if (entry.expiresAt !== undefined && Date.now() >= entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  return entry.value;
}

/**
 * Writes a raw string value to KV or the in-memory fallback store with an optional TTL in seconds.
 */
export async function kvPut(
  env: unknown,
  key: string,
  value: string,
  expirationTtlSeconds?: number
): Promise<void> {
  const kv = getKV(env);
  const clampedTtl =
    typeof expirationTtlSeconds === 'number' && Number.isFinite(expirationTtlSeconds)
      ? Math.max(MIN_KV_TTL_SECONDS, Math.ceil(expirationTtlSeconds))
      : undefined;

  if (kv) {
    if (clampedTtl !== undefined) {
      await kv.put(key, value, { expirationTtl: clampedTtl });
    } else {
      await kv.put(key, value);
    }
    return;
  }

  memoryStore.set(key, {
    value,
    expiresAt: clampedTtl !== undefined ? Date.now() + clampedTtl * 1000 : undefined,
  });
}

/**
 * Deletes a key from KV or the in-memory fallback store.
 */
export async function kvDelete(env: unknown, key: string): Promise<void> {
  const kv = getKV(env);
  if (kv) {
    if (kv.delete) {
      await kv.delete(key);
    }
    return;
  }
  memoryStore.delete(key);
}

/**
 * Reads and parses a JSON value from KV. Returns null on miss or parse error.
 */
export async function kvGetJson<T>(env: unknown, key: string): Promise<T | null> {
  const raw = await kvGet(env, key);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Serializes and writes a JSON value to KV with an optional TTL in seconds.
 */
export async function kvPutJson(
  env: unknown,
  key: string,
  value: unknown,
  expirationTtlSeconds?: number
): Promise<void> {
  await kvPut(env, key, JSON.stringify(value), expirationTtlSeconds);
}
