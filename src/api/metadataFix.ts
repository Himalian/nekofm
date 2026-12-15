import { Hono } from 'hono';
import type { ListenBrainz } from '../types/listenbrainz';
import {
  getMetadataFixConfig,
  normalizeMetadataFixConfig,
  setMetadataFixConfig,
  type MetadataFixConfig,
} from '../services/metadataFixConfig';
import { resolveTrackMetadata } from '../services/musicBrainz';

const router = new Hono<{ Bindings: CloudflareBindings }>();

/**
 * GET /api/metadata-fix
 * Returns the active metadata auto-fix configuration.
 */
router.get('/', async (c) => {
  const config = await getMetadataFixConfig(c.env);
  return c.json({ config });
});

/**
 * PUT /api/metadata-fix
 * Updates the metadata auto-fix configuration.
 */
router.put('/', async (c) => {
  let body: Partial<MetadataFixConfig>;
  try {
    body = await c.req.json<Partial<MetadataFixConfig>>();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const config = await setMetadataFixConfig(c.env, body);
  return c.json({ success: true, config });
});

interface MetadataFixTestRequest {
  track_name?: string;
  artist_name?: string;
  release_name?: string;
  duration_ms?: number;
  isrc?: string;
  artist_mbids?: string[];
  mode?: MetadataFixConfig['mode'];
  jpArtistOnly?: boolean;
  featArtistPolicy?: MetadataFixConfig['featArtistPolicy'];
  dryRun?: boolean;
  bypassCache?: boolean;
}

/**
 * POST /api/metadata-fix/test
 * Tests metadata resolution for an arbitrary track payload without polluting KV cache by default.
 */
router.post('/test', async (c) => {
  let body: MetadataFixTestRequest;
  try {
    body = await c.req.json<MetadataFixTestRequest>();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const trackName = body.track_name?.trim();
  const artistName = body.artist_name?.trim();
  if (!trackName || !artistName) {
    return c.json({ error: 'track_name and artist_name are required' }, 400);
  }

  const storedConfig = await getMetadataFixConfig(c.env);
  const effectiveConfig = normalizeMetadataFixConfig(
    {
      mode: body.mode ?? (storedConfig.mode === 'off' ? 'fix' : storedConfig.mode),
      jpArtistOnly: body.jpArtistOnly,
      featArtistPolicy: body.featArtistPolicy,
    },
    storedConfig
  );

  const additionalInfo: ListenBrainz.AdditionalInfo = {};
  if (typeof body.duration_ms === 'number' && Number.isFinite(body.duration_ms) && body.duration_ms > 0) {
    additionalInfo.duration_ms = body.duration_ms;
  }
  if (body.isrc?.trim()) {
    additionalInfo.isrc = body.isrc.trim();
  }
  if (Array.isArray(body.artist_mbids) && body.artist_mbids.length > 0) {
    additionalInfo.artist_mbids = body.artist_mbids;
  }

  const inputMetadata: ListenBrainz.TrackMetadata = {
    track_name: trackName,
    artist_name: artistName,
    ...(body.release_name?.trim() ? { release_name: body.release_name.trim() } : {}),
    ...(Object.keys(additionalInfo).length > 0 ? { additional_info: additionalInfo } : {}),
  };

  const result = await resolveTrackMetadata(c.env, inputMetadata, effectiveConfig, {
    dryRun: body.dryRun ?? true,
    bypassCache: body.bypassCache ?? false,
    totalBudgetMs: 6000,
    maxMbRetries: 1,
  });

  return c.json({
    input: inputMetadata,
    output: result.metadata,
    modified: result.modified,
    source: result.source,
    fromCache: result.fromCache,
    shouldRetryAsync: result.shouldRetryAsync,
    artistProfile: result.artistProfile,
    elapsedMs: result.elapsedMs,
    config: effectiveConfig,
  });
});

export default router;
