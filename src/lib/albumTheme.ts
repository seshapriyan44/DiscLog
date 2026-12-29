import { getArtworkCandidates, isCustomArtworkDataUrl } from './artwork.ts';
import type { AlbumRecord, GymSessionRecord } from '../types.ts';

export const ADAPTIVE_THEME_PREF_KEY = 'disclog:adaptiveTheme:v1';
export const PALETTE_CACHE_KEY = 'disclog:albumPalettes:v1';
const MAX_CACHED_PALETTES = 40;

export interface AlbumAtmospherePalette {
  sourceKey: string;
  hex: string;
  accent: string;
  muted: string;
  glow: string;
  glowSoft: string;
  surface: string;
  border: string;
  vinylRing: string;
  isMonochrome: boolean;
}

export interface AtmosphereTarget {
  album: AlbumRecord;
  sessionDate: string;
  sourceKey: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toHexByte(n: number): string {
  return clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) {
    return { h: 0, s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h *= 60;
  return { h, s, l };
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const lig = clamp(l, 0, 1);

  if (sat === 0) {
    const v = Math.round(lig * 255);
    return { r: v, g: v, b: v };
  }

  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
  const p = 2 * lig - q;
  const hk = hue / 360;

  const channel = (t: number): number => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };

  return {
    r: Math.round(channel(hk + 1 / 3) * 255),
    g: Math.round(channel(hk) * 255),
    b: Math.round(channel(hk - 1 / 3) * 255),
  };
}

/**
 * Generates a restrained, dark-mode compatible atmospheric palette from an RGB color.
 * Preserves black/charcoal legibility while tinting glows, subtle borders, surfaces, and vinyl rings.
 */
export function buildAtmospherePaletteFromRgb(
  r: number,
  g: number,
  b: number,
  sourceKey: string,
): AlbumAtmospherePalette {
  const { h, s } = rgbToHsl(r, g, b);
  const isMonochrome = s < 0.12;

  if (isMonochrome) {
    const accent = '#9CA3AF';
    return {
      sourceKey,
      hex: accent,
      accent,
      muted: 'rgba(156, 163, 175, 0.72)',
      glow: 'rgba(156, 163, 175, 0.16)',
      glowSoft: 'rgba(156, 163, 175, 0.08)',
      surface: '#141517',
      border: 'rgba(156, 163, 175, 0.24)',
      vinylRing: 'rgba(156, 163, 175, 0.42)',
      isMonochrome: true,
    };
  }

  // Keep saturation tasteful and luminance readable on near-black (#090909)
  const accentS = clamp(s, 0.34, 0.68);
  const accentL = h >= 35 && h <= 65 ? 0.56 : h >= 210 && h <= 270 ? 0.62 : 0.54;
  const accentRgb = hslToRgb(h, accentS, accentL);
  const surfaceRgb = hslToRgb(h, clamp(s, 0.18, 0.36), 0.088);
  const accentHex = rgbToHex(accentRgb.r, accentRgb.g, accentRgb.b);

  return {
    sourceKey,
    hex: accentHex,
    accent: accentHex,
    muted: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.74)`,
    glow: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.24)`,
    glowSoft: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.10)`,
    surface: rgbToHex(surfaceRgb.r, surfaceRgb.g, surfaceRgb.b),
    border: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.30)`,
    vinylRing: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.50)`,
    isMonochrome: false,
  };
}

/**
 * Extracts a representative dominant RGB color from RGBA canvas pixel data.
 * Prefers saturated chromatic tones over black/white borders or flat highlights.
 */
export function extractDominantRgbFromPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { r: number; g: number; b: number } {
  const bucketCount = 12;
  const buckets = Array.from({ length: bucketCount }, () => ({
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
  }));

  let neutralWeight = 0;
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;

  const padX = width >= 24 ? 3 : 0;
  const padY = height >= 24 ? 3 : 0;

  for (let y = padY; y < height - padY; y += 1) {
    for (let x = padX; x < width - padX; x += 1) {
      const idx = (y * width + x) * 4;
      const a = pixels[idx + 3];
      if (a < 180) continue;

      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const { h, s, l } = rgbToHsl(r, g, b);

      // Skip near-black and near-white background pixels
      if (l < 0.08 || l > 0.91) continue;

      const lumBoost = 1 - Math.abs(l - 0.48) * 1.4;
      if (s < 0.14) {
        const w = Math.max(0.1, lumBoost);
        neutralWeight += w;
        neutralR += r * w;
        neutralG += g * w;
        neutralB += b * w;
        continue;
      }

      const bucketIdx = Math.floor(((h % 360) + 360) % 360 / (360 / bucketCount)) % bucketCount;
      // Bias strongly toward vibrant album identity hues
      const weight = (0.35 + s * 1.65) * Math.max(0.18, lumBoost);
      const bucket = buckets[bucketIdx];
      bucket.weight += weight;
      bucket.rSum += r * weight;
      bucket.gSum += g * weight;
      bucket.bSum += b * weight;
    }
  }

  let best = buckets[0];
  for (let i = 1; i < buckets.length; i += 1) {
    if (buckets[i].weight > best.weight) {
      best = buckets[i];
    }
  }

  if (best.weight > 0) {
    return {
      r: best.rSum / best.weight,
      g: best.gSum / best.weight,
      b: best.bSum / best.weight,
    };
  }

  if (neutralWeight > 0) {
    return {
      r: neutralR / neutralWeight,
      g: neutralG / neutralWeight,
      b: neutralB / neutralWeight,
    };
  }

  return { r: 140, g: 146, b: 156 };
}

/**
 * Builds a stable cache key tied to both album identity and artwork URL so
 * replacing custom artwork invalidates any previously cached palette.
 */
export function makeAtmosphereSourceKey(album: AlbumRecord): string {
  const art = album.artworkUrl?.trim() || album.musicbrainzReleaseId || 'none';
  // Keep data URLs compact in localStorage keys by hashing content tail/length
  const artToken = isCustomArtworkDataUrl(art)
    ? `custom:${art.length}:${art.slice(-24)}`
    : art;
  return `${album.musicbrainzReleaseGroupId}::${artToken}`;
}

/**
 * Selects the most recently logged album from actual gym visits.
 * - Sorted by sessionDate DESC, then updatedAt DESC
 * - Skips "None" days (logs.length === 0) so silent days preserve the last album atmosphere
 * - Counts both completed and partial album logs
 * - Never triggered by unlogged/searched/browsed albums
 */
export function findAtmosphereAlbum(sessions: GymSessionRecord[]): AtmosphereTarget | null {
  if (!sessions.length) return null;

  const sorted = [...sessions].sort((a, b) => {
    if (a.sessionDate !== b.sessionDate) {
      return a.sessionDate < b.sessionDate ? 1 : -1;
    }
    return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  });

  for (const session of sorted) {
    if (!session.logs || session.logs.length === 0) {
      // Quiet "None" visit: do not overwrite the last valid album atmosphere
      continue;
    }
    const sortedLogs = [...session.logs].sort((a, b) => {
      if (a.createdAt !== b.createdAt) {
        return a.createdAt < b.createdAt ? 1 : -1;
      }
      if (a.sortOrder !== b.sortOrder) {
        return b.sortOrder - a.sortOrder;
      }
      return b.id - a.id;
    });
    const latest = sortedLogs[0]?.album;
    if (latest) {
      return {
        album: latest,
        sessionDate: session.sessionDate,
        sourceKey: makeAtmosphereSourceKey(latest),
      };
    }
  }

  return null;
}

export function loadAdaptiveThemeEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(ADAPTIVE_THEME_PREF_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveAdaptiveThemeEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ADAPTIVE_THEME_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

interface PaletteCacheMap {
  order: string[];
  entries: Record<string, AlbumAtmospherePalette>;
}

function readPaletteCache(): PaletteCacheMap {
  if (typeof window === 'undefined') return { order: [], entries: {} };
  try {
    const raw = window.localStorage.getItem(PALETTE_CACHE_KEY);
    if (!raw) return { order: [], entries: {} };
    const parsed = JSON.parse(raw) as Partial<PaletteCacheMap>;
    if (!parsed || typeof parsed !== 'object' || !parsed.entries) {
      return { order: [], entries: {} };
    }
    return {
      order: Array.isArray(parsed.order) ? parsed.order : Object.keys(parsed.entries),
      entries: parsed.entries,
    };
  } catch {
    return { order: [], entries: {} };
  }
}

export function getCachedPalette(sourceKey: string): AlbumAtmospherePalette | null {
  const cache = readPaletteCache();
  return cache.entries[sourceKey] ?? null;
}

export function saveCachedPalette(palette: AlbumAtmospherePalette): void {
  if (typeof window === 'undefined') return;
  try {
    const cache = readPaletteCache();
    const nextOrder = [palette.sourceKey, ...cache.order.filter((k) => k !== palette.sourceKey)];
    const nextEntries: Record<string, AlbumAtmospherePalette> = {
      ...cache.entries,
      [palette.sourceKey]: palette,
    };
    while (nextOrder.length > MAX_CACHED_PALETTES) {
      const evicted = nextOrder.pop();
      if (evicted) delete nextEntries[evicted];
    }
    window.localStorage.setItem(
      PALETTE_CACHE_KEY,
      JSON.stringify({ order: nextOrder, entries: nextEntries }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function sampleImageToPalette(
  url: string,
  sourceKey: string,
  signal?: AbortSignal,
): Promise<AlbumAtmospherePalette | null> {
  return new Promise((resolve) => {
    if (signal?.aborted || typeof document === 'undefined') {
      resolve(null);
      return;
    }

    const img = new Image();
    img.decoding = 'async';
    if (!isCustomArtworkDataUrl(url)) {
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
    }

    let settled = false;
    const finish = (result: AlbumAtmospherePalette | null) => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => finish(null);
    signal?.addEventListener('abort', onAbort, { once: true });

    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const imageData = ctx.getImageData(0, 0, size, size);
        const rgb = extractDominantRgbFromPixels(imageData.data, size, size);
        finish(buildAtmospherePaletteFromRgb(rgb.r, rgb.g, rgb.b, sourceKey));
      } catch {
        // Canvas tainted by CORS or decoding error; gracefully fall back
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = url;
  });
}

export async function extractPaletteFromArtwork(
  album: AlbumRecord,
  signal?: AbortSignal,
): Promise<AlbumAtmospherePalette | null> {
  const sourceKey = makeAtmosphereSourceKey(album);
  const cached = getCachedPalette(sourceKey);
  if (cached) return cached;

  const candidates = getArtworkCandidates({
    artworkUrl: album.artworkUrl,
    releaseGroupId: album.musicbrainzReleaseGroupId,
    releaseId: album.musicbrainzReleaseId,
    preferSize: '500',
  });

  if (candidates.length === 0) return null;

  for (const url of candidates.slice(0, 2)) {
    if (signal?.aborted) return null;
    const palette = await sampleImageToPalette(url, sourceKey, signal);
    if (palette) {
      saveCachedPalette(palette);
      return palette;
    }
  }

  return null;
}

const ATMO_VAR_NAMES = [
  '--atmo-accent',
  '--atmo-muted',
  '--atmo-glow',
  '--atmo-glow-soft',
  '--atmo-surface',
  '--atmo-border',
  '--atmo-vinyl-ring',
] as const;

export function applyAtmosphereCssVars(palette: AlbumAtmospherePalette | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!palette) {
    for (const name of ATMO_VAR_NAMES) {
      root.style.removeProperty(name);
    }
    root.dataset.atmoActive = 'false';
    return;
  }

  root.style.setProperty('--atmo-accent', palette.accent);
  root.style.setProperty('--atmo-muted', palette.muted);
  root.style.setProperty('--atmo-glow', palette.glow);
  root.style.setProperty('--atmo-glow-soft', palette.glowSoft);
  root.style.setProperty('--atmo-surface', palette.surface);
  root.style.setProperty('--atmo-border', palette.border);
  root.style.setProperty('--atmo-vinyl-ring', palette.vinylRing);
  root.dataset.atmoActive = 'true';
}
