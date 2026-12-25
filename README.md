# DiscLog

### Every session leaves a record.

**A personal gym album diary.** Log the albums you listen to during gym sessions, keep track of your attendance, and build a lasting archive of your listening history.

**Live App:** [disclog.ai.studio](https://disclog.ai.studio/) · **Android APK:** [GitHub Releases](https://github.com/seshapriyan44/DiscLog/releases)

DiscLog is inspired by the personal logging experience of Letterboxd, reimagined for music and gym sessions.

---

## Overview

Not every gym session has a soundtrack. Sometimes there's an album on repeat, sometimes there's a new discovery, and sometimes there's nothing playing at all.

DiscLog gives every session a place in your personal archive.

Whether you're documenting a first listen, revisiting a favourite album, or simply keeping track of your gym attendance, DiscLog brings your sessions and music history together in one place.

## Features

### Your Listening Diary
- Log one or multiple albums for each gym visit.
- Record sessions without music using **None**.
- Browse your complete listening history through an artwork-focused album archive.
- Search, filter by artist, and sort your collection.
- Explore individual album details and listening history.

### Gym Attendance
- Maintain a chronological record of gym visits.
- Track current and longest attendance streaks.
- Navigate monthly and yearly attendance calendars.
- Edit, backdate, or delete sessions.
- Each date supports one gym session, preventing duplicate entries.

### Listening Statistics
- Explore your listening activity over time.
- View your most-played albums and artists.
- Compare music sessions with sessions without music.
- Track repeat listening rates and attendance patterns.

### Multi-Source Album Search
DiscLog uses multiple music metadata providers to make album discovery faster and more reliable.

| Provider | Purpose |
|---|---|
| Apple iTunes Search API | Primary album search and artwork |
| MusicBrainz | Fallback metadata and release information |
| Spotify Web API | Optional search provider when credentials and API access are configured |
| Cover Art Archive | Additional album artwork source |

Search results are normalized into a consistent format, with provider fallback, caching, request deduplication, and artwork loading handled separately from metadata retrieval.

The application preserves provider-specific album identifiers to keep different catalogue records distinguishable.

### Offline & Cross-Device Experience
- Installable Progressive Web App (PWA).
- Guest mode without mandatory account creation.
- Local diary persistence using IndexedDB.
- Offline session logging with a synchronization queue.
- Optional account sign-in and cloud synchronization.
- Merge existing guest data into an account without duplicate sessions.

### A Personal Archive
DiscLog is designed around the experience of collecting and revisiting music.

Album artwork takes centre stage, while session dates, catalogue details, and listening statistics help give every entry context.

---

## Screenshots

![DiscLog Home screen showing The gym listening archive, latest listen card for Kiss Land by The Weeknd, and attendance stats](public/assets/aistudio/image_d143442b.png)

*Home view - latest gym listen with the partially exposed vinyl sleeve, quick logging actions, and attendance summary.*

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS v4 |
| Icons | Lucide |
| Backend | Node.js, Express |
| Database | PostgreSQL |
| ORM | Drizzle ORM |
| Local Persistence | IndexedDB |
| Authentication | Firebase Authentication |
| Album Metadata | Apple iTunes Search API, MusicBrainz |
| Artwork | Apple artwork sources, Cover Art Archive |
| PWA | vite-plugin-pwa, Workbox |

---

## Architecture

DiscLog is designed to support both local-first usage and optional cloud synchronization.

**Guest Mode**

Users can start logging immediately without creating an account. Session and album data are stored locally in IndexedDB and persist across browser restarts.

**Account Mode**

Users can optionally sign in through Firebase Authentication. Their diary can be synchronized across devices using the PostgreSQL backend.

**Album Search**

Search requests are handled through the server-side provider layer. The application supports configurable provider priority, fallback handling, caching, and normalized search results.

**Offline Synchronization**

When offline, changes are stored locally and placed in a synchronization queue. Pending changes are replayed when connectivity returns.

---

## Getting Started

### Prerequisites

- Node.js
- npm
- PostgreSQL for cloud-backed account functionality
- Firebase project configuration if authentication is enabled

### Installation

Clone the repository:

```bash
git clone https://github.com/seshapriyan44/DiscLog.git
cd DiscLog
```

Install dependencies:

```bash
npm install
```

Create your environment configuration:

```bash
cp .env.example .env
```

Configure the required environment variables for your development environment.

### Environment Variables

The following are the main configuration options. Refer to `.env.example` for the complete environment template.

| Variable | Description |
|---|---|
| `ITUNES_STOREFRONT` | Apple catalogue storefront. Defaults to `IN`. |
| `SEARCH_PROVIDER_ORDER` | Search provider priority. |
| `MUSICBRAINZ_USER_AGENT` | Identifies DiscLog to MusicBrainz. |
| `SPOTIFY_CLIENT_ID` | Optional Spotify application Client ID. |
| `SPOTIFY_CLIENT_SECRET` | Optional Spotify application Client Secret. |
| `SQL_HOST` | PostgreSQL server host. |
| `SQL_USER` | PostgreSQL username. |
| `SQL_PASSWORD` | PostgreSQL password. |
| `SQL_DB_NAME` | Database name. |

Example search configuration:

```env
ITUNES_STOREFRONT=IN
SEARCH_PROVIDER_ORDER=itunes,musicbrainz
MUSICBRAINZ_USER_AGENT="DiscLog/1.0.0 (contact@example.com)"
```

Spotify credentials are optional and must remain server-side. Never commit real credentials or secrets to version control.

### Run Locally

Start the development server:

```bash
npm run dev
```

Build the production frontend:

```bash
npm run build
```

Start the production server:

```bash
npm run start
```

Run TypeScript checks:

```bash
npm run lint
```

Run tests:

```bash
npm test
```

---

## Data & Privacy

- Guest data is stored locally in the browser.
- Account-based data is stored through the cloud backend.
- Authentication is optional for basic guest usage.
- API credentials are handled server-side.
- DiscLog does not automatically detect or monitor music playback.
- Album logging is entirely manual.

---

## API & Attribution

DiscLog relies on third-party music catalogues and artwork services.

- [Apple iTunes Search API](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/)
- [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API)
- [Cover Art Archive](https://coverartarchive.org/)
- [Spotify Web API](https://developer.spotify.com/documentation/web-api)

Each provider has its own access conditions, rate limits, and attribution requirements. Integrations should comply with the respective provider's terms.

DiscLog is an independent project and is not affiliated with Apple, Spotify, MusicBrainz, or Cover Art Archive.

---

## Roadmap

Completed and upcoming areas of development:

- [x] Public deployment ([disclog.ai.studio](https://disclog.ai.studio/)) and installable PWA support.
- [x] Album search improvements: typo-tolerant matching, stricter relevance filtering, and song-to-album recovery.
- [x] Native Android app with Google Sign-In (Capacitor APK available via [GitHub Releases](https://github.com/seshapriyan44/DiscLog/releases)).
- [ ] Expanded listening insights and statistics.
- [ ] Further improvements to catalogue coverage, fallback reliability, and cross-device synchronization.

---

## Author

**Made by Seshapriyan**

Built as a personal project around two things: music and the sessions that become memories.

---

<p align="center">
  <strong>DiscLog</strong><br/>
  <em>Every session leaves a record.</em>
</p>
