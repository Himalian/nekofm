/**
 * Multi-source metadata probe:
 * 1. iTunes JP direct search
 * 2. iTunes US search -> trackId -> iTunes JP lookup (cross-region ID mapping)
 * 3. Deezer public search (checks for ISRC)
 * 4. MusicBrainz lookup using resolved Japanese title or ISRC
 */

const MB_USER_AGENT = 'NekoFM-Probe/0.1 ( https://github.com/Himalian/nekofm )';

interface SampleTrack {
  track: string;
  artist: string;
  release: string;
}

const samples: SampleTrack[] = [
  { track: 'akanesasu', artist: 'ZUTOMAYO', release: 'akanesasu - Single' },
  { track: 'Yoyo2 (feat. Rei Adachi)', artist: 'r-906', release: 'Yoyo2 (feat. Rei Adachi) - Single' },
];

function stripFeat(text: string): string {
  return text.replace(/\s*[\(\[]\s*(?:feat\.|ft\.)[^\)\]]*[\)\]]/gi, '').trim();
}

async function fetchJson<T>(url: string, headers?: Record<string, string>, retries = 4): Promise<T | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 503 || res.status === 429) {
        await Bun.sleep(1500 * attempt);
        continue;
      }
      console.log(`  HTTP ${res.status} (${url})`);
      return null;
    } catch (err) {
      console.log(`  Fetch error (${url}):`, err instanceof Error ? err.message : err);
      return null;
    }
  }
  console.log(`  Failed after retries (${url})`);
  return null;
}

interface ItunesResult {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName?: string;
  trackTimeMillis?: number;
  releaseDate?: string;
}

async function testSample(sample: SampleTrack) {
  const cleanTrack = stripFeat(sample.track);
  console.log(`\n==================================================`);
  console.log(`Sample: ${sample.track} — ${sample.artist} (${sample.release})`);
  console.log(`==================================================`);

  // 1. iTunes JP direct search
  const jpTerm = `${cleanTrack} ${sample.artist}`;
  const itunesJpUrl = `https://itunes.apple.com/search?${new URLSearchParams({
    term: jpTerm,
    country: 'jp',
    lang: 'ja_jp',
    entity: 'song',
    limit: '3',
  })}`;
  const itunesJp = await fetchJson<{ results: ItunesResult[] }>(itunesJpUrl);
  console.log('\n[1] iTunes JP direct search:');
  if (itunesJp?.results?.length) {
    for (const r of itunesJp.results) {
      console.log(' ', {
        trackId: r.trackId,
        trackName: r.trackName,
        artistName: r.artistName,
        collectionName: r.collectionName,
        lengthMs: r.trackTimeMillis,
      });
    }
  } else {
    console.log('  No results');
  }

  // 2. iTunes US search -> trackId -> iTunes JP lookup
  const itunesUsUrl = `https://itunes.apple.com/search?${new URLSearchParams({
    term: jpTerm,
    country: 'us',
    entity: 'song',
    limit: '3',
  })}`;
  const itunesUs = await fetchJson<{ results: ItunesResult[] }>(itunesUsUrl);
  const usTop = itunesUs?.results?.[0];
  let resolvedJpFromItunes: ItunesResult | null = itunesJp?.results?.[0] ?? null;

  console.log('\n[2] iTunes US -> JP cross-region lookup:');
  if (usTop) {
    console.log('  US hit:', {
      trackId: usTop.trackId,
      trackName: usTop.trackName,
      artistName: usTop.artistName,
      collectionName: usTop.collectionName,
    });
    const lookupJpUrl = `https://itunes.apple.com/lookup?${new URLSearchParams({
      id: String(usTop.trackId),
      country: 'jp',
      lang: 'ja_jp',
    })}`;
    const lookupJp = await fetchJson<{ results: ItunesResult[] }>(lookupJpUrl);
    const jpHit = lookupJp?.results?.[0];
    if (jpHit) {
      resolvedJpFromItunes = jpHit;
      console.log('  JP lookup hit:', {
        trackId: jpHit.trackId,
        trackName: jpHit.trackName,
        artistName: jpHit.artistName,
        collectionName: jpHit.collectionName,
        lengthMs: jpHit.trackTimeMillis,
      });
    } else {
      console.log('  JP lookup returned empty');
    }
  } else {
    console.log('  US search returned empty');
  }

  // 3. Deezer public search (try to grab ISRC)
  const deezerUrl = `https://api.deezer.com/search?${new URLSearchParams({
    q: `${cleanTrack} ${sample.artist}`,
    limit: '3',
  })}`;
  const deezer = await fetchJson<{
    data?: Array<{ id: number; title: string; duration: number; artist?: { name: string }; album?: { title: string } }>;
  }>(deezerUrl);
  let resolvedIsrc: string | null = null;
  console.log('\n[3] Deezer public search:');
  if (deezer?.data?.length) {
    const topDz = deezer.data[0];
    const dzDetail = await fetchJson<{ id: number; title: string; isrc?: string; artist?: { name: string }; album?: { title: string } }>(
      `https://api.deezer.com/track/${topDz.id}`
    );
    resolvedIsrc = dzDetail?.isrc ?? null;
    console.log('  Top hit:', {
      id: topDz.id,
      title: topDz.title,
      artist: topDz.artist?.name,
      album: topDz.album?.title,
      isrc: resolvedIsrc,
    });
  } else {
    console.log('  No results');
  }

  // 4. Back to MusicBrainz using ISRC or resolved Japanese title
  console.log('\n[4] MusicBrainz verification:');
  const mbHeaders = { 'User-Agent': MB_USER_AGENT, Accept: 'application/json' };

  if (resolvedIsrc) {
    const mbIsrcUrl = `https://musicbrainz.org/ws/2/recording/?${new URLSearchParams({
      query: `isrc:${resolvedIsrc}`,
      limit: '3',
      fmt: 'json',
    })}`;
    const mbIsrc = await fetchJson<{
      count: number;
      recordings: Array<{ id: string; score: number; title: string; 'artist-credit'?: Array<{ name?: string; joinphrase?: string }> }>;
    }>(mbIsrcUrl, mbHeaders);
    console.log(`  By ISRC (${resolvedIsrc}): count=${mbIsrc?.count ?? 0}`);
    for (const r of (mbIsrc?.recordings ?? []).slice(0, 2)) {
      console.log('   ', {
        score: r.score,
        id: r.id,
        title: r.title,
        artist: (r['artist-credit'] ?? []).map((a) => `${a.name ?? ''}${a.joinphrase ?? ''}`).join(''),
      });
    }
    await Bun.sleep(1300);
  }

  if (resolvedJpFromItunes) {
    const jpTrack = stripFeat(resolvedJpFromItunes.trackName);
    const mbJpUrl = `https://musicbrainz.org/ws/2/recording/?${new URLSearchParams({
      query: `recording:"${jpTrack}" AND artist:"${resolvedJpFromItunes.artistName}"`,
      limit: '3',
      fmt: 'json',
    })}`;
    const mbJp = await fetchJson<{
      count: number;
      recordings: Array<{ id: string; score: number; title: string; 'artist-credit'?: Array<{ name?: string; joinphrase?: string }> }>;
    }>(mbJpUrl, mbHeaders);
    console.log(`  By iTunes JP title ("${jpTrack}" / "${resolvedJpFromItunes.artistName}"): count=${mbJp?.count ?? 0}`);
    for (const r of (mbJp?.recordings ?? []).slice(0, 2)) {
      console.log('   ', {
        score: r.score,
        id: r.id,
        title: r.title,
        artist: (r['artist-credit'] ?? []).map((a) => `${a.name ?? ''}${a.joinphrase ?? ''}`).join(''),
      });
    }
    await Bun.sleep(1300);
  }
}

for (const s of samples) {
  await testSample(s);
}
