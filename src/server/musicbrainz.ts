import type { AlbumTrack, MusicBrainzSearchResult } from '../types.ts';
import {
  getCachedSearch,
  getStaleCachedSearch,
  setCachedSearch,
  updateAlbumMetadataByRgId,
} from '../db/queries.ts';
import { buildCoverArtUrl, upgradeCoverArtUrl } from '../lib/artwork.ts';
import { makeTrackKey } from '../lib/progress.ts';

const MB_BASE = 'https://musicbrainz.org/ws/2';
const CAA_BASE = 'https://coverartarchive.org';
const CAA_METADATA_TIMEOUT_MS = 4500;
const MIN_REQUEST_INTERVAL_MS = 1200;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRIES = 4;
const MAX_TOTAL_RETRY_WINDOW_MS = 22_000;
const MAX_MEMORY_CACHE_ENTRIES = 300;
const MEMORY_CACHE_TTL_MS = 2 * 60 * 60_000; // 2 hours
const MEMORY_EMPTY_CACHE_TTL_MS = 5 * 60_000; // 5 minutes
const DB_CACHE_TTL_HOURS = 24;
const DB_EMPTY_CACHE_TTL_HOURS = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MusicBrainzErrorCode =
  | 'INVALID_QUERY'
  | 'RATE_LIMITED'
  | 'UPSTREAM_BUSY'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'UPSTREAM_ERROR';

export class MusicBrainzError extends Error {
  readonly code: MusicBrainzErrorCode;
  readonly httpStatus: number;
  readonly upstreamStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    options: {
      code: MusicBrainzErrorCode;
      httpStatus: number;
      upstreamStatus?: number;
      retryAfterSeconds?: number;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = 'MusicBrainzError';
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.upstreamStatus = options.upstreamStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function getMusicBrainzUserAgent(): string {
  const configured = process.env['MUSICBRAINZ_USER_AGENT']?.trim();
  if (configured) return configured;
  const appUrl = process.env['APP_URL']?.trim();
  const contact = appUrl && /^https?:\/\//i.test(appUrl) ? appUrl : 'https://disclog.app';
  return `DiscLog/1.0.0 ( ${contact} )`;
}

// Strict serialized queue respecting MusicBrainz ~1 req/sec rate limit + global Retry-After backoff
let queueTail: Promise<void> = Promise.resolve();
let lastStartedAt = 0;
let globalBackoffUntil = 0;

// In-memory cache & in-flight request deduplication
const memoryCache = new Map<string, { data: MusicBrainzSearchResult[]; expiresAt: number }>();
const inFlightSearches = new Map<
  string,
  Promise<{ results: MusicBrainzSearchResult[]; cached: boolean }>
>();
const inFlightDetails = new Map<
  string,
  Promise<{
    musicbrainzReleaseGroupId: string;
    musicbrainzReleaseId: string | null;
    trackCount: number | null;
    releaseDate: string | null;
    artworkUrl: string;
  }>
>();

function makeAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(makeAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function setMemoryCacheEntry(key: string, data: MusicBrainzSearchResult[], ttlMs: number): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  if (memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(Math.max(Math.ceil(sec * 1000), 1000), 6000);
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(Math.max(delta, 1000), 6000);
  }
  return null;
}

function computeBackoffMs(attempt: number, retryAfterHeader: string | null): number {
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  const jitter = Math.floor(Math.random() * 450);
  const expMs = Math.min(Math.round(1000 * Math.pow(1.45, attempt)), 4500);
  // Always apply at least exponential backoff so Retry-After: 1 never hammers a congested zone.
  const baseMs = retryAfterMs !== null ? Math.max(retryAfterMs, expMs) : expMs;
  return Math.min(baseMs + jitter, 5500);
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err && typeof (err as { name: unknown }).name === 'string'
    ? (err as { name: string }).name
    : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

function escapeLuceneQuery(input: string): string {
  // Escape Lucene special characters so inputs like "AC/DC", "What's Going On?", or "(Deluxe)"
  // never trigger HTTP 400 syntax errors from MusicBrainz WS/2.
  return input
    .replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function enqueueMusicBrainzRequest<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const run = async (): Promise<T> => {
    if (signal?.aborted) {
      throw makeAbortError();
    }
    const earliestAllowed = Math.max(
      lastStartedAt + MIN_REQUEST_INTERVAL_MS,
      globalBackoffUntil,
    );
    const waitMs = earliestAllowed - Date.now();
    if (waitMs > 0) {
      await sleep(waitMs, signal);
    }
    if (signal?.aborted) {
      throw makeAbortError();
    }
    lastStartedAt = Date.now();
    return await task();
  };

  const resultPromise = queueTail.then(run, run);
  queueTail = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
}

interface FetchMusicBrainzOptions {
  signal?: AbortSignal;
  maxRetries?: number;
  maxRetryWindowMs?: number;
  quietTransientWarnings?: boolean;
}

async function fetchMusicBrainzJson<T>(
  url: URL,
  contextLabel: string,
  options?: FetchMusicBrainzOptions,
): Promise<T> {
  const startedAt = Date.now();
  const userAgent = getMusicBrainzUserAgent();
  const callerSignal = options?.signal;
  const maxRetries = options?.maxRetries ?? MAX_RETRIES;
  const maxRetryWindowMs = options?.maxRetryWindowMs ?? MAX_TOTAL_RETRY_WINDOW_MS;
  const logTransient = options?.quietTransientWarnings ? console.log : console.warn;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (callerSignal?.aborted) {
      throw makeAbortError();
    }
    let response: Response;
    try {
      response = await enqueueMusicBrainzRequest(() => {
        const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const combinedSignal = callerSignal
          ? AbortSignal.any([callerSignal, timeoutSignal])
          : timeoutSignal;
        return fetch(url.toString(), {
          headers: {
            'User-Agent': userAgent,
            Accept: 'application/json',
          },
          signal: combinedSignal,
        });
      }, callerSignal);
    } catch (error) {
      if (callerSignal?.aborted) {
        throw makeAbortError();
      }
      const timedOut = isTimeoutError(error);
      const elapsed = Date.now() - startedAt;
      const canRetry = attempt < maxRetries && elapsed < maxRetryWindowMs;

      logTransient(
        `[MusicBrainz] ${contextLabel} ${timedOut ? 'timeout' : 'network error'} (attempt ${attempt + 1}/${maxRetries + 1}, ${elapsed}ms):`,
        error instanceof Error ? error.message : String(error),
      );

      if (canRetry) {
        const delayMs = computeBackoffMs(attempt, null);
        // Queue enforces globalBackoffUntil directly so we don't double-sleep
        globalBackoffUntil = Math.max(globalBackoffUntil, Date.now() + delayMs);
        continue;
      }

      if (timedOut) {
        throw new MusicBrainzError(
          'MusicBrainz took too long to respond. Your search is preserved - please try again.',
          {
            code: 'TIMEOUT',
            httpStatus: 504,
            cause: error,
          },
        );
      }

      throw new MusicBrainzError(
        'Could not reach MusicBrainz due to a network error. Please check connectivity and try again.',
        {
          code: 'NETWORK_ERROR',
          httpStatus: 502,
          cause: error,
        },
      );
    }

    const retryAfter = response.headers.get('retry-after');
    const rateZone = response.headers.get('x-ratelimit-zone');
    const rateRemaining = response.headers.get('x-ratelimit-remaining');

    if (response.ok) {
      try {
        return (await response.json()) as T;
      } catch (parseErr) {
        throw new MusicBrainzError('MusicBrainz returned an invalid response. Please try again.', {
          code: 'UPSTREAM_ERROR',
          httpStatus: 502,
          upstreamStatus: response.status,
          cause: parseErr,
        });
      }
    }

    // Consume/discard error body cleanly
    let upstreamMessage = '';
    try {
      const text = await response.text();
      try {
        const parsed = JSON.parse(text) as { error?: string };
        upstreamMessage = typeof parsed.error === 'string' ? parsed.error : text.slice(0, 200);
      } catch {
        upstreamMessage = text.slice(0, 200);
      }
    } catch {
      upstreamMessage = '';
    }

    const elapsed = Date.now() - startedAt;
    const isRetryableStatus =
      response.status === 429 ||
      response.status === 503 ||
      response.status === 502 ||
      response.status === 504;

    logTransient(
      `[MusicBrainz] ${contextLabel} HTTP ${response.status} (attempt ${attempt + 1}/${maxRetries + 1}, ${elapsed}ms, retry-after=${retryAfter ?? 'none'}, zone=${rateZone ?? 'n/a'}, remaining=${rateRemaining ?? 'n/a'}): ${upstreamMessage}`,
    );

    if (isRetryableStatus) {
      const delayMs = computeBackoffMs(attempt, retryAfter);
      globalBackoffUntil = Math.max(globalBackoffUntil, Date.now() + delayMs);

      if (attempt < maxRetries && elapsed + delayMs <= maxRetryWindowMs) {
        // Queue enforces globalBackoffUntil directly so we don't double-sleep
        continue;
      }

      const retryAfterSec = Math.max(1, Math.ceil(delayMs / 1000));
      if (response.status === 429) {
        throw new MusicBrainzError(
          'MusicBrainz rate limit reached. Please wait a moment and try again.',
          {
            code: 'RATE_LIMITED',
            httpStatus: 429,
            upstreamStatus: response.status,
            retryAfterSeconds: retryAfterSec,
          },
        );
      }

      throw new MusicBrainzError(
        `MusicBrainz is temporarily overloaded (HTTP ${response.status}). Wait a moment and tap Retry.`,
        {
          code: 'UPSTREAM_BUSY',
          httpStatus: 503,
          upstreamStatus: response.status,
          retryAfterSeconds: retryAfterSec,
        },
      );
    }

    if (response.status === 400) {
      throw new MusicBrainzError(
        'MusicBrainz could not parse that search query. Try simplifying the album or artist name.',
        {
          code: 'INVALID_QUERY',
          httpStatus: 400,
          upstreamStatus: 400,
        },
      );
    }

    throw new MusicBrainzError(
      `MusicBrainz returned an unexpected error (HTTP ${response.status}). Please try again.`,
      {
        code: 'UPSTREAM_ERROR',
        httpStatus: 502,
        upstreamStatus: response.status,
      },
    );
  }

  throw new MusicBrainzError(
    'MusicBrainz is temporarily overloaded. Please wait a moment and try again.',
    {
      code: 'UPSTREAM_BUSY',
      httpStatus: 503,
      retryAfterSeconds: 2,
    },
  );
}

interface MbArtistCredit {
  name?: string;
  joinphrase?: string;
  artist?: { name?: string };
}

interface MbReleaseSummary {
  id: string;
  status?: string;
  'track-count'?: number;
  date?: string;
}

interface MbReleaseGroup {
  id: string;
  score?: number;
  title: string;
  'primary-type'?: string;
  'first-release-date'?: string;
  'artist-credit'?: MbArtistCredit[];
  releases?: MbReleaseSummary[];
}

function formatArtistCredit(credits?: MbArtistCredit[]): string {
  if (!credits || credits.length === 0) return 'Unknown Artist';
  return (
    credits
      .map((c) => `${c.name ?? c.artist?.name ?? ''}${c.joinphrase ?? ''}`)
      .join('')
      .trim() || 'Unknown Artist'
  );
}

function pickPreferredRelease(releases?: MbReleaseSummary[]): MbReleaseSummary | null {
  if (!releases || releases.length === 0) return null;
  const official = releases.filter((r) => r.status === 'Official');
  const pool = official.length > 0 ? official : releases;
  const withTrackCount = pool.find(
    (r) => typeof r['track-count'] === 'number' && r['track-count'] > 0,
  );
  return withTrackCount ?? pool[0] ?? null;
}

function primaryTypeRank(type: string | null): number {
  switch ((type ?? '').toLowerCase()) {
    case 'album':
      return 3;
    case 'ep':
      return 2;
    case 'single':
      return 1;
    default:
      return 0;
  }
}

function sortReleaseGroupResults(results: MusicBrainzSearchResult[]): MusicBrainzSearchResult[] {
  // Softly favor Albums over Singles/Other when relevance scores are tied or very close
  return [...results].sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) > 3) return scoreDiff;
    const typeDiff = primaryTypeRank(b.primaryType) - primaryTypeRank(a.primaryType);
    if (typeDiff !== 0) return typeDiff;
    return scoreDiff;
  });
}

export async function searchReleaseGroups(
  rawQuery: string,
  options?: FetchMusicBrainzOptions,
): Promise<{
  results: MusicBrainzSearchResult[];
  cached: boolean;
}> {
  const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 2) {
    return { results: [], cached: true };
  }
  if (options?.signal?.aborted) {
    throw makeAbortError();
  }

  const cacheKey = `rg:${cleaned.toLowerCase()}`;
  const memHit = memoryCache.get(cacheKey);
  if (memHit && memHit.expiresAt > Date.now()) {
    return { results: memHit.data, cached: true };
  }

  const pending = inFlightSearches.get(cacheKey);
  if (pending) {
    return pending;
  }

  const job = (async (): Promise<{ results: MusicBrainzSearchResult[]; cached: boolean }> => {
    const dbHit = await getCachedSearch(cacheKey);
    if (dbHit) {
      const sortedHit = sortReleaseGroupResults(
        dbHit.map((item) => ({
          ...item,
          artworkUrl: upgradeCoverArtUrl(item.artworkUrl, '1200'),
        })),
      );
      setMemoryCacheEntry(
        cacheKey,
        sortedHit,
        sortedHit.length > 0 ? MEMORY_CACHE_TTL_MS : MEMORY_EMPTY_CACHE_TTL_MS,
      );
      return { results: sortedHit, cached: true };
    }

    const safeLucene = escapeLuceneQuery(cleaned);
    if (safeLucene.length < 1) {
      return { results: [], cached: true };
    }

    const url = new URL(`${MB_BASE}/release-group/`);
    url.searchParams.set('query', safeLucene);
    url.searchParams.set('fmt', 'json');
    url.searchParams.set('limit', '15');

    let json: { 'release-groups'?: MbReleaseGroup[] };
    try {
      json = await fetchMusicBrainzJson<{ 'release-groups'?: MbReleaseGroup[] }>(
        url,
        `search("${cleaned}")`,
        options,
      );
    } catch (error) {
      if (options?.signal?.aborted) {
        throw makeAbortError();
      }
      const isTransient =
        error instanceof MusicBrainzError &&
        (error.code === 'UPSTREAM_BUSY' ||
          error.code === 'RATE_LIMITED' ||
          error.code === 'TIMEOUT' ||
          error.code === 'NETWORK_ERROR');
      if (isTransient) {
        const staleMem = memHit && memHit.data.length > 0 ? memHit.data : null;
        const staleData = staleMem ?? (await getStaleCachedSearch(cacheKey));
        if (staleData && staleData.length > 0) {
          const upgradedStale = sortReleaseGroupResults(
            staleData.map((item) => ({
              ...item,
              artworkUrl: upgradeCoverArtUrl(item.artworkUrl, '1200'),
            })),
          );
          console.warn(
            `[MusicBrainz] Serving stale cached results for "${cleaned}" due to transient upstream error.`,
          );
          return { results: upgradedStale, cached: true };
        }
      }
      throw error;
    }
    const groups = json['release-groups'] ?? [];

    const seen = new Set<string>();
    const results: MusicBrainzSearchResult[] = [];

    for (const rg of groups) {
      if (!rg.id || seen.has(rg.id)) continue;
      seen.add(rg.id);

      const preferred = pickPreferredRelease(rg.releases);
      results.push({
        musicbrainzReleaseGroupId: rg.id,
        musicbrainzReleaseId: preferred?.id ?? null,
        title: rg.title,
        artistName: formatArtistCredit(rg['artist-credit']),
        releaseDate: rg['first-release-date'] || preferred?.date || null,
        artworkUrl: buildCoverArtUrl('release-group', rg.id, '1200'),
        trackCount:
          typeof preferred?.['track-count'] === 'number' ? preferred['track-count'] : null,
        primaryType: rg['primary-type'] ?? null,
        score: typeof rg.score === 'number' ? rg.score : 0,
      });
    }

    const sorted = sortReleaseGroupResults(results);

    setMemoryCacheEntry(
      cacheKey,
      sorted,
      sorted.length > 0 ? MEMORY_CACHE_TTL_MS : MEMORY_EMPTY_CACHE_TTL_MS,
    );
    void setCachedSearch(
      cacheKey,
      sorted,
      sorted.length > 0 ? DB_CACHE_TTL_HOURS : DB_EMPTY_CACHE_TTL_HOURS,
    );

    return { results: sorted, cached: false };
  })();

  inFlightSearches.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inFlightSearches.delete(cacheKey);
  }
}

interface CaaImage {
  front?: boolean;
  image?: string;
  thumbnails?: Record<string, string | undefined>;
}

async function fetchCaaFrontArtwork(
  kind: 'release-group' | 'release',
  id: string,
): Promise<string | null> {
  try {
    const res = await fetch(`${CAA_BASE}/${kind}/${encodeURIComponent(id)}`, {
      headers: {
        'User-Agent': getMusicBrainzUserAgent(),
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(CAA_METADATA_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { images?: CaaImage[] };
    const images = Array.isArray(json.images) ? json.images : [];
    const front = images.find((img) => img.front) ?? images[0];
    if (!front) return null;

    const thumbs = front.thumbnails ?? {};
    // Prefer the 1200px thumbnail whenever available (sharp ~1000-1200px without multi-MB originals)
    if (thumbs['1200']) {
      return buildCoverArtUrl(kind, id, '1200');
    }
    // If 1200px thumbnail is missing, check original image URL for genuine higher resolution
    if (front.image) {
      return buildCoverArtUrl(kind, id, 'full');
    }
    if (thumbs['large'] || thumbs['500']) {
      return buildCoverArtUrl(kind, id, '500');
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveBestCoverArtUrl(
  releaseGroupId: string,
  releaseId: string | null,
): Promise<string> {
  const rgArt = await fetchCaaFrontArtwork('release-group', releaseGroupId);
  if (rgArt) return rgArt;

  if (releaseId) {
    const relArt = await fetchCaaFrontArtwork('release', releaseId);
    if (relArt) return relArt;
  }

  return buildCoverArtUrl('release-group', releaseGroupId, '1200');
}

export async function fetchReleaseGroupDetails(releaseGroupId: string): Promise<{
  musicbrainzReleaseGroupId: string;
  musicbrainzReleaseId: string | null;
  trackCount: number | null;
  releaseDate: string | null;
  artworkUrl: string;
}> {
  if (!UUID_RE.test(releaseGroupId)) {
    throw new MusicBrainzError('Invalid MusicBrainz release group ID.', {
      code: 'INVALID_QUERY',
      httpStatus: 400,
    });
  }

  const pending = inFlightDetails.get(releaseGroupId);
  if (pending) {
    return pending;
  }

  const job = (async () => {
    const rgUrl = new URL(`${MB_BASE}/release-group/${encodeURIComponent(releaseGroupId)}`);
    rgUrl.searchParams.set('inc', 'releases');
    rgUrl.searchParams.set('fmt', 'json');

    const rgData = await fetchMusicBrainzJson<MbReleaseGroup>(
      rgUrl,
      `release-group(${releaseGroupId})`,
    );

    const preferred = pickPreferredRelease(rgData.releases);
    let trackCount: number | null =
      typeof preferred?.['track-count'] === 'number' ? preferred['track-count'] : null;

    const artworkPromise = resolveBestCoverArtUrl(releaseGroupId, preferred?.id ?? null);

    if (preferred?.id && trackCount === null) {
      try {
        const relUrl = new URL(`${MB_BASE}/release/${encodeURIComponent(preferred.id)}`);
        relUrl.searchParams.set('inc', 'media');
        relUrl.searchParams.set('fmt', 'json');
        const releaseDetail = await fetchMusicBrainzJson<{
          media?: Array<{ 'track-count'?: number }>;
        }>(relUrl, `release(${preferred.id})`);
        if (releaseDetail?.media) {
          const sum = releaseDetail.media.reduce(
            (acc, medium) => acc + (medium['track-count'] ?? 0),
            0,
          );
          if (sum > 0) trackCount = sum;
        }
      } catch {
        // Leave trackCount null if release detail enrichment fails
      }
    }

    const bestArtworkUrl = await artworkPromise;

    const details = {
      musicbrainzReleaseGroupId: releaseGroupId,
      musicbrainzReleaseId: preferred?.id ?? null,
      trackCount,
      releaseDate: rgData['first-release-date'] ?? preferred?.date ?? null,
      artworkUrl: bestArtworkUrl,
    };

    await updateAlbumMetadataByRgId(releaseGroupId, details);
    return details;
  })();

  inFlightDetails.set(releaseGroupId, job);
  try {
    return await job;
  } finally {
    inFlightDetails.delete(releaseGroupId);
  }
}

interface MbTrackItem {
  id?: string;
  position?: number;
  number?: string;
  title?: string;
  length?: number | null;
  recording?: {
    id?: string;
    title?: string;
    length?: number | null;
  };
}

interface MbMediumItem {
  position?: number;
  tracks?: MbTrackItem[];
}

export async function fetchReleaseTracklist(
  releaseId: string,
  options?: FetchMusicBrainzOptions,
): Promise<AlbumTrack[]> {
  if (!UUID_RE.test(releaseId)) {
    throw new MusicBrainzError('Invalid MusicBrainz release ID.', {
      code: 'INVALID_QUERY',
      httpStatus: 400,
    });
  }

  const url = new URL(`${MB_BASE}/release/${encodeURIComponent(releaseId)}`);
  url.searchParams.set('inc', 'recordings');
  url.searchParams.set('fmt', 'json');

  const data = await fetchMusicBrainzJson<{ media?: MbMediumItem[] }>(
    url,
    `release-tracks(${releaseId})`,
    options,
  );

  const tracks: AlbumTrack[] = [];
  const seenKeys = new Set<string>();
  const media = Array.isArray(data.media) ? data.media : [];

  for (let mIdx = 0; mIdx < media.length; mIdx++) {
    const medium = media[mIdx];
    const discNumber =
      typeof medium?.position === 'number' && medium.position > 0 ? medium.position : mIdx + 1;
    const rawTracks = Array.isArray(medium?.tracks) ? medium.tracks : [];
    for (let tIdx = 0; tIdx < rawTracks.length; tIdx++) {
      const tr = rawTracks[tIdx];
      const trackNumber =
        typeof tr?.position === 'number' && tr.position > 0 ? tr.position : tIdx + 1;
      const trackKey = makeTrackKey(discNumber, trackNumber);
      if (seenKeys.has(trackKey)) continue;
      seenKeys.add(trackKey);

      const title = (tr?.title ?? tr?.recording?.title ?? '').trim() || `Track ${trackNumber}`;
      const durationMs =
        typeof tr?.length === 'number' && tr.length > 0
          ? tr.length
          : typeof tr?.recording?.length === 'number' && tr.recording.length > 0
            ? tr.recording.length
            : null;
      const rawTrackId = tr?.id ?? tr?.recording?.id ?? null;

      tracks.push({
        trackKey,
        providerTrackId: rawTrackId ? `mb:track:${rawTrackId}` : null,
        discNumber,
        trackNumber,
        title,
        durationMs,
      });
    }
  }

  tracks.sort((a, b) =>
    a.discNumber !== b.discNumber ? a.discNumber - b.discNumber : a.trackNumber - b.trackNumber,
  );

  return tracks;
}

