import 'dotenv/config';
import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  addAlbumToSession,
  deleteGymSession,
  getAlbumDetailForProfile,
  getOrCreateProfile,
  getSessionByDate,
  getSessionsForProfile,
  removeAlbumFromSession,
  savePartialAlbumProgress,
  setAlbumCustomArtworkForProfile,
  updateProfileDisplayName,
  upsertGymSession,
} from './src/db/queries.ts';
import {
  MusicBrainzError,
  fetchReleaseGroupDetails,
} from './src/server/musicbrainz.ts';
import { fetchAlbumTracklist } from './src/server/tracklists.ts';
import {
  getProviderStatuses,
  searchAlbumsMultiProvider,
} from './src/server/providers/orchestrator.ts';
import {
  MAX_CUSTOM_ARTWORK_BASE64_CHARS,
  MAX_CUSTOM_ARTWORK_ENCODED_BYTES,
  isCustomArtworkDataUrl,
  isSafeArtworkUrl,
  isValidAlbumKey,
} from './src/lib/artwork.ts';
import { isValidDateStr } from './src/lib/date.ts';
import { isValidTrackKey } from './src/lib/progress.ts';
import { createScopedCorsMiddleware } from './src/server/cors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasValidRasterMagicBytes(dataUrl: string): boolean {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) return false;
  const mime = match[1];
  const base64 = match[2];
  let buf: Buffer;
  try {
    buf = Buffer.from(base64, 'base64');
  } catch {
    return false;
  }
  if (buf.length < 12 || buf.length > MAX_CUSTOM_ARTWORK_ENCODED_BYTES) {
    return false;
  }
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

const trackCompletionInputSchema = z.object({
  trackKey: z
    .string()
    .trim()
    .refine((k) => isValidTrackKey(k), 'Invalid track key format'),
  providerTrackId: z.string().trim().max(160).nullable().optional(),
  discNumber: z.number().int().positive().max(99),
  trackNumber: z.number().int().positive().max(500),
  trackTitle: z.string().trim().min(1).max(300),
  durationMs: z.number().int().positive().max(86_400_000).nullable().optional(),
});

const albumInputSchema = z.object({
  musicbrainzReleaseGroupId: z
    .string()
    .refine((id) => isValidAlbumKey(id), 'Invalid album identifier'),
  musicbrainzReleaseId: z.string().regex(UUID_RE).nullable().optional(),
  title: z.string().trim().min(1).max(300),
  artistName: z.string().trim().min(1).max(300),
  releaseDate: z.string().trim().max(32).nullable().optional(),
  artworkUrl: z
    .string()
    .trim()
    .max(MAX_CUSTOM_ARTWORK_BASE64_CHARS)
    .refine((u) => {
      if (isCustomArtworkDataUrl(u)) return hasValidRasterMagicBytes(u);
      return isSafeArtworkUrl(u);
    }, 'Invalid artwork URL or image format')
    .nullable()
    .optional(),
  trackCount: z.number().int().positive().max(2000).nullable().optional(),
  primaryType: z.string().trim().max(64).nullable().optional(),
  isPartial: z.boolean().optional(),
  totalTracksSnapshot: z.number().int().positive().max(2000).nullable().optional(),
  trackCompletions: z.array(trackCompletionInputSchema).max(500).optional(),
});

const partialProgressSchema = z.object({
  album: albumInputSchema,
  isPartial: z.boolean(),
  totalTracksSnapshot: z.number().int().positive().max(2000).nullable().optional(),
  tracks: z.array(trackCompletionInputSchema).max(500),
});

const customArtworkSchema = z.object({
  artworkDataUrl: z
    .string()
    .trim()
    .max(MAX_CUSTOM_ARTWORK_BASE64_CHARS)
    .refine(
      (u) => isCustomArtworkDataUrl(u) && hasValidRasterMagicBytes(u),
      'Artwork must be a valid JPG, PNG, or WebP image under 750 KB.',
    ),
});

const upsertSessionSchema = z.object({
  mode: z.enum(['music', 'none']),
  albums: z.array(albumInputSchema).max(30).default([]),
});

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
});

async function resolveProfile(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = req.user!.email ?? '';
  const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
  return await getOrCreateProfile(uid, email, name);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createScopedCorsMiddleware());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const profile = await resolveProfile(req);
      res.json({ profile });
    } catch (error) {
      console.error('GET /api/me error:', error);
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  });

  app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid display name (1–80 characters).' });
      return;
    }
    try {
      await resolveProfile(req);
      const profile = await updateProfileDisplayName(req.user!.uid, parsed.data.displayName);
      res.json({ profile });
    } catch (error) {
      console.error('PATCH /api/me error:', error);
      res.status(500).json({ error: 'Failed to update profile.' });
    }
  });

  // Lightweight per-IP rate limiter for public read-only MusicBrainz proxy
  const mbRateMap = new Map<string, number[]>();
  const MB_WINDOW_MS = 60_000;
  const MB_MAX_PER_WINDOW = 30;
  const checkMbRateLimit: express.RequestHandler = (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (mbRateMap.get(ip) ?? []).filter((t) => now - t < MB_WINDOW_MS);
    if (recent.length >= MB_MAX_PER_WINDOW) {
      res.setHeader('Retry-After', '10');
      res.status(429).json({
        error: 'Too many album searches right now. Please wait a few seconds and try again.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: 10,
      });
      return;
    }
    recent.push(now);
    mbRateMap.set(ip, recent);
    if (mbRateMap.size > 500) {
      for (const [k, times] of mbRateMap.entries()) {
        if (times.every((t) => now - t >= MB_WINDOW_MS)) {
          mbRateMap.delete(k);
        }
      }
    }
    next();
  };

  function sendMusicBrainzError(res: express.Response, error: unknown, fallback: string) {
    if (error instanceof MusicBrainzError) {
      if (error.retryAfterSeconds) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(error.httpStatus).json({
        error: error.message,
        code: error.code,
        retryAfterSeconds: error.retryAfterSeconds,
      });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      error: error instanceof Error ? error.message : fallback,
      code: 'UPSTREAM_ERROR',
    });
  }

  const handleAlbumSearch: express.RequestHandler = async (req, res) => {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    if (q.length < 2) {
      res.json({ results: [], cached: true });
      return;
    }
    if (q.length > 200) {
      res.status(400).json({ error: 'Search query is too long.', code: 'INVALID_QUERY' });
      return;
    }
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('close', onClose);
    try {
      const data = await searchAlbumsMultiProvider(q, { signal: controller.signal });
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(data);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const isTransientUpstream =
        error instanceof MusicBrainzError &&
        (error.code === 'UPSTREAM_BUSY' ||
          error.code === 'RATE_LIMITED' ||
          error.code === 'TIMEOUT' ||
          error.code === 'NETWORK_ERROR');
      const logFn = isTransientUpstream ? console.warn : console.error;
      logFn('[API] GET album search failed:', {
        query: q,
        error: error instanceof Error ? error.message : String(error),
        code: error instanceof MusicBrainzError ? error.code : undefined,
        upstreamStatus: error instanceof MusicBrainzError ? error.upstreamStatus : undefined,
      });
      sendMusicBrainzError(res, error, 'Unable to search albums right now.');
    } finally {
      req.removeListener('close', onClose);
    }
  };

  app.get('/api/search/providers', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ providers: getProviderStatuses() });
  });

  app.get('/api/search/albums', checkMbRateLimit, handleAlbumSearch);
  app.get('/api/musicbrainz/search', checkMbRateLimit, handleAlbumSearch);

  app.get('/api/musicbrainz/release-group/:rgid', checkMbRateLimit, async (req, res) => {
    const rgid = String(req.params['rgid'] ?? '');
    if (!UUID_RE.test(rgid)) {
      res.status(400).json({ error: 'Invalid release group ID.', code: 'INVALID_QUERY' });
      return;
    }
    try {
      const details = await fetchReleaseGroupDetails(rgid);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ details });
    } catch (error) {
      const isTransientUpstream =
        error instanceof MusicBrainzError &&
        (error.code === 'UPSTREAM_BUSY' ||
          error.code === 'RATE_LIMITED' ||
          error.code === 'TIMEOUT' ||
          error.code === 'NETWORK_ERROR');
      const logFn = isTransientUpstream ? console.warn : console.error;
      logFn('[API] GET /api/musicbrainz/release-group failed:', {
        rgid,
        error: error instanceof Error ? error.message : String(error),
        code: error instanceof MusicBrainzError ? error.code : undefined,
        upstreamStatus: error instanceof MusicBrainzError ? error.upstreamStatus : undefined,
      });
      sendMusicBrainzError(res, error, 'Unable to fetch album details.');
    }
  });

  app.get('/api/sessions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const profile = await resolveProfile(req);
      const sessions = await getSessionsForProfile(profile.id);
      res.json({ sessions });
    } catch (error) {
      console.error('GET /api/sessions error:', error);
      res.status(500).json({ error: 'Failed to load gym sessions.' });
    }
  });

  app.get('/api/sessions/:date', requireAuth, async (req: AuthRequest, res) => {
    const dateStr = String(req.params['date'] ?? '');
    if (!isValidDateStr(dateStr)) {
      res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const session = await getSessionByDate(profile.id, dateStr);
      res.json({ session });
    } catch (error) {
      console.error('GET /api/sessions/:date error:', error);
      res.status(500).json({ error: 'Failed to load gym session.' });
    }
  });

  app.put('/api/sessions/:date', requireAuth, async (req: AuthRequest, res) => {
    const dateStr = String(req.params['date'] ?? '');
    if (!isValidDateStr(dateStr)) {
      res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      return;
    }
    const parsed = upsertSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid session payload.' });
      return;
    }
    if (parsed.data.mode === 'music' && parsed.data.albums.length === 0) {
      res.status(400).json({
        error: 'Select at least one album, or choose "None" to log a session without music.',
      });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const session = await upsertGymSession(
        profile.id,
        dateStr,
        parsed.data.mode,
        parsed.data.albums,
      );
      res.json({ session });
    } catch (error) {
      console.error('PUT /api/sessions/:date error:', error);
      res.status(500).json({ error: 'Failed to save gym session.' });
    }
  });

  app.post('/api/sessions/:date/albums', requireAuth, async (req: AuthRequest, res) => {
    const dateStr = String(req.params['date'] ?? '');
    if (!isValidDateStr(dateStr)) {
      res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      return;
    }
    const parsed = albumInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid album payload.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const session = await addAlbumToSession(profile.id, dateStr, parsed.data);
      res.json({ session });
    } catch (error) {
      console.error('POST /api/sessions/:date/albums error:', error);
      res.status(500).json({ error: 'Failed to add album to session.' });
    }
  });

  app.put('/api/sessions/:date/albums/progress', requireAuth, async (req: AuthRequest, res) => {
    const dateStr = String(req.params['date'] ?? '');
    if (!isValidDateStr(dateStr)) {
      res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      return;
    }
    const parsed = partialProgressSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid track progress payload.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const session = await savePartialAlbumProgress(profile.id, dateStr, parsed.data.album, {
        isPartial: parsed.data.isPartial,
        totalTracksSnapshot: parsed.data.totalTracksSnapshot ?? null,
        tracks: parsed.data.tracks,
      });
      res.json({ session });
    } catch (error) {
      console.error('PUT /api/sessions/:date/albums/progress error:', error);
      res.status(500).json({ error: 'Failed to save listening progress.' });
    }
  });

  app.delete('/api/sessions/:date/albums/:albumId', requireAuth, async (req: AuthRequest, res) => {
    const dateStr = String(req.params['date'] ?? '');
    const albumId = Number(req.params['albumId']);
    if (!isValidDateStr(dateStr) || !Number.isInteger(albumId) || albumId <= 0) {
      res.status(400).json({ error: 'Invalid date or album ID.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const session = await removeAlbumFromSession(profile.id, dateStr, albumId);
      res.json({ session });
    } catch (error) {
      console.error('DELETE /api/sessions/:date/albums/:albumId error:', error);
      res.status(500).json({ error: 'Failed to remove album from session.' });
    }
  });

  app.delete('/api/sessions/:date', requireAuth, async (req: AuthRequest, res) => {
    const dateStr = String(req.params['date'] ?? '');
    if (!isValidDateStr(dateStr)) {
      res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const deleted = await deleteGymSession(profile.id, dateStr);
      res.json({ deleted });
    } catch (error) {
      console.error('DELETE /api/sessions/:date error:', error);
      res.status(500).json({ error: 'Failed to delete gym session.' });
    }
  });

  app.get('/api/albums/by-rg/:rgid/tracks', checkMbRateLimit, async (req, res) => {
    const rgid = String(req.params['rgid'] ?? '');
    if (!isValidAlbumKey(rgid)) {
      res.status(400).json({ error: 'Invalid album identifier.' });
      return;
    }
    const releaseId =
      typeof req.query['releaseId'] === 'string' && UUID_RE.test(req.query['releaseId'])
        ? req.query['releaseId']
        : null;
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('close', onClose);
    try {
      const tracklist = await fetchAlbumTracklist(rgid, {
        releaseId,
        signal: controller.signal,
      });
      res.setHeader(
        'Cache-Control',
        tracklist.unavailable ? 'no-store' : 'public, max-age=3600',
      );
      res.json(tracklist);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('GET /api/albums/by-rg/:rgid/tracks error:', error);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        musicbrainzReleaseGroupId: rgid,
        source: 'unknown',
        totalTracks: null,
        tracks: [],
        unavailable: true,
        message: 'Could not load the tracklist right now. You can retry or log the full album.',
      });
    } finally {
      req.removeListener('close', onClose);
    }
  });

  app.put('/api/albums/by-rg/:rgid/artwork', requireAuth, async (req: AuthRequest, res) => {
    const rgid = String(req.params['rgid'] ?? '');
    if (!isValidAlbumKey(rgid)) {
      res.status(400).json({ error: 'Invalid album identifier.' });
      return;
    }
    const parsed = customArtworkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Please upload a valid JPG, PNG, or WebP image.',
      });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const result = await setAlbumCustomArtworkForProfile(
        profile.id,
        rgid,
        parsed.data.artworkDataUrl,
      );
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Album not found in your archive.' });
        return;
      }
      if (result.status === 'forbidden') {
        res.status(403).json({ error: 'You can only edit artwork for albums in your archive.' });
        return;
      }
      res.json({ album: result.album });
    } catch (error) {
      console.error('PUT /api/albums/by-rg/:rgid/artwork error:', error);
      res.status(500).json({ error: 'Failed to save custom album artwork.' });
    }
  });

  app.delete('/api/albums/by-rg/:rgid/artwork', requireAuth, async (req: AuthRequest, res) => {
    const rgid = String(req.params['rgid'] ?? '');
    if (!isValidAlbumKey(rgid)) {
      res.status(400).json({ error: 'Invalid album identifier.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const result = await setAlbumCustomArtworkForProfile(profile.id, rgid, null);
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Album not found in your archive.' });
        return;
      }
      if (result.status === 'forbidden') {
        res.status(403).json({ error: 'You can only reset artwork for albums in your archive.' });
        return;
      }
      res.json({ album: result.album });
    } catch (error) {
      console.error('DELETE /api/albums/by-rg/:rgid/artwork error:', error);
      res.status(500).json({ error: 'Failed to reset album artwork.' });
    }
  });

  app.get('/api/albums/:id', requireAuth, async (req: AuthRequest, res) => {
    const albumId = Number(req.params['id']);
    if (!Number.isInteger(albumId) || albumId <= 0) {
      res.status(400).json({ error: 'Invalid album ID.' });
      return;
    }
    try {
      const profile = await resolveProfile(req);
      const detail = await getAlbumDetailForProfile(profile.id, albumId);
      if (!detail) {
        res.status(404).json({ error: 'Album not found.' });
        return;
      }
      res.json(detail);
    } catch (error) {
      console.error('GET /api/albums/:id error:', error);
      res.status(500).json({ error: 'Failed to load album detail.' });
    }
  });

  // Catch-all for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`DiscLog server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DiscLog server:', err);
  process.exit(1);
});
