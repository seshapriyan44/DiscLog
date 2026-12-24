import type { MetadataProviderName, MusicBrainzSearchResult } from '../../types.ts';
import { getCachedSearch, getStaleCachedSearch, setCachedSearch } from '../../db/queries.ts';
import { MusicBrainzError } from '../musicbrainz.ts';
import { hasRelevantResult, normalizeMatchText } from './matching.ts';
import { itunesProvider } from './itunes.ts';
import { musicBrainzProvider } from './musicbrainz.ts';
import { spotifyProvider } from './spotify.ts';
import type {
  MetadataProvider,
  OrchestratedSearchResponse,
  ProviderSearchFailure,
} from './types.ts';

const MAX_CACHE_ENTRIES = 300;
const MEMORY_CACHE_TTL_MS = 2 * 60 * 60_000; // 2 hours
const MEMORY_EMPTY_CACHE_TTL_MS = 5 * 60_000; // 5 minutes
const DB_CACHE_TTL_HOURS = 24;
const DB_EMPTY_CACHE_TTL_HOURS = 1;

interface CachedEnvelope {
  provider: MetadataProviderName;
  fallbackUsed: boolean;
  attemptedProviders: MetadataProviderName[];
  results: MusicBrainzSearchResult[];
  expiresAt: number;
}

const memoryCache = new Map<string, CachedEnvelope>();
const inFlight = new Map<string, Promise<OrchestratedSearchResponse>>();

const REGISTRY: Record<MetadataProviderName, MetadataProvider> = {
  spotify: spotifyProvider,
  itunes: itunesProvider,
  musicbrainz: musicBrainzProvider,
};

const DEFAULT_ORDER: MetadataProviderName[] = ['spotify', 'itunes', 'musicbrainz'];

export function getProviderOrder(): MetadataProviderName[] {
  const raw = process.env['SEARCH_PROVIDER_ORDER']?.trim();
  if (!raw) return DEFAULT_ORDER;
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is MetadataProviderName => s in REGISTRY);
  if (parsed.length === 0) return DEFAULT_ORDER;
  return Array.from(new Set(parsed));
}

function setMemoryEntry(key: string, entry: CachedEnvelope): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, entry);
}

function inferProviderFromResults(results: MusicBrainzSearchResult[]): MetadataProviderName {
  const first = results[0];
  if (first?.provider) return first.provider;
  const id = first?.musicbrainzReleaseGroupId ?? '';
  if (id.startsWith('spotify:album:')) return 'spotify';
  if (id.startsWith('itunes:album:')) return 'itunes';
  return 'musicbrainz';
}

function toMusicBrainzError(lastFailure: ProviderSearchFailure | null): MusicBrainzError {
  if (!lastFailure) {
    return new MusicBrainzError('All album search providers are temporarily unavailable.', {
      code: 'UPSTREAM_BUSY',
      httpStatus: 503,
      retryAfterSeconds: 2,
    });
  }
  if (lastFailure.kind === 'rate_limited') {
    return new MusicBrainzError(
      'Album search rate limit reached across providers. Please wait a moment and retry.',
      {
        code: 'RATE_LIMITED',
        httpStatus: 429,
        retryAfterSeconds: lastFailure.retryAfterSeconds ?? 3,
      },
    );
  }
  if (lastFailure.kind === 'timeout') {
    return new MusicBrainzError(
      'Album search timed out across providers. Your query is preserved — please retry.',
      {
        code: 'TIMEOUT',
        httpStatus: 504,
      },
    );
  }
  if (lastFailure.kind === 'network_error') {
    return new MusicBrainzError(
      'Could not reach album search providers due to a network error. Please retry.',
      {
        code: 'NETWORK_ERROR',
        httpStatus: 502,
      },
    );
  }
  return new MusicBrainzError(
    lastFailure.message || 'Album search providers are temporarily unavailable. Please retry.',
    {
      code: 'UPSTREAM_BUSY',
      httpStatus: lastFailure.httpStatus && lastFailure.httpStatus >= 400 ? lastFailure.httpStatus : 503,
      retryAfterSeconds: lastFailure.retryAfterSeconds ?? 2,
    },
  );
}

export async function searchAlbumsMultiProvider(
  rawQuery: string,
  options?: { signal?: AbortSignal; forceOrder?: MetadataProviderName[]; bypassCache?: boolean },
): Promise<OrchestratedSearchResponse> {
  const startedAt = Date.now();
  const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
  const order = options?.forceOrder ?? getProviderOrder();

  if (cleaned.length < 2) {
    return {
      results: [],
      cached: true,
      provider: order[0] ?? 'musicbrainz',
      fallbackUsed: false,
      attemptedProviders: [],
      responseMs: Date.now() - startedAt,
    };
  }

  const normalizedKey = normalizeMatchText(cleaned) || cleaned.toLowerCase();
  const cacheKey = `v2:rg:${normalizedKey}`;
  const useCache = !options?.bypassCache && !options?.forceOrder;

  const memHit = useCache ? memoryCache.get(cacheKey) : undefined;
  if (memHit && memHit.expiresAt > Date.now()) {
    return {
      results: memHit.results,
      cached: true,
      provider: memHit.provider,
      fallbackUsed: memHit.fallbackUsed,
      attemptedProviders: memHit.attemptedProviders,
      responseMs: Date.now() - startedAt,
    };
  }

  const existingFlight = useCache ? inFlight.get(cacheKey) : undefined;
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async (): Promise<OrchestratedSearchResponse> => {
    if (useCache) {
      const dbHit = await getCachedSearch(cacheKey);
      if (dbHit) {
        const provider = inferProviderFromResults(dbHit);
        const envelope: CachedEnvelope = {
          provider,
          fallbackUsed: false,
          attemptedProviders: [provider],
          results: dbHit,
          expiresAt:
            Date.now() + (dbHit.length > 0 ? MEMORY_CACHE_TTL_MS : MEMORY_EMPTY_CACHE_TTL_MS),
        };
        setMemoryEntry(cacheKey, envelope);
        return {
          results: dbHit,
          cached: true,
          provider,
          fallbackUsed: false,
          attemptedProviders: [provider],
          responseMs: Date.now() - startedAt,
        };
      }
    }

    const attemptedProviders: MetadataProviderName[] = [];
    let firstValidEmpty: { provider: MetadataProviderName } | null = null;
    let firstFailure: ProviderSearchFailure | null = null;
    let lastFailure: ProviderSearchFailure | null = null;

    for (let i = 0; i < order.length; i++) {
      const name = order[i];
      const provider = REGISTRY[name];
      if (!provider || !provider.isConfigured()) {
        continue;
      }

      attemptedProviders.push(name);
      const outcome = await provider.searchAlbums(cleaned, options?.signal);

      if (outcome.ok) {
        if (outcome.results.length > 0 && hasRelevantResult(cleaned, outcome.results)) {
          const fallbackUsed = firstFailure !== null || firstValidEmpty !== null;
          if (useCache) {
            setMemoryEntry(cacheKey, {
              provider: outcome.provider,
              fallbackUsed,
              attemptedProviders,
              results: outcome.results,
              expiresAt: Date.now() + MEMORY_CACHE_TTL_MS,
            });
            void setCachedSearch(cacheKey, outcome.results, DB_CACHE_TTL_HOURS);
          }
          return {
            results: outcome.results,
            cached: outcome.cached,
            provider: outcome.provider,
            fallbackUsed,
            attemptedProviders,
            responseMs: Date.now() - startedAt,
          };
        }

        // Track clean zero-result/no-relevant-match response and try next fallback provider
        if (!firstValidEmpty) {
          firstValidEmpty = { provider: outcome.provider };
        }
        continue;
      }

      console.warn(
        `[Search] Provider ${name} failed for "${cleaned}" (${outcome.kind}, ${outcome.latencyMs}ms): ${outcome.message}`,
      );
      if (!firstFailure) firstFailure = outcome;
      lastFailure = outcome;
    }

    // If at least one provider responded cleanly with zero relevant matches, return empty results
    if (firstValidEmpty) {
      if (useCache) {
        setMemoryEntry(cacheKey, {
          provider: firstValidEmpty.provider,
          fallbackUsed: attemptedProviders.length > 1,
          attemptedProviders,
          results: [],
          expiresAt: Date.now() + MEMORY_EMPTY_CACHE_TTL_MS,
        });
        void setCachedSearch(cacheKey, [], DB_EMPTY_CACHE_TTL_HOURS);
      }
      return {
        results: [],
        cached: false,
        provider: firstValidEmpty.provider,
        fallbackUsed: attemptedProviders.length > 1,
        attemptedProviders,
        responseMs: Date.now() - startedAt,
      };
    }

    // All configured providers failed — fall back to stale cache before throwing an error
    const staleMem = memHit && memHit.results.length > 0 ? memHit.results : null;
    const staleDb =
      staleMem ??
      (useCache
        ? (await getStaleCachedSearch(cacheKey)) ??
          (await getStaleCachedSearch(`rg:${cleaned.toLowerCase()}`))
        : null);
    if (staleDb && staleDb.length > 0) {
      const provider = inferProviderFromResults(staleDb);
      console.warn(`[Search] Serving stale cached results for "${cleaned}" (${provider}).`);
      return {
        results: staleDb,
        cached: true,
        provider,
        fallbackUsed: true,
        attemptedProviders,
        responseMs: Date.now() - startedAt,
      };
    }

    throw toMusicBrainzError(lastFailure);
  })();

  if (useCache) {
    inFlight.set(cacheKey, job);
  }
  try {
    return await job;
  } finally {
    if (useCache) {
      inFlight.delete(cacheKey);
    }
  }
}

export function getProviderStatuses(): Array<{
  name: MetadataProviderName;
  configured: boolean;
  priority: number;
}> {
  const order = getProviderOrder();
  return order.map((name, idx) => ({
    name,
    configured: REGISTRY[name].isConfigured(),
    priority: idx + 1,
  }));
}
