import type { ForwardResult, ForwardTrackPayload, LastFmSession } from '../types/scrobble_schema';
import { kvDelete, kvGetJson, kvPutJson } from './kv';

const LASTFM_API_URL = 'https://ws.audioscrobbler.com/2.0/';
const LASTFM_AUTH_BASE_URL = 'https://www.last.fm/api/auth/';
const LASTFM_SESSION_KEY = 'nekofm:lastfm_session';
const LASTFM_REQUEST_TIMEOUT_MS = 8_000;
const LASTFM_MAX_BATCH_SIZE = 50;
const LASTFM_USER_AGENT = 'NekoFM/1.0';
const LASTFM_ERROR_INVALID_SESSION = 9;

export interface LastFmCredentials {
  apiKey: string;
  apiSecret: string;
}

interface LastFmErrorBody {
  error?: number;
  message?: string;
}

interface LastFmGetSessionResponse extends LastFmErrorBody {
  session?: {
    name?: string;
    key?: string;
    subscriber?: number;
  };
}

interface LastFmScrobbleItemResponse {
  ignoredMessage?: {
    code?: string;
    '#text'?: string;
  };
}

interface LastFmScrobbleResponse extends LastFmErrorBody {
  scrobbles?: {
    '@attr'?: {
      accepted?: number | string;
      ignored?: number | string;
    };
    scrobble?: LastFmScrobbleItemResponse | LastFmScrobbleItemResponse[];
  };
}

type LastFmApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; errorCode?: number; message: string };

/**
 * Safely reads Last.fm API credentials from Cloudflare Worker bindings/secrets.
 */
export function getLastFmCredentials(env?: unknown): LastFmCredentials | null {
  if (!env || typeof env !== 'object') {
    return null;
  }

  const record = env as Record<string, unknown>;
  const apiKey = typeof record.LASTFM_API_KEY === 'string' ? record.LASTFM_API_KEY.trim() : '';
  const apiSecret =
    typeof record.LASTFM_API_SECRET === 'string' ? record.LASTFM_API_SECRET.trim() : '';

  if (!apiKey || !apiSecret) {
    return null;
  }

  return { apiKey, apiSecret };
}

/**
 * Retrieves the stored Last.fm session from KV or in-memory fallback storage.
 */
export async function getLastFmSession(env?: unknown): Promise<LastFmSession | null> {
  const session = await kvGetJson<LastFmSession>(env, LASTFM_SESSION_KEY);
  if (
    !session ||
    typeof session.sessionKey !== 'string' ||
    !session.sessionKey.trim() ||
    typeof session.username !== 'string' ||
    !session.username.trim()
  ) {
    return null;
  }
  return session;
}

/**
 * Persists a Last.fm authenticated session in KV storage.
 */
export async function setLastFmSession(env: unknown, session: LastFmSession): Promise<void> {
  await kvPutJson(env, LASTFM_SESSION_KEY, session);
}

/**
 * Removes the stored Last.fm session from KV storage.
 */
export async function clearLastFmSession(env: unknown): Promise<void> {
  await kvDelete(env, LASTFM_SESSION_KEY);
}

/**
 * Marks the persisted session as invalid so callers stop sending doomed requests until re-linked.
 */
async function markLastFmSessionInvalid(env: unknown, session: LastFmSession): Promise<void> {
  if (session.invalid) {
    return;
  }
  await setLastFmSession(env, { ...session, invalid: true });
}

/**
 * Computes a lowercase hex MD5 digest across both Bun (Docker/standalone) and
 * Cloudflare Workers (native Web Crypto MD5 extension).
 */
async function md5Hex(input: string): Promise<string> {
  const bunRuntime = (
    globalThis as unknown as {
      Bun?: {
        CryptoHasher?: new (algorithm: string) => {
          update(data: string): { digest(encoding: 'hex'): string };
        };
      };
    }
  ).Bun;

  if (bunRuntime?.CryptoHasher) {
    return new bunRuntime.CryptoHasher('md5').update(input).digest('hex');
  }

  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('MD5', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Signs Last.fm API 2.0 parameters according to the official ASCII-sorted MD5 specification.
 */
export async function signLastFmParams(
  params: Record<string, string>,
  apiSecret: string
): Promise<string> {
  const keys = Object.keys(params)
    .filter((key) => key !== 'format' && key !== 'api_sig')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let canonical = '';
  for (const key of keys) {
    canonical += `${key}${params[key]}`;
  }
  canonical += apiSecret;

  return md5Hex(canonical);
}

/**
 * Builds the Last.fm Web Auth URL redirecting back to NekoFM's callback route.
 */
export function buildLastFmAuthUrl(apiKey: string, callbackUrl: string): string {
  const query = new URLSearchParams({
    api_key: apiKey,
    cb: callbackUrl,
  });
  return `${LASTFM_AUTH_BASE_URL}?${query.toString()}`;
}

/**
 * Executes a signed GET or POST request against the Last.fm 2.0 API endpoint.
 */
async function callLastFmApi<T extends LastFmErrorBody>(
  params: Record<string, string>,
  apiSecret: string,
  httpMethod: 'GET' | 'POST' = 'POST'
): Promise<LastFmApiResult<T>> {
  const signature = await signLastFmParams(params, apiSecret);
  const queryParams = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    queryParams.set(key, value);
  }
  queryParams.set('api_sig', signature);
  queryParams.set('format', 'json');

  try {
    const requestUrl =
      httpMethod === 'GET' ? `${LASTFM_API_URL}?${queryParams.toString()}` : LASTFM_API_URL;
    const response = await fetch(requestUrl, {
      method: httpMethod,
      headers: {
        ...(httpMethod === 'POST'
          ? { 'Content-Type': 'application/x-www-form-urlencoded' }
          : {}),
        'User-Agent': LASTFM_USER_AGENT,
      },
      ...(httpMethod === 'POST' ? { body: queryParams.toString() } : {}),
      signal: AbortSignal.timeout(LASTFM_REQUEST_TIMEOUT_MS),
    });

    let parsed: T | null = null;
    try {
      parsed = (await response.json()) as T;
    } catch {
      parsed = null;
    }

    if (parsed && typeof parsed.error === 'number') {
      return {
        ok: false,
        errorCode: parsed.error,
        message: parsed.message ?? `Last.fm error ${parsed.error}`,
      };
    }

    if (!response.ok || !parsed) {
      return {
        ok: false,
        message: `Last.fm HTTP ${response.status}`,
      };
    }

    return { ok: true, data: parsed };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Last.fm network error';
    return { ok: false, message };
  }
}

/**
 * Exchanges a temporary Web Auth callback token for a permanent Last.fm session key and persists it.
 */
export async function exchangeLastFmSession(env: unknown, token: string): Promise<LastFmSession> {
  const credentials = getLastFmCredentials(env);
  if (!credentials) {
    throw new Error('Last.fm API credentials are not configured');
  }

  const trimmedToken = token.trim();
  if (!trimmedToken) {
    throw new Error('Missing Last.fm authorization token');
  }

  const result = await callLastFmApi<LastFmGetSessionResponse>(
    {
      api_key: credentials.apiKey,
      method: 'auth.getSession',
      token: trimmedToken,
    },
    credentials.apiSecret,
    'GET'
  );

  if (!result.ok) {
    throw new Error(result.message);
  }

  const sessionKey = result.data.session?.key?.trim();
  const username = result.data.session?.name?.trim();

  if (!sessionKey || !username) {
    throw new Error('Last.fm returned an incomplete session response');
  }

  const session: LastFmSession = {
    sessionKey,
    username,
    connectedAt: Date.now(),
  };

  await setLastFmSession(env, session);
  return session;
}

/**
 * Sends a track.updateNowPlaying request to Last.fm when credentials and a valid session exist.
 */
export async function updateLastFmNowPlaying(
  env: unknown,
  track: ForwardTrackPayload
): Promise<ForwardResult> {
  const credentials = getLastFmCredentials(env);
  if (!credentials) {
    return { status: 'skipped' };
  }

  const session = await getLastFmSession(env);
  if (!session || session.invalid) {
    return { status: 'skipped' };
  }

  const artist = track.artistName.trim();
  const title = track.trackName.trim();
  if (!artist || !title) {
    return { status: 'skipped' };
  }

  const params: Record<string, string> = {
    api_key: credentials.apiKey,
    artist,
    method: 'track.updateNowPlaying',
    sk: session.sessionKey,
    track: title,
  };

  const album = track.releaseName?.trim();
  if (album) {
    params.album = album;
  }
  if (
    typeof track.durationSeconds === 'number' &&
    Number.isFinite(track.durationSeconds) &&
    track.durationSeconds > 0
  ) {
    params.duration = String(Math.round(track.durationSeconds));
  }
  const mbid = track.mbid?.trim();
  if (mbid) {
    params.mbid = mbid;
  }

  const result = await callLastFmApi<LastFmErrorBody>(params, credentials.apiSecret);
  if (!result.ok) {
    console.warn('[lastfm:now-playing] failed', {
      artist,
      track: title,
      errorCode: result.errorCode,
      message: result.message,
    });
    if (result.errorCode === LASTFM_ERROR_INVALID_SESSION) {
      await markLastFmSessionInvalid(env, session);
    }
    return { status: 'failed', error: result.message };
  }

  console.log('[lastfm:now-playing] sent', { artist, track: title });
  return { status: 'sent' };
}

/**
 * Submits one or more completed scrobbles to Last.fm in sequential chunks of up to 50 tracks.
 */
export async function scrobbleTracksToLastFm(
  env: unknown,
  tracks: ForwardTrackPayload[]
): Promise<ForwardResult> {
  const validTracks = tracks.filter(
    (item) =>
      item.artistName.trim().length > 0 &&
      item.trackName.trim().length > 0 &&
      typeof item.timestamp === 'number' &&
      Number.isFinite(item.timestamp) &&
      item.timestamp > 0
  );

  if (validTracks.length === 0) {
    return { status: 'skipped' };
  }

  const credentials = getLastFmCredentials(env);
  if (!credentials) {
    return { status: 'skipped' };
  }

  const session = await getLastFmSession(env);
  if (!session || session.invalid) {
    return { status: 'skipped' };
  }

  let totalAccepted = 0;
  let totalIgnored = 0;
  let lastError: string | undefined;

  for (let offset = 0; offset < validTracks.length; offset += LASTFM_MAX_BATCH_SIZE) {
    const chunk = validTracks.slice(offset, offset + LASTFM_MAX_BATCH_SIZE);
    const params: Record<string, string> = {
      api_key: credentials.apiKey,
      method: 'track.scrobble',
      sk: session.sessionKey,
    };

    chunk.forEach((item, index) => {
      params[`artist[${index}]`] = item.artistName.trim();
      params[`track[${index}]`] = item.trackName.trim();
      params[`timestamp[${index}]`] = String(Math.floor(item.timestamp!));

      const album = item.releaseName?.trim();
      if (album) {
        params[`album[${index}]`] = album;
      }
      if (
        typeof item.durationSeconds === 'number' &&
        Number.isFinite(item.durationSeconds) &&
        item.durationSeconds > 0
      ) {
        params[`duration[${index}]`] = String(Math.round(item.durationSeconds));
      }
      const mbid = item.mbid?.trim();
      if (mbid) {
        params[`mbid[${index}]`] = mbid;
      }
    });

    const result = await callLastFmApi<LastFmScrobbleResponse>(params, credentials.apiSecret);
    if (!result.ok) {
      lastError = result.message;
      console.warn('[lastfm:scrobble] batch failed', {
        batchSize: chunk.length,
        offset,
        errorCode: result.errorCode,
        message: result.message,
      });

      if (result.errorCode === LASTFM_ERROR_INVALID_SESSION) {
        await markLastFmSessionInvalid(env, session);
        break;
      }
      continue;
    }

    const attr = result.data.scrobbles?.['@attr'];
    const accepted = Number(attr?.accepted ?? chunk.length);
    const ignored = Number(attr?.ignored ?? 0);

    if (Number.isFinite(accepted)) {
      totalAccepted += accepted;
    }
    if (Number.isFinite(ignored)) {
      totalIgnored += ignored;
    }

    if (ignored > 0) {
      const rawScrobbles = result.data.scrobbles?.scrobble;
      const scrobbleList = Array.isArray(rawScrobbles)
        ? rawScrobbles
        : rawScrobbles
          ? [rawScrobbles]
          : [];
      const ignoredReasons = scrobbleList
        .map((entry) => entry.ignoredMessage)
        .filter((msg) => msg && msg.code && msg.code !== '0');
      console.warn('[lastfm:scrobble] batch had ignored tracks', {
        batchSize: chunk.length,
        accepted,
        ignored,
        ignoredReasons,
      });
    } else {
      console.log('[lastfm:scrobble] sent', {
        batchSize: chunk.length,
        accepted,
      });
    }
  }

  if (lastError) {
    return {
      status: 'failed',
      accepted: totalAccepted,
      ignored: totalIgnored,
      error: lastError,
    };
  }

  return {
    status: 'sent',
    accepted: totalAccepted,
    ignored: totalIgnored,
  };
}
