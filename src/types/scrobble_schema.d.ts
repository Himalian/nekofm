import type { ListenBrainz } from './listenbrainz';

/**
 * Internal schema representing the current playing track state.
 */
export interface NowPlayingTrack {
  trackName: string;
  artistName: string;
  releaseName?: string;
  listenedAt?: number | null;
  updatedAt: number;
  durationMs?: number;
  mediaPlayer?: string;
  submissionClient?: string;
  musicService?: string;
  additionalInfo?: ListenBrainz.AdditionalInfo;
  listenType: ListenBrainz.ListenType;
}

/**
 * Internal schema for application credentials and configuration.
 */
export interface AppConfig {
  apiToken: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * Internal schema representing a scrobble rule for filtering and modifying tracks.
 */
export interface ScrobbleRule {
  id: string;
  name: string;
  enabled: boolean;
  field: 'track' | 'artist' | 'release';
  operator: 'contains' | 'equals' | 'regex';
  pattern: string;
  action: 'replace' | 'trim' | 'drop';
  replaceValue?: string;
}

/**
 * Status of upstream scrobble forwarding for a history item.
 */
export type ForwardStatus = 'pending' | 'sent' | 'failed' | 'skipped';

/**
 * Internal schema representing an ingested scrobble history record.
 */
export interface ScrobbleHistoryItem {
  id: string;
  trackName: string;
  artistName: string;
  releaseName?: string;
  timestamp: number;
  status: 'forwarded' | 'modified' | 'dropped';
  ruleApplied?: string;
  forwardStatus?: ForwardStatus;
}

/**
 * Persisted Last.fm authenticated session stored in KV.
 */
export interface LastFmSession {
  sessionKey: string;
  username: string;
  connectedAt: number;
  invalid?: boolean;
}

/**
 * Normalized track payload passed to upstream scrobble forwarders.
 */
export interface ForwardTrackPayload {
  artistName: string;
  trackName: string;
  releaseName?: string;
  /** Unix timestamp in whole seconds (required for track.scrobble). */
  timestamp?: number;
  /** Track duration in whole seconds (optional). */
  durationSeconds?: number;
  /** MusicBrainz recording MBID when available. */
  mbid?: string;
}

/**
 * Aggregated outcome of an upstream forwarding attempt.
 */
export interface ForwardResult {
  status: Exclude<ForwardStatus, 'pending'>;
  accepted?: number;
  ignored?: number;
  error?: string;
}

