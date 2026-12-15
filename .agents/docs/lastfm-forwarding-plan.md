# Last.fm Forwarding Implementation Plan

## Goal

Implement end-to-end upstream scrobble forwarding from NekoFM to **Last.fm** (Web Services API 2.0):
- Allow the user to connect/disconnect a Last.fm account from the Settings page (`src/client/pages/TokenPage.tsx`) via Last.fm's Web Auth Flow.
- Forward normalized `playing_now`, `single`, and `import` events from `POST /api/listenbrainz/1/submit-listens` to Last.fm (`track.updateNowPlaying` and `track.scrobble`), seamlessly coordinating with the existing `resolveTrackMetadata` + async retry backfill flow in `src/api/listenbrainz.ts`.

---

## Current Codebase Context (Already Implemented)

Before editing, note that `src/services/` has already been modularized and `src/api/listenbrainz.ts` already handles:
- `playing_now`, `single`, and `import` branching.
- Metadata normalization via `resolveTrackMetadata()` (`src/services/musicBrainz.ts`) + `shouldRetryAsync` background retry backfill.
- `runInBackground(c, task)` helper wrapping `c.executionCtx.waitUntil(task)`.
- Persistent storage helpers: `src/services/apiToken.ts`, `src/services/nowPlaying.ts`, `src/services/history.ts`, `src/services/metadataFixConfig.ts`.
- Placeholder file: `src/services/forwardScrobble.ts`.
- Note: User-defined `ScrobbleRule` evaluation (`src/api/rules.ts`) is not yet wired into `src/api/listenbrainz.ts` (decide whether to wire it before forwarding in the same task or separately).

---

## Technical Specification: Last.fm API 2.0 on Cloudflare Workers

### 1. Endpoint & Content Type
- Base URL: `https://ws.audioscrobbler.com/2.0/`
- Write operations (`track.updateNowPlaying`, `track.scrobble`): HTTP `POST` with `Content-Type: application/x-www-form-urlencoded` and `format=json`.
- Session exchange (`auth.getSession`): HTTP `GET` or `POST` with `format=json`.

### 2. MD5 Signature (`api_sig`)
Every authenticated call requires `api_sig`:
1. Take all request parameters **excluding `format` and `api_sig`**.
2. Sort parameter names in ASCII alphabetical order.
3. Concatenate `<key><value>` with no separators, then append `LASTFM_API_SECRET`.
4. Encode as UTF-8 and compute the lowercase hex MD5 digest.

**Cloudflare Workers Native Support**:
Cloudflare Workers extends `crypto.subtle.digest` to natively support `'MD5'`. No third-party MD5 npm dependency is required:

```ts
async function md5Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('MD5', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
```

### 3. Web Auth Flow (Persistent Session Key)
1. Frontend requests `GET /api/lastfm/auth-url` → backend returns:
   `https://www.last.fm/api/auth/?api_key=${LASTFM_API_KEY}&cb=${encodeURIComponent(callbackUrl)}`
   where `callbackUrl = ${origin}/api/lastfm/callback`.
2. User approves on Last.fm → redirected to `/api/lastfm/callback?token=<temp_token>`.
3. Backend signs and calls `auth.getSession` (`api_key`, `method=auth.getSession`, `token`, `api_sig`, `format=json`).
4. Persist `{ sessionKey: session.key, username: session.name, connectedAt: Date.now() }` in `NEKOFM_KV` (with `memoryStore` fallback). Last.fm session keys do not expire unless revoked.
5. Redirect user back to `/?tab=settings&lastfm=connected`.

### 4. Write Operations Mapping
- **`playing_now` → `track.updateNowPlaying`**:
  - Required: `method`, `api_key`, `sk`, `artist`, `track`, `api_sig`
  - Optional: `album`, `duration` (integer seconds), `mbid` (`recording_mbid`)
- **`single` / `import` → `track.scrobble`**:
  - Supports batching up to **50 tracks per request** using indexed keys:
    `artist[i]`, `track[i]`, `timestamp[i]` (Unix seconds), plus optional `album[i]`, `duration[i]`, `mbid[i]`.
  - Split payloads larger than 50 into sequential chunks of 50.
- **Error Handling**:
  - Last.fm error code `9` (`Invalid session key`): mark session invalid or surface reconnect state in `/api/lastfm/status` without crashing the Worker.
  - Transient errors (`11`, `16`, network/timeout): log and fail gracefully so client submissions still return `200 { status: "ok" }`.

### 5. Interaction with Async Metadata Retry (`shouldRetryAsync`)
Because Last.fm does **not** support editing a scrobble after submission, coordinate carefully with `resolveResult.shouldRetryAsync` in `src/api/listenbrainz.ts`:
- **`single`**:
  - If `shouldRetryAsync === false`: forward immediately with `resolvedMetadata`.
  - If `shouldRetryAsync === true`: defer `track.scrobble` inside the existing `retryTask` (`runInBackground`) so Last.fm receives the repaired Japanese/canonical title once retry finishes (falling back to `rawMetadata` if retry fails).
- **`playing_now`**:
  - Forward `track.updateNowPlaying` immediately in background; if `retryTask` later modifies the track and `updateNowPlayingIfMatches` succeeds, send a second `track.updateNowPlaying` to overwrite with the repaired metadata.
- **`import`**:
  - Forward resolved `historyItems` in batches of 50 via `runInBackground` (or synchronously depending on user preference).

---

## Architecture Diagram

```mermaid
sequenceDiagram
    participant Client as Scrobbler Client
    participant LB as POST /api/listenbrainz/1/submit-listens
    participant MB as resolveTrackMetadata
    participant Fwd as forwardScrobble / lastfm
    participant LFM as Last.fm API 2.0

    Client->>LB: submit-listens (playing_now / single / import)
    LB->>MB: resolveTrackMetadata(env, rawMetadata, fixConfig)
    alt listen_type == "playing_now"
        LB->>Fwd: runInBackground -> forwardNowPlaying()
        Fwd->>LFM: POST track.updateNowPlaying
        opt shouldRetryAsync & modified
            MB-->>Fwd: retryTask resolved canonical metadata
            Fwd->>LFM: POST track.updateNowPlaying (overwrite)
        end
    else listen_type == "single"
        alt shouldRetryAsync == false
            LB->>Fwd: forwardScrobbles([resolved])
            Fwd->>LFM: POST track.scrobble
        else shouldRetryAsync == true
            LB->>MB: runInBackground -> retryTask
            MB-->>Fwd: forwardScrobbles([retriedOrRaw])
            Fwd->>LFM: POST track.scrobble
        end
    end
    LB-->>Client: 200 { status: "ok" }
```

---

## Decisions to Confirm in the New Conversation

1. **Credentials storage (`LASTFM_API_KEY` / `LASTFM_API_SECRET`)**:
   - **Recommended**: Cloudflare Workers Secrets (`wrangler secret put` + local `.dev.vars`) so `LASTFM_API_SECRET` never touches the browser.
   - **Alternative**: Configurable via Settings UI and stored in KV.
2. **Synchronous vs background forwarding for `single`**:
   - **Recommended**: Forward synchronously when `shouldRetryAsync === false` (so real upstream success/failure can be reflected in history), and defer into `runInBackground` when `shouldRetryAsync === true` (and for `playing_now`).
   - **Alternative**: Always run forwarding in `runInBackground` (`waitUntil`) for lowest client latency.
3. **Scrobble Rules integration**:
   - Whether to also wire `src/api/rules.ts` (`replace` / `drop`) into `src/api/listenbrainz.ts` before forwarding so dropped scrobbles are never sent to Last.fm.

---

## Proposed File Changes

### 1. Environment & Types
- **[MODIFY] `worker-configuration.d.ts`** (or via `wrangler types` / ambient declaration): Add optional `LASTFM_API_KEY?: string` and `LASTFM_API_SECRET?: string` to `CloudflareBindings`.
- **[MODIFY] `src/types/scrobble_schema.d.ts`**: Add `LastFmSession` (`{ sessionKey: string; username: string; connectedAt: number; invalid?: boolean }`) and `ForwardTrackPayload` types.

### 2. Last.fm Service & Storage
- **[NEW] `src/services/lastfm.ts`**:
  - KV/memory persistence under key `nekofm:lastfm_session`: `getLastFmSession`, `setLastFmSession`, `clearLastFmSession`.
  - Credential helper `getLastFmCredentials(env)` returning `{ apiKey, apiSecret } | null`.
  - `signLastFmParams(params, apiSecret)` using `crypto.subtle.digest('MD5', ...)`.
  - `buildLastFmAuthUrl(apiKey, callbackUrl)`.
  - `exchangeLastFmSession(env, token)`.
  - `updateLastFmNowPlaying(env, track)`.
  - `scrobbleTracksToLastFm(env, tracks)` (auto-chunked in batches of 50).
- **[MODIFY] `src/services/forwardScrobble.ts`**:
  - Implement provider-agnostic orchestration: `forwardNowPlaying(env, track)` and `forwardScrobbles(env, tracks)` dispatching to connected upstreams (starting with Last.fm, extensible to ListenBrainz Official later).

### 3. Backend API Routes
- **[NEW] `src/api/lastfm.ts`**:
  - `GET /api/lastfm/status` → `{ configured: boolean, connected: boolean, username?: string, invalid?: boolean }` (never expose `sessionKey` or `apiSecret`).
  - `GET /api/lastfm/auth-url` → `{ authUrl: string }` using `new URL(c.req.url).origin`.
  - `GET /api/lastfm/callback` → exchanges `?token=...` via `auth.getSession`, saves session, redirects to `/?tab=settings&lastfm=connected` (or `&lastfm=error`).
  - `DELETE /api/lastfm/session` → clears stored session (`Disconnect`).
- **[MODIFY] `src/index.ts`**: Mount `app.route('/api/lastfm', lastfmRouter)`.
- **[MODIFY] `src/api/listenbrainz.ts`**: Invoke `forwardNowPlaying` / `forwardScrobbles` in `playing_now`, `single`, `import`, and the `retryTask` backfill path.

### 4. Frontend Settings Integration
- **[MODIFY] `src/client/services/api.ts`**: Add `fetchLastFmStatus`, `fetchLastFmAuthUrl`, `disconnectLastFm`.
- **[MODIFY] `src/client/App.tsx`**: Optional — read `?tab=settings` query param on initial load so the Last.fm OAuth callback lands directly on the Settings tab.
- **[MODIFY] `src/client/pages/TokenPage.tsx`**:
  - Fetch real Last.fm status on mount.
  - Display `Not configured` (when API key/secret missing), `Not linked` + `Connect` button (redirects to Last.fm OAuth), or green `Connected · <username>` badge + `Disconnect` button.

---

## Verification Plan

1. **Build & Typecheck**:
   - Run `bun run build` and `bun run typecheck`.
2. **Local OAuth & Forwarding Test**:
   - Add `LASTFM_API_KEY` and `LASTFM_API_SECRET` to `.dev.vars` (ensure `.dev.vars` is gitignored).
   - Start `bun run dev`, open Settings, click **Connect** on Last.fm, approve on Last.fm, verify callback redirects back with `Connected · <username>`.
   - Send `playing_now` and `single` payloads via `./test-api.sh` (including a Japanese romanized track like `akanesasu` / `ZUTOMAYO`) and verify Last.fm profile receives the normalized Now Playing & Scrobble.
   - Click **Disconnect**, verify session is cleared and subsequent listens are no longer forwarded.
