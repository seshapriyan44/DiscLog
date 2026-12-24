import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, Loader2, RotateCcw, Upload, X } from 'lucide-react';
import {
  formatByteSize,
  processCustomArtworkFile,
  type ProcessedCustomArtwork,
} from '../lib/artwork.ts';

interface ReplaceArtworkModalProps {
  open: boolean;
  albumTitle: string;
  artistName: string;
  hasCustomArtwork: boolean;
  onClose: () => void;
  onSaveCustomArtwork: (dataUrl: string) => Promise<void>;
  onResetToArchive: () => Promise<void>;
}

export const ReplaceArtworkModal: React.FC<ReplaceArtworkModalProps> = ({
  open,
  albumTitle,
  artistName,
  hasCustomArtwork,
  onClose,
  onSaveCustomArtwork,
  onResetToArchive,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  const [preview, setPreview] = useState<ProcessedCustomArtwork | null>(null);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBusy = processing || saving || resetting;

  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setError(null);
    lastFocusedRef.current = document.activeElement as HTMLElement | null;

    const prevOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusyRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      lastFocusedRef.current?.focus?.();
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setProcessing(true);
    try {
      const processed = await processCustomArtworkFile(file);
      setPreview(processed);
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Could not process the selected image.');
    } finally {
      setProcessing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSave = async () => {
    if (!preview || isBusy) return;
    setError(null);
    setSaving(true);
    try {
      await onSaveCustomArtwork(preview.dataUrl);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save custom cover.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (isBusy) return;
    setError(null);
    setResetting(true);
    try {
      await onResetToArchive();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset cover artwork.');
    } finally {
      setResetting(false);
    }
  };

  const isNonSquare =
    preview &&
    Math.abs(preview.width / preview.height - 1) > 0.08;
  const isLowRes =
    preview && Math.max(preview.originalWidth, preview.originalHeight) < 600;

  return createPortal(
    <div
      className="settings-backdrop-in fixed inset-0 z-[120] flex items-end justify-center bg-[#0B0B0A]/80 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-[3px] sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-artwork-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="settings-panel-in flex max-h-full w-full max-w-md flex-col overflow-hidden border border-[#F0EDE6]/[0.18] bg-[#121210] shadow-[0_24px_64px_rgba(0,0,0,0.75)] sm:max-h-[min(88dvh,720px)]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#F0EDE6]/[0.12] px-5 py-4">
          <div className="min-w-0">
            <h2
              id="replace-artwork-title"
              className="type-display text-lg font-bold text-[#F0EDE6]"
            >
              Replace album cover
            </h2>
            <p className="truncate font-mono text-[11px] text-[#9B9991]">
              {albumTitle} · {artistName}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close artwork dialog"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center border border-[#F0EDE6]/[0.14] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/35 hover:text-[#F0EDE6] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null)}
            className="sr-only"
          />

          {preview ? (
            <div className="space-y-3">
              <div className="mx-auto aspect-square w-full max-w-[240px] overflow-hidden border border-[#F0EDE6]/[0.18] bg-[#0B0B0A]">
                <img
                  src={preview.dataUrl}
                  alt={`Preview cover for ${albumTitle}`}
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#F0EDE6]/[0.1] py-2.5 font-mono text-[11px] text-[#9B9991] tabular-nums">
                <span>
                  {preview.width} × {preview.height} px
                  {preview.wasResized ? ` (from ${preview.originalWidth}×${preview.originalHeight})` : ''}
                </span>
                <span>{formatByteSize(preview.byteLength)}</span>
              </div>

              {isLowRes && (
                <p className="border border-amber-400/35 bg-amber-950/25 px-3 py-2 text-xs text-amber-200">
                  This image is smaller than 600 px. DiscLog keeps its original dimensions without upscaling.
                </p>
              )}

              {isNonSquare && (
                <p className="border border-[#F0EDE6]/[0.14] bg-[#0B0B0A]/60 px-3 py-2 text-xs text-[#9B9991]">
                  Non-square image detected. It will fill the square vinyl sleeve without stretching or distortion.
                </p>
              )}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isBusy}
                className="type-condensed inline-flex min-h-[42px] w-full items-center justify-center gap-2 border border-[#F0EDE6]/[0.18] px-4 text-xs font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] hover:text-[#C9F23D] disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Choose a different image</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isBusy}
              className="flex min-h-[210px] w-full flex-col items-center justify-center gap-3 border border-dashed border-[#F0EDE6]/[0.24] bg-[#0B0B0A]/45 px-6 py-8 text-center transition-colors hover:border-[#C9F23D] hover:bg-[#161613] disabled:opacity-60"
            >
              {processing ? (
                <>
                  <Loader2 className="h-6 w-6 animate-spin text-[#C9F23D]" />
                  <span className="font-mono text-xs text-[#9B9991]">Preparing image…</span>
                </>
              ) : (
                <>
                  <Upload className="h-6 w-6 text-[#C9F23D]" strokeWidth={1.75} />
                  <div className="space-y-1">
                    <span className="block font-display text-sm font-bold text-[#F0EDE6]">
                      Select cover from device
                    </span>
                    <span className="block font-mono text-[11px] text-[#9B9991]">
                      JPG, PNG, or WebP · Up to 10 MB · Best around 1000 × 1000 px
                    </span>
                  </div>
                </>
              )}
            </button>
          )}

          <p className="text-xs leading-relaxed text-[#9B9991]">
            Custom covers stay attached to this album, override automatic artwork, and are never
            overwritten when refreshing metadata. Larger files are scaled down cleanly to 1200 px
            without cropping; smaller files are never upscaled.
          </p>

          {error && (
            <div
              className="border border-red-500/40 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-200"
              role="alert"
            >
              {error}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex shrink-0 flex-col gap-2.5 border-t border-[#F0EDE6]/[0.12] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          {hasCustomArtwork ? (
            <button
              type="button"
              onClick={() => void handleReset()}
              disabled={isBusy}
              className="type-condensed inline-flex min-h-[42px] items-center justify-center gap-1.5 border border-[#F0EDE6]/[0.18] px-3.5 text-xs font-semibold text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6] disabled:opacity-50"
            >
              {resetting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              <span>Reset to archive cover</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="type-condensed inline-flex min-h-[42px] items-center justify-center border border-[#F0EDE6]/[0.16] px-4 text-xs font-semibold text-[#9B9991] transition-colors hover:text-[#F0EDE6] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!preview || isBusy}
              className="type-condensed inline-flex min-h-[42px] items-center justify-center gap-2 bg-[#C9F23D] px-5 text-xs font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] disabled:opacity-45"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? 'Saving…' : 'Save cover'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
