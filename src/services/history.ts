import type { ScrobbleHistoryItem } from '../types/scrobble_schema';
import { STORAGE_KEYS, deleteStorageItem, getStorageItem, setStorageItem } from './storage';

export type { ScrobbleHistoryItem };

/**
 * Retrieves scrobble history from storage. Returns an empty array if none exists.
 */
export async function getHistory(env?: unknown): Promise<ScrobbleHistoryItem[]> {
  const history = await getStorageItem<ScrobbleHistoryItem[]>(STORAGE_KEYS.HISTORY, env);
  return history ?? [];
}

/**
 * Appends multiple scrobble items to history, keeping entries sorted newest-first.
 */
export async function addHistoryItems(env: unknown, items: ScrobbleHistoryItem[]): Promise<void> {
  if (items.length === 0) return;
  const list = await getHistory(env);
  const updated = [...items, ...list].sort((a, b) => b.timestamp - a.timestamp);
  await setStorageItem(STORAGE_KEYS.HISTORY, updated, env);
}

/**
 * Appends a single scrobble item to history, preserving all historical items.
 */
export async function addHistory(env: unknown, item: ScrobbleHistoryItem): Promise<void> {
  await addHistoryItems(env, [item]);
}

/**
 * Updates an existing history entry in place by ID (used by async metadata backfill).
 */
export async function updateHistoryItem(
  env: unknown,
  id: string,
  patch: Partial<Omit<ScrobbleHistoryItem, 'id'>>
): Promise<boolean> {
  const list = await getHistory(env);
  const idx = list.findIndex((entry) => entry.id === id);
  if (idx === -1) {
    return false;
  }
  const updated = [...list];
  updated[idx] = { ...updated[idx], ...patch };
  await setStorageItem(STORAGE_KEYS.HISTORY, updated, env);
  return true;
}

/**
 * Deletes a single history entry by ID. Returns true if an entry was removed.
 */
export async function deleteHistoryItem(env: unknown, id: string): Promise<boolean> {
  const list = await getHistory(env);
  const updated = list.filter((entry) => entry.id !== id);
  if (updated.length === list.length) {
    return false;
  }
  await setStorageItem(STORAGE_KEYS.HISTORY, updated, env);
  return true;
}

/**
 * Removes all recorded scrobble history entries.
 */
export async function clearHistory(env: unknown): Promise<void> {
  await deleteStorageItem(STORAGE_KEYS.HISTORY, env);
}

