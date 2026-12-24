import type { MusicBrainzSearchResult } from '../../types.ts';
import { upgradeItunesArtworkUrl } from '../../lib/artwork.ts';
import { rankAndDeduplicateResults } from './matching.ts';
import type { MetadataProvider, ProviderSearchOutcome } from './types.ts';

const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const ITUNES_TIMEOUT_MS = 5500;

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
  if ((collectionType ?? '').toLowerCase() === 'album') return 'Album';
  return null;
}

function cleanDisplayTitle(collectionName: string): string {
  // Keep edition markers like "(Deluxe)" or "(Original Motion Picture Soundtrack)" intact;
  // only strip Apple's redundant trailing " - EP" / " - Single" suffix when primaryType reflects it.
  return collectionName.replace(/\s-\s+(EP|Single)$/i, '').trim() || collectionName;
}

export const itunesProvider: MetadataProvider = {
  name: 'itunes',

  isConfigured(): boolean {
    return true;
  },

  async searchAlbums(query: string, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    const startedAt = Date.now();
    try {
      const url = new URL(ITUNES_SEARCH_URL);
      url.searchParams.set('term', query);
      url.searchParams.set('entity', 'album');
      url.searchParams.set('media', 'music');
      url.searchParams.set('limit', '20');
      url.searchParams.set('country', getItunesStorefront());

      const timeoutSignal = AbortSignal.timeout(ITUNES_TIMEOUT_MS);
      const combinedSignal = signal
        ? AbortSignal.any([signal, timeoutSignal])
        : timeoutSignal;

      const res = await fetch(url.toString(), {
        headers: {
          Accept: 'application/json',
        },
        signal: combinedSignal,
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
      for (const item of rawItems) {
        if (
          item.wrapperType !== 'collection' ||
          !item.collectionId ||
          !item.collectionName ||
          !item.artistName
        ) {
          continue;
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

        normalized.push({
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
        });
      }

      return {
        ok: true,
        provider: 'itunes',
        results: rankAndDeduplicateResults(query, normalized),
        cached: false,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      const name =
        error && typeof error === 'object' && 'name' in error
          ? String((error as { name: unknown }).name)
          : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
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
  },
};
