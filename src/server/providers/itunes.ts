import type { MusicBrainzSearchResult } from '../../types.ts';
import { upgradeItunesArtworkUrl } from '../../lib/artwork.ts';
import {
  hasRelevantFullAlbumResult,
  hasUnrequestedNoise,
  isCandidateRelevant,
  isCompilationAlbum,
  isSongCandidateRelevant,
  rankAndDeduplicateResults,
  scoreAlbumCandidate,
  scoreSongMatchForAlbum,
} from './matching.ts';
import type { MetadataProvider, ProviderSearchOutcome } from './types.ts';

const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const ITUNES_LOOKUP_URL = 'https://itunes.apple.com/lookup';
const ITUNES_TIMEOUT_MS = 5500;
const ITUNES_RECOVERY_BUDGET_MS = 4500;
const ITUNES_STEP_MAX_TIMEOUT_MS = 3500;
const MAX_RECOVERY_SONG_RESULTS = 15;
const MAX_RECOVERY_COLLECTION_IDS = 8;

interface ItunesAlbumResult {
  wrapperType?: string;
  collectionType?: string;
  collectionId?: number;
  artistName?: string;
  collectionName?: string;
  collectionViewUrl?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  trackCount?: number;
  releaseDate?: string;
}

interface ItunesSongResult {
  wrapperType?: string;
  kind?: string;
  collectionId?: number;
  artistName?: string;
  collectionName?: string;
  trackName?: string;
  releaseDate?: string;
}

export const DEFAULT_ITUNES_STOREFRONT = 'IN';

export function getItunesStorefront(): string {
  const configured = process.env['ITUNES_STOREFRONT']?.trim().toUpperCase();
  if (configured && /^[A-Z]{2}$/.test(configured)) {
    return configured;
  }
  return DEFAULT_ITUNES_STOREFRONT;
}

function inferPrimaryType(collectionName: string, collectionType?: string): string | null {
  if (/\s-\s+EP$/i.test(collectionName)) return 'EP';
  if (/\s-\s+Single$/i.test(collectionName)) return 'Single';
  const typeNorm = (collectionType ?? '').toLowerCase();
  if (typeNorm === 'compilation') return 'Compilation';
  if (typeNorm === 'album') return 'Album';
  return null;
}

function cleanDisplayTitle(collectionName: string): string {
  // Keep edition markers like "(Deluxe)" or "(Original Motion Picture Soundtrack)" intact;
  // only strip Apple's redundant trailing " - EP" / " - Single" suffix when primaryType reflects it.
  return collectionName.replace(/\s-\s+(EP|Single)$/i, '').trim() || collectionName;
}

function normalizeItunesCollection(item: ItunesAlbumResult): MusicBrainzSearchResult | null {
  if (
    item.wrapperType !== 'collection' ||
    !item.collectionId ||
    !item.collectionName ||
    !item.artistName
  ) {
    return null;
  }
  const primaryType = inferPrimaryType(item.collectionName, item.collectionType);
  const baseArt = item.artworkUrl100 ?? item.artworkUrl60 ?? '';
  const artworkUrl = baseArt ? upgradeItunesArtworkUrl(baseArt, '1200') : '';
  const artworkThumbUrl = baseArt ? upgradeItunesArtworkUrl(baseArt, '300') : null;
  const releaseDate =
    typeof item.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.releaseDate)
      ? item.releaseDate.slice(0, 10)
      : null;
  const providerId = String(item.collectionId);

  return {
    musicbrainzReleaseGroupId: `itunes:album:${providerId}`,
    musicbrainzReleaseId: null,
    title: cleanDisplayTitle(item.collectionName),
    artistName: item.artistName.trim(),
    releaseDate,
    artworkUrl,
    artworkThumbUrl,
    trackCount:
      typeof item.trackCount === 'number' && item.trackCount > 0 ? item.trackCount : null,
    primaryType,
    score: 0,
    provider: 'itunes',
    providerId,
    externalUrl:
      typeof item.collectionViewUrl === 'string' &&
      /^https:\/\/music\.apple\.com\//i.test(item.collectionViewUrl)
        ? item.collectionViewUrl
        : null,
  };
}

function buildStepSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(Math.max(250, timeoutMs));
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function isAbortOrTimeoutError(error: unknown): boolean {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

interface RecoveryCollectionCandidate {
  id: number;
  hits: number;
  score: number;
  isStudioAlbum: boolean;
  isEp: boolean;
  isCompilation: boolean;
  matchedByAlbum: boolean;
  matchedBySong?: string;
  matchedBySongArtist?: string;
}

function extractRecoveryCandidates(
  query: string,
  songs: ItunesSongResult[],
): RecoveryCollectionCandidate[] {
  const stats = new Map<number, RecoveryCollectionCandidate>();

  for (const song of songs) {
    if (song.wrapperType !== 'track' && song.kind !== 'song') continue;
    const collectionId = song.collectionId;
    if (typeof collectionId !== 'number' || !Number.isInteger(collectionId) || collectionId <= 0) {
      continue;
    }
    const collectionName = song.collectionName?.trim();
    const artistName = song.artistName?.trim();
    if (!collectionName || !artistName) continue;

    // Exclude unrequested karaoke, tribute, and cover songs/albums
    if (hasUnrequestedNoise(query, collectionName, artistName)) continue;
    if (song.trackName && hasUnrequestedNoise(query, song.trackName, artistName)) continue;

    const primaryType = inferPrimaryType(collectionName) ?? 'Album';
    const isComp = isCompilationAlbum(collectionName, artistName, primaryType);
    const isStudioAlbum = primaryType === 'Album' && !isComp;
    const isEp = primaryType === 'EP' && !isComp;
    const releaseDate =
      typeof song.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(song.releaseDate)
        ? song.releaseDate.slice(0, 10)
        : null;
    const cleanCollectionTitle = cleanDisplayTitle(collectionName);
    const albumCandidate = {
      title: cleanCollectionTitle,
      artistName,
      primaryType: isComp ? 'Compilation' : primaryType,
      releaseDate,
    };

    const albumMatches = isCandidateRelevant(query, albumCandidate);
    const songMatches =
      Boolean(song.trackName?.trim()) &&
      isSongCandidateRelevant(query, {
        trackName: song.trackName!.trim(),
        collectionName: cleanCollectionTitle,
        artistName,
        primaryType: albumCandidate.primaryType,
        releaseDate,
      });

    if (!albumMatches && !songMatches) continue;

    const score = albumMatches
      ? scoreAlbumCandidate(query, albumCandidate)
      : scoreSongMatchForAlbum(query, {
          trackName: song.trackName!.trim(),
          collectionName: cleanCollectionTitle,
          artistName,
          primaryType: albumCandidate.primaryType,
          releaseDate,
        }).score;

    const prev = stats.get(collectionId);
    if (prev) {
      prev.hits += 1;
      if (score > prev.score) prev.score = score;
      if (albumMatches) {
        prev.matchedByAlbum = true;
      } else if (!prev.matchedByAlbum && !prev.matchedBySong && song.trackName?.trim()) {
        prev.matchedBySong = song.trackName.trim();
        prev.matchedBySongArtist = artistName;
      }
    } else {
      stats.set(collectionId, {
        id: collectionId,
        hits: 1,
        score,
        isStudioAlbum,
        isEp,
        isCompilation: isComp,
        matchedByAlbum: albumMatches,
        ...(songMatches && !albumMatches && song.trackName?.trim()
          ? { matchedBySong: song.trackName.trim(), matchedBySongArtist: artistName }
          : {}),
      });
    }
  }

  return Array.from(stats.values())
    .sort((a, b) => {
      // 1) Direct album matches take precedence over song-only matches
      if (a.matchedByAlbum !== b.matchedByAlbum) return a.matchedByAlbum ? -1 : 1;
      // 2) Canonical studio albums first, then EPs, compilations, and singles
      if (a.isStudioAlbum !== b.isStudioAlbum) return a.isStudioAlbum ? -1 : 1;
      if (a.isEp !== b.isEp) return a.isEp ? -1 : 1;
      if (a.isCompilation !== b.isCompilation) return a.isCompilation ? 1 : -1;
      // 3) Multiple matching tracks in the same collection indicate the parent album
      if (b.hits !== a.hits) return b.hits - a.hits;
      return b.score - a.score;
    });
}

async function recoverAlbumsViaSongSearch(
  query: string,
  storefront: string,
  existingByCollectionId: Map<string, MusicBrainzSearchResult>,
  fetchFn: typeof fetch,
  deadlineAt: number,
  signal?: AbortSignal,
): Promise<{ albums: MusicBrainzSearchResult[]; failed: boolean }> {
  if (signal?.aborted) {
    return { albums: [], failed: false };
  }

  const remainingForSongs = Math.min(ITUNES_STEP_MAX_TIMEOUT_MS, deadlineAt - Date.now());
  if (remainingForSongs <= 250) {
    return { albums: [], failed: true };
  }

  let songs: ItunesSongResult[] = [];
  try {
    const songUrl = new URL(ITUNES_SEARCH_URL);
    songUrl.searchParams.set('term', query);
    songUrl.searchParams.set('entity', 'song');
    songUrl.searchParams.set('media', 'music');
    songUrl.searchParams.set('limit', String(MAX_RECOVERY_SONG_RESULTS));
    songUrl.searchParams.set('country', storefront);

    const songRes = await fetchFn(songUrl.toString(), {
      headers: { Accept: 'application/json' },
      signal: buildStepSignal(remainingForSongs, signal),
    });

    if (!songRes.ok) {
      return { albums: [], failed: true };
    }

    const songJson = (await songRes.json()) as { results?: ItunesSongResult[] };
    songs = Array.isArray(songJson.results) ? songJson.results : [];
  } catch (error) {
    if (signal?.aborted) return { albums: [], failed: false };
    console.warn(
      `[iTunes] Song-to-album recovery song search failed for "${query}": ${
        isAbortOrTimeoutError(error)
          ? 'timed out'
          : error instanceof Error
            ? error.message
            : 'network error'
      }`,
    );
    return { albums: [], failed: true };
  }

  if (signal?.aborted) {
    return { albums: [], failed: false };
  }

  const allCandidates = extractRecoveryCandidates(query, songs);
  const lookupCandidates: RecoveryCollectionCandidate[] = [];

  for (const candidate of allCandidates) {
    const existing = existingByCollectionId.get(String(candidate.id));
    if (existing) {
      // Enrich already-fetched parent albums (e.g. "808s & Heartbreak" for "heartless kaye")
      // with song-match metadata instead of skipping them and wasting a fallback call.
      if (candidate.matchedBySong && !candidate.matchedByAlbum && !existing.matchedBySong) {
        existing.matchedBySong = candidate.matchedBySong;
        if (candidate.matchedBySongArtist) {
          existing.matchedBySongArtist = candidate.matchedBySongArtist;
        }
      }
      continue;
    }
    if (lookupCandidates.length < MAX_RECOVERY_COLLECTION_IDS) {
      lookupCandidates.push(candidate);
    }
  }

  if (lookupCandidates.length === 0) {
    return { albums: [], failed: false };
  }
  const candidateById = new Map(lookupCandidates.map((c) => [String(c.id), c]));

  const remainingForLookup = Math.min(ITUNES_STEP_MAX_TIMEOUT_MS, deadlineAt - Date.now());
  if (remainingForLookup <= 250) {
    return { albums: [], failed: true };
  }

  try {
    const lookupUrl = new URL(ITUNES_LOOKUP_URL);
    lookupUrl.searchParams.set('id', lookupCandidates.map((c) => c.id).join(','));
    lookupUrl.searchParams.set('entity', 'album');
    lookupUrl.searchParams.set('country', storefront);

    const lookupRes = await fetchFn(lookupUrl.toString(), {
      headers: { Accept: 'application/json' },
      signal: buildStepSignal(remainingForLookup, signal),
    });

    if (!lookupRes.ok) {
      return { albums: [], failed: true };
    }

    const lookupJson = (await lookupRes.json()) as { results?: ItunesAlbumResult[] };
    const rawCollections = Array.isArray(lookupJson.results) ? lookupJson.results : [];
    const recovered: MusicBrainzSearchResult[] = [];
    for (const item of rawCollections) {
      const normalized = normalizeItunesCollection(item);
      if (!normalized) continue;
      const candidate = normalized.providerId ? candidateById.get(normalized.providerId) : undefined;
      if (candidate?.matchedBySong && !candidate.matchedByAlbum) {
        normalized.matchedBySong = candidate.matchedBySong;
        if (candidate.matchedBySongArtist) {
          normalized.matchedBySongArtist = candidate.matchedBySongArtist;
        }
      }
      recovered.push(normalized);
    }
    return { albums: recovered, failed: false };
  } catch (error) {
    if (signal?.aborted) return { albums: [], failed: false };
    console.warn(
      `[iTunes] Song-to-album recovery lookup failed for "${query}": ${
        isAbortOrTimeoutError(error)
          ? 'timed out'
          : error instanceof Error
            ? error.message
            : 'network error'
      }`,
    );
    return { albums: [], failed: true };
  }
}

export interface ItunesSearchOptions {
  signal?: AbortSignal;
  storefront?: string;
  /** Optional dependency injection strictly for deterministic automated tests. */
  fetchFn?: typeof fetch;
}

export async function searchItunesAlbums(
  query: string,
  options?: ItunesSearchOptions,
): Promise<ProviderSearchOutcome> {
  const startedAt = Date.now();
  const signal = options?.signal;
  const fetchFn = options?.fetchFn ?? fetch;
  const storefront = options?.storefront?.trim().toUpperCase() || getItunesStorefront();

  try {
    if (signal?.aborted) {
      return {
        ok: false,
        provider: 'itunes',
        kind: 'timeout',
        message: 'Apple iTunes Search aborted.',
        latencyMs: Date.now() - startedAt,
      };
    }

    const url = new URL(ITUNES_SEARCH_URL);
    url.searchParams.set('term', query);
    url.searchParams.set('entity', 'album');
    url.searchParams.set('media', 'music');
    url.searchParams.set('limit', '20');
    url.searchParams.set('country', storefront);

    const res = await fetchFn(url.toString(), {
      headers: {
        Accept: 'application/json',
      },
      signal: buildStepSignal(ITUNES_TIMEOUT_MS, signal),
    });

    if (!res.ok) {
      if (res.status === 429 || res.status === 403) {
        return {
          ok: false,
          provider: 'itunes',
          kind: 'rate_limited',
          message: 'Apple iTunes Search rate limit reached.',
          httpStatus: res.status,
          retryAfterSeconds: 3,
          latencyMs: Date.now() - startedAt,
        };
      }
      return {
        ok: false,
        provider: 'itunes',
        kind: res.status >= 500 ? 'upstream_busy' : 'upstream_error',
        message: `Apple iTunes Search returned HTTP ${res.status}.`,
        httpStatus: res.status,
        latencyMs: Date.now() - startedAt,
      };
    }

    const json = (await res.json()) as {
      resultCount?: number;
      results?: ItunesAlbumResult[];
    };
    const rawItems = Array.isArray(json.results) ? json.results : [];

    const normalized: MusicBrainzSearchResult[] = [];
    const existingByCollectionId = new Map<string, MusicBrainzSearchResult>();
    for (const item of rawItems) {
      const result = normalizeItunesCollection(item);
      if (result) {
        normalized.push(result);
        if (result.providerId) {
          existingByCollectionId.set(result.providerId, result);
        }
      }
    }

    if (signal?.aborted) {
      return {
        ok: false,
        provider: 'itunes',
        kind: 'timeout',
        message: 'Apple iTunes Search aborted.',
        latencyMs: Date.now() - startedAt,
      };
    }

    // If entity=album did not return a genuine full-length album match (e.g. Apple's album index
    // omits "Dangerous" by Michael Jackson or "Blonde" by Frank Ocean, or only returns singles/
    // karaoke covers), run a bounded entity=song -> lookup recovery.
    if (!hasRelevantFullAlbumResult(query, normalized)) {
      const recovery = await recoverAlbumsViaSongSearch(
        query,
        storefront,
        existingByCollectionId,
        fetchFn,
        Date.now() + ITUNES_RECOVERY_BUDGET_MS,
        signal,
      );

      if (signal?.aborted) {
        return {
          ok: false,
          provider: 'itunes',
          kind: 'timeout',
          message: 'Apple iTunes Search aborted.',
          latencyMs: Date.now() - startedAt,
        };
      }

      if (recovery.albums.length > 0) {
        normalized.push(...recovery.albums);
      } else if (recovery.failed && normalized.length === 0) {
        // Hand control cleanly back to the orchestrator/MusicBrainz fallback on failed recovery.
        return {
          ok: false,
          provider: 'itunes',
          kind: 'upstream_busy',
          message: 'Apple iTunes song-to-album recovery failed.',
          latencyMs: Date.now() - startedAt,
        };
      }
    }

    return {
      ok: true,
      provider: 'itunes',
      results: rankAndDeduplicateResults(query, normalized),
      cached: false,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    if (isAbortOrTimeoutError(error)) {
      return {
        ok: false,
        provider: 'itunes',
        kind: 'timeout',
        message: 'Apple iTunes Search timed out.',
        latencyMs: Date.now() - startedAt,
      };
    }
    return {
      ok: false,
      provider: 'itunes',
      kind: 'network_error',
      message: error instanceof Error ? error.message : 'Apple iTunes network error.',
      latencyMs: Date.now() - startedAt,
    };
  }
}

export const itunesProvider: MetadataProvider = {
  name: 'itunes',

  isConfigured(): boolean {
    return true;
  },

  async searchAlbums(query: string, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    return searchItunesAlbums(query, { signal });
  },
};
