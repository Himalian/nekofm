import type { NowPlayingTrack } from '../types/scrobble_schema';
import { STORAGE_KEYS, deleteStorageItem, getStorageItem, setStorageItem } from './storage';

const DEFAULT_NOW_PLAYING_TTL_MS = 5 * 60 * 1000;
const MIN_KV_TTL_SECONDS = 60;

/**
 * Computes the expiration duration (in milliseconds) for a Now Playing entry.
 * Uses track duration when available, falling back to a 5-minute default.
 */
function getNowPlayingTtlMs(track: NowPlayingTrack): number {
  if (typeof track.durationMs === 'number' && Number.isFinite(track.durationMs) && track.durationMs > 0) {
    return track.durationMs;
  }
  return DEFAULT_NOW_PLAYING_TTL_MS;
}

/**
 * Checks whether a stored Now Playing entry has passed its expiration timestamp.
 */
function isNowPlayingExpired(track: NowPlayingTrack, now = Date.now()): boolean {
  if (typeof track.updatedAt !== 'number' || !Number.isFinite(track.updatedAt)) {
    return true;
  }
  return now >= track.updatedAt + getNowPlayingTtlMs(track);
}

/**
 * Removes the currently playing track from storage.
 */
export async function clearNowPlaying(env?: unknown): Promise<void> {
  await deleteStorageItem(STORAGE_KEYS.NOW_PLAYING, env);
}

/**
 * Retrieves the currently playing track from storage, returning null if expired.
 */
export async function getNowPlaying(env?: unknown): Promise<NowPlayingTrack | null> {
  const track = await getStorageItem<NowPlayingTrack>(STORAGE_KEYS.NOW_PLAYING, env);
  if (!track) {
    return null;
  }
  if (isNowPlayingExpired(track)) {
    await clearNowPlaying(env);
    return null;
  }
  return track;
}

/**
 * Persists the currently playing track state with an automatic expiration TTL.
 */
export async function setNowPlaying(env: unknown, track: NowPlayingTrack): Promise<void> {
  const expirationTtl = Math.max(MIN_KV_TTL_SECONDS, Math.ceil(getNowPlayingTtlMs(track) / 1000));
  await setStorageItem(STORAGE_KEYS.NOW_PLAYING, track, env, { expirationTtl });
}
