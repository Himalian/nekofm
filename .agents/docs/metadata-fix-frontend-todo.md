# Metadata Auto-Fix Frontend TODO & API Contract

## Status

Backend implementation for JP-artist (`artist=JP`) metadata auto-fix is complete. Frontend UI integration in Settings (`src/client/pages/TokenPage.tsx`) is intentionally deferred for a later task.

---

## Backend Endpoints Ready for Integration

### 1. Get Current Config

- **Endpoint**: `GET /api/metadata-fix`
- **Response**:
  ```json
  {
    "config": {
      "mode": "fix",
      "jpArtistOnly": true,
      "featArtistPolicy": "full"
    }
  }
  ```

### 2. Update Config

- **Endpoint**: `PUT /api/metadata-fix`
- **Request Body** (partial update supported):
  ```json
  {
    "mode": "off" | "enrich" | "fix",
    "jpArtistOnly": true,
    "featArtistPolicy": "full" | "primary"
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "config": {
      "mode": "fix",
      "jpArtistOnly": true,
      "featArtistPolicy": "full"
    }
  }
  ```

### 3. Test Metadata Resolution

- **Endpoint**: `POST /api/metadata-fix/test`
- **Request Body**:
  ```json
  {
    "track_name": "akanesasu",
    "artist_name": "ZUTOMAYO",
    "release_name": "akanesasu - Single",
    "duration_ms": 215000,
    "dryRun": true,
    "bypassCache": false
  }
  ```
- **Response**: Returns `input`, `output`, `modified`, `source`, `fromCache`, `shouldRetryAsync`, `artistProfile`, `elapsedMs`, and `config`.

---

## Planned Frontend Tasks

1. **`src/client/services/api.ts`**:
   - Add `fetchMetadataFixConfig()`, `updateMetadataFixConfig(patch)`, and `testMetadataFix(payload)`.
2. **`src/client/pages/TokenPage.tsx`** (Settings page):
   - Add a **Metadata Auto-Fix (JP Artists)** section (layout and typography only; styling to be refined manually per `AGENTS.md`).
   - Provide a 3-way selector for `mode`:
     - `Off`: Disable auto-fix.
     - `Enrich Only`: Fill missing release name and MusicBrainz IDs without renaming track/artist.
     - `Fix & Enrich`: Restore original Japanese track/artist/release names and enrich MBIDs.
   - Optionally expose `featArtistPolicy` (`Full artist credit` vs `Primary artist only`).
