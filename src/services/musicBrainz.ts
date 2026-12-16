import type { ListenBrainz } from '../types/listenbrainz';
import { kvGetJson, kvPutJson } from './kv';
import type { MetadataFixConfig } from './metadataFixConfig';

const MB_USER_AGENT = 'NekoFM/0.1 ( https://github.com/Himalian/nekofm )';
const DEFAULT_HTTP_HEADERS: Record<string, string> = {
  'User-Agent': MB_USER_AGENT,
  Accept: 'application/json',
};

const DEFAULT_PRE_PROBE_TIMEOUT_MS = 2500;
const DEFAULT_MB_TIMEOUT_MS = 2500;
const DEFAULT_TOTAL_BUDGET_MS = 4000;
const MB_MIN_INTERVAL_MS = 1050;

const TTL_RESOLVED_SECONDS = 30 * 24 * 60 * 60; // 30 days
const TTL_NOT_FOUND_SECONDS = 24 * 60 * 60; // 24 hours
const TTL_TRANSIENT_SECONDS = 10 * 60; // 10 minutes

const MAX_DURATION_DIFF_MS = 15_000;
const MIN_MB_SCORE = 85;

export type MetadataFixSource =
  | 'off'
  | 'cache'
  | 'cache-miss-only'
  | 'skipped-non-jp'
  | 'musicbrainz-isrc'
  | 'musicbrainz-jp'
  | 'itunes-jp'
  | 'none';

export interface ArtistProfile {
  arid: string | null;
  canonicalName: string | null;
  country: string | null;
  isJp: boolean;
  status: 'resolved' | 'not_found' | 'transient_error';
  updatedAt: number;
}

export interface CachedTrackFact {
  status: 'resolved' | 'degraded' | 'not_found';
  source: Exclude<MetadataFixSource, 'off' | 'cache' | 'cache-miss-only' | 'skipped-non-jp'>;
  canonicalTrack?: string;
  canonicalArtistFull?: string;
  canonicalArtistPrimary?: string;
  canonicalRelease?: string;
  recordingMbid?: string;
  releaseMbid?: string;
  releaseGroupMbid?: string;
  artistMbids?: string[];
  isrc?: string;
  durationMs?: number;
  updatedAt: number;
}

export interface ResolveTrackOptions {
  /** Skip writing results to KV cache (useful for /test endpoint). */
  dryRun?: boolean;
  /** Ignore existing KV cache entries and force fresh external lookups. */
  bypassCache?: boolean;
  /** Only check KV cache; never perform external HTTP requests (used for import batches). */
  cacheOnly?: boolean;
  /** Overall latency budget in ms before bailing out gracefully. */
  totalBudgetMs?: number;
  /** Max retries for transient 503/429 responses (higher for async background retries). */
  maxMbRetries?: number;
}

export interface ResolveTrackResult {
  metadata: ListenBrainz.TrackMetadata;
  modified: boolean;
  source: MetadataFixSource;
  fromCache: boolean;
  shouldRetryAsync: boolean;
  artistProfile: ArtistProfile | null;
  elapsedMs: number;
}

// --- External API response shapes ---

interface MbArtistArea {
  name?: string;
  'iso-3166-1-codes'?: string[];
}

interface MbArtistAlias {
  name?: string;
  locale?: string | null;
  primary?: boolean | null;
}

interface MbArtist {
  id: string;
  score?: number;
  name: string;
  country?: string;
  area?: MbArtistArea;
  aliases?: MbArtistAlias[];
}

interface MbArtistSearchResponse {
  artists?: MbArtist[];
}

interface MbArtistCredit {
  name?: string;
  joinphrase?: string;
  artist?: {
    id?: string;
    name?: string;
  };
}

interface MbRelease {
  id?: string;
  title?: string;
  status?: string;
  date?: string;
  country?: string;
  'release-group'?: {
    id?: string;
    title?: string;
    'primary-type'?: string;
  };
}

interface MbRecording {
  id: string;
  score?: number;
  title: string;
  length?: number;
  'artist-credit'?: MbArtistCredit[];
  releases?: MbRelease[];
  isrcs?: string[];
}

interface MbRecordingSearchResponse {
  count?: number;
  recordings?: MbRecording[];
}

interface DeezerSearchTrack {
  id: number;
  title: string;
  duration?: number;
  artist?: { name?: string };
  album?: { title?: string };
}

interface DeezerSearchResponse {
  data?: DeezerSearchTrack[];
}

interface DeezerTrackDetail {
  id: number;
  title?: string;
  isrc?: string;
  duration?: number;
}

interface ItunesTrack {
  wrapperType?: string;
  trackId: number;
  artistId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  collectionArtistName?: string;
  primaryGenreName?: string;
  trackTimeMillis?: number;
}

interface ItunesArtist {
  artistId: number;
  artistName?: string;
  primaryGenreName?: string;
}

interface ItunesSearchResponse {
  results?: ItunesTrack[];
}

interface ItunesArtistSearchResponse {
  results?: ItunesArtist[];
}

interface FetchJsonOutcome<T> {
  data: T | null;
  transientError: boolean;
}

// --- Text & utility helpers ---

const REMASTER_SUFFIX_REGEX =
  /\s*(?:[\(\[]\s*(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?\s*[\)\]]|-\s*(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?$)/gi;

const ALT_VERSION_SUFFIX_REGEX =
  /(?:[\(\[\-〜~]\s*[^\)\]\-〜~]*\b(?:remix|re-mix|live|instrumental|inst\.?|karaoke|off\s*vocal|acoustic|cover)\b[^\)\]\-〜~]*[\)\]\-〜~]?|\b(?:remix|re-mix|instrumental|karaoke|off\s*vocal)\b|リミックス|オフボーカル|インスト|アレンジ|カバー)/i;

/**
 * Strips parenthesized/bracketed featuring credits from a track or release title.
 */
export function stripFeat(text: string): string {
  return text
    .replace(/\s*[\(\[]\s*(?:feat\.|ft\.|featuring)[^\)\]]*[\)\]]/gi, '')
    .trim();
}

/**
 * Strips streaming remaster suffixes such as "[2026 Remaster]", "(Remastered 2024)", or "- 2026 Remaster".
 */
export function stripRemasterSuffix(text: string): string {
  return text.replace(REMASTER_SUFFIX_REGEX, '').trim();
}

function hasRemasterSuffix(text: string): boolean {
  REMASTER_SUFFIX_REGEX.lastIndex = 0;
  return REMASTER_SUFFIX_REGEX.test(text);
}

function hasAlternateVersionSuffix(text: string): boolean {
  return ALT_VERSION_SUFFIX_REGEX.test(text);
}

/**
 * Strips common streaming release suffixes such as "- Single", "- EP", and "(Remastered)".
 */
export function stripReleaseSuffix(text: string): string {
  return stripRemasterSuffix(text.replace(/\s*-\s*(?:Single|EP)$/i, '')).trim();
}

/**
 * Extracts the primary artist name by removing featuring suffixes.
 */
export function extractPrimaryArtist(artist: string): string {
  const withoutParens = stripFeat(artist);
  return withoutParens
    .replace(/\s+(?:feat\.|ft\.|featuring)\s+.+$/i, '')
    .trim();
}

/**
 * Escapes Lucene special characters before embedding text in a MusicBrainz query.
 */
export function escapeLuceneQuery(text: string): string {
  return text.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');
}

function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function isAsciiOnly(text: string): boolean {
  return /^[\x20-\x7E]+$/.test(text);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function buildArtistCacheKey(primaryArtist: string): Promise<string> {
  const hash = await sha256Hex(normalizeText(primaryArtist));
  return `nekofm:artist_profile:v2:${hash}`;
}

async function buildTrackCacheKey(
  primaryArtist: string,
  cleanTrack: string,
  durationMs?: number
): Promise<string> {
  const durationBucket =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? String(Math.round(durationMs / 10_000))
      : 'na';
  const raw = `${normalizeText(primaryArtist)}|${normalizeText(cleanTrack)}|${durationBucket}`;
  const hash = await sha256Hex(raw);
  return `nekofm:meta_cache:v5:${hash}`;
}

function resolveDurationMs(metadata: ListenBrainz.TrackMetadata): number | undefined {
  const info = metadata.additional_info;
  if (typeof info?.duration_ms === 'number' && Number.isFinite(info.duration_ms) && info.duration_ms > 0) {
    return info.duration_ms;
  }
  if (typeof info?.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
    return info.duration * 1000;
  }
  return undefined;
}

/**
 * Computes a lightweight token/substring overlap score in [0, 1] between two strings.
 */
function textSimilarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    return Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
  }
  const tokensA = new Set(na.split(/[^a-z0-9\p{L}]+/u).filter(Boolean));
  const tokensB = new Set(nb.split(/[^a-z0-9\p{L}]+/u).filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

/**
 * Fetches JSON with an AbortController timeout, flagging 429/503/timeout as transient errors.
 */
async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>
): Promise<FetchJsonOutcome<T>> {
  if (timeoutMs <= 100) {
    return { data: null, transientError: true };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      headers: {
        ...DEFAULT_HTTP_HEADERS,
        ...headers,
      },
      signal: controller.signal,
    });

    if (res.ok) {
      return { data: (await res.json()) as T, transientError: false };
    }

    const parsedUrl = new URL(url);
    console.warn('[metadata-fix:http]', {
      host: parsedUrl.host,
      path: parsedUrl.pathname,
      status: res.status,
      elapsedMs: Date.now() - startedAt,
    });

    if (res.status === 429 || res.status === 503 || res.status >= 500) {
      return { data: null, transientError: true };
    }

    return { data: null, transientError: false };
  } catch (error) {
    const parsedUrl = new URL(url);
    console.warn('[metadata-fix:http]', {
      host: parsedUrl.host,
      path: parsedUrl.pathname,
      error: error instanceof Error ? error.name : 'fetch_error',
      elapsedMs: Date.now() - startedAt,
      timeoutMs,
    });
    return { data: null, transientError: true };
  } finally {
    clearTimeout(timer);
  }
}

// --- MusicBrainz rate-limited client helper ---

class MbRequestTracker {
  private lastRequestAt = 0;
  private readonly deadlineAt: number;
  private readonly maxRetries: number;

  constructor(startedAt: number, totalBudgetMs: number, maxRetries: number) {
    this.deadlineAt = startedAt + totalBudgetMs;
    this.maxRetries = maxRetries;
  }

  remainingMs(): number {
    return Math.max(0, this.deadlineAt - Date.now());
  }

  async getJson<T>(url: string): Promise<FetchJsonOutcome<T>> {
    const headers = {
      'User-Agent': MB_USER_AGENT,
      Accept: 'application/json',
    };

    let lastOutcome: FetchJsonOutcome<T> = { data: null, transientError: true };

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (this.lastRequestAt > 0) {
        const sinceLast = Date.now() - this.lastRequestAt;
        const waitMs = Math.max(0, MB_MIN_INTERVAL_MS - sinceLast);
        if (waitMs > 0) {
          if (waitMs + 400 > this.remainingMs()) {
            return { data: null, transientError: true };
          }
          await sleep(waitMs);
        }
      }

      const timeoutMs = Math.min(DEFAULT_MB_TIMEOUT_MS, this.remainingMs());
      if (timeoutMs <= 200) {
        return { data: null, transientError: true };
      }

      this.lastRequestAt = Date.now();
      lastOutcome = await fetchJsonWithTimeout<T>(url, timeoutMs, headers);

      if (!lastOutcome.transientError) {
        return lastOutcome;
      }

      if (attempt < this.maxRetries) {
        const backoffMs = 1200 * (attempt + 1);
        if (backoffMs + 500 > this.remainingMs()) {
          return lastOutcome;
        }
        await sleep(backoffMs);
      }
    }

    return lastOutcome;
  }
}

// --- Step 1: JP Artist Profile Gate ---

function isArtistJpByMb(artist: MbArtist): boolean {
  if (artist.country?.toUpperCase() === 'JP') {
    return true;
  }
  const isoCodes = artist.area?.['iso-3166-1-codes'];
  if (Array.isArray(isoCodes) && isoCodes.some((c) => c.toUpperCase() === 'JP')) {
    return true;
  }
  if (artist.area?.name?.toLowerCase() === 'japan') {
    return true;
  }
  return false;
}

function selectBestMbArtist(artists: MbArtist[], queryArtist: string): MbArtist | null {
  const normalizedQuery = normalizeText(queryArtist);
  const exactMatches = artists.filter((candidate) => {
    if (normalizeText(candidate.name) === normalizedQuery) {
      return true;
    }
    const aliases = candidate.aliases ?? [];
    return aliases.some((alias) => alias.name && normalizeText(alias.name) === normalizedQuery);
  });

  if (exactMatches.length > 0) {
    // Disambiguate homonymous artists (e.g. "RIM" -> BE rapper vs JP artist 理芽):
    // prefer a JP candidate here; downstream track lookup still verifies the song belongs to them.
    const jpExact = exactMatches.find((candidate) => isArtistJpByMb(candidate));
    return jpExact ?? exactMatches[0];
  }

  const jpHighScore = artists.find(
    (candidate) => isArtistJpByMb(candidate) && (candidate.score ?? 0) >= MIN_MB_SCORE
  );
  if (jpHighScore) {
    return jpHighScore;
  }

  const top = artists[0];
  if (top && (top.score ?? 0) >= MIN_MB_SCORE) {
    return top;
  }
  return null;
}

async function resolveArtistProfile(
  env: unknown,
  primaryArtist: string,
  artistMbidHint: string | undefined,
  mbTracker: MbRequestTracker,
  options: ResolveTrackOptions
): Promise<{ profile: ArtistProfile; fromCache: boolean }> {
  const cacheKey = await buildArtistCacheKey(primaryArtist);

  if (!options.bypassCache) {
    const cached = await kvGetJson<ArtistProfile>(env, cacheKey);
    if (cached) {
      return { profile: cached, fromCache: true };
    }
  }

  let matchedArtist: MbArtist | null = null;
  let transientError = false;

  if (artistMbidHint) {
    const url = `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(artistMbidHint)}?fmt=json`;
    const outcome = await mbTracker.getJson<MbArtist>(url);
    matchedArtist = outcome.data;
    transientError = outcome.transientError;
  }

  if (!matchedArtist && !transientError) {
    const escaped = escapeLuceneQuery(primaryArtist);
    const url = `https://musicbrainz.org/ws/2/artist/?${new URLSearchParams({
      query: `artist:"${escaped}" OR alias:"${escaped}"`,
      limit: '10',
      fmt: 'json',
    })}`;
    const outcome = await mbTracker.getJson<MbArtistSearchResponse>(url);
    transientError = outcome.transientError;
    if (outcome.data?.artists?.length) {
      matchedArtist = selectBestMbArtist(outcome.data.artists, primaryArtist);
    }
  }

  let profile: ArtistProfile;
  let ttlSeconds: number;

  if (matchedArtist) {
    profile = {
      arid: matchedArtist.id,
      canonicalName: matchedArtist.name,
      country: matchedArtist.country ?? matchedArtist.area?.['iso-3166-1-codes']?.[0] ?? null,
      isJp: isArtistJpByMb(matchedArtist),
      status: 'resolved',
      updatedAt: Date.now(),
    };
    ttlSeconds = TTL_RESOLVED_SECONDS;
  } else if (transientError) {
    profile = {
      arid: null,
      canonicalName: null,
      country: null,
      isJp: false,
      status: 'transient_error',
      updatedAt: Date.now(),
    };
    ttlSeconds = TTL_TRANSIENT_SECONDS;
  } else {
    profile = {
      arid: null,
      canonicalName: null,
      country: null,
      isJp: false,
      status: 'not_found',
      updatedAt: Date.now(),
    };
    ttlSeconds = TTL_NOT_FOUND_SECONDS;
  }

  if (!options.dryRun && profile.status !== 'transient_error') {
    await kvPutJson(env, cacheKey, profile, ttlSeconds);
  }

  return { profile, fromCache: false };
}

// --- Step 2: Pre-Probes (Deezer ISRC + iTunes JP) ---

async function fetchDeezerIsrc(
  cleanTrack: string,
  primaryArtist: string,
  durationMs: number | undefined,
  timeoutMs: number
): Promise<string | null> {
  const startedAt = Date.now();
  const searchUrl = `https://api.deezer.com/search?${new URLSearchParams({
    q: `${cleanTrack} ${primaryArtist}`,
    limit: '5',
  })}`;

  const searchOutcome = await fetchJsonWithTimeout<DeezerSearchResponse>(searchUrl, timeoutMs);
  const candidates = searchOutcome.data?.data ?? [];
  if (candidates.length === 0) {
    return null;
  }

  let best: DeezerSearchTrack | null = null;
  let bestScore = -1;

  for (const item of candidates) {
    const titleSim = textSimilarity(cleanTrack, stripFeat(item.title));
    const artistSim = item.artist?.name ? textSimilarity(primaryArtist, item.artist.name) : 0;
    const itemDurationMs = typeof item.duration === 'number' ? item.duration * 1000 : undefined;

    if (durationMs && itemDurationMs && Math.abs(durationMs - itemDurationMs) > MAX_DURATION_DIFF_MS) {
      continue;
    }

    const combined = titleSim * 0.6 + artistSim * 0.4;
    if (combined >= 0.45 && combined > bestScore) {
      bestScore = combined;
      best = item;
    }
  }

  if (!best) {
    return null;
  }

  const remaining = timeoutMs - (Date.now() - startedAt);
  if (remaining <= 200) {
    return null;
  }

  const detailOutcome = await fetchJsonWithTimeout<DeezerTrackDetail>(
    `https://api.deezer.com/track/${best.id}`,
    remaining
  );
  const isrc = detailOutcome.data?.isrc?.trim();
  return isrc && isrc.length > 0 ? isrc : null;
}

const JP_EXCLUSIVE_GENRES = new Set([
  'j-pop',
  'j-rock',
  'anime',
  'アニメ',
  'kayokyoku',
  '歌謡曲',
  'enka',
  '演歌',
]);

const NON_JP_CJK_GENRES = new Set([
  'c-pop',
  'mandopop',
  'cantopop',
  'chinese',
  'k-pop',
  'マンドポップ',
  'カントポップ',
]);

function isJpExclusiveGenre(genre?: string): boolean {
  if (!genre) return false;
  return JP_EXCLUSIVE_GENRES.has(genre.trim().toLowerCase());
}

function isNonJpCjkGenre(genre?: string): boolean {
  if (!genre) return false;
  return NON_JP_CJK_GENRES.has(genre.trim().toLowerCase());
}

function containsJapaneseKana(text?: string): boolean {
  if (!text) return false;
  return /[\u3040-\u309F\u30A0-\u30FF]/.test(text);
}

function containsJapaneseOrKanji(text?: string): boolean {
  if (!text) return false;
  return /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(text);
}

/**
 * Checks whether an iTunes JP match can be safely treated as a Japanese track
 * without misclassifying Western artists (whose JP store names may be katakana-only)
 * or Chinese/Korean artists.
 */
function isVerifiedJpItunesMatch(
  match: ItunesJpMatch,
  originalMetadata: ListenBrainz.TrackMetadata
): boolean {
  if (isJpExclusiveGenre(match.primaryGenreName)) {
    return true;
  }
  if (isNonJpCjkGenre(match.primaryGenreName)) {
    return false;
  }
  // If the incoming track or album already uses Japanese kana (e.g. "バイオレンストリガー"),
  // an ASCII artist like "Hachioji P" resolving to "八王子P" is unambiguously Japanese.
  if (
    containsJapaneseKana(originalMetadata.track_name) ||
    containsJapaneseKana(originalMetadata.release_name)
  ) {
    return true;
  }
  // If an ASCII input track translated into a kana or kanji JP track title (e.g. "Imperial Girl"
  // -> "帝国少女"; Western tracks keep English titles on Apple Music JP), treat it as Japanese.
  if (isAsciiOnly(originalMetadata.track_name) && containsJapaneseOrKanji(match.trackName)) {
    return true;
  }
  // If an ASCII/absent input release translated into a kana or kanji JP album title
  // (e.g. "odoru yo-ni" -> "踊る様に"; Western albums keep English titles on Apple Music JP),
  // treat it as Japanese.
  if (
    match.collectionName &&
    (!originalMetadata.release_name || isAsciiOnly(originalMetadata.release_name)) &&
    containsJapaneseOrKanji(match.collectionName)
  ) {
    return true;
  }
  return false;
}

/**
 * Extracts normalized remix descriptor text (e.g. "maretu" from "失敗作少女 (MARETU Remix)")
 * so a specific remix is never silently replaced by a different remixer's version.
 */
function extractRemixLabel(title: string): string | null {
  const match = title.match(/[\(\[\-〜~]\s*([^\)\]\-〜~]*?\b(?:remix|re-mix)\b[^\)\]\-〜~]*)/i);
  if (!match?.[1]) return null;
  const cleaned = normalizeText(match[1].replace(/\b(?:remix|re-mix)\b/gi, ''));
  return cleaned || null;
}

/**
 * Computes artist similarity while recognizing collaborations (e.g. "かいりきベア" vs "かいりきベア & MARETU").
 */
function artistSimilarity(queryArtist: string, candidateArtist: string): number {
  const direct = textSimilarity(queryArtist, candidateArtist);
  const lead = textSimilarity(queryArtist, extractLeadCollaborator(candidateArtist)) * 0.95;
  return Math.max(direct, lead);
}
/**
 * Extracts the lead collaborator from multi-artist strings (e.g. "廻花 & 花譜" -> "廻花")
 * for secondary artist lookup and MusicBrainz recording queries.
 */
function extractLeadCollaborator(artist: string): string {
  const primary = extractPrimaryArtist(artist);
  return primary
    .split(/\s*(?:&|,|×|\bwith\b)\s*/i)[0]
    ?.trim() || primary;
}

interface ItunesJpMatch {
  trackName: string;
  artistName: string;
  collectionName?: string;
  collectionArtistName?: string;
  primaryGenreName?: string;
  durationMs?: number;
  confident: boolean;
}

function pickBestItunesCandidate(
  results: ItunesTrack[],
  cleanTrack: string,
  primaryArtist: string,
  canonicalArtist: string | null,
  durationMs: number | undefined
): ItunesJpMatch | null {
  let best: ItunesJpMatch | null = null;
  let bestScore = -1;

  // Precompute whether every exact-title hit for a kana-containing track points to a single artist
  // (handles romanized artist names like "Bungeitengoku - 翳りの讃歌" -> "文藝天国 - 翳りの讃歌"
  // even when US store uses a different English translation like "Blooming Bungei").
  const inputHasKana = containsJapaneseKana(cleanTrack);
  const exactTitleArtists = new Set<string>();
  if (inputHasKana) {
    for (const item of results) {
      if (!item.trackName || !item.artistName) continue;
      if (textSimilarity(cleanTrack, stripFeat(item.trackName)) >= 0.9) {
        exactTitleArtists.add(normalizeText(extractLeadCollaborator(item.artistName)));
      }
    }
  }

  const inputRemixLabel = extractRemixLabel(cleanTrack);

  for (const item of results) {
    if (!item.trackName || !item.artistName) continue;

    const itemCleanTrack = stripFeat(item.trackName);
    const itemRemixLabel = extractRemixLabel(itemCleanTrack);
    // Reject mismatched remixer versions (e.g. "MARETU Remix" must never match "稲葉曇 Remix")
    if (inputRemixLabel && itemRemixLabel && textSimilarity(inputRemixLabel, itemRemixLabel) < 0.5) {
      continue;
    }

    const titleSim = textSimilarity(cleanTrack, itemCleanTrack);
    const artistSim = Math.max(
      artistSimilarity(primaryArtist, item.artistName),
      canonicalArtist ? artistSimilarity(canonicalArtist, item.artistName) : 0
    );

    const hasDuration = typeof durationMs === 'number' && typeof item.trackTimeMillis === 'number';
    const durationDiff = hasDuration ? Math.abs(durationMs - item.trackTimeMillis!) : null;

    if (durationDiff !== null && durationDiff > MAX_DURATION_DIFF_MS) {
      continue;
    }

    // For JP romanized tracks (e.g. "akanesasu" -> "あかねさす頃"), titleSim can be 0
    // while canonicalArtist matches strongly (e.g. "ずっと真夜中でいいのに。") and duration matches closely.
    const durationBonus = durationDiff !== null ? Math.max(0, 1 - durationDiff / MAX_DURATION_DIFF_MS) * 0.4 : 0;
    const exactTitleBonus = titleSim === 1 ? 0.15 : 0;
    // Prefer original studio editions over Remaster/Live/Instrumental variants when the input has no such tag
    const remasterPenalty = !hasRemasterSuffix(cleanTrack) && hasRemasterSuffix(item.trackName) ? 0.08 : 0;
    const altVersionPenalty =
      !hasAlternateVersionSuffix(cleanTrack) && hasAlternateVersionSuffix(item.trackName) ? 0.25 : 0;
    const score =
      titleSim * 0.55 + artistSim * 0.35 + durationBonus + exactTitleBonus - remasterPenalty - altVersionPenalty;

    const isArtistMatch = artistSim >= 0.6;
    const isTitleOrExactDuration = titleSim >= 0.5 || (durationDiff !== null && durationDiff <= 5000);
    const isUnambiguousKanaTitleHit =
      inputHasKana &&
      titleSim >= 0.9 &&
      isAsciiOnly(primaryArtist) &&
      !isAsciiOnly(item.artistName) &&
      !isNonJpCjkGenre(item.primaryGenreName) &&
      exactTitleArtists.size === 1;
    const isCrossScriptJpHit =
      (titleSim >= 0.85 &&
        (isJpExclusiveGenre(item.primaryGenreName) || (durationDiff !== null && durationDiff <= 5000))) ||
      isUnambiguousKanaTitleHit;

    if ((isArtistMatch || titleSim >= 0.7) && score > bestScore) {
      bestScore = score;
      best = {
        trackName: item.trackName,
        artistName: item.artistName,
        collectionName: item.collectionName ? stripReleaseSuffix(item.collectionName) : undefined,
        collectionArtistName: item.collectionArtistName?.trim() || undefined,
        primaryGenreName: item.primaryGenreName?.trim() || undefined,
        durationMs: item.trackTimeMillis,
        confident: (isArtistMatch && (isTitleOrExactDuration || results.length === 1)) || isCrossScriptJpHit,
      };
    }
  }

  return best;
}

/**
 * Fallback when iTunes song full-text search misses an indie/Vocaloid album track
 * (e.g. "4o - Teiteishinjae"): resolve the artist ID on iTunes JP, fetch their US & JP
 * song catalogs in parallel, and align the exact track by Apple trackId.
 */
async function lookupTrackViaItunesArtistCatalog(
  cleanTrack: string,
  primaryArtist: string,
  canonicalArtist: string | null,
  durationMs: number | undefined,
  timeoutMs: number
): Promise<ItunesJpMatch | null> {
  const startedAt = Date.now();
  if (timeoutMs <= 600) {
    return null;
  }

  const artistSearchTerm = canonicalArtist || primaryArtist;
  const artistUrl = `https://itunes.apple.com/search?${new URLSearchParams({
    term: artistSearchTerm,
    country: 'jp',
    lang: 'ja_jp',
    entity: 'musicArtist',
    limit: '5',
  })}`;
  const artistOutcome = await fetchJsonWithTimeout<ItunesArtistSearchResponse>(
    artistUrl,
    Math.min(timeoutMs, 1200)
  );
  const candidates = (artistOutcome.data?.results ?? []).filter((a) => {
    if (!a.artistId || !a.artistName) return false;
    const norm = normalizeText(a.artistName);
    return (
      norm === normalizeText(primaryArtist) ||
      (canonicalArtist !== null && norm === normalizeText(canonicalArtist))
    );
  });

  if (candidates.length === 0) {
    return null;
  }

  // Prefer artists tagged with JP-exclusive genres (disambiguates homonyms like "4o")
  candidates.sort((a, b) => {
    const aJp = isJpExclusiveGenre(a.primaryGenreName) ? 0 : 1;
    const bJp = isJpExclusiveGenre(b.primaryGenreName) ? 0 : 1;
    return aJp - bJp;
  });

  const targetArtist = candidates[0];
  const remaining = timeoutMs - (Date.now() - startedAt);
  if (remaining <= 350) {
    return null;
  }

  const jpCatalogUrl = `https://itunes.apple.com/lookup?${new URLSearchParams({
    id: String(targetArtist.artistId),
    entity: 'song',
    country: 'jp',
    lang: 'ja_jp',
    limit: '100',
  })}`;
  const usCatalogUrl = `https://itunes.apple.com/lookup?${new URLSearchParams({
    id: String(targetArtist.artistId),
    entity: 'song',
    country: 'us',
    limit: '100',
  })}`;

  const [jpCatalog, usCatalog] = await Promise.all([
    fetchJsonWithTimeout<ItunesSearchResponse>(jpCatalogUrl, remaining),
    fetchJsonWithTimeout<ItunesSearchResponse>(usCatalogUrl, remaining),
  ]);

  const jpSongs = (jpCatalog.data?.results ?? []).filter(
    (item) => item.wrapperType === 'track' && typeof item.trackId === 'number'
  );
  const usSongs = (usCatalog.data?.results ?? []).filter(
    (item) => item.wrapperType === 'track' && typeof item.trackId === 'number'
  );

  if (jpSongs.length === 0) {
    return null;
  }

  const jpById = new Map<number, ItunesTrack>();
  for (const song of jpSongs) {
    jpById.set(song.trackId, song);
  }

  let bestId: number | null = null;
  let bestSim = -1;
  for (const usSong of usSongs) {
    if (!usSong.trackName || !jpById.has(usSong.trackId)) continue;
    const hasDuration =
      typeof durationMs === 'number' && typeof usSong.trackTimeMillis === 'number';
    if (hasDuration && Math.abs(durationMs - usSong.trackTimeMillis!) > MAX_DURATION_DIFF_MS) {
      continue;
    }

    const titleSim = textSimilarity(cleanTrack, stripFeat(usSong.trackName));
    if (titleSim >= 0.75 && titleSim > bestSim) {
      bestSim = titleSim;
      bestId = usSong.trackId;
    }
  }

  if (bestId === null) {
    return null;
  }

  const matchedJp = jpById.get(bestId);
  if (!matchedJp?.trackName || !matchedJp.artistName) {
    return null;
  }

  return {
    trackName: matchedJp.trackName,
    artistName: matchedJp.artistName,
    collectionName: matchedJp.collectionName
      ? stripReleaseSuffix(matchedJp.collectionName)
      : undefined,
    collectionArtistName: matchedJp.collectionArtistName?.trim() || undefined,
    primaryGenreName: matchedJp.primaryGenreName?.trim() || targetArtist.primaryGenreName?.trim(),
    durationMs: matchedJp.trackTimeMillis,
    confident: true,
  };
}

async function fetchItunesJp(
  cleanTrack: string,
  primaryArtist: string,
  canonicalArtist: string | null,
  durationMs: number | undefined,
  timeoutMs: number
): Promise<ItunesJpMatch | null> {
  const startedAt = Date.now();
  const term = `${cleanTrack} ${primaryArtist}`;
  const jpUrl = `https://itunes.apple.com/search?${new URLSearchParams({
    term,
    country: 'jp',
    lang: 'ja_jp',
    entity: 'song',
    limit: '5',
  })}`;

  const jpOutcome = await fetchJsonWithTimeout<ItunesSearchResponse>(jpUrl, timeoutMs);
  const jpResults = jpOutcome.data?.results ?? [];
  const jpMatch = pickBestItunesCandidate(
    jpResults,
    cleanTrack,
    primaryArtist,
    canonicalArtist,
    durationMs
  );

  if (jpMatch?.confident) {
    return jpMatch;
  }

  // Cross-store trackId verification: batch-lookup the JP candidates in the US store
  // so romanized/translated inputs (e.g. "Kasasagi" / "Balloon" / "Hachioji P") match
  // their exact JP counterpart by Apple trackId with zero guesswork.
  const verifyRemaining = timeoutMs - (Date.now() - startedAt);
  if (jpResults.length > 0 && verifyRemaining > 300) {
    const jpById = new Map<number, ItunesTrack>();
    for (const item of jpResults) {
      if (typeof item.trackId === 'number' && item.trackName && item.artistName) {
        jpById.set(item.trackId, item);
      }
    }

    if (jpById.size > 0) {
      const usLookupUrl = `https://itunes.apple.com/lookup?${new URLSearchParams({
        id: Array.from(jpById.keys()).join(','),
        country: 'us',
      })}`;
      const usLookupOutcome = await fetchJsonWithTimeout<ItunesSearchResponse>(
        usLookupUrl,
        Math.min(verifyRemaining, 1500)
      );
      const usLookupResults = (usLookupOutcome.data?.results ?? []).filter(
        (item) => typeof item.trackId === 'number' && jpById.has(item.trackId)
      );

      let bestMatchedId: number | null = null;
      let bestCrossScore = -1;

      for (const usItem of usLookupResults) {
        if (!usItem.trackName || !usItem.artistName) continue;

        const titleSim = textSimilarity(cleanTrack, stripFeat(usItem.trackName));
        const artistSim = Math.max(
          artistSimilarity(primaryArtist, usItem.artistName),
          canonicalArtist ? artistSimilarity(canonicalArtist, usItem.artistName) : 0
        );
        const hasDuration =
          typeof durationMs === 'number' && typeof usItem.trackTimeMillis === 'number';
        const durationDiff = hasDuration ? Math.abs(durationMs - usItem.trackTimeMillis!) : null;
        if (durationDiff !== null && durationDiff > MAX_DURATION_DIFF_MS) {
          continue;
        }

        if (titleSim >= 0.7 && artistSim >= 0.6) {
          const score = titleSim * 0.5 + artistSim * 0.5;
          if (score > bestCrossScore) {
            bestCrossScore = score;
            bestMatchedId = usItem.trackId;
          }
        }
      }

      if (bestMatchedId !== null) {
        const matchedJp = jpById.get(bestMatchedId);
        if (matchedJp?.trackName && matchedJp.artistName) {
          return {
            trackName: matchedJp.trackName,
            artistName: matchedJp.artistName,
            collectionName: matchedJp.collectionName
              ? stripReleaseSuffix(matchedJp.collectionName)
              : undefined,
            collectionArtistName: matchedJp.collectionArtistName?.trim() || undefined,
            primaryGenreName: matchedJp.primaryGenreName?.trim() || undefined,
            durationMs: matchedJp.trackTimeMillis,
            confident: true,
          };
        }
      }
    }
  }

  if (jpMatch) {
    return jpMatch;
  }

  // Fallback for ASCII-only romanized titles: search US store -> map trackId to JP store
  const remaining = timeoutMs - (Date.now() - startedAt);
  if (isAsciiOnly(cleanTrack) && remaining > 500) {
    const usUrl = `https://itunes.apple.com/search?${new URLSearchParams({
      term,
      country: 'us',
      entity: 'song',
      limit: '3',
    })}`;
    const usOutcome = await fetchJsonWithTimeout<ItunesSearchResponse>(usUrl, Math.min(remaining, 1200));
    const usMatch = pickBestItunesCandidate(
      usOutcome.data?.results ?? [],
      cleanTrack,
      primaryArtist,
      canonicalArtist,
      durationMs
    );
    const usTop = usOutcome.data?.results?.find(
      (r) => r.trackName === usMatch?.trackName && r.artistName === usMatch?.artistName
    );
    if (usTop) {
      const lookupRemaining = timeoutMs - (Date.now() - startedAt);
      if (lookupRemaining > 300) {
        const lookupUrl = `https://itunes.apple.com/lookup?${new URLSearchParams({
          id: String(usTop.trackId),
          country: 'jp',
          lang: 'ja_jp',
        })}`;
        const lookupOutcome = await fetchJsonWithTimeout<ItunesSearchResponse>(
          lookupUrl,
          lookupRemaining
        );
        const jpItem = lookupOutcome.data?.results?.[0];
        if (jpItem?.trackName && jpItem.artistName) {
          return {
            trackName: jpItem.trackName,
            artistName: jpItem.artistName,
            collectionName: jpItem.collectionName
              ? stripReleaseSuffix(jpItem.collectionName)
              : undefined,
            collectionArtistName: jpItem.collectionArtistName?.trim() || undefined,
            primaryGenreName: jpItem.primaryGenreName?.trim() || undefined,
            durationMs: jpItem.trackTimeMillis,
            confident: true,
          };
        }
      }

      // Split-ID alignment: some JP anime labels (e.g. King Records) assign different trackIds
      // to JP and US releases. Align the US-confirmed track with JP search results by tight duration.
      const targetMs = durationMs ?? usTop.trackTimeMillis;
      if (typeof targetMs === 'number' && jpResults.length > 0) {
        const inputIsAlt = hasAlternateVersionSuffix(cleanTrack);
        const aligned = jpResults
          .filter((item) => {
            if (!item.trackName || !item.artistName || typeof item.trackTimeMillis !== 'number') {
              return false;
            }
            if (isNonJpCjkGenre(item.primaryGenreName)) {
              return false;
            }
            if (Math.abs(item.trackTimeMillis - targetMs) > 3000) {
              return false;
            }
            if (!inputIsAlt && hasAlternateVersionSuffix(item.trackName)) {
              return false;
            }
            return (
              isJpExclusiveGenre(item.primaryGenreName) ||
              containsJapaneseOrKanji(item.trackName) ||
              containsJapaneseOrKanji(item.collectionName)
            );
          })
          .sort(
            (a, b) =>
              Math.abs(a.trackTimeMillis! - targetMs) - Math.abs(b.trackTimeMillis! - targetMs)
          )[0];

        if (aligned?.trackName && aligned.artistName) {
          return {
            trackName: aligned.trackName,
            artistName: aligned.artistName,
            collectionName: aligned.collectionName
              ? stripReleaseSuffix(aligned.collectionName)
              : undefined,
            collectionArtistName: aligned.collectionArtistName?.trim() || undefined,
            primaryGenreName: aligned.primaryGenreName?.trim() || undefined,
            durationMs: aligned.trackTimeMillis,
            confident: true,
          };
        }
      }
    }
  }

  // Final fallback: lookup artist catalog when song search index misses the track
  const catalogRemaining = timeoutMs - (Date.now() - startedAt);
  if (catalogRemaining > 600) {
    return lookupTrackViaItunesArtistCatalog(
      cleanTrack,
      primaryArtist,
      canonicalArtist,
      durationMs,
      catalogRemaining
    );
  }

  return null;
}

// --- Step 3: MusicBrainz Recording Verification ---

function formatArtistCredit(credits?: MbArtistCredit[]): {
  full: string | undefined;
  primary: string | undefined;
  mbids: string[];
} {
  if (!credits || credits.length === 0) {
    return { full: undefined, primary: undefined, mbids: [] };
  }

  const full = credits
    .map((c) => `${c.name ?? c.artist?.name ?? ''}${c.joinphrase ?? ''}`)
    .join('')
    .trim();

  const primary = (credits[0]?.name ?? credits[0]?.artist?.name ?? '').trim() || undefined;
  const mbids = credits
    .map((c) => c.artist?.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  return {
    full: full || undefined,
    primary,
    mbids: Array.from(new Set(mbids)),
  };
}

function pickBestRelease(releases?: MbRelease[]): MbRelease | null {
  if (!releases || releases.length === 0) {
    return null;
  }

  const scored = [...releases].sort((a, b) => {
    const aOfficial = a.status?.toLowerCase() === 'official' ? 0 : 1;
    const bOfficial = b.status?.toLowerCase() === 'official' ? 0 : 1;
    if (aOfficial !== bOfficial) return aOfficial - bOfficial;

    const aJp = a.country?.toUpperCase() === 'JP' ? 0 : 1;
    const bJp = b.country?.toUpperCase() === 'JP' ? 0 : 1;
    if (aJp !== bJp) return aJp - bJp;

    const aDate = a.date || '9999-99-99';
    const bDate = b.date || '9999-99-99';
    return aDate.localeCompare(bDate);
  });

  return scored[0] ?? null;
}

export function pickBestRecording(
  recordings: MbRecording[],
  targetDurationMs: number | undefined,
  expectedTrack?: string
): MbRecording | null {
  const inputIsAltVersion = expectedTrack ? hasAlternateVersionSuffix(expectedTrack) : false;
  const inputIsRemaster = expectedTrack ? hasRemasterSuffix(expectedTrack) : false;
  const normalizedExpected = expectedTrack ? normalizeText(stripRemasterSuffix(stripFeat(expectedTrack))) : null;

  const qualified = recordings.filter((rec) => {
    if ((rec.score ?? 100) < MIN_MB_SCORE) {
      return false;
    }
    // Never replace a clean studio track with a remix/live/instrumental/cover variant
    if (expectedTrack && !inputIsAltVersion && hasAlternateVersionSuffix(rec.title)) {
      return false;
    }
    return true;
  });

  if (qualified.length === 0) {
    return null;
  }

  const sorted = [...qualified].sort((a, b) => {
    // Prefer exact normalized title match when an expected track title is known
    if (normalizedExpected) {
      const aExact = normalizeText(stripRemasterSuffix(stripFeat(a.title))) === normalizedExpected ? 0 : 1;
      const bExact = normalizeText(stripRemasterSuffix(stripFeat(b.title))) === normalizedExpected ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
    }

    // Prefer original non-remaster recording when the input has no remaster suffix
    if (expectedTrack && !inputIsRemaster) {
      const aRemaster = hasRemasterSuffix(a.title) ? 1 : 0;
      const bRemaster = hasRemasterSuffix(b.title) ? 1 : 0;
      if (aRemaster !== bRemaster) return aRemaster - bRemaster;
    }

    const scoreDiff = (b.score ?? 100) - (a.score ?? 100);
    if (Math.abs(scoreDiff) >= 5) return scoreDiff;

    if (targetDurationMs) {
      const aDiff = typeof a.length === 'number' ? Math.abs(a.length - targetDurationMs) : Number.MAX_SAFE_INTEGER;
      const bDiff = typeof b.length === 'number' ? Math.abs(b.length - targetDurationMs) : Number.MAX_SAFE_INTEGER;
      if (aDiff !== bDiff) return aDiff - bDiff;
    }

    const aHasOfficial = a.releases?.some((r) => r.status?.toLowerCase() === 'official') ? 0 : 1;
    const bHasOfficial = b.releases?.some((r) => r.status?.toLowerCase() === 'official') ? 0 : 1;
    return aHasOfficial - bHasOfficial;
  });

  const best = sorted[0];
  if (
    best &&
    targetDurationMs &&
    typeof best.length === 'number' &&
    Math.abs(best.length - targetDurationMs) > MAX_DURATION_DIFF_MS
  ) {
    return null;
  }

  return best ?? null;
}

function buildFactFromRecording(
  recording: MbRecording,
  source: 'musicbrainz-isrc' | 'musicbrainz-jp',
  isrc?: string
): CachedTrackFact {
  const artistCredit = formatArtistCredit(recording['artist-credit']);
  const release = pickBestRelease(recording.releases);

  return {
    status: 'resolved',
    source,
    canonicalTrack: stripRemasterSuffix(recording.title),
    canonicalArtistFull: artistCredit.full,
    canonicalArtistPrimary: artistCredit.primary,
    canonicalRelease: release?.title ? stripReleaseSuffix(release.title) : undefined,
    recordingMbid: recording.id,
    releaseMbid: release?.id,
    releaseGroupMbid: release?.['release-group']?.id,
    artistMbids: artistCredit.mbids.length > 0 ? artistCredit.mbids : undefined,
    isrc: isrc ?? recording.isrcs?.[0],
    durationMs: recording.length,
    updatedAt: Date.now(),
  };
}

// --- Step 4: Apply cached canonical fact according to active config ---

function applyTrackFact(
  original: ListenBrainz.TrackMetadata,
  fact: CachedTrackFact,
  config: MetadataFixConfig
): { metadata: ListenBrainz.TrackMetadata; modified: boolean } {
  if (fact.status === 'not_found' || config.mode === 'off') {
    return { metadata: original, modified: false };
  }

  const nextAdditionalInfo: ListenBrainz.AdditionalInfo = {
    ...(original.additional_info ?? {}),
  };

  let modified = false;

  const setInfoIfPresent = <K extends keyof ListenBrainz.AdditionalInfo>(
    key: K,
    value: ListenBrainz.AdditionalInfo[K] | undefined
  ) => {
    if (value !== undefined && nextAdditionalInfo[key] === undefined) {
      nextAdditionalInfo[key] = value;
      modified = true;
    }
  };

  setInfoIfPresent('recording_mbid', fact.recordingMbid);
  setInfoIfPresent('release_mbid', fact.releaseMbid);
  setInfoIfPresent('release_group_mbid', fact.releaseGroupMbid);
  setInfoIfPresent('artist_mbids', fact.artistMbids);
  setInfoIfPresent('isrc', fact.isrc);

  let nextTrack = original.track_name;
  let nextArtist = original.artist_name;
  let nextRelease = original.release_name;

  if (config.mode === 'fix') {
    if (fact.canonicalTrack && fact.canonicalTrack !== original.track_name) {
      nextTrack = fact.canonicalTrack;
      modified = true;
    }
    const chosenArtist =
      config.featArtistPolicy === 'primary'
        ? fact.canonicalArtistPrimary ?? fact.canonicalArtistFull
        : fact.canonicalArtistFull ?? fact.canonicalArtistPrimary;
    if (chosenArtist && chosenArtist !== original.artist_name) {
      nextArtist = chosenArtist;
      modified = true;
    }
    if (fact.canonicalRelease && fact.canonicalRelease !== original.release_name) {
      nextRelease = fact.canonicalRelease;
      modified = true;
    }
  } else if (config.mode === 'enrich') {
    if (!original.release_name && fact.canonicalRelease) {
      nextRelease = fact.canonicalRelease;
      modified = true;
    }
  }

  const metadata: ListenBrainz.TrackMetadata = {
    ...original,
    track_name: nextTrack,
    artist_name: nextArtist,
    ...(nextRelease !== undefined ? { release_name: nextRelease } : {}),
    ...(Object.keys(nextAdditionalInfo).length > 0 ? { additional_info: nextAdditionalInfo } : {}),
  };

  return { metadata, modified };
}

// --- Public entry point ---

/**
 * Resolves and enriches track metadata for Japanese artists using a KV-cached
 * MusicBrainz Artist Gate + Deezer ISRC + iTunes JP + MusicBrainz Recording pipeline.
 */
export async function resolveTrackMetadata(
  env: unknown,
  metadata: ListenBrainz.TrackMetadata,
  config: MetadataFixConfig,
  options: ResolveTrackOptions = {}
): Promise<ResolveTrackResult> {
  const startedAt = Date.now();

  if (config.mode === 'off') {
    return {
      metadata,
      modified: false,
      source: 'off',
      fromCache: false,
      shouldRetryAsync: false,
      artistProfile: null,
      elapsedMs: Date.now() - startedAt,
    };
  }

  const cleanTrack = stripFeat(metadata.track_name);
  const primaryArtist = extractPrimaryArtist(metadata.artist_name);
  const durationMs = resolveDurationMs(metadata);
  const trackCacheKey = await buildTrackCacheKey(primaryArtist, cleanTrack, durationMs);

  // 1. Check track metadata cache first
  if (!options.bypassCache) {
    const cachedFact = await kvGetJson<CachedTrackFact>(env, trackCacheKey);
    if (cachedFact) {
      const applied = applyTrackFact(metadata, cachedFact, config);
      return {
        metadata: applied.metadata,
        modified: applied.modified,
        source: cachedFact.status === 'not_found' ? 'none' : 'cache',
        fromCache: true,
        shouldRetryAsync: cachedFact.status === 'degraded',
        artistProfile: null,
        elapsedMs: Date.now() - startedAt,
      };
    }
  }

  if (options.cacheOnly) {
    return {
      metadata,
      modified: false,
      source: 'cache-miss-only',
      fromCache: false,
      shouldRetryAsync: false,
      artistProfile: null,
      elapsedMs: Date.now() - startedAt,
    };
  }

  const totalBudgetMs = options.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const mbTracker = new MbRequestTracker(startedAt, totalBudgetMs, options.maxMbRetries ?? 0);

  // 2. JP Artist Gate (strictly via MusicBrainz Artist country/area,
  //    with iTunes JP secondary verification only when country is unknown/null)
  const artistMbidHint = metadata.additional_info?.artist_mbids?.[0];
  const { profile: initialArtistProfile } = await resolveArtistProfile(
    env,
    primaryArtist,
    artistMbidHint,
    mbTracker,
    options
  );

  let effectiveArtistProfile = initialArtistProfile;
  const artistMbTransientError = initialArtistProfile.status === 'transient_error';
  let prefetchedItunesJp: ItunesJpMatch | null = null;
  const preProbeTimeout = Math.min(DEFAULT_PRE_PROBE_TIMEOUT_MS, Math.max(800, mbTracker.remainingMs() - 600));

  if (config.jpArtistOnly) {
    if (!effectiveArtistProfile.isJp) {
      // Explicit non-JP country (e.g. CN, US, GB, KR): hard skip with zero extra external calls
      if (effectiveArtistProfile.country !== null) {
        return {
          metadata,
          modified: false,
          source: 'skipped-non-jp',
          fromCache: false,
          shouldRetryAsync: false,
          artistProfile: effectiveArtistProfile,
          elapsedMs: Date.now() - startedAt,
        };
      }

      // Unknown country or transient MusicBrainz artist 503/timeout:
      // run secondary verification via iTunes JP (with cross-store trackId verification)
      prefetchedItunesJp = await fetchItunesJp(
        cleanTrack,
        primaryArtist,
        effectiveArtistProfile.canonicalName,
        durationMs,
        preProbeTimeout
      );

      let verifiedJpBySecondary = false;
      if (prefetchedItunesJp?.confident) {
        if (isVerifiedJpItunesMatch(prefetchedItunesJp, metadata)) {
          verifiedJpBySecondary = true;
        }

        // If iTunes JP resolved a different artist name (e.g. 廻花 / 八王子P), check its MB profile
        // when MusicBrainz is healthy and budget allows. Prefer track artist over compilation collectionArtistName.
        const leadArtist =
          extractLeadCollaborator(prefetchedItunesJp.artistName) ||
          prefetchedItunesJp.collectionArtistName;
        if (
          !artistMbTransientError &&
          leadArtist &&
          normalizeText(leadArtist) !== normalizeText(primaryArtist) &&
          mbTracker.remainingMs() > 600
        ) {
          const { profile: secondaryProfile } = await resolveArtistProfile(
            env,
            leadArtist,
            undefined,
            mbTracker,
            options
          );
          if (secondaryProfile.isJp) {
            effectiveArtistProfile = secondaryProfile;
            verifiedJpBySecondary = true;
          }
        }
      }

      if (!verifiedJpBySecondary) {
        if (artistMbTransientError) {
          return {
            metadata,
            modified: false,
            source: 'none',
            fromCache: false,
            shouldRetryAsync: true,
            artistProfile: effectiveArtistProfile,
            elapsedMs: Date.now() - startedAt,
          };
        }
        return {
          metadata,
          modified: false,
          source: 'skipped-non-jp',
          fromCache: false,
          shouldRetryAsync: false,
          artistProfile: effectiveArtistProfile,
          elapsedMs: Date.now() - startedAt,
        };
      }
    }
  }

  // 3. Parallel pre-probes: Deezer ISRC + iTunes JP (reuse prefetched iTunes JP if already fetched)
  const incomingIsrc = metadata.additional_info?.isrc?.trim() || null;
  const envRecord = env && typeof env === 'object' ? (env as Record<string, unknown>) : undefined;
  const deezerFlag =
    typeof envRecord?.ENABLE_DEEZER_PROBE === 'string'
      ? envRecord.ENABLE_DEEZER_PROBE.trim().toLowerCase()
      : '';
  const deezerDisabled = deezerFlag === 'false' || deezerFlag === '0';
  const remainingProbeTimeout = Math.min(DEFAULT_PRE_PROBE_TIMEOUT_MS, Math.max(500, mbTracker.remainingMs() - 800));

  const [deezerIsrc, itunesJp] = await Promise.all([
    incomingIsrc || deezerDisabled
      ? Promise.resolve(incomingIsrc)
      : fetchDeezerIsrc(cleanTrack, primaryArtist, durationMs, remainingProbeTimeout),
    prefetchedItunesJp
      ? Promise.resolve(prefetchedItunesJp)
      : fetchItunesJp(
          cleanTrack,
          primaryArtist,
          effectiveArtistProfile.canonicalName,
          durationMs,
          remainingProbeTimeout
        ),
  ]);

  const resolvedIsrc = incomingIsrc ?? deezerIsrc;
  const targetDurationMs = durationMs ?? itunesJp?.durationMs;

  // 4. MusicBrainz Recording verification (skip redundant MB calls if artist lookup just hit 503)
  let fact: CachedTrackFact | null = null;
  let mbTransientError = artistMbTransientError;

  if (!artistMbTransientError && resolvedIsrc && mbTracker.remainingMs() > 400) {
    const isrcUrl = `https://musicbrainz.org/ws/2/recording/?${new URLSearchParams({
      query: `isrc:${escapeLuceneQuery(resolvedIsrc)}`,
      limit: '5',
      fmt: 'json',
    })}`;
    const isrcOutcome = await mbTracker.getJson<MbRecordingSearchResponse>(isrcUrl);
    mbTransientError = mbTransientError || isrcOutcome.transientError;

    const best = pickBestRecording(
      isrcOutcome.data?.recordings ?? [],
      targetDurationMs,
      itunesJp ? stripFeat(itunesJp.trackName) : cleanTrack
    );
    if (best) {
      fact = buildFactFromRecording(best, 'musicbrainz-isrc', resolvedIsrc);
    }
  }

  if (!artistMbTransientError && !fact && mbTracker.remainingMs() > 400) {
    const jpTrack = itunesJp ? stripFeat(itunesJp.trackName) : cleanTrack;
    const jpArtist = itunesJp
      ? extractLeadCollaborator(itunesJp.artistName) || itunesJp.collectionArtistName || primaryArtist
      : effectiveArtistProfile.canonicalName ?? primaryArtist;

    // Only constrain by artistProfile.arid when it does not conflict with the iTunes JP artist
    // (avoids homonymous artist mismatches such as "Minami" -> "Minami Yoshida" vs "美波").
    const aridMatchesItunes =
      !itunesJp ||
      !effectiveArtistProfile.canonicalName ||
      normalizeText(effectiveArtistProfile.canonicalName) === normalizeText(jpArtist);

    const query =
      effectiveArtistProfile.isJp && effectiveArtistProfile.arid && aridMatchesItunes
        ? `arid:${effectiveArtistProfile.arid} AND recording:"${escapeLuceneQuery(jpTrack)}"`
        : `recording:"${escapeLuceneQuery(jpTrack)}" AND artist:"${escapeLuceneQuery(jpArtist)}"`;

    const jpUrl = `https://musicbrainz.org/ws/2/recording/?${new URLSearchParams({
      query,
      limit: '5',
      fmt: 'json',
    })}`;
    const jpOutcome = await mbTracker.getJson<MbRecordingSearchResponse>(jpUrl);
    mbTransientError = mbTransientError || jpOutcome.transientError;

    const best = pickBestRecording(jpOutcome.data?.recordings ?? [], targetDurationMs, jpTrack);
    if (best) {
      fact = buildFactFromRecording(best, 'musicbrainz-jp', resolvedIsrc ?? undefined);
    }
  }

  // 5. Graceful degradation & tiered caching
  let shouldRetryAsync = false;

  if (!fact) {
    if (itunesJp && itunesJp.confident) {
      fact = {
        status: mbTransientError ? 'degraded' : 'resolved',
        source: 'itunes-jp',
        canonicalTrack: stripRemasterSuffix(stripFeat(itunesJp.trackName)),
        canonicalArtistFull: itunesJp.artistName,
        canonicalArtistPrimary: extractPrimaryArtist(itunesJp.artistName),
        canonicalRelease: itunesJp.collectionName,
        isrc: resolvedIsrc ?? undefined,
        durationMs: itunesJp.durationMs,
        updatedAt: Date.now(),
      };
      shouldRetryAsync = mbTransientError;
    } else if (mbTransientError) {
      shouldRetryAsync = true;
      return {
        metadata,
        modified: false,
        source: 'none',
        fromCache: false,
        shouldRetryAsync: true,
        artistProfile: effectiveArtistProfile,
        elapsedMs: Date.now() - startedAt,
      };
    } else {
      fact = {
        status: 'not_found',
        source: 'none',
        updatedAt: Date.now(),
      };
    }
  }

  if (!options.dryRun) {
    const ttl =
      fact.status === 'resolved'
        ? TTL_RESOLVED_SECONDS
        : fact.status === 'degraded'
          ? TTL_TRANSIENT_SECONDS
          : TTL_NOT_FOUND_SECONDS;
    await kvPutJson(env, trackCacheKey, fact, ttl);
  }

  const applied = applyTrackFact(metadata, fact, config);
  return {
    metadata: applied.metadata,
    modified: applied.modified,
    source: fact.source,
    fromCache: false,
    shouldRetryAsync,
    artistProfile: effectiveArtistProfile,
    elapsedMs: Date.now() - startedAt,
  };
}
