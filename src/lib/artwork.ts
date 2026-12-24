export type CoverArtSize = '1200' | '500' | 'full';

export const MAX_CUSTOM_ARTWORK_INPUT_BYTES = 10 * 1024 * 1024; // 10 MB raw upload limit
export const MAX_CUSTOM_ARTWORK_ENCODED_BYTES = 750 * 1024; // 750 KB processed binary limit (~1 MB base64)
export const MAX_CUSTOM_ARTWORK_BASE64_CHARS = 1_050_000;
export const CUSTOM_ARTWORK_TARGET_MAX_DIM = 1200;

export const ALLOWED_ARTWORK_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedArtworkMimeType = (typeof ALLOWED_ARTWORK_MIME_TYPES)[number];

const CAA_URL_RE = /^https:\/\/(?:coverartarchive\.org|(?:[a-z0-9-]+\.)?archive\.org)\//i;
const SPOTIFY_ART_URL_RE = /^https:\/\/i\.scdn\.co\/image\/[a-z0-9]+$/i;
const ITUNES_ART_URL_RE = /^https:\/\/is\d+-ssl\.mzstatic\.com\/image\/thumb\//i;
const ITUNES_SIZE_SUFFIX_RE = /\/\d+x\d+bb(?:-\d+)?\.(jpg|jpeg|png|webp)$/i;
const CAA_THUMB_SUFFIX_RE = /\/front(?:-(?:250|500|1200|small|large))?(?=($|\?|#))/i;
const CUSTOM_DATA_URL_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const MB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPOTIFY_ALBUM_KEY_RE = /^spotify:album:([A-Za-z0-9]{10,40})$/;
const ITUNES_ALBUM_KEY_RE = /^itunes:album:(\d{4,20})$/;

export function isMusicBrainzUuid(id: string | null | undefined): boolean {
  if (!id) return false;
  return MB_UUID_RE.test(id.trim());
}

export function isSpotifyAlbumKey(id: string | null | undefined): boolean {
  if (!id) return false;
  return SPOTIFY_ALBUM_KEY_RE.test(id.trim());
}

export function isItunesAlbumKey(id: string | null | undefined): boolean {
  if (!id) return false;
  return ITUNES_ALBUM_KEY_RE.test(id.trim());
}

export function isValidAlbumKey(id: string | null | undefined): boolean {
  return isMusicBrainzUuid(id) || isSpotifyAlbumKey(id) || isItunesAlbumKey(id);
}

export function parseAlbumSource(id: string | null | undefined): {
  provider: 'spotify' | 'itunes' | 'musicbrainz';
  label: string;
  providerId: string;
  externalUrl: string | null;
} {
  const trimmed = (id ?? '').trim();
  const sp = SPOTIFY_ALBUM_KEY_RE.exec(trimmed);
  if (sp) {
    return {
      provider: 'spotify',
      label: 'Spotify',
      providerId: sp[1],
      externalUrl: `https://open.spotify.com/album/${encodeURIComponent(sp[1])}`,
    };
  }
  const it = ITUNES_ALBUM_KEY_RE.exec(trimmed);
  if (it) {
    return {
      provider: 'itunes',
      label: 'Apple Music',
      providerId: it[1],
      externalUrl: `https://music.apple.com/album/id${encodeURIComponent(it[1])}`,
    };
  }
  return {
    provider: 'musicbrainz',
    label: 'MusicBrainz',
    providerId: trimmed,
    externalUrl: isMusicBrainzUuid(trimmed)
      ? `https://musicbrainz.org/release-group/${encodeURIComponent(trimmed)}`
      : null,
  };
}

export function buildCoverArtUrl(
  kind: 'release-group' | 'release',
  id: string,
  size: CoverArtSize = '1200',
): string {
  const safeId = encodeURIComponent(id);
  const suffix = size === 'full' ? 'front' : `front-${size}`;
  return `https://coverartarchive.org/${kind}/${safeId}/${suffix}`;
}

export function isCoverArtArchiveUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return CAA_URL_RE.test(url.trim());
}

export function isSpotifyArtworkUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return SPOTIFY_ART_URL_RE.test(url.trim());
}

export function isItunesArtworkUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return ITUNES_ART_URL_RE.test(url.trim());
}

export function upgradeItunesArtworkUrl(
  url: string,
  targetSize: '1200' | '1000' | '600' | '300' = '1200',
): string {
  const trimmed = url.trim().replace(/^http:\/\//i, 'https://');
  if (!isItunesArtworkUrl(trimmed)) return trimmed;
  if (ITUNES_SIZE_SUFFIX_RE.test(trimmed)) {
    return trimmed.replace(ITUNES_SIZE_SUFFIX_RE, `/${targetSize}x${targetSize}bb.$1`);
  }
  return trimmed;
}

export function isCustomArtworkDataUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.length <= MAX_CUSTOM_ARTWORK_BASE64_CHARS && CUSTOM_DATA_URL_RE.test(trimmed)
  );
}

export function isSafeArtworkUrl(url: string | null | undefined): boolean {
  return (
    isCoverArtArchiveUrl(url) ||
    isSpotifyArtworkUrl(url) ||
    isItunesArtworkUrl(url) ||
    isCustomArtworkDataUrl(url)
  );
}

/**
 * Upgrades legacy Cover Art Archive thumbnails (250px/500px/small/large) or iTunes
 * thumbnail URLs to the requested resolution. Custom data URLs and Spotify URLs
 * are returned unchanged.
 */
export function upgradeCoverArtUrl(
  url: string,
  targetSize: '1200' | '500' = '1200',
): string {
  const trimmed = url.trim();
  if (isCustomArtworkDataUrl(trimmed)) return trimmed;
  if (isItunesArtworkUrl(trimmed)) {
    return upgradeItunesArtworkUrl(trimmed, targetSize === '1200' ? '1200' : '600');
  }
  if (isSpotifyArtworkUrl(trimmed)) return trimmed;
  if (!isCoverArtArchiveUrl(trimmed)) return trimmed;

  // Rewrite http:// archive links to https:// (never downgrade)
  const httpsUrl = trimmed.replace(/^http:\/\//i, 'https://');

  if (CAA_THUMB_SUFFIX_RE.test(httpsUrl)) {
    return httpsUrl.replace(CAA_THUMB_SUFFIX_RE, `/front-${targetSize}`);
  }

  // Handle direct archive.org item filename URLs like /19749612225-500.jpg -> -1200.jpg
  if (/-(?:250|500)\.(?:jpg|jpeg|png)$/i.test(httpsUrl)) {
    return httpsUrl.replace(/-(?:250|500)(\.(?:jpg|jpeg|png))$/i, `-${targetSize}$1`);
  }

  return httpsUrl;
}

export interface ArtworkCandidateOptions {
  artworkUrl?: string | null;
  releaseGroupId?: string | null;
  releaseId?: string | null;
  preferSize?: '1200' | '500';
}

/**
 * Produces an ordered, deduplicated list of safe artwork URLs.
 * - Custom artwork always takes highest priority.
 * - Apple iTunes artwork uses 1200x1200bb (display) or 300/600px (compact search rows).
 * - Spotify artwork uses the verified i.scdn.co image URL directly.
 * - MusicBrainz/CAA entries only construct Cover Art Archive URLs for valid UUIDs.
 */
export function getArtworkCandidates({
  artworkUrl,
  releaseGroupId,
  releaseId,
  preferSize = '1200',
}: ArtworkCandidateOptions): string[] {
  const urls: string[] = [];
  const pushUnique = (url: string | null | undefined) => {
    if (!url || urls.includes(url)) return;
    urls.push(url);
  };
  const validMbRg = isMusicBrainzUuid(releaseGroupId);
  const validMbRel = isMusicBrainzUuid(releaseId);

  if (isCustomArtworkDataUrl(artworkUrl)) {
    pushUnique(artworkUrl!.trim());
    if (validMbRg && releaseGroupId) {
      pushUnique(buildCoverArtUrl('release-group', releaseGroupId, preferSize));
    }
    return urls;
  }

  if (isItunesArtworkUrl(artworkUrl)) {
    if (preferSize === '500') {
      pushUnique(upgradeItunesArtworkUrl(artworkUrl!, '300'));
      pushUnique(upgradeItunesArtworkUrl(artworkUrl!, '600'));
      pushUnique(artworkUrl!.trim());
    } else {
      pushUnique(upgradeItunesArtworkUrl(artworkUrl!, '1200'));
      pushUnique(upgradeItunesArtworkUrl(artworkUrl!, '1000'));
      pushUnique(upgradeItunesArtworkUrl(artworkUrl!, '600'));
    }
    return urls;
  }

  if (isSpotifyArtworkUrl(artworkUrl)) {
    pushUnique(artworkUrl!.trim());
    return urls;
  }

  if (isCoverArtArchiveUrl(artworkUrl)) {
    pushUnique(upgradeCoverArtUrl(artworkUrl!, preferSize));
  }

  if (validMbRg && releaseGroupId) {
    pushUnique(buildCoverArtUrl('release-group', releaseGroupId, preferSize));
  }

  if (validMbRel && releaseId) {
    pushUnique(buildCoverArtUrl('release', releaseId, preferSize));
  }

  if (preferSize === '1200') {
    // Fallback to original image URL only when the 1200px thumbnail endpoint fails
    if (validMbRg && releaseGroupId) {
      pushUnique(buildCoverArtUrl('release-group', releaseGroupId, 'full'));
    }
    if (validMbRel && releaseId) {
      pushUnique(buildCoverArtUrl('release', releaseId, 'full'));
    }
    if (validMbRg && releaseGroupId) {
      pushUnique(buildCoverArtUrl('release-group', releaseGroupId, '500'));
    }
    if (validMbRel && releaseId) {
      pushUnique(buildCoverArtUrl('release', releaseId, '500'));
    }
  } else {
    if (validMbRg && releaseGroupId) {
      pushUnique(buildCoverArtUrl('release-group', releaseGroupId, '1200'));
    }
    if (validMbRel && releaseId) {
      pushUnique(buildCoverArtUrl('release', releaseId, '1200'));
    }
  }

  return urls;
}

export interface ProcessedCustomArtwork {
  dataUrl: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  mimeType: AllowedArtworkMimeType;
  byteLength: number;
  wasResized: boolean;
}

function approxDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The selected file could not be decoded as an image.'));
    img.src = src;
  });
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: AllowedArtworkMimeType,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Validates and prepares a user-selected cover image (JPG, PNG, or WebP).
 * - Preserves exact aspect ratio.
 * - Downscales cleanly only if larger than 1200px on its longest side.
 * - Never upscales small images.
 */
export async function processCustomArtworkFile(file: File): Promise<ProcessedCustomArtwork> {
  if (!ALLOWED_ARTWORK_MIME_TYPES.includes(file.type as AllowedArtworkMimeType)) {
    throw new Error('Please choose a JPG, PNG, or WebP image.');
  }

  if (file.size <= 0) {
    throw new Error('The selected image file is empty.');
  }

  if (file.size > MAX_CUSTOM_ARTWORK_INPUT_BYTES) {
    throw new Error('Please choose an image smaller than 10 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const originalWidth = img.naturalWidth;
    const originalHeight = img.naturalHeight;

    if (!originalWidth || !originalHeight) {
      throw new Error('Could not read image dimensions. Please choose another image.');
    }

    const maxSide = Math.max(originalWidth, originalHeight);
    const scale = maxSide > CUSTOM_ARTWORK_TARGET_MAX_DIM ? CUSTOM_ARTWORK_TARGET_MAX_DIM / maxSide : 1;
    const targetWidth = Math.max(1, Math.round(originalWidth * scale));
    const targetHeight = Math.max(1, Math.round(originalHeight * scale));
    const wasResized = scale < 1;

    // If the original file is already within budget and dimension limit, preserve it untouched
    if (!wasResized && file.size <= MAX_CUSTOM_ARTWORK_ENCODED_BYTES) {
      const originalDataUrl = await readBlobAsDataUrl(file);
      if (isCustomArtworkDataUrl(originalDataUrl)) {
        return {
          dataUrl: originalDataUrl,
          width: originalWidth,
          height: originalHeight,
          originalWidth,
          originalHeight,
          mimeType: file.type as AllowedArtworkMimeType,
          byteLength: file.size,
          wasResized: false,
        };
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Your browser could not process this image.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    // Prefer WebP for crisp detail at small file size; fall back to JPEG cleanly
    const mimeCandidates: AllowedArtworkMimeType[] =
      file.type === 'image/png'
        ? ['image/webp', 'image/png', 'image/jpeg']
        : ['image/webp', 'image/jpeg'];
    const qualities = [0.9, 0.84, 0.78, 0.7];

    for (const mime of mimeCandidates) {
      if (mime === 'image/png') {
        const blob = await encodeCanvas(canvas, mime);
        if (blob && blob.size <= MAX_CUSTOM_ARTWORK_ENCODED_BYTES) {
          const dataUrl = await readBlobAsDataUrl(blob);
          if (isCustomArtworkDataUrl(dataUrl)) {
            return {
              dataUrl,
              width: targetWidth,
              height: targetHeight,
              originalWidth,
              originalHeight,
              mimeType: mime,
              byteLength: approxDataUrlBytes(dataUrl),
              wasResized,
            };
          }
        }
        continue;
      }

      for (const quality of qualities) {
        const blob = await encodeCanvas(canvas, mime, quality);
        if (!blob) break;
        if (blob.type !== mime) break; // Browser doesn't support encoding this MIME (e.g., WebP)
        if (blob.size <= MAX_CUSTOM_ARTWORK_ENCODED_BYTES) {
          const dataUrl = await readBlobAsDataUrl(blob);
          if (isCustomArtworkDataUrl(dataUrl)) {
            return {
              dataUrl,
              width: targetWidth,
              height: targetHeight,
              originalWidth,
              originalHeight,
              mimeType: mime,
              byteLength: approxDataUrlBytes(dataUrl),
              wasResized,
            };
          }
        }
      }
    }

    throw new Error(
      'This image is too complex to compress under the storage limit. Try a slightly smaller JPG or WebP cover.',
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatResolutionLabel(
  width: number,
  height: number,
  isCustom: boolean,
): string {
  const base = `${width} × ${height} px`;
  if (isCustom) return `Custom · ${base}`;
  if (Math.max(width, height) < 600) return `${base} · Low-res source`;
  return base;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
