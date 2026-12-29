<p align="center">
  <img src="assets/disclog-logo-horizontal.svg" alt="DiscLog" width="380" />
</p>

<h3 align="center">Every session has a soundtrack.</h3>

<p align="center">
  A personal manual ledger for the albums that soundtrack your gym sessions - plus quiet days logged as None. No algorithms, no streams, just cover art and attendance.
</p>

<p align="center">
  <a href="https://github.com/seshapriyan44/DiscLog/releases"><img src="https://img.shields.io/badge/version-2.0.0-C9F23D?style=flat-square&labelColor=0B0B0A" alt="Version 2.0.0" /></a>
  <img src="https://img.shields.io/badge/platform-Web%20%26%20Android-F5F5F2?style=flat-square&labelColor=0B0B0A" alt="Web and Android" />
  <img src="https://img.shields.io/badge/TypeScript-7.x-F5F5F2?style=flat-square&labelColor=0B0B0A" alt="TypeScript" />
  <img src="https://img.shields.io/badge/PWA-installable-C9F23D?style=flat-square&labelColor=0B0B0A" alt="Installable PWA" />
</p>

<p align="center">
  <a href="https://disclog.ai.studio/">Live App</a> &nbsp;&middot;&nbsp;
  <a href="https://github.com/seshapriyan44/DiscLog/releases">Android APK Releases</a> &nbsp;&middot;&nbsp;
  <a href="https://github.com/seshapriyan44/DiscLog">GitHub Repository</a>
</p>

---

## About DiscLog

DiscLog is a personal gym attendance ledger powered by album logging. Every gym visit is the primary record, and the album (or albums) you listened to during that session forms the musical entry attached to the date.

Not every workout needs music. When you train without an album, you log the visit as **None** - keeping your gym attendance and streak history complete while distinguishing music sessions from quiet days.

DiscLog is intentionally **not** a streaming service, a music discovery feed, or an automatic fitness tracker. Nothing is detected in the background; you record each visit and album manually so the archive stays quiet, deliberate, and yours.

---

## Screenshots

The current V3 interface introduces a fixed desktop sidebar, editorial typography, vinyl-inspired sleeve cards, a compact mobile Today's Session card, track-by-track logging, and optional Adaptive Album Atmosphere.

> **Note:** Dedicated V3 screenshot captures have not yet been committed to the repository. The gallery below tracks the recommended views to capture, followed by an earlier release preview for reference.

| View | Status | Capture Notes |
| --- | --- | --- |
| **Desktop Home** | Placeholder - capture needed | Fixed sidebar, compact Today's Session card, featured vinyl showcase, attendance panel |
| **Mobile Home** | Placeholder - capture needed | Compact mobile header, Today's Session row, above-the-fold featured album showcase |
| **Album Diary (Collection)** | Placeholder - capture needed | Sleeve grid with search, artist filtering, sorting, and partial-progress indicators |
| **Album Detail** | Placeholder - capture needed | Vinyl presentation, listening history dates, completed tracks, custom artwork replacement |
| **Attendance Calendar (Journal)** | Placeholder - capture needed | Monthly and yearly views distinguishing album sessions and None days |
| **Statistics** | Placeholder - capture needed | Gym visits, album logs, streaks, music vs. None ratio, most-played albums and artists |
| **Track Selection / Partial Logging** | Placeholder - capture needed | Search-time tracklist selection and multi-day album resume flow |

<details>
<summary><strong>Earlier release screenshot (pre-V3 layout)</strong></summary>

<br />

<p align="center">
  <img src="public/assets/aistudio/image_d143442b.png" alt="Earlier DiscLog Home screen preview before the V3 sidebar redesign" width="880" />
</p>

<p align="center">
  <sub>Captured from an earlier horizontal-navigation layout prior to the V3 sidebar and editorial vinyl redesign.</sub>
</p>

</details>

---

## Features

### Gym Attendance
- Manual gym visit logging scoped to one session record per date.
- Quiet-day logging marked as **None** so non-music workouts still count toward attendance.
- Backdating, editing, and deleting past sessions.
- Current and longest attendance streak tracking (excluding future-dated entries).
- Attendance history across recent visits, calendar views, and statistics.

### Album Diary
- Multi-provider album and artist search with typo tolerance and song-to-album recovery.
- Associate one or multiple albums with a single gym visit.
- Full album logging and track-by-track partial album logging directly during search and logging.
- Individual track selection with multi-day album resume across separate gym visits.
- Repeated album listening sessions preserved chronologically.
- Album detail view with listening history and custom cover artwork upload/reset (JPG, PNG, or WebP).

### Calendar and Journal
- Monthly and yearly attendance calendar navigation.
- Quick browsing of historical gym visits by date.
- Clear visual distinction between album-associated visits and None days.

### Statistics
- Total gym visits and total album logs.
- Unique albums and unique artists counted.
- Current and longest attendance streaks.
- Music vs. None session ratio and repeat listening rate.
- Completed album progress metrics.
- Most-played albums and artists rankings.

### Offline and Account
- Full **Guest Mode** with zero mandatory sign-in (stored locally in IndexedDB).
- Optional **Google Sign-In** (web and native Android via Capacitor) and **Email / Password** authentication via Firebase Auth.
- Offline session and partial-progress logging with a persistent mutation queue and automatic sync on reconnect.
- Guest-to-account migration that merges overlapping dates and track completions without duplicate sessions.
- Installable Progressive Web App (PWA) with Workbox caching.

---

## Design Philosophy

- **Manual by design** - No auto-play detection, no background listeners, no recommendation algorithms.
- **Music as memory** - Albums anchor workouts to specific dates and training periods.
- **Attendance over automation** - Showing up matters even on quiet days logged as None.
- **Personal archive** - Clean cover art, deliberate spacing, and liner-note clarity rather than social feeds.
- **Vinyl-inspired identity** - Matte near-black surfaces (`#090909` / `#0B0B0A`), crisp off-white typography (`#F5F5F2`), and lime-green accents (`#C9F23D` / `#B7F000`) anchored by the original circular DiscLog record mark.
- **Adaptive Album Atmosphere** - An optional toggle in Settings subtly shifts background accent atmosphere based on the artwork of your most recently logged album, while leaving the core DiscLog logo untouched.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript 7, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React |
| **Backend** | Node.js, Express 4, Zod 4, `tsx` |
| **Database** | PostgreSQL (`pg`), Drizzle ORM, `drizzle-kit` |
| **Authentication** | Firebase Authentication (Google Sign-In and email/password), `firebase-admin` |
| **Music Metadata & Artwork** | Apple iTunes Search API (default primary), MusicBrainz API (fallback), Cover Art Archive, optional Spotify Web API |
| **Offline & PWA** | IndexedDB (`src/lib/guestDb.ts`), localStorage sync queue (`src/lib/offline.ts`), `vite-plugin-pwa` (Workbox) |
| **Android Packaging** | Capacitor 8 (`com.s44.disclog`), `@capacitor-firebase/authentication`, App, Browser, Keyboard, Network, Splash Screen, Status Bar |
| **Testing** | Node.js test runner via `tsx --test` |

---

## Architecture and Project Structure

DiscLog runs as a local-first React SPA served alongside an Express API (`server.ts`). In development, Express mounts Vite middleware on port `3000`; in production, it serves the built `dist/` bundle. On Android, Capacitor bundles the static `dist/` output (`com.s44.disclog`) and calls the hosted API via `VITE_API_BASE_URL`.

```text
DiscLog/
├── assets/                     # Standalone horizontal GitHub README logo (SVG & PNG)
├── android/                    # Capacitor Android project (com.s44.disclog, v2.0.0)
├── public/                     # App icons, favicon.ico, icon.svg, PWA manifest assets
├── scripts/                    # Original icon and Android asset generators
├── src/
│   ├── components/             # Views (Home, Diary, Detail, Calendar, Stats, Log), shell, modals, vinyl UI
│   ├── db/                     # Drizzle PostgreSQL schema, connection, and query helpers
│   ├── hooks/                  # Adaptive atmosphere, online status, PWA install, count-up hooks
│   ├── lib/                    # API client, IndexedDB guest store, offline queue, migration, stats, tests
│   ├── middleware/             # Firebase ID token verification middleware
│   └── server/                 # CORS rules, MusicBrainz client, tracklists, multi-provider search orchestrator
├── .env.example                # Environment variable template
├── capacitor.config.ts         # Capacitor runtime and plugin configuration
├── package.json                # Dependencies and project scripts (version 2.0.0)
├── server.ts                   # Express API server and Vite/static host entry point
└── vite.config.ts              # Vite, Tailwind CSS v4, and Workbox PWA configuration
```

### PostgreSQL Schema Overview

The Drizzle schema (`src/db/schema.ts`) defines six tables:

- `profiles` - Authenticated user profiles mapped to Firebase UIDs.
- `albums` - Cached album metadata and optional custom artwork.
- `gym_sessions` - One gym visit record per profile per date (`music` or `none`).
- `listening_logs` - Albums associated with each gym session (full or partial).
- `track_completions` - Individual completed tracks tied to album listening logs.
- `album_search_cache` - Cached multi-provider search responses.

---

## Getting Started

### Prerequisites

- Node.js (compatible with Vite 8 and `tsx`)
- npm
- PostgreSQL instance (required for cloud-backed account sync; Guest Mode works locally without it)
- Firebase project configuration (required if enabling authentication)

### Installation

```bash
git clone https://github.com/seshapriyan44/DiscLog.git
cd DiscLog
npm install
```

### Environment Configuration

Copy the template file and fill in your environment values:

```bash
cp .env.example .env
```

Actual environment variables defined in `.env.example`:

| Variable | Required | Description |
| --- | --- | --- |
| `APP_URL` | Hosting | Public URL where the app is hosted |
| `SQL_HOST` | Cloud sync | PostgreSQL host |
| `SQL_USER` | Cloud sync | PostgreSQL user |
| `SQL_PASSWORD` | Cloud sync | PostgreSQL password |
| `SQL_DB_NAME` | Cloud sync | PostgreSQL database name |
| `SQL_ADMIN_USER` | Optional | PostgreSQL admin user (runtime provisioning) |
| `SQL_ADMIN_PASSWORD` | Optional | PostgreSQL admin password (runtime provisioning) |
| `ITUNES_STOREFRONT` | Optional | Apple iTunes storefront ISO country code (defaults to `IN`) |
| `SEARCH_PROVIDER_ORDER` | Optional | Comma-separated provider priority (defaults to `itunes,musicbrainz`) |
| `MUSICBRAINZ_USER_AGENT` | Optional | Custom User-Agent string sent to MusicBrainz |
| `SPOTIFY_CLIENT_ID` | Optional | Server-only Spotify Web API Client ID (never prefix with `VITE_`) |
| `SPOTIFY_CLIENT_SECRET` | Optional | Server-only Spotify Web API Client Secret (never prefix with `VITE_`) |
| `GEMINI_API_KEY` | Optional | Runtime template variable if configured in hosting environment |

Never commit `.env` files, private credentials, or API secrets.

### Run Locally

```bash
npm run dev
```

This starts `server.ts` via `tsx` with Express API routes and Vite frontend middleware.

To build and serve the production bundle locally:

```bash
npm run build
npm run start
```

---

## Android Development

DiscLog is a web application packaged for Android with **Capacitor 8** (not a separate native rewrite).

- **Application ID:** `com.s44.disclog`
- **Current Android version:** `versionName "2.0.0"` (`versionCode 2`)
- **SDK targets:** `minSdkVersion 24`, `compileSdkVersion 36`, `targetSdkVersion 36`

### Build and Sync Commands

Build the web bundle configured for the hosted API:

```bash
npm run build:android
```

Synchronize web assets and Capacitor plugins into the Android project:

```bash
npm run cap:sync
```

Open the Android project in Android Studio:

```bash
npx cap open android
```

From Android Studio, select an emulator or connected device and run the app, or build an APK via Gradle inside `android/`. Pre-built APKs are published through [GitHub Releases](https://github.com/seshapriyan44/DiscLog/releases).

---

## Testing and Validation

All commands below match the actual scripts in `package.json`:

| Command | Purpose |
| --- | --- |
| `npm test` | Run unit tests (`tsx --test src/lib/__tests__/albumlog.test.ts`) |
| `npm run lint` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Build the production web bundle and PWA service worker |
| `npm run build:android` | Build the production bundle with `VITE_API_BASE_URL` for Android |
| `npm run cap:sync` | Sync `dist/` assets and Capacitor plugins into `android/` |
| `npm run preview` | Preview the built web bundle locally |
| `npm run clean` | Remove build outputs (`dist` and `server.js`) |

---

## Privacy and Data Philosophy

- Gym attendance is logged **strictly manually**.
- There is **no automatic gym detection**, **no GPS tracking**, and **no background fitness monitoring**.
- There is **no music playback monitoring or streaming**.
- Guest Mode keeps all visits and album records locally inside your browser's IndexedDB.
- When signed in, records synchronize to the configured PostgreSQL backend through authenticated Express API routes verified with Firebase ID tokens.
- Album search queries, tracklists, and artwork are fetched from configured metadata providers (Apple iTunes Search API, MusicBrainz, Cover Art Archive, and optionally Spotify Web API). DiscLog is an independent project and is not affiliated with any of these services.

---

## Roadmap

Planned ideas under consideration (not yet implemented):

- Yearly DiscLog Wrapped summary view.
- Personal attendance goals and milestone tracking.
- Exportable personal listening and attendance archive (JSON / CSV).
- Expanded long-term historical insights.
- Ongoing accessibility, performance, and catalogue reliability improvements.

---

## Contributing and License

### Contributing

Issues, bug reports, and pull requests are welcome at [github.com/seshapriyan44/DiscLog](https://github.com/seshapriyan44/DiscLog). Before submitting changes, please ensure `npm run lint`, `npm test`, and `npm run build` pass.

### License

No standalone `LICENSE` file is currently present in the repository root. Note that `package.json` contains `"license": "ISC"`, which should be confirmed with the repository author before assuming redistribution terms.

---

## Project Links

- **GitHub Repository:** [https://github.com/seshapriyan44/DiscLog](https://github.com/seshapriyan44/DiscLog)
- **Live Web App:** [https://disclog.ai.studio/](https://disclog.ai.studio/)
- **Android APK Releases:** [https://github.com/seshapriyan44/DiscLog/releases](https://github.com/seshapriyan44/DiscLog/releases)

---

<p align="center">
  <strong>DiscLog</strong> &middot; Made by Seshapriyan<br />
  <sub>Every session has a soundtrack.</sub>
</p>
