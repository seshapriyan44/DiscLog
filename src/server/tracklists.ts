import type { AlbumTrack, AlbumTracklistResponse } from '../types.ts';
import { getCachedSearch, setCachedSearch } from '../db/queries.ts';
import { isMusicBrainzUuid } from '../lib/artwork.ts';
import { makeTrackKey } from '../lib/progress.ts';
import { fetchReleaseGroupDetails, fetchReleaseTracklist } from './musicbrainz.ts';
import { getItunesStorefront } from './providers/itunes.ts';
import {
  clearSpotifyCachedToken,
  getSpotifyAccessToken,
  isSpotifyConfigured,
} from './providers/spotify.ts';

const ITUNES_LOOKUP_URL = 'https://itunes.apple.com/lookup';
const ITUNES_TRACKS_TIMEOUT_MS = 6000;
const SPOTIFY_TRACKS_TIMEOUT_MS = 6000;
const MEMORY_CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours
const MEMORY_EMPTY_CACHE_TTL_MS = 10 * 60_000; // 10 minutes
const MAX_MEMORY_ENTRIES = 250;
const DB_CACHE_TTL_HOURS = 24 * 7; // 7 days
const DB_EMPTY_CACHE_TTL_HOURS = 1;
const MAX_SPOTIFY_PAGES = 6; // up to 300 tracks

const memoryCache = new Map<string, { data: AlbumTracklistResponse; expiresAt: number }>();
const inFlight = new Map<string, Promise<AlbumTracklistResponse>>();

function setMemoryEntry(key: string, data: AlbumTracklistResponse, ttlMs: number): void {
  if (memoryCache.has(key)) memoryCache.delete(key);
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function normalizeAndSortTracks(tracks: AlbumTrack[]): AlbumTrack[] {
  const seen = new Set<string>();
  const out: AlbumTrack[] = [];
  for (const t of tracks) {
    const discNumber =
      typeof t.discNumber === 'number' && t.discNumber > 0 ? Math.floor(t.discNumber) : 1;
    const trackNumber =
      typeof t.trackNumber === 'number' && t.trackNumber > 0 ? Math.floor(t.trackNumber) : 1;
    const key = makeTrackKey(discNumber, trackNumber);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      trackKey: key,
      providerTrackId: t.providerTrackId ?? null,
      discNumber,
      trackNumber,
      title: (t.title || '').trim() || `Track ${trackNumber}`,
      durationMs:
        typeof t.durationMs === 'number' && Number.isFinite(t.durationMs) && t.durationMs > 0
          ? Math.round(t.durationMs)
          : null,
    });
  }
  out.sort((a, b) =>
    a.discNumber !== b.discNumber ? a.discNumber - b.discNumber : a.trackNumber - b.trackNumber,
  );
  return out;
}

interface ItunesTrackRow {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  discNumber?: number;
  trackNumber?: number;
  trackName?: string;
  trackTimeMillis?: number;
}

async function fetchItunesTracklist(
  collectionId: string,
  rgId: string,
  signal?: AbortSignal,
): Promise<AlbumTracklistResponse> {
  const storefront = getItunesStorefront();
  const url = new URL(ITUNES_LOOKUP_URL);
  url.searchParams.set('id', collectionId);
  url.searchParams.set('entity', 'song');
  url.searchParams.set('country', storefront);

  const timeoutSignal = AbortSignal.timeout(ITUNES_TRACKS_TIMEOUT_MS);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: combinedSignal,
  });
  if (!res.ok) {
    throw new Error(`iTunes lookup returned HTTP ${res.status}.`);
  }

  const json = (await res.json()) as { results?: ItunesTrackRow[] };
  const rows = Array.isArray(json.results) ? json.results : [];

  const tracks: AlbumTrack[] = [];
  for (const row of rows) {
    if (row.wrapperType !== 'track') continue;
    if (row.kind && row.kind !== 'song' && row.kind !== 'music-video') continue;
    if (row.kind === 'music-video') continue;
    const discNumber =
      typeof row.discNumber === 'number' && row.discNumber > 0 ? row.discNumber : 1;
    const trackNumber =
      typeof row.trackNumber === 'number' && row.trackNumber > 0 ? row.trackNumber : 0;
    if (trackNumber <= 0) continue;
    tracks.push({
      trackKey: makeTrackKey(discNumber, trackNumber),
      providerTrackId: typeof row.trackId === 'number' ? `itunes:track:${row.trackId}` : null,
      discNumber,
      trackNumber,
      title: (row.trackName ?? '').trim() || `Track ${trackNumber}`,
      durationMs:
        typeof row.trackTimeMillis === 'number' && row.trackTimeMillis > 0
          ? row.trackTimeMillis
          : null,
    });
  }

  const normalized = normalizeAndSortTracks(tracks);
  if (normalized.length === 0) {
    return {
      musicbrainzReleaseGroupId: rgId,
      source: 'itunes',
      totalTracks: null,
      tracks: [],
      unavailable: true,
      message: 'Tracklist is not available from Apple Music for this release.',
    };
  }

  return {
    musicbrainzReleaseGroupId: rgId,
    source: 'itunes',
    totalTracks: normalized.length,
    tracks: normalized,
    unavailable: false,
  };
}

interface SpotifyTrackItem {
  id?: string;
  name?: string;
  disc_number?: number;
  track_number?: number;
  duration_ms?: number;
}

interface SpotifyTracksPage {
  items?: SpotifyTrackItem[];
  next?: string | null;
}

async function fetchSpotifyTracklist(
  albumId: string,
  rgId: string,
  signal?: AbortSignal,
): Promise<AlbumTracklistResponse> {
  if (!isSpotifyConfigured()) {
    return {
      musicbrainzReleaseGroupId: rgId,
      source: 'spotify',
      totalTracks: null,
      tracks: [],
      unavailable: true,
      message: 'Tracklist lookup is unavailable for this Spotify release right now.',
    };
  }

  const fetchPage = async (urlStr: string, forceRefresh: boolean): Promise<Response> => {
    const token = await getSpotifyAccessToken(forceRefresh);
    const timeoutSignal = AbortSignal.timeout(SPOTIFY_TRACKS_TIMEOUT_MS);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    return await fetch(urlStr, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: combinedSignal,
    });
  };

  let nextUrl: string | null = `https://api.spotify.com/v1/albums/${encodeURIComponent(albumId)}/tracks?limit=50`;
  const collected: AlbumTrack[] = [];

  for (let page = 0; page < MAX_SPOTIFY_PAGES && nextUrl; page++) {
    let res = await fetchPage(nextUrl, false);
    if (res.status === 401) {
      clearSpotifyCachedToken();
      res = await fetchPage(nextUrl, true);
    }
    if (!res.ok) {
      throw new Error(`Spotify tracks returned HTTP ${res.status}.`);
    }
    const json = (await res.json()) as SpotifyTracksPage;
    const items = Array.isArray(json.items) ? json.items : [];
    for (const item of items) {
      const discNumber =
        typeof item.disc_number === 'number' && item.disc_number > 0 ? item.disc_number : 1;
      const trackNumber =
        typeof item.track_number === 'number' && item.track_number > 0 ? item.track_number : 0;
      if (trackNumber <= 0) continue;
      collected.push({
        trackKey: makeTrackKey(discNumber, trackNumber),
        providerTrackId: item.id ? `spotify:track:${item.id}` : null,
        discNumber,
        trackNumber,
        title: (item.name ?? '').trim() || `Track ${trackNumber}`,
        durationMs:
          typeof item.duration_ms === 'number' && item.duration_ms > 0 ? item.duration_ms : null,
      });
    }
    nextUrl =
      typeof json.next === 'string' && json.next.startsWith('https://api.spotify.com/')
        ? json.next
        : null;
  }

  const normalized = normalizeAndSortTracks(collected);
  if (normalized.length === 0) {
    return {
      musicbrainzReleaseGroupId: rgId,
      source: 'spotify',
      totalTracks: null,
      tracks: [],
      unavailable: true,
      message: 'Tracklist is not available from Spotify for this release.',
    };
  }

  return {
    musicbrainzReleaseGroupId: rgId,
    source: 'spotify',
    totalTracks: normalized.length,
    tracks: normalized,
    unavailable: false,
  };
}

async function fetchMbTracklist(
  rgId: string,
  releaseIdHint: string | null | undefined,
  signal?: AbortSignal,
): Promise<AlbumTracklistResponse> {
  let releaseId = releaseIdHint && isMusicBrainzUuid(releaseIdHint) ? releaseIdHint : null;
  if (!releaseId) {
    const details = await fetchReleaseGroupDetails(rgId);
    releaseId = details.musicbrainzReleaseId;
  }
  if (!releaseId) {
    return {
      musicbrainzReleaseGroupId: rgId,
      source: 'musicbrainz',
      totalTracks: null,
      tracks: [],
      unavailable: true,
      message: 'No official release tracklist found on MusicBrainz.',
    };
  }

  const tracks = await fetchReleaseTracklist(releaseId, {
    signal,
    maxRetries: 2,
    maxRetryWindowMs: 8000,
    quietTransientWarnings: true,
  });

  if (tracks.length === 0) {
    return {
      musicbrainzReleaseGroupId: rgId,
      source: 'musicbrainz',
      totalTracks: null,
      tracks: [],
      unavailable: true,
      message: 'MusicBrainz did not return tracks for this release.',
    };
  }

  return {
    musicbrainzReleaseGroupId: rgId,
    source: 'musicbrainz',
    totalTracks: tracks.length,
    tracks,
    unavailable: false,
  };
}

/**
 * Resolves the complete ordered tracklist for any album key supported by DiscLog
 * (iTunes collection, MusicBrainz release group, or Spotify album).
 * Always returns a structured response — never throws on upstream unavailability.
 */
export async function fetchAlbumTracklist(
  rgId: string,
  options?: { releaseId?: string | null; signal?: AbortSignal },
): Promise<AlbumTracklistResponse> {
  const cleanId = rgId.trim();
  const cleanRelId = options?.releaseId?.trim() || null;
  const cacheKey = cleanRelId
    ? `v1:tracks:${cleanId}:${cleanRelId}`
    : `v1:tracks:${cleanId}`;

  const memHit = memoryCache.get(cacheKey);
  if (memHit && memHit.expiresAt > Date.now()) {
    return memHit.data;
  }

  const pending = inFlight.get(cacheKey);
  if (pending) {
    return await pending;
  }

  const job = (async (): Promise<AlbumTracklistResponse> => {
    try {
      const dbHit = (await getCachedSearch(cacheKey)) as unknown;
      if (
        dbHit &&
        typeof dbHit === 'object' &&
        !Array.isArray(dbHit) &&
        Array.isArray((dbHit as AlbumTracklistResponse).tracks)
      ) {
        const cachedResp = dbHit as AlbumTracklistResponse;
        setMemoryEntry(
          cacheKey,
          cachedResp,
          cachedResp.tracks.length > 0 ? MEMORY_CACHE_TTL_MS : MEMORY_EMPTY_CACHE_TTL_MS,
        );
        return cachedResp;
      }
    } catch {
      // Ignore cache read issues and fetch fresh
    }

    let result: AlbumTracklistResponse;
    try {
      if (cleanId.startsWith('itunes:album:')) {
        const collectionId = cleanId.slice('itunes:album:'.length);
        if (!/^\d+$/.test(collectionId)) {
          return {
            musicbrainzReleaseGroupId: cleanId,
            source: 'itunes',
            totalTracks: null,
            tracks: [],
            unavailable: true,
            message: 'Invalid Apple Music album identifier.',
          };
        }
        result = await fetchItunesTracklist(collectionId, cleanId, options?.signal);
      } else if (cleanId.startsWith('spotify:album:')) {
        const albumId = cleanId.slice('spotify:album:'.length);
        if (!/^[A-Za-z0-9]+$/.test(albumId)) {
          return {
            musicbrainzReleaseGroupId: cleanId,
            source: 'spotify',
            totalTracks: null,
            tracks: [],
            unavailable: true,
            message: 'Invalid Spotify album identifier.',
          };
        }
        result = await fetchSpotifyTracklist(albumId, cleanId, options?.signal);
      } else if (isMusicBrainzUuid(cleanId)) {
        result = await fetchMbTracklist(cleanId, cleanRelId, options?.signal);
      } else {
        result = {
          musicbrainzReleaseGroupId: cleanId,
          source: 'unknown',
          totalTracks: null,
          tracks: [],
          unavailable: true,
          message: 'Tracklist lookup is not supported for this album source.',
        };
      }
    } catch (error) {
      if (options?.signal?.aborted) {
        throw error;
      }
      console.warn(
        `[Tracklists] Failed to load tracklist for ${cleanId}:`,
        error instanceof Error ? error.message : String(error),
      );
      return {
        musicbrainzReleaseGroupId: cleanId,
        source: cleanId.startsWith('itunes:album:')
          ? 'itunes'
          : cleanId.startsWith('spotify:album:')
            ? 'spotify'
            : isMusicBrainzUuid(cleanId)
              ? 'musicbrainz'
              : 'unknown',
        totalTracks: null,
        tracks: [],
        unavailable: true,
        message: 'Could not load the tracklist right now. You can retry or log the full album.',
      };
    }

    setMemoryEntry(
      cacheKey,
      result,
      result.tracks.length > 0 ? MEMORY_CACHE_TTL_MS : MEMORY_EMPTY_CACHE_TTL_MS,
    );
    void setCachedSearch(
      cacheKey,
      result as unknown as never[],
      result.tracks.length > 0 ? DB_CACHE_TTL_HOURS : DB_EMPTY_CACHE_TTL_HOURS,
    );

    return result;
  })();

  inFlight.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inFlight.delete(cacheKey);
  }
}
