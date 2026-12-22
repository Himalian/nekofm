import type { ListenBrainz } from '../../types/listenbrainz';
import type { NowPlayingTrack, ScrobbleRule, ScrobbleHistoryItem } from '../../types/scrobble_schema';

export async function fetchNowPlaying(): Promise<NowPlayingTrack | null> {
  const res = await fetch('/api/now-playing');
  if (!res.ok) return null;
  const data = (await res.json()) as { nowPlaying?: NowPlayingTrack | null };
  return data.nowPlaying ?? null;
}

export async function fetchApiToken(): Promise<string> {
  const res = await fetch('/api/token');
  if (!res.ok) return '';
  const data = (await res.json()) as { apiToken?: string };
  return data.apiToken ?? '';
}

export async function generateApiToken(): Promise<string> {
  const res = await fetch('/api/token/generate', { method: 'POST' });
  if (!res.ok) throw new Error('Failed to generate token');
  const data = (await res.json()) as { apiToken: string };
  return data.apiToken;
}

export async function updateApiToken(apiToken: string): Promise<string> {
  const res = await fetch('/api/token', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiToken }),
  });
  if (!res.ok) throw new Error('Failed to update token');
  const data = (await res.json()) as { apiToken: string };
  return data.apiToken;
}

export async function fetchRules(): Promise<ScrobbleRule[]> {
  const res = await fetch('/api/rules');
  if (!res.ok) return [];
  const data = (await res.json()) as { rules?: ScrobbleRule[] };
  return data.rules ?? [];
}

export async function saveRules(rules: ScrobbleRule[]): Promise<ScrobbleRule[]> {
  const res = await fetch('/api/rules', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules }),
  });
  if (!res.ok) throw new Error('Failed to save rules');
  const data = (await res.json()) as { rules: ScrobbleRule[] };
  return data.rules;
}

export async function fetchHistory(): Promise<ScrobbleHistoryItem[]> {
  const res = await fetch('/api/history');
  if (!res.ok) return [];
  const data = (await res.json()) as { history?: ScrobbleHistoryItem[] };
  return data.history ?? [];
}

export async function deleteHistoryItem(id: string): Promise<void> {
  const res = await fetch(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error('Failed to delete history item');
  }
}

export async function clearHistory(): Promise<void> {
  const res = await fetch('/api/history', { method: 'DELETE' });
  if (!res.ok) {
    throw new Error('Failed to clear history');
  }
}

export interface LastFmStatus {
  configured: boolean;
  connected: boolean;
  username?: string;
  connectedAt?: number;
  invalid?: boolean;
}

export async function fetchLastFmStatus(): Promise<LastFmStatus> {
  const res = await fetch('/api/lastfm/status');
  if (!res.ok) {
    return { configured: false, connected: false };
  }
  const data = (await res.json()) as Partial<LastFmStatus>;
  return {
    configured: Boolean(data.configured),
    connected: Boolean(data.connected),
    ...(typeof data.username === 'string' ? { username: data.username } : {}),
    ...(typeof data.connectedAt === 'number' ? { connectedAt: data.connectedAt } : {}),
    ...(data.invalid ? { invalid: true } : {}),
  };
}

export async function fetchLastFmAuthUrl(): Promise<string> {
  const res = await fetch('/api/lastfm/auth-url');
  const data = (await res.json().catch(() => ({}))) as { authUrl?: string; error?: string };
  if (!res.ok || !data.authUrl) {
    throw new Error(data.error ?? 'Failed to start Last.fm authorization');
  }
  return data.authUrl;
}

export async function disconnectLastFm(): Promise<void> {
  const res = await fetch('/api/lastfm/session', { method: 'DELETE' });
  if (!res.ok) {
    throw new Error('Failed to disconnect Last.fm');
  }
}

export interface MetadataFixTestInput {
  track_name: string;
  artist_name: string;
  release_name?: string;
}

export interface MetadataFixTestResponse {
  input: ListenBrainz.TrackMetadata;
  output: ListenBrainz.TrackMetadata;
  modified: boolean;
  source: string;
  fromCache: boolean;
  shouldRetryAsync: boolean;
  elapsedMs: number;
}

export async function testMetadataFix(
  payload: MetadataFixTestInput
): Promise<MetadataFixTestResponse> {
  const res = await fetch('/api/metadata-fix/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<MetadataFixTestResponse> & {
    error?: string;
  };
  if (!res.ok || !data.output || !data.input) {
    throw new Error(data.error ?? 'Failed to process metadata');
  }
  return data as MetadataFixTestResponse;
}
