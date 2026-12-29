import { useEffect, useMemo, useState } from 'react';
import {
  applyAtmosphereCssVars,
  extractPaletteFromArtwork,
  findAtmosphereAlbum,
  getCachedPalette,
  loadAdaptiveThemeEnabled,
  saveAdaptiveThemeEnabled,
  type AlbumAtmospherePalette,
  type AtmosphereTarget,
} from '../lib/albumTheme.ts';
import type { GymSessionRecord } from '../types.ts';

export interface AlbumAtmosphereState {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
  target: AtmosphereTarget | null;
  palette: AlbumAtmospherePalette | null;
}

/**
 * Manages DiscLog's Dynamic Album Atmosphere feature:
 * extracts and caches a dark-compatible ambient palette solely from the
 * most recently logged album artwork, ignoring quiet "None" days.
 */
export function useAlbumAtmosphere(sessions: GymSessionRecord[]): AlbumAtmosphereState {
  const [enabled, setEnabledState] = useState<boolean>(() => loadAdaptiveThemeEnabled());
  const [palette, setPalette] = useState<AlbumAtmospherePalette | null>(null);

  const target = useMemo(() => findAtmosphereAlbum(sessions), [sessions]);

  const setEnabled = (next: boolean) => {
    setEnabledState(next);
    saveAdaptiveThemeEnabled(next);
    if (!next) {
      applyAtmosphereCssVars(null);
    }
  };

  useEffect(() => {
    if (!enabled || !target) {
      setPalette(null);
      applyAtmosphereCssVars(null);
      return;
    }

    // Apply immediately from cache when available to avoid flicker
    const cached = getCachedPalette(target.sourceKey);
    if (cached) {
      setPalette(cached);
      applyAtmosphereCssVars(cached);
      return;
    }

    const controller = new AbortController();
    void extractPaletteFromArtwork(target.album, controller.signal).then((extracted) => {
      if (controller.signal.aborted) return;
      if (extracted) {
        setPalette(extracted);
        applyAtmosphereCssVars(extracted);
      } else {
        setPalette(null);
        applyAtmosphereCssVars(null);
      }
    });

    return () => {
      controller.abort();
    };
  }, [enabled, target?.sourceKey, target?.album]);

  return {
    enabled,
    setEnabled,
    target,
    palette: enabled ? palette : null,
  };
}
