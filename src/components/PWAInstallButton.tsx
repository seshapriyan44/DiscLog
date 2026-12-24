import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-flex h-9 items-center justify-center gap-1.5 border border-[#F0EDE6]/[0.14] px-2.5 text-xs font-medium text-[#F0EDE6] transition-colors hover:border-[#C9F23D] whitespace-nowrap shrink-0'
            : 'inline-flex min-h-[40px] w-full items-center gap-2.5 border border-[#F0EDE6]/[0.14] px-3 py-2 text-xs font-medium text-[#F0EDE6] transition-colors hover:border-[#C9F23D] whitespace-nowrap shrink-0'
        }
        title="Install DiscLog"
      >
        <Download className="h-3.5 w-3.5 text-[#C9F23D]" />
        {!compact && <span>Install App</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'inline-flex h-9 items-center justify-center gap-1.5 border border-[#F0EDE6]/[0.14] px-2.5 text-xs font-medium text-[#F0EDE6] transition-colors hover:border-[#C9F23D] whitespace-nowrap shrink-0'
              : 'inline-flex min-h-[40px] w-full items-center gap-2.5 border border-[#F0EDE6]/[0.14] px-3 py-2 text-xs font-medium text-[#F0EDE6] transition-colors hover:border-[#C9F23D] whitespace-nowrap shrink-0'
          }
          title="Install on iPhone or iPad"
        >
          <Download className="h-3.5 w-3.5 text-[#C9F23D]" />
          {!compact && <span>Add to Home</span>}
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              className="settings-backdrop-in fixed inset-0 z-[120] flex items-end justify-center bg-black/80 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
            >
            <div className="w-full max-w-sm border border-[#F0EDE6]/[0.2] bg-[#121210] p-6">
              <div className="flex items-start justify-between gap-4 border-b border-[#F0EDE6]/[0.12] pb-4">
                <h3
                  id="ios-install-title"
                  className="type-display text-lg font-bold text-[#F0EDE6]"
                >
                  Install on iPhone or iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="inline-flex h-8 w-8 items-center justify-center border border-[#F0EDE6]/[0.14] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6]"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-3 text-sm leading-relaxed text-[#9B9991]">
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-[#C9F23D] tabular-nums">01</span>
                  <span>
                    Tap the{' '}
                    <span className="inline-flex items-center gap-1 font-semibold text-[#F0EDE6]">
                      Share <Share className="inline h-3.5 w-3.5" />
                    </span>{' '}
                    button in Safari.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-[#C9F23D] tabular-nums">02</span>
                  <span>
                    Choose <span className="font-semibold text-[#F0EDE6]">Add to Home Screen</span>.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs text-[#C9F23D] tabular-nums">03</span>
                  <span>Tap Add to launch DiscLog in full-screen standalone mode.</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="type-condensed mt-6 min-h-[44px] w-full bg-[#C9F23D] px-4 py-2.5 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E]"
              >
                Got it
              </button>
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  }

  return null;
};
