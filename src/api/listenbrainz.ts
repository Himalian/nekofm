import { Hono, type Context } from 'hono';
import type { ListenBrainz } from '../types/listenbrainz';
import type { NowPlayingTrack, ScrobbleHistoryItem } from '../types/scrobble_schema';
import { getApiToken } from '../services/apiToken';
import { setNowPlaying, updateNowPlayingIfMatches } from '../services/nowPlaying';
import { addHistory, addHistoryItems, updateHistoryItem } from '../services/history';
import { getMetadataFixConfig } from '../services/metadataFixConfig';
import { resolveTrackMetadata } from '../services/musicBrainz';
import {
  forwardNowPlaying,
  forwardScrobbles,
  type ForwardScrobbleInput,
} from '../services/forwardScrobble';

const router = new Hono<{ Bindings: CloudflareBindings }>();

const ASYNC_RETRY_BUDGET_MS = 12_000;
const ASYNC_RETRY_MAX_MB_RETRIES = 2;

/**
 * Schedules a background promise via Workers ExecutionContext.waitUntil when available.
 */
function runInBackground(c: Context<{ Bindings: CloudflareBindings }>, task: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    void task;
  }
}

/**
 * Builds a NowPlayingTrack record from normalized ListenBrainz metadata.
 */
function buildNowPlayingRecord(
  metadata: ListenBrainz.TrackMetadata,
  listenType: ListenBrainz.ListenType,
  listenedAt: number | null,
  updatedAt: number
): NowPlayingTrack {
  const durationMs =
    metadata.additional_info?.duration_ms ??
    (typeof metadata.additional_info?.duration === 'number'
      ? metadata.additional_info.duration * 1000
      : undefined);

  return {
    trackName: metadata.track_name,
    artistName: metadata.artist_name,
    releaseName: metadata.release_name,
    listenedAt,
    updatedAt,
    durationMs,
    mediaPlayer: metadata.additional_info?.media_player,
    submissionClient: metadata.additional_info?.submission_client,
    musicService: metadata.additional_info?.music_service ?? metadata.additional_info?.music_service_name,
    additionalInfo: metadata.additional_info,
    listenType,
  };
}

/**
 * Extracts and normalizes the bearer or token credential from the Authorization header.
 */
function extractToken(authHeader: string | undefined): string | null {
  if (!authHeader) {
    return null;
  }
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length === 2 && (parts[0].toLowerCase() === 'token' || parts[0].toLowerCase() === 'bearer')) {
    return parts[1];
  }
  return null;
}

/**
 * GET /api/listenbrainz/1/validate-token
 * Standard endpoint used by Pano Scrobbler and other clients to verify user credentials.
 */
router.get('/1/validate-token', async (c) => {
  const authHeader = c.req.header('Authorization');
  let clientToken = extractToken(authHeader);

  // Fallback to query parameter '?token=...'
  if (!clientToken) {
    clientToken = c.req.query('token') || null;
  }

  const expectedToken = await getApiToken(c.env);

  if (!clientToken || clientToken !== expectedToken) {
    return c.json(
      {
        code: 401,
        message: 'Token invalid.',
        valid: false,
      },
      401
    );
  }

  return c.json({
    code: 200,
    message: 'Token valid.',
    valid: true,
    user_name: 'nekofm',
  });
});

/**
 * POST /api/listenbrainz/1/submit-listens
 * Standard endpoint for submitting scrobbles and now-playing notifications.
 */
router.post('/1/submit-listens', async (c) => {
  const authHeader = c.req.header('Authorization');
  const clientToken = extractToken(authHeader);
  const expectedToken = await getApiToken(c.env);

  if (!clientToken || clientToken !== expectedToken) {
    console.warn('[submit-listens] rejected: invalid token');
    return c.json(
      {
        code: 401,
        error: 'Invalid authorization token. Please provide Authorization: Token <token>',
      },
      401
    );
  }

  let body: ListenBrainz.SubmitPayload;
  try {
    body = await c.req.json<ListenBrainz.SubmitPayload>();
  } catch (error) {
    console.warn('[submit-listens] rejected: invalid JSON', {
      error: error instanceof Error ? error.message : 'parse_error',
    });
    return c.json({ code: 400, error: 'Invalid JSON payload' }, 400);
  }

  if (!body.payload || !Array.isArray(body.payload) || body.payload.length === 0) {
    console.warn('[submit-listens] rejected: empty payload', { listenType: body?.listen_type });
    return c.json({ code: 400, error: 'Payload array cannot be empty' }, 400);
  }

  const firstMeta = body.payload[0]?.track_metadata;
  console.log('[submit-listens:in]', {
    listenType: body.listen_type,
    count: body.payload.length,
    first: firstMeta ? `${firstMeta.artist_name ?? ''} - ${firstMeta.track_name ?? ''}` : null,
  });

  const fixConfig = await getMetadataFixConfig(c.env);

  // Handle batch imports without touching Now Playing or blocking on external requests
  if (body.listen_type === 'import') {
    const historyItems: ScrobbleHistoryItem[] = [];
    const forwardQueue: ForwardScrobbleInput[] = [];

    for (const listen of body.payload) {
      const meta = listen.track_metadata;
      if (!meta?.track_name || !meta?.artist_name) continue;

      const resolved = await resolveTrackMetadata(c.env, meta, fixConfig, { cacheOnly: true });
      const ts = listen.listened_at
        ? (listen.listened_at < 1e11 ? listen.listened_at * 1000 : listen.listened_at)
        : Date.now();

      historyItems.push({
        id: crypto.randomUUID(),
        trackName: resolved.metadata.track_name,
        artistName: resolved.metadata.artist_name,
        releaseName: resolved.metadata.release_name,
        timestamp: ts,
        status: resolved.modified ? 'modified' : 'forwarded',
        ...(resolved.modified ? { ruleApplied: `metadata-fix:${resolved.source}` } : {}),
      });

      forwardQueue.push({
        metadata: resolved.metadata,
        timestampMs: ts,
      });
    }

    if (historyItems.length > 0) {
      await addHistoryItems(c.env, historyItems);
      runInBackground(c, forwardScrobbles(c.env, forwardQueue));
    }

    return c.json({ status: 'ok' });
  }

  const latestListen = body.payload[0];
  const rawMetadata = latestListen.track_metadata;

  if (!rawMetadata || !rawMetadata.artist_name || !rawMetadata.track_name) {
    console.warn('[submit-listens] rejected: missing track_metadata fields', {
      listenType: body.listen_type,
      rawMetadata,
    });
    return c.json({ code: 400, error: 'Missing track_metadata, artist_name, or track_name' }, 400);
  }

  const resolveResult = await resolveTrackMetadata(c.env, rawMetadata, fixConfig);

  console.log('[metadata-fix]', {
    listenType: body.listen_type,
    input: `${rawMetadata.artist_name} - ${rawMetadata.track_name}`,
    output: `${resolveResult.metadata.artist_name} - ${resolveResult.metadata.track_name}`,
    modified: resolveResult.modified,
    source: resolveResult.source,
    fromCache: resolveResult.fromCache,
    artistProfile: resolveResult.artistProfile
      ? {
          name: resolveResult.artistProfile.canonicalName,
          country: resolveResult.artistProfile.country,
          isJp: resolveResult.artistProfile.isJp,
          status: resolveResult.artistProfile.status,
        }
      : null,
    shouldRetryAsync: resolveResult.shouldRetryAsync,
    elapsedMs: resolveResult.elapsedMs,
  });

  const resolvedMetadata = resolveResult.metadata;
  const updatedAt = Date.now();
  const listenedAt = latestListen.listened_at ?? null;

  if (body.listen_type === 'playing_now') {
    const nowPlayingRecord = buildNowPlayingRecord(
      resolvedMetadata,
      body.listen_type,
      listenedAt,
      updatedAt
    );
    await setNowPlaying(c.env, nowPlayingRecord);

    if (!resolveResult.shouldRetryAsync) {
      runInBackground(c, forwardNowPlaying(c.env, resolvedMetadata));
      return c.json({ status: 'ok' });
    }

    const env = c.env;
    const listenType = body.listen_type;
    const retryTask = (async () => {
      const initialForwardPromise = forwardNowPlaying(env, resolvedMetadata);
      let retryResult: Awaited<ReturnType<typeof resolveTrackMetadata>> | null = null;

      try {
        retryResult = await resolveTrackMetadata(env, rawMetadata, fixConfig, {
          bypassCache: true,
          totalBudgetMs: ASYNC_RETRY_BUDGET_MS,
          maxMbRetries: ASYNC_RETRY_MAX_MB_RETRIES,
        });

        console.log('[metadata-fix:async]', {
          listenType,
          input: `${rawMetadata.artist_name} - ${rawMetadata.track_name}`,
          output: `${retryResult.metadata.artist_name} - ${retryResult.metadata.track_name}`,
          modified: retryResult.modified,
          source: retryResult.source,
          elapsedMs: retryResult.elapsedMs,
        });
      } catch {
        // Background backfill is best-effort and must never crash the isolate
      } finally {
        // Ensure the initial update finishes before sending a repaired overwrite
        await initialForwardPromise;
      }

      if (!retryResult?.modified) {
        return;
      }

      try {
        const refreshedNowPlaying = buildNowPlayingRecord(
          retryResult.metadata,
          listenType,
          listenedAt,
          updatedAt
        );
        const updated = await updateNowPlayingIfMatches(env, updatedAt, refreshedNowPlaying);
        if (updated) {
          await forwardNowPlaying(env, retryResult.metadata);
        }
      } catch {
        // Ignore best-effort backfill errors
      }
    })();

    runInBackground(c, retryTask);
    return c.json({ status: 'ok' });
  }

  if (body.listen_type === 'single') {
    const historyItemId = crypto.randomUUID();
    const ts = listenedAt
      ? (listenedAt < 1e11 ? listenedAt * 1000 : listenedAt)
      : updatedAt;

    if (!resolveResult.shouldRetryAsync) {
      const forwardResult = await forwardScrobbles(c.env, [
        { metadata: resolvedMetadata, timestampMs: ts },
      ]);

      const historyItem: ScrobbleHistoryItem = {
        id: historyItemId,
        trackName: resolvedMetadata.track_name,
        artistName: resolvedMetadata.artist_name,
        releaseName: resolvedMetadata.release_name,
        timestamp: ts,
        status: resolveResult.modified ? 'modified' : 'forwarded',
        ...(resolveResult.modified ? { ruleApplied: `metadata-fix:${resolveResult.source}` } : {}),
        forwardStatus: forwardResult.status,
      };
      await addHistory(c.env, historyItem);
      return c.json({ status: 'ok' });
    }

    const historyItem: ScrobbleHistoryItem = {
      id: historyItemId,
      trackName: resolvedMetadata.track_name,
      artistName: resolvedMetadata.artist_name,
      releaseName: resolvedMetadata.release_name,
      timestamp: ts,
      status: resolveResult.modified ? 'modified' : 'forwarded',
      ...(resolveResult.modified ? { ruleApplied: `metadata-fix:${resolveResult.source}` } : {}),
      forwardStatus: 'pending',
    };
    await addHistory(c.env, historyItem);

    const env = c.env;
    const listenType = body.listen_type;
    const retryTask = (async () => {
      let finalMetadata = resolvedMetadata;
      let retryModified = false;
      let retrySource: string | undefined;

      try {
        const retryResult = await resolveTrackMetadata(env, rawMetadata, fixConfig, {
          bypassCache: true,
          totalBudgetMs: ASYNC_RETRY_BUDGET_MS,
          maxMbRetries: ASYNC_RETRY_MAX_MB_RETRIES,
        });

        console.log('[metadata-fix:async]', {
          listenType,
          input: `${rawMetadata.artist_name} - ${rawMetadata.track_name}`,
          output: `${retryResult.metadata.artist_name} - ${retryResult.metadata.track_name}`,
          modified: retryResult.modified,
          source: retryResult.source,
          elapsedMs: retryResult.elapsedMs,
        });

        if (retryResult.modified) {
          finalMetadata = retryResult.metadata;
          retryModified = true;
          retrySource = retryResult.source;
        }
      } catch {
        // Fall back to initial resolved metadata so the scrobble is still forwarded
      }

      try {
        const forwardResult = await forwardScrobbles(env, [
          { metadata: finalMetadata, timestampMs: ts },
        ]);

        await updateHistoryItem(env, historyItemId, {
          ...(retryModified
            ? {
                trackName: finalMetadata.track_name,
                artistName: finalMetadata.artist_name,
                releaseName: finalMetadata.release_name,
                status: 'modified',
                ruleApplied: `metadata-fix:${retrySource}`,
              }
            : {}),
          forwardStatus: forwardResult.status,
        });
      } catch {
        // Background backfill is best-effort and must never crash the isolate
      }
    })();

    runInBackground(c, retryTask);
  }

  return c.json({ status: 'ok' });
});

export default router;
