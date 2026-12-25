import type { MetadataProviderName, MusicBrainzSearchResult } from '../../types.ts';
import { getCachedSearch, getStaleCachedSearch, setCachedSearch } from '../../db/queries.ts';
import { MusicBrainzError } from '../musicbrainz.ts';
import { hasRelevantResult, normalizeMatchText } from './matching.ts';
import { getItunesStorefront, itunesProvider } from './itunes.ts';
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
  storefront?: string;
  fallbackUsed: boolean;
  attemptedProviders: MetadataProviderName[];
  results: MusicBrainzSearchResult[];
  expiresAt: number;
}

const memoryCache = new Map<string, CachedEnvelope>();
const inFlight = new Map<string, Promise<OrchestratedSearchResponse>>();
const providerCooldowns = new Map<MetadataProviderName, number>();
const DEFAULT_COOLDOWN_MS = 30_000;
const MIN_COOLDOWN_MS = 10_000;
const MAX_COOLDOWN_MS = 60_000;

const REGISTRY: Record<MetadataProviderName, MetadataProvider> = {
  spotify: spotifyProvider,
  itunes: itunesProvider,
  musicbrainz: musicBrainzProvider,
};

// Default primary is Apple iTunes (India storefront by default), with MusicBrainz fallback.
// Spotify remains fully supported when opted in via SEARCH_PROVIDER_ORDER and server credentials.
const DEFAULT_ORDER: MetadataProviderName[] = ['itunes', 'musicbrainz'];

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

export interface SearchCacheKeyOptions {
  order: MetadataProviderName[];
  storefront?: string;
  registry?: Record<MetadataProviderName, MetadataProvider>;
}

/**
 * Builds a deterministic, context-aware search cache and in-flight dedupe key.
 * Includes normalized query, effective configured provider order, and Apple
 * storefront when iTunes is active so incompatible catalogues never collide.
 */
export function buildSearchCacheKey(
  rawQuery: string,
  options: SearchCacheKeyOptions,
): {
  cacheKey: string;
  normalizedQuery: string;
  effectiveOrder: MetadataProviderName[];
  storefront?: string;
} {
  const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
  const normalizedQuery = normalizeMatchText(cleaned) || cleaned.toLowerCase();
  const registry = options.registry ?? REGISTRY;
  const effectiveOrder = options.order.filter((name) => {
    const provider = registry[name];
    return Boolean(provider && provider.isConfigured());
  });
  const usesItunes = effectiveOrder.includes('itunes');
  const storefront = usesItunes
    ? (options.storefront?.trim().toUpperCase() || getItunesStorefront())
    : undefined;

  const parts = [`v5:rg`, `p=${effectiveOrder.join(',') || 'none'}`];
  if (storefront) {
    parts.push(`sf=${storefront}`);
  }
  parts.push(`q=${normalizedQuery}`);

  return {
    cacheKey: parts.join(':'),
    normalizedQuery,
    effectiveOrder,
    storefront,
  };
}

function setMemoryEntry(
  cache: Map<string, CachedEnvelope>,
  key: string,
  entry: CachedEnvelope,
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, entry);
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
      httpStatus:
        lastFailure.httpStatus && lastFailure.httpStatus >= 400 ? lastFailure.httpStatus : 503,
      retryAfterSeconds: lastFailure.retryAfterSeconds ?? 2,
    },
  );
}

export interface SearchCacheAdapter {
  getFresh: (key: string) => Promise<MusicBrainzSearchResult[] | null>;
  getStale: (key: string) => Promise<MusicBrainzSearchResult[] | null>;
  set: (key: string, results: MusicBrainzSearchResult[], ttlHours: number) => Promise<void>;
}

const defaultCacheAdapter: SearchCacheAdapter = {
  getFresh: getCachedSearch,
  getStale: getStaleCachedSearch,
  set: setCachedSearch,
};

export interface OrchestratorOptions {
  signal?: AbortSignal;
  forceOrder?: MetadataProviderName[];
  storefront?: string;
  bypassCache?: boolean;
  /** Optional dependency injection strictly for deterministic automated tests. */
  registry?: Record<MetadataProviderName, MetadataProvider>;
  cacheAdapter?: SearchCacheAdapter;
  memCache?: Map<string, CachedEnvelope>;
  inFlightMap?: Map<string, Promise<OrchestratedSearchResponse>>;
  cooldownMap?: Map<MetadataProviderName, number>;
}

async function resolveRelevantStaleResults(
  query: string,
  cacheKey: string,
  memHit: CachedEnvelope | undefined,
  cacheAdapter: SearchCacheAdapter,
  allowLegacyFallback: boolean,
  normalizedQuery: string,
): Promise<MusicBrainzSearchResult[] | null> {
  if (memHit && memHit.results.length > 0 && hasRelevantResult(query, memHit.results)) {
    return memHit.results;
  }

  const candidateKeys = [cacheKey];
  if (allowLegacyFallback) {
    // Only fall back to legacy query-only keys when primary cache key misses,
    // and strictly verify relevance before returning.
    candidateKeys.push(`v2:rg:${normalizedQuery}`, `rg:${query.toLowerCase()}`);
  }

  for (const key of candidateKeys) {
    const stale = await cacheAdapter.getStale(key);
    if (stale && stale.length > 0 && hasRelevantResult(query, stale)) {
      return stale;
    }
  }
  return null;
}

export async function searchAlbumsMultiProvider(
  rawQuery: string,
  options?: OrchestratorOptions,
): Promise<OrchestratedSearchResponse> {
  const startedAt = Date.now();
  const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
  const order = options?.forceOrder ?? getProviderOrder();
  const registry = options?.registry ?? REGISTRY;
  const cacheAdapter = options?.cacheAdapter ?? defaultCacheAdapter;
  const activeMemCache = options?.memCache ?? memoryCache;
  const activeInFlight = options?.inFlightMap ?? inFlight;
  const activeCooldowns =
    options?.cooldownMap ?? (options?.registry ? undefined : providerCooldowns);

  if (cleaned.length < 2) {
    return {
      results: [],
      cached: true,
      provider: order[0] ?? 'itunes',
      fallbackUsed: false,
      attemptedProviders: [],
      responseMs: Date.now() - startedAt,
    };
  }

  const { cacheKey, normalizedQuery, effectiveOrder, storefront } = buildSearchCacheKey(cleaned, {
    order,
    storefront: options?.storefront,
    registry,
  });
  const useCache = !options?.bypassCache;

  const memHit = useCache ? activeMemCache.get(cacheKey) : undefined;
  if (memHit && memHit.expiresAt > Date.now()) {
    return {
      results: memHit.results,
      cached: true,
      provider: memHit.provider,
      storefront: memHit.storefront,
      fallbackUsed: memHit.fallbackUsed,
      attemptedProviders: memHit.attemptedProviders,
      responseMs: Date.now() - startedAt,
    };
  }

  const existingFlight = useCache ? activeInFlight.get(cacheKey) : undefined;
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async (): Promise<OrchestratedSearchResponse> => {
    if (useCache) {
      const dbHit = await cacheAdapter.getFresh(cacheKey);
      if (dbHit) {
        const provider = inferProviderFromResults(dbHit);
        const envelope: CachedEnvelope = {
          provider,
          storefront,
          fallbackUsed: false,
          attemptedProviders: [provider],
          results: dbHit,
          expiresAt:
            Date.now() + (dbHit.length > 0 ? MEMORY_CACHE_TTL_MS : MEMORY_EMPTY_CACHE_TTL_MS),
        };
        setMemoryEntry(activeMemCache, cacheKey, envelope);
        return {
          results: dbHit,
          cached: true,
          provider,
          storefront,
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

    for (let i = 0; i < effectiveOrder.length; i++) {
      if (options?.signal?.aborted) {
        break;
      }
      const name = effectiveOrder[i];
      const provider = registry[name];
      if (!provider || !provider.isConfigured()) {
        continue;
      }

      const cooldownUntil = activeCooldowns?.get(name) ?? 0;
      if (cooldownUntil > Date.now() && firstValidEmpty !== null) {
        // Skip overloaded fallback provider while it is in temporary cooldown
        continue;
      }

      attemptedProviders.push(name);
      const outcome = await provider.searchAlbums(cleaned, options?.signal);
      if (options?.signal?.aborted) {
        break;
      }

      if (outcome.ok) {
        activeCooldowns?.delete(name);
        if (outcome.results.length > 0 && hasRelevantResult(cleaned, outcome.results)) {
          const fallbackUsed = firstFailure !== null || firstValidEmpty !== null;
          if (useCache) {
            setMemoryEntry(activeMemCache, cacheKey, {
              provider: outcome.provider,
              storefront: outcome.provider === 'itunes' ? storefront : undefined,
              fallbackUsed,
              attemptedProviders,
              results: outcome.results,
              expiresAt: Date.now() + MEMORY_CACHE_TTL_MS,
            });
            void cacheAdapter.set(cacheKey, outcome.results, DB_CACHE_TTL_HOURS);
          }
          return {
            results: outcome.results,
            cached: outcome.cached,
            provider: outcome.provider,
            storefront: outcome.provider === 'itunes' ? storefront : undefined,
            fallbackUsed,
            attemptedProviders,
            responseMs: Date.now() - startedAt,
          };
        }

        // Clean zero-result / no-relevant-match response — continue to next provider
        if (!firstValidEmpty) {
          firstValidEmpty = { provider: outcome.provider };
        }
        continue;
      }

      if (
        activeCooldowns &&
        (outcome.kind === 'upstream_busy' || outcome.kind === 'rate_limited')
      ) {
        const retryMs = outcome.retryAfterSeconds
          ? outcome.retryAfterSeconds * 1000
          : DEFAULT_COOLDOWN_MS;
        const cooldownMs = Math.min(Math.max(retryMs, MIN_COOLDOWN_MS), MAX_COOLDOWN_MS);
        activeCooldowns.set(name, Date.now() + cooldownMs);
      }

      const isTransientFallback =
        firstValidEmpty !== null &&
        (outcome.kind === 'upstream_busy' ||
          outcome.kind === 'rate_limited' ||
          outcome.kind === 'timeout');
      const logFn = isTransientFallback ? console.log : console.warn;
      logFn(
        `[Search] Provider ${name} failed for "${cleaned}" (${outcome.kind}, ${outcome.latencyMs}ms): ${outcome.message}`,
      );
      if (!firstFailure) firstFailure = outcome;
      lastFailure = outcome;
    }

    if (options?.signal?.aborted) {
      return {
        results: [],
        cached: false,
        provider: effectiveOrder[0] ?? order[0] ?? 'itunes',
        storefront,
        fallbackUsed: false,
        attemptedProviders,
        responseMs: Date.now() - startedAt,
      };
    }

    // If any provider failed (even after an earlier provider returned zero relevant matches),
    // try recovering relevant stale cached results before returning empty or throwing an error.
    if (firstFailure !== null) {
      const allowLegacyFallback = !options?.forceOrder && !options?.storefront;
      const staleResults = await resolveRelevantStaleResults(
        cleaned,
        cacheKey,
        memHit,
        cacheAdapter,
        allowLegacyFallback,
        normalizedQuery,
      );
      if (staleResults) {
        const provider = inferProviderFromResults(staleResults);
        console.warn(
          `[Search] Serving relevant stale cached results for "${cleaned}" (${provider}) after fallback failure.`,
        );
        return {
          results: staleResults,
          cached: true,
          stale: true,
          provider,
          storefront: provider === 'itunes' ? storefront : undefined,
          fallbackUsed: true,
          attemptedProviders,
          responseMs: Date.now() - startedAt,
        };
      }
    }

    // If at least one provider returned cleanly with zero relevant results and no stale hit exists,
    // return an empty result. Only cache this negative result when NO fallback provider failed.
    if (firstValidEmpty) {
      if (useCache && firstFailure === null) {
        setMemoryEntry(activeMemCache, cacheKey, {
          provider: firstValidEmpty.provider,
          storefront,
          fallbackUsed: attemptedProviders.length > 1,
          attemptedProviders,
          results: [],
          expiresAt: Date.now() + MEMORY_EMPTY_CACHE_TTL_MS,
        });
        void cacheAdapter.set(cacheKey, [], DB_EMPTY_CACHE_TTL_HOURS);
      }
      return {
        results: [],
        cached: false,
        provider: firstValidEmpty.provider,
        storefront,
        fallbackUsed: attemptedProviders.length > 1 || firstFailure !== null,
        attemptedProviders,
        responseMs: Date.now() - startedAt,
      };
    }

    throw toMusicBrainzError(lastFailure);
  })();

  if (useCache) {
    activeInFlight.set(cacheKey, job);
  }
  try {
    return await job;
  } finally {
    if (useCache) {
      activeInFlight.delete(cacheKey);
    }
  }
}

export function getProviderStatuses(): Array<{
  name: MetadataProviderName;
  configured: boolean;
  priority: number;
  storefront?: string;
}> {
  const order = getProviderOrder();
  return order.map((name, idx) => ({
    name,
    configured: REGISTRY[name].isConfigured(),
    priority: idx + 1,
    ...(name === 'itunes' ? { storefront: getItunesStorefront() } : {}),
  }));
}
