import { MusicBrainzError, searchReleaseGroups } from '../musicbrainz.ts';
import { rankAndDeduplicateResults } from './matching.ts';
import type { MetadataProvider, ProviderFailureKind, ProviderSearchOutcome } from './types.ts';

function mapMbErrorKind(err: MusicBrainzError): ProviderFailureKind {
  switch (err.code) {
    case 'RATE_LIMITED':
      return 'rate_limited';
    case 'UPSTREAM_BUSY':
      return 'upstream_busy';
    case 'TIMEOUT':
      return 'timeout';
    case 'NETWORK_ERROR':
      return 'network_error';
    case 'INVALID_QUERY':
      return 'invalid_query';
    default:
      return 'upstream_error';
  }
}

export const musicBrainzProvider: MetadataProvider = {
  name: 'musicbrainz',

  isConfigured(): boolean {
    return true;
  },

  async searchAlbums(query: string, signal?: AbortSignal): Promise<ProviderSearchOutcome> {
    const startedAt = Date.now();
    try {
      const { results, cached } = await searchReleaseGroups(query, {
        signal,
        maxRetries: 1,
        maxRetryWindowMs: 4500,
        quietTransientWarnings: true,
      });
      const enriched = results.map((item) => ({
        ...item,
        provider: 'musicbrainz' as const,
        providerId: item.musicbrainzReleaseGroupId,
        artworkThumbUrl: item.artworkUrl
          ? item.artworkUrl.replace(/\/front-1200(?=$|\?|#)/i, '/front-500')
          : null,
        externalUrl: `https://musicbrainz.org/release-group/${encodeURIComponent(item.musicbrainzReleaseGroupId)}`,
      }));
      return {
        ok: true,
        provider: 'musicbrainz',
        results: rankAndDeduplicateResults(query, enriched),
        cached,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (signal?.aborted) {
        return {
          ok: false,
          provider: 'musicbrainz',
          kind: 'timeout',
          message: 'Search canceled.',
          latencyMs: Date.now() - startedAt,
        };
      }
      if (error instanceof MusicBrainzError) {
        return {
          ok: false,
          provider: 'musicbrainz',
          kind: mapMbErrorKind(error),
          message: error.message,
          httpStatus: error.httpStatus,
          retryAfterSeconds: error.retryAfterSeconds,
          latencyMs: Date.now() - startedAt,
        };
      }
      return {
        ok: false,
        provider: 'musicbrainz',
        kind: 'upstream_error',
        message: error instanceof Error ? error.message : 'MusicBrainz search failed.',
        latencyMs: Date.now() - startedAt,
      };
    }
  },
};
