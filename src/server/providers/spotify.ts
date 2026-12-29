import type { MusicBrainzSearchResult } from '../../types.ts';
import { rankAndDeduplicateResults } from './matching.ts';
import type { MetadataProvider, ProviderSearchOutcome } from './types.ts';

const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SEARCH_URL = 'https://api.spotify.com/v1/search';
const SPOTIFY_TIMEOUT_MS = 6000;
const TOKEN_REFRESH_MARGIN_MS = 60_000;

interface CachedSpotifyToken {
  accessToken: string;
  expiresAt: number;
}

let cachedToken: CachedSpotifyToken | null = null;
let inFlightToken: Promise<string> | null = null;

function getCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env['SPOTIFY_CLIENT_ID']?.trim();
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET']?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

class SpotifyHttpError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const n = Number(header.trim());
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : undefined;
}

async function fetchAccessToken(forceRefresh = false): Promise<string> {
  const creds = getCredentials();
  if (!creds) {
    throw new SpotifyHttpError('Spotify credentials are not configured.', 0);
  }

  if (!forceRefresh && cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.accessToken;
  }

  if (!forceRefresh && inFlightToken) {
    return inFlightToken;
  }

  const job = (async () => {
    const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`, 'utf8').toString('base64');
    const res = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(SPOTIFY_TIMEOUT_MS),
    });

    if (!res.ok) {
      const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
      cachedToken = null;
      throw new SpotifyHttpError(
        `Spotify token request failed (HTTP ${res.status}).`,
        res.status,
        retryAfter,
      );
    }

    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token || typeof data.expires_in !== 'number') {
      throw new SpotifyHttpError('Spotify returned an invalid token payload.', 502);
    }

    const ttlMs = Math.max(30_000, data.expires_in * 1000 - TOKEN_REFRESH_MARGIN_MS);
    cachedToken = {
      accessToken: data.access_token,
      expiresAt: Date.now() + ttlMs,
    };
    return data.access_token;
  })();

  inFlightToken = job;
  try {
    return await job;
  } finally {
    inFlightToken = null;
  }
}

export function isSpotifyConfigured(): boolean {
  return getCredentials() !== null;
}

export async function getSpotifyAccessToken(forceRefresh = false): Promise<string> {
  return await fetchAccessToken(forceRefresh);
}

export function clearSpotifyCachedToken(): void {
  cachedToken = null;
}

interface SpotifyImage {
  url: string;
  height?: number;
  width?: number;
}

interface SpotifyAlbumItem {
  id: string;
  name: string;
  album_type?: string;
  release_date?: string;
  total_tracks?: number;
  artists?: Array<{ name?: string }>;
  images?: SpotifyImage[];
  external_urls?: { spotify?: string };
}

function formatPrimaryType(albumType?: string): string | null {
  switch ((albumType ?? '').toLowerCase()) {
    case 'album':
      return 'Album';
    case 'single':
      return 'Single';
    case 'compilation':
      return 'Compilation';
    default:
      return null;
  }
}

function pickSpotifyImages(images?: SpotifyImage[]): {
  full: string;
  thumb: string | null;
} {
  if (!Array.isArray(images) || images.length === 0) {
    return { full: '', thumb: null };
  }
  const sorted = [...images].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  const full = sorted[0]?.url ?? '';
  // Use ~300px image for compact search rows without blocking results list
  const thumb =
    sorted.find((img) => (img.width ?? 0) > 0 && (img.width ?? 0) <= 320)?.url ??
    sorted[1]?.url ??
    full;
  return { full, thumb: thumb || null };
}

export const spotifyProvider: MetadataProvider = {
  name: 'spotify',

  isConfigured(): boolean {
    return getCredentials() !== null;
  },

  async searchAlbums(query: string, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    const startedAt = Date.now();
    if (!getCredentials()) {
      return {
        ok: false,
        provider: 'spotify',
        kind: 'unconfigured',
        message: 'Spotify API credentials are not configured on the server.',
        latencyMs: Date.now() - startedAt,
      };
    }

    try {
      const execute = async (forceRefreshToken: boolean): Promise<Response> => {
        const token = await fetchAccessToken(forceRefreshToken);
        const url = new URL(SPOTIFY_SEARCH_URL);
        url.searchParams.set('q', query);
        url.searchParams.set('type', 'album');
        url.searchParams.set('limit', '15');

        const timeoutSignal = AbortSignal.timeout(SPOTIFY_TIMEOUT_MS);
        const combinedSignal = signal
          ? AbortSignal.any([signal, timeoutSignal])
          : timeoutSignal;

        return await fetch(url.toString(), {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          signal: combinedSignal,
        });
      };

      let res = await execute(false);
      // If a cached token expired early or was revoked, refresh once and retry
      if (res.status === 401) {
        cachedToken = null;
        res = await execute(true);
      }

      if (!res.ok) {
        const retryAfterSeconds = parseRetryAfter(res.headers.get('retry-after'));
        if (res.status === 401 || res.status === 403) {
          return {
            ok: false,
            provider: 'spotify',
            kind: 'auth_failed',
            message: 'Spotify authentication failed.',
            httpStatus: res.status,
            latencyMs: Date.now() - startedAt,
          };
        }
        if (res.status === 429) {
          return {
            ok: false,
            provider: 'spotify',
            kind: 'rate_limited',
            message: 'Spotify rate limit reached.',
            httpStatus: 429,
            retryAfterSeconds,
            latencyMs: Date.now() - startedAt,
          };
        }
        return {
          ok: false,
          provider: 'spotify',
          kind: res.status >= 500 ? 'upstream_busy' : 'upstream_error',
          message: `Spotify returned HTTP ${res.status}.`,
          httpStatus: res.status,
          retryAfterSeconds,
          latencyMs: Date.now() - startedAt,
        };
      }

      const json = (await res.json()) as {
        albums?: { items?: SpotifyAlbumItem[] };
      };
      const items = json.albums?.items ?? [];

      const normalized: MusicBrainzSearchResult[] = [];
      for (const item of items) {
        if (!item?.id || !item?.name) continue;
        const { full, thumb } = pickSpotifyImages(item.images);
        const artistName =
          item.artists
            ?.map((a) => a.name?.trim())
            .filter(Boolean)
            .join(', ') || 'Unknown Artist';

        normalized.push({
          musicbrainzReleaseGroupId: `spotify:album:${item.id}`,
          musicbrainzReleaseId: null,
          title: item.name,
          artistName,
          releaseDate: item.release_date ?? null,
          artworkUrl: full,
          artworkThumbUrl: thumb,
          trackCount: typeof item.total_tracks === 'number' ? item.total_tracks : null,
          primaryType: formatPrimaryType(item.album_type),
          score: 0,
          provider: 'spotify',
          providerId: item.id,
          externalUrl: item.external_urls?.spotify ?? null,
        });
      }

      return {
        ok: true,
        provider: 'spotify',
        results: rankAndDeduplicateResults(query, normalized),
        cached: false,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (error instanceof SpotifyHttpError) {
        return {
          ok: false,
          provider: 'spotify',
          kind:
            error.status === 401 || error.status === 403
              ? 'auth_failed'
              : error.status === 429
                ? 'rate_limited'
                : 'upstream_error',
          message: error.message,
          httpStatus: error.status || undefined,
          retryAfterSeconds: error.retryAfterSeconds,
          latencyMs: Date.now() - startedAt,
        };
      }

      const name =
        error && typeof error === 'object' && 'name' in error
          ? String((error as { name: unknown }).name)
          : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        return {
          ok: false,
          provider: 'spotify',
          kind: 'timeout',
          message: 'Spotify search timed out.',
          latencyMs: Date.now() - startedAt,
        };
      }

      return {
        ok: false,
        provider: 'spotify',
        kind: 'network_error',
        message: error instanceof Error ? error.message : 'Spotify network error.',
        latencyMs: Date.now() - startedAt,
      };
    }
  },
};
