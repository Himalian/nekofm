import type { ScrobbleHistoryItem } from '../types/scrobble_schema';
import { STORAGE_KEYS, getStorageItem, setStorageItem } from './storage';

export type { ScrobbleHistoryItem };

/**
 * Retrieves scrobble history from storage. Returns an empty array if none exists.
 */
export async function getHistory(env?: unknown): Promise<ScrobbleHistoryItem[]> {
  const history = await getStorageItem<ScrobbleHistoryItem[]>(STORAGE_KEYS.HISTORY, env);
  return history ?? [];
}

/**
 * Appends multiple scrobble items to history, preserving all historical items.
 */
export async function addHistoryItems(env: unknown, items: ScrobbleHistoryItem[]): Promise<void> {
  if (items.length === 0) return;
  const list = await getHistory(env);
  const updated = [...items, ...list];
  await setStorageItem(STORAGE_KEYS.HISTORY, updated, env);
}

/**
 * Appends a single scrobble item to history, preserving all historical items.
 */
export async function addHistory(env: unknown, item: ScrobbleHistoryItem): Promise<void> {
  await addHistoryItems(env, [item]);
}

