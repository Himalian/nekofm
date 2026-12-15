/**
 * MusicBrainz API v2 probe script for inspecting alias -> original Japanese title resolution.
 * Usage: bun run scripts/check-musicbrainz.ts [track] [artist]
 */

const USER_AGENT = 'NekoFM-Probe/0.1 ( https://github.com/Himalian/nekofm )';

const track = process.argv[2] ?? 'akanesasu';
const artist = process.argv[3] ?? 'ZUTOMAYO';

function stripNoise(text: string): string {
  return text
    .replace(/\s*[\(\[]\s*(?:feat\.|ft\.)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s*-\s*(?:Single|EP)$/i, '')
    .trim();
}

async function fetchJson<T>(url: string, maxRetries = 6): Promise<T | null> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });

    if (res.ok) {
      return (await res.json()) as T;
    }

    if (res.status === 503 || res.status === 429) {
      const waitMs = 1500 * attempt;
      console.log(`HTTP ${res.status} (attempt ${attempt}/${maxRetries}), retrying in ${waitMs}ms...`);
      await Bun.sleep(waitMs);
      continue;
    }

    console.log(`HTTP ${res.status} ${res.statusText} (${url})`);
    return null;
  }
  console.log(`Failed after ${maxRetries} retries (${url})`);
  return null;
}

let targetRecId: string | null = null;
const mbidFlagIndex = process.argv.indexOf('--mbid');
if (mbidFlagIndex !== -1 && process.argv[mbidFlagIndex + 1]) {
  targetRecId = process.argv[mbidFlagIndex + 1];
}

if (!targetRecId) {
  const cleanedTrack = stripNoise(track);

  // Step 1: Resolve artist MBID via name or alias
  console.log(`=== 1. Artist lookup: "${artist}" ===`);
  const artistData = await fetchJson<{
    artists: Array<{ id: string; score: number; name: string }>;
  }>(
    `https://musicbrainz.org/ws/2/artist/?${new URLSearchParams({
      query: `artist:"${artist}" OR alias:"${artist}"`,
      limit: '3',
      fmt: 'json',
    })}`
  );

  const topArtist = artistData?.artists?.[0];
  if (!topArtist) {
    console.log('No artist found.');
    process.exit(0);
  }
  console.log('Top artist:', { id: topArtist.id, score: topArtist.score, name: topArtist.name });

  await Bun.sleep(1500);

  // Step 2: Search recordings under resolved arid
  console.log(`\n=== 2. Recording search under arid ${topArtist.id} ===`);
  const recSearch = await fetchJson<{
    count: number;
    recordings: Array<{ id: string; score: number; title: string; length?: number }>;
  }>(
    `https://musicbrainz.org/ws/2/recording/?${new URLSearchParams({
      query: `arid:${topArtist.id} AND (recording:"${cleanedTrack}" OR alias:"${cleanedTrack}" OR "${cleanedTrack}")`,
      limit: '5',
      fmt: 'json',
    })}`
  );

  const topRec = recSearch?.recordings?.[0];
  if (!topRec) {
    console.log('No recording found.');
    process.exit(0);
  }
  console.log('Top recording:', { id: topRec.id, score: topRec.score, title: topRec.title, length: topRec.length });
  targetRecId = topRec.id;
  await Bun.sleep(1500);
}

// Step 3: Deep lookup on the recording (aliases, works, releases, release-groups)
console.log(`\n=== 3. Recording detail lookup: ${targetRecId} ===`);
interface RecordingDetail {
  id: string;
  title: string;
  aliases?: Array<{ name: string; locale?: string | null; type?: string | null; primary?: boolean | null }>;
  relations?: Array<{
    type: string;
    work?: { id: string; title: string };
  }>;
  releases?: Array<{
    id: string;
    title: string;
    status?: string;
    country?: string;
    date?: string;
    'release-group'?: { id: string; title: string; 'primary-type'?: string };
  }>;
}

const recDetail = await fetchJson<RecordingDetail>(
  `https://musicbrainz.org/ws/2/recording/${targetRecId}?${new URLSearchParams({
    inc: 'aliases work-rels releases release-groups',
    fmt: 'json',
  })}`
);

if (recDetail) {
  console.log('Title:', recDetail.title);
  console.log('Aliases:', JSON.stringify(recDetail.aliases ?? [], null, 2));
  console.log(
    'Works:',
    JSON.stringify(
      (recDetail.relations ?? []).filter((r) => r.work).map((r) => r.work),
      null,
      2
    )
  );
  console.log(
    'Releases & Release Groups:',
    JSON.stringify(
      (recDetail.releases ?? []).map((rel) => ({
        id: rel.id,
        title: rel.title,
        country: rel.country,
        date: rel.date,
        releaseGroup: rel['release-group'],
      })),
      null,
      2
    )
  );

  // Step 4: If a release-group exists, inspect its aliases & sibling releases
  const rgId = recDetail.releases?.[0]?.['release-group']?.id;
  if (rgId) {
    await Bun.sleep(1200);
    console.log(`\n=== 4. Release-Group detail: ${rgId} ===`);
    const rgDetail = await fetchJson<{
      id: string;
      title: string;
      aliases?: Array<{ name: string; locale?: string | null; primary?: boolean | null }>;
      releases?: Array<{ id: string; title: string; country?: string; date?: string; status?: string }>;
    }>(
      `https://musicbrainz.org/ws/2/release-group/${rgId}?${new URLSearchParams({
        inc: 'aliases releases',
        fmt: 'json',
      })}`
    );

    if (rgDetail) {
      console.log('RG Title:', rgDetail.title);
      console.log('RG Aliases:', JSON.stringify(rgDetail.aliases ?? [], null, 2));
      console.log('RG Releases:', JSON.stringify(rgDetail.releases ?? [], null, 2));
    }
  }
}
