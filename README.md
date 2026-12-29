
<p align="center">
  <img src="assets/disclog-logo-horizontal.svg" alt="DiscLog" width="380" />
</p>

<h3 align="center">Every session has a soundtrack.</h3>

<p align="center">
  A personal manual ledger for the albums that soundtrack your gym sessions - plus quiet days logged as None. No algorithms, no streams, just cover art and attendance.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-3.0.0-C9F23D?style=flat-square&labelColor=0B0B0A" alt="Version 3.0.0" />
  <img src="https://img.shields.io/badge/platform-Web%20%26%20Android-F5F5F2?style=flat-square&labelColor=0B0B0A" alt="Web and Android" />
  <img src="https://img.shields.io/badge/PWA-Installable-C9F23D?style=flat-square&labelColor=0B0B0A" alt="Installable PWA" />
</p>

<p align="center">
  <a href="https://disclog.ai.studio/">Live App</a> &nbsp;·&nbsp;
  <a href="https://github.com/seshapriyan44/DiscLog/releases">Android APK Releases</a>
</p>

---

## About DiscLog

DiscLog is a personal gym attendance ledger powered by album logging. Every gym visit is the primary record, while the album or albums listened to during that session become the musical entry attached to the date.

Not every workout needs music. When you train without an album, you can log the visit as **None**. This keeps your attendance and streak history complete while distinguishing music sessions from quiet days.

DiscLog is intentionally not a streaming service, a music discovery platform, or an automatic fitness tracker. Nothing is detected in the background. You manually record each visit and album, keeping your archive deliberate and personal.

## Screenshots

The V3 interface introduces a redesigned desktop experience with editorial typography, a fixed sidebar, vinyl-inspired album presentation, and an attendance-first home screen.

<p align="center">
  <img src="public/assets/aistudio/Screenshot 2026-12-29 131804.png" alt="DiscLog V3 desktop home screen" width="900" />
</p>

<p align="center">
  <sub>DiscLog V3 desktop interface</sub>
</p>

<details>
<summary><strong>Earlier release preview (pre-V3 interface)</strong></summary>
<br />

<p align="center">
  <img src="public/assets/aistudio/image_d143442b.png" alt="Earlier DiscLog home screen before the V3 redesign" width="880" />
</p>

<p align="center">
  <sub>An earlier interface with horizontal navigation, before the V3 sidebar and editorial redesign.</sub>
</p>
</details>

---

## Features

### Gym Attendance

- Manually log gym visits, with one session record per date.
- Record quiet workouts as **None** so they still count toward attendance.
- Backdate, edit, and delete previous sessions.
- Track current and longest attendance streaks.
- Browse attendance history through the home screen, calendar, and statistics.

### Album Diary

- Search for albums and artists across supported metadata providers.
- Typo-tolerant search and song-to-album lookup.
- Associate one or multiple albums with a gym visit.
- Log complete albums or select individual tracks.
- Continue partially logged albums across multiple gym visits.
- Preserve repeated album listening sessions chronologically.
- View album listening history and manage custom cover artwork.

### Calendar and Journal

- Browse attendance through monthly and yearly calendar views.
- Navigate historical gym visits by date.
- Distinguish album-associated visits from quiet days logged as None.
- Keep attendance history separate from days without a recorded visit.

### Statistics

- Total gym visits and album logs.
- Unique albums and artists.
- Current and longest attendance streaks.
- Music and None session breakdown.
- Repeat listening and album completion metrics.
- Most-played albums and artists.

### Offline and Account

- Guest Mode with no mandatory sign-in.
- Local guest data stored in IndexedDB.
- Optional Google Sign-In and Email/Password authentication through Firebase.
- Offline session logging and partial album progress.
- Persistent mutation queue and automatic synchronization when connectivity returns.
- Guest-to-account migration with duplicate-aware merging.
- Installable Progressive Web App with Workbox caching.
- Native Android packaging through Capacitor.

---

## Design Philosophy

**Manual by design**

No automatic playback detection, background listeners, or recommendation algorithms. Every entry is intentional.

**Music as memory**

Albums connect workouts to specific dates, sessions, and periods of time.

**Attendance over automation**

Showing up matters, even on quiet days logged as None.

**Personal archive**

A focused interface built around album artwork, listening history, and attendance rather than social feeds.

**Vinyl-inspired identity**

Matte near-black surfaces (`#090909` and `#0B0B0A`), off-white typography (`#F5F5F2`), and lime-green accents (`#C9F23D` and `#B7F000`).

**Adaptive Album Atmosphere**

An optional setting that subtly adjusts the background accent atmosphere based on the artwork of the most recently logged album. The core DiscLog logo remains unchanged.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS v4, Lucide React |
| Backend | Node.js, Express, Zod, `tsx` |
| Database | PostgreSQL, `pg`, Drizzle ORM, Drizzle Kit |
| Authentication | Firebase Authentication, `firebase-admin` |
| Music Metadata | Apple iTunes Search API, MusicBrainz API, Cover Art Archive, optional Spotify Web API |
| Offline Storage | IndexedDB, localStorage-based sync queue |
| PWA | `vite-plugin-pwa`, Workbox |
| Android | Capacitor, Firebase Authentication plugin, App, Browser, Keyboard, Network, Splash Screen, Status Bar |
| Testing | Node.js test runner through `tsx --test` |

---

## Architecture

DiscLog is a local-first React application served alongside an Express API.

During development, Express mounts Vite middleware. In production, Express serves the built frontend from `dist/`. The Android application uses Capacitor to package the static frontend and communicates with the hosted API through the configured API base URL.

### Project Structure

```text
DiscLog/
├── assets/
│   └── disclog-logo-horizontal.svg
├── android/
│   └── Capacitor Android project
├── public/
│   └── App icons, favicon and PWA assets
├── scripts/
│   └── Asset generation scripts
├── src/
│   ├── components/
│   ├── db/
│   ├── hooks/
│   ├── lib/
│   ├── middleware/
│   └── server/
├── .env.example
├── capacitor.config.ts
├── package.json
├── server.ts
└── vite.config.ts
```

### Database Schema

The Drizzle schema defines the application's PostgreSQL data model:

- `profiles` - Authenticated user profiles mapped to Firebase UIDs.
- `albums` - Cached album metadata and custom artwork.
- `gym_sessions` - Gym visit records associated with dates.
- `listening_logs` - Albums associated with gym sessions.
- `track_completions` - Individual completed tracks.
- `album_search_cache` - Cached music search responses.

---

## Getting Started

### Prerequisites

- Node.js compatible with the project's Vite and `tsx` versions.
- npm.
- PostgreSQL for cloud-backed account synchronization.
- Firebase project configuration if authentication is required.

Guest Mode can be used locally without configuring PostgreSQL or Firebase.

### Installation

```bash
git clone https://github.com/seshapriyan44/DiscLog.git
cd DiscLog
npm install
```

### Environment Configuration

Create a local environment file using the provided template:

```bash
cp .env.example .env
```

Refer to `.env.example` for the exact configuration and defaults.

Never commit `.env` files, private credentials, signing keys, or API secrets.

### Run Locally

Start the development server:

```bash
npm run dev
```

Build and serve the production application locally:

```bash
npm run build
npm run start
```

---

## Android Development

DiscLog is a web application packaged for Android using Capacitor. It is not a separate native rewrite.

| Property | Value |
|---|---|
| Application ID | `com.s44.disclog` |
| Release version | `3.0.0` |
| Android version code | `3` |

### Build and Synchronize

Build the web application for Android:

```bash
npm run build:android
```

Synchronize the web assets and Capacitor plugins:

```bash
npm run cap:sync
```

Open the Android project in Android Studio:

```bash
npx cap open android
```

You can then run the application on an emulator or connected Android device, or build an APK through Gradle.

Pre-built Android APKs are published through the GitHub Releases page.

---

## Testing and Validation

| Command | Purpose |
|---|---|
| `npm test` | Run unit tests |
| `npm run lint` | Run TypeScript type checking |
| `npm run build` | Build the production web application and PWA |
| `npm run build:android` | Build the Android-configured web bundle |
| `npm run cap:sync` | Synchronize Capacitor assets and plugins |
| `npm run preview` | Preview the production web build |
| `npm run clean` | Remove generated build outputs |

---

## Privacy and Data Philosophy

DiscLog is designed as a personal, manually maintained archive.

- Gym attendance is recorded manually.
- No GPS tracking or automatic gym detection.
- No background fitness monitoring.
- No automatic music playback monitoring or streaming.
- Guest Mode stores records locally in browser IndexedDB.
- Authenticated records synchronize through the configured PostgreSQL backend.
- Express API routes use Firebase ID token verification for authenticated requests.
- Album metadata, tracklists, and artwork are retrieved from supported external providers.

DiscLog is an independent project and is not affiliated with Apple, Spotify, MusicBrainz, or other metadata providers.

---

## Roadmap

Ideas under consideration for future releases:

- Yearly DiscLog Wrapped summary.
- Personal attendance goals and milestones.
- Exportable attendance and listening archive in JSON and CSV formats.
- Expanded historical insights.
- Continued accessibility, performance, and catalogue reliability improvements.

---

## Contributing and License

Issues, bug reports, and pull requests are welcome.

Before submitting changes, please run the available validation commands:

```bash
npm run lint
npm test
npm run build
```

Check the repository's actual license file and package metadata before assuming redistribution terms.

---

<p align="center">
  <strong>DiscLog</strong> · Made by Seshapriyan
  <br />
  <sub>Every session has a soundtrack.</sub>
</p>
