import type { ListenBrainz } from '../types/listenbrainz';
import type { ForwardResult, ForwardTrackPayload } from '../types/scrobble_schema';
import { scrobbleTracksToLastFm, updateLastFmNowPlaying } from './lastfm';

export interface ForwardScrobbleInput {
  metadata: ListenBrainz.TrackMetadata;
  timestampMs: number;
}

/**
 * Converts a millisecond or second timestamp into whole Unix seconds.
 */
function normalizeTimestampSeconds(timestamp?: number): number | undefined {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return undefined;
  }
  return timestamp < 1e11 ? Math.floor(timestamp) : Math.floor(timestamp / 1000);
}

/**
 * Extracts a positive integer track duration in seconds from ListenBrainz additional_info.
 */
function normalizeDurationSeconds(
  additionalInfo?: ListenBrainz.AdditionalInfo
): number | undefined {
  if (!additionalInfo) {
    return undefined;
  }

  if (
    typeof additionalInfo.duration_ms === 'number' &&
    Number.isFinite(additionalInfo.duration_ms) &&
    additionalInfo.duration_ms > 0
  ) {
    const seconds = Math.round(additionalInfo.duration_ms / 1000);
    return seconds > 0 ? seconds : undefined;
  }

  if (
    typeof additionalInfo.duration === 'number' &&
    Number.isFinite(additionalInfo.duration) &&
    additionalInfo.duration > 0
  ) {
    const seconds = Math.round(additionalInfo.duration);
    return seconds > 0 ? seconds : undefined;
  }

  return undefined;
}

/**
 * Maps ListenBrainz track metadata into a provider-agnostic forwarding payload.
 */
export function toForwardTrackPayload(
  metadata: ListenBrainz.TrackMetadata,
  timestampMs?: number
): ForwardTrackPayload {
  const releaseName = metadata.release_name?.trim() || undefined;
  const mbid = metadata.additional_info?.recording_mbid?.trim() || undefined;

  return {
    artistName: metadata.artist_name.trim(),
    trackName: metadata.track_name.trim(),
    ...(releaseName ? { releaseName } : {}),
    ...(timestampMs !== undefined ? { timestamp: normalizeTimestampSeconds(timestampMs) } : {}),
    durationSeconds: normalizeDurationSeconds(metadata.additional_info),
    ...(mbid ? { mbid } : {}),
  };
}

/**
 * Forwards a now-playing notification to all connected upstream scrobble services.
 */
export async function forwardNowPlaying(
  env: unknown,
  metadata: ListenBrainz.TrackMetadata
): Promise<ForwardResult> {
  try {
    const payload = toForwardTrackPayload(metadata);
    return await updateLastFmNowPlaying(env, payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected forwarding error';
    console.warn('[forward:now-playing] failed', { message });
    return { status: 'failed', error: message };
  }
}

/**
 * Forwards one or more completed scrobbles to all connected upstream scrobble services.
 */
export async function forwardScrobbles(
  env: unknown,
  items: ForwardScrobbleInput[]
): Promise<ForwardResult> {
  if (items.length === 0) {
    return { status: 'skipped' };
  }

  try {
    const payloads = items.map((item) => toForwardTrackPayload(item.metadata, item.timestampMs));
    return await scrobbleTracksToLastFm(env, payloads);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected forwarding error';
    console.warn('[forward:scrobble] failed', { message });
    return { status: 'failed', error: message };
  }
}
