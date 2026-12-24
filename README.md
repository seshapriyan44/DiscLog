# DiscLog

A personal gym album diary inspired by Letterboxd — built exclusively for logging albums you listen to during gym visits, tracking attendance streaks (including "None" sessions without music), and exploring long-term listening statistics.

## Features

- **Immediate Guest Mode**: Open and use DiscLog right away without creating an account. Guest sessions and albums persist locally in **IndexedDB** across browser refreshes and restarts.
- **Optional Account & Cloud Sync**: Sign in anytime in **Settings & Account** to back up and synchronize your diary across devices via PostgreSQL. Existing local guest visits can be safely merged into your account without duplicates or data loss.
- **Manual logging only**: No Spotify, Last.fm, or automatic playback detection.
- **With Music & None sessions**: Log one or multiple albums on a gym visit, or record a **None** visit (counts toward attendance and streaks with 0 album logs).
- **One session per date**: Backdate, edit, add/remove albums, or delete entire sessions with duplicate-submission protection.
- **Timezone-safe local dates**: All calendar dates and streak calculations operate on pure local `YYYY-MM-DD` strings so dates never drift across UTC offsets or DST transitions.
- **MusicBrainz & Cover Art Archive proxy**: Server-side rate-limited (~1 req/sec), cached release-group search with automatic artwork fallbacks — works for both guests and signed-in users.
- **Album Diary & Detail views**: Artwork-focused grid with search, artist filtering, sorting, lazy track-count enrichment, and complete gym listening history.
- **Calendar & Statistics**: Monthly/yearly attendance grids, music vs. None breakdowns, current & longest streaks, repeat listening rate, and top albums/artists.
- **Editorial Archive Typography**: Uses variable **Archivo** (expressive wide display headings and condensed grotesk navigation), **Manrope** (body prose), and **Space Mono** with tabular numerals strictly for dates, catalogue indices, and metadata.
- **PWA & Offline support**: Installable standalone app with service worker asset/artwork caching, local diary caching, and a persistent offline sync queue that replays automatically when reconnected.

## Architecture & Persistence

The running application uses:
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide icons, `vite-plugin-pwa`.
- **Guest Local Storage**: **IndexedDB** (`recordly_guest_db`) with automatic `localStorage` fallback.
- **Backend**: Express (`server.ts`) serving `/api/*` routes and proxying MusicBrainz searches.
- **Cloud Database**: Managed **PostgreSQL** (Cloud SQL in AI Studio) accessed via **Drizzle ORM** (`src/db/schema.ts`, `src/db/queries.ts`) for signed-in users.
- **Authentication (Optional)**: **Firebase Auth** (Google Sign-In pre-configured; Email/Password form included and activates automatically if enabled in Firebase Console). All user-specific cloud API routes cryptographically verify the Firebase ID token.

> A reference SQL migration including optional Supabase Row Level Security policies is also included at `supabase/migrations/001_initial_schema.sql`.

## Environment Variables

Copy `.env.example` to `.env` for local development (AI Studio injects `SQL_*` automatically in this environment):

```env
SQL_HOST=
SQL_USER=
SQL_PASSWORD=
SQL_DB_NAME=
SQL_ADMIN_USER=
SQL_ADMIN_PASSWORD=
MUSICBRAINZ_USER_AGENT="DiscLog/1.0.0 (https://disclog.app)"
```

## Development & Scripts

```bash
npm run dev      # Start Express + Vite dev server on port 3000
npm run build    # Build production frontend bundle to dist/
npm run start    # Serve production app via server.ts
npm run lint     # Type-check with TypeScript
npm test         # Run unit tests for dates, streaks, stats, and offline queue
```

To regenerate the PWA PNG icons (`public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/pwa-maskable-512x512.png`, `public/apple-touch-icon.png`):

```bash
node scripts/generate-icons.mjs
```

## Schema Migrations

Drizzle schema lives in `src/db/schema.ts`:
- `profiles`: user identity (`uid`, `email`, `display_name`)
- `albums`: deduplicated by `musicbrainz_release_group_id`
- `gym_sessions`: unique `(profile_id, session_date)`
- `listening_logs`: unique `(gym_session_id, album_id)`; 0 logs = `None` session
- `album_search_cache`: 24-hour cached MusicBrainz search responses

## Deployment

1. Build the frontend bundle: `npm run build`
2. Ensure the PostgreSQL `SQL_*` environment variables and `firebase-applet-config.json` are configured in your hosting environment.
3. Start the production server: `npm run start` (listens on `0.0.0.0:${PORT:-3000}`).
