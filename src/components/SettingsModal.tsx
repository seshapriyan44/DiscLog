import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudUpload,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { signInWithEmail, signInWithGoogle, signUpWithEmail } from '../lib/firebase.ts';
import { friendlyAuthError } from '../lib/authErrors.ts';
import type { AlbumAtmospherePalette, AtmosphereTarget } from '../lib/albumTheme.ts';
import type { ProfileRecord } from '../types.ts';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  authUser: User | null;
  profile: ProfileRecord | null;
  guestDisplayName: string;
  guestSessionCount: number;
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  onSaveGuestName: (name: string) => Promise<void>;
  onSaveCloudName: (name: string) => Promise<void>;
  onSyncNow: () => void;
  onTriggerGuestMigration: () => void;
  onSignOut: () => Promise<void>;
  adaptiveThemeEnabled: boolean;
  onToggleAdaptiveTheme: (enabled: boolean) => void;
  atmosphereTarget: AtmosphereTarget | null;
  atmospherePalette: AlbumAtmospherePalette | null;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  authUser,
  profile,
  guestDisplayName,
  guestSessionCount,
  isOnline,
  pendingCount,
  isSyncing,
  onSaveGuestName,
  onSaveCloudName,
  onSyncNow,
  onTriggerGuestMigration,
  onSignOut,
  adaptiveThemeEnabled,
  onToggleAdaptiveTheme,
  atmosphereTarget,
  atmospherePalette,
}) => {
  const committedName = authUser
    ? profile?.displayName || authUser.displayName || ''
    : guestDisplayName;

  const [nameDraft, setNameDraft] = useState(committedName);
  const [savingName, setSavingName] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const [googleBusy, setGoogleBusy] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [registerName, setRegisterName] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [backdropHint, setBackdropHint] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);

  const hasUnsavedChanges =
    nameDraft.trim() !== committedName.trim() ||
    email.trim().length > 0 ||
    password.length > 0 ||
    registerName.trim().length > 0;

  const isBusy = savingName || googleBusy || emailBusy;

  const onCloseRef = useRef(onClose);
  const isBusyRef = useRef(isBusy);
  useEffect(() => {
    onCloseRef.current = onClose;
    isBusyRef.current = isBusy;
  }, [onClose, isBusy]);

  useEffect(() => {
    if (open) {
      setNameDraft(committedName);
      setSavedNotice(false);
      setNameError(null);
      setAuthError(null);
      setBackdropHint(false);
    }
  }, [open, committedName]);

  useEffect(() => {
    if (!open) return;

    lastFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    const focusTimer = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!isBusyRef.current) onCloseRef.current();
        return;
      }

      if (event.key === 'Tab') {
        const panel = panelRef.current;
        if (!panel) return;
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || !panel.contains(active) || active === first) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (!active || !panel.contains(active) || active === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.cancelAnimationFrame(focusTimer);
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
      document.removeEventListener('keydown', handleKeyDown);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.paddingRight = prevBodyPaddingRight;
      if (lastFocusedRef.current && document.body.contains(lastFocusedRef.current)) {
        lastFocusedRef.current.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const handleBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (isBusy) return;
    if (hasUnsavedChanges) {
      setBackdropHint(true);
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = window.setTimeout(() => setBackdropHint(false), 2600);
      return;
    }
    onClose();
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.trim();
    if (!cleaned) return;
    setSavingName(true);
    setSavedNotice(false);
    setNameError(null);
    try {
      if (authUser) {
        await onSaveCloudName(cleaned);
      } else {
        await onSaveGuestName(cleaned);
      }
      setSavedNotice(true);
      setBackdropHint(false);
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : 'Could not update display name.');
    } finally {
      setSavingName(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(friendlyAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setEmailBusy(true);
    try {
      if (emailMode === 'signup') {
        await signUpWithEmail(email.trim(), password, registerName.trim() || guestDisplayName);
      } else {
        await signInWithEmail(email.trim(), password);
      }
      setEmail('');
      setPassword('');
      setRegisterName('');
    } catch (err) {
      setAuthError(friendlyAuthError(err));
    } finally {
      setEmailBusy(false);
    }
  };

  return createPortal(
    <div
      onMouseDown={handleBackdropClick}
      className="settings-backdrop-in fixed inset-0 z-[120] flex items-end justify-center bg-black/80 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        ref={panelRef}
        className="laptop-modal-panel settings-panel-in flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.16] bg-[#141414] shadow-[0_24px_80px_rgba(0,0,0,0.78)] sm:max-h-[min(88dvh,760px)]"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#F5F5F2]/[0.10] bg-[#141414] px-5 pb-4 pt-5 sm:px-6">
          <div className="min-w-0">
            <div className="mb-3 flex items-center gap-2">
              <svg
                width="24"
                height="24"
                viewBox="0 0 512 512"
                aria-hidden="true"
                className="h-6 w-6 shrink-0"
              >
                <circle cx="256" cy="256" r="248" fill="#121210" />
                <circle cx="256" cy="256" r="245.5" fill="none" stroke="#2D2C28" strokeWidth="5" />
                <circle cx="256" cy="256" r="209" fill="none" stroke="#262521" strokeWidth="12.4" />
                <circle cx="256" cy="256" r="164.5" fill="none" stroke="#36352F" strokeWidth="6.2" />
                <circle cx="256" cy="256" r="114.5" fill="none" stroke="#C9F23D" strokeWidth="17.8" />
                <circle cx="256" cy="256" r="43.6" fill="#C9F23D" />
                <circle cx="256" cy="256" r="13.7" fill="#0B0B0A" />
              </svg>
              <span className="font-sans text-[17px] font-bold leading-none tracking-[-0.03em] text-[#F5F5F2]">
                DiscLog
              </span>
            </div>
            <h2
              id="settings-modal-title"
              className="type-display text-2xl font-medium text-[#F5F5F2]"
            >
              Settings &amp; Account
            </h2>
            <p className="mt-1 truncate font-mono text-[11px] text-[#A1A1AA]">
              {authUser ? authUser.email : 'Local guest archive'}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.14] text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2] disabled:opacity-50"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-5 sm:px-6">
          {backdropHint && (
            <div
              role="status"
              className="mb-4 rounded-[2px] border border-[#EAB308]/40 bg-[#1E1B10] px-3.5 py-2 font-mono text-[11px] text-[#FDE047]"
            >
              You have unsaved edits. Save them or press Close / Escape to dismiss.
            </div>
          )}

          <form
            onSubmit={(e) => void handleSaveName(e)}
            className="space-y-2.5 border-b border-[#F5F5F2]/[0.10] pb-5"
          >
            <label
              htmlFor="settings-display-name"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-[#A1A1AA]"
            >
              Display name
            </label>
            <div className="flex items-center gap-2">
              <input
                id="settings-display-name"
                type="text"
                required
                maxLength={80}
                value={nameDraft}
                onChange={(e) => {
                  setNameDraft(e.target.value);
                  if (nameError) setNameError(null);
                }}
                placeholder={authUser ? 'Your name' : 'Guest'}
                className="min-h-[44px] min-w-0 flex-1 rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909] px-3 text-sm text-[#F5F5F2] placeholder:text-[#71717A] focus:border-[#B7F000] focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingName || (Boolean(authUser) && !isOnline)}
                className="type-ui inline-flex min-h-[44px] min-w-[80px] shrink-0 items-center justify-center gap-1.5 rounded-[2px] border border-[#F5F5F2]/[0.18] bg-[#1C1C1C] px-3.5 text-xs font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] disabled:opacity-50"
              >
                {savingName ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : savedNotice ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#B7F000]" />
                    <span>Saved</span>
                  </>
                ) : (
                  <span>Save</span>
                )}
              </button>
            </div>
            {nameError && (
              <p
                role="alert"
                className="rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-3 py-2 text-xs text-[#F2CFC9]"
              >
                {nameError}
              </p>
            )}
          </form>

          {/* Adaptive Album Theme Preference */}
          <div className="border-b border-[#F5F5F2]/[0.10] py-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <label
                  htmlFor="adaptive-theme-toggle"
                  className="block type-display text-[17px] font-medium text-[#F5F5F2]"
                >
                  Adaptive Album Theme
                </label>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                  Let DiscLog&apos;s atmosphere adapt to the artwork of your latest logged album.
                </p>
              </div>
              <button
                id="adaptive-theme-toggle"
                type="button"
                role="switch"
                aria-checked={adaptiveThemeEnabled}
                onClick={() => onToggleAdaptiveTheme(!adaptiveThemeEnabled)}
                className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B7F000] ${
                  adaptiveThemeEnabled
                    ? 'border-[#B7F000] bg-[#B7F000]'
                    : 'border-[#F5F5F2]/25 bg-[#090909]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-5 w-5 transform rounded-full transition-transform ${
                    adaptiveThemeEnabled
                      ? 'translate-x-6 bg-[#090909]'
                      : 'translate-x-1 bg-[#A1A1AA]'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 flex items-center gap-2.5 font-mono text-[10px] text-[#A1A1AA]">
              <span
                aria-hidden="true"
                className="inline-block h-3 w-3 shrink-0 rounded-full border border-[#F5F5F2]/20 transition-colors"
                style={{
                  backgroundColor:
                    adaptiveThemeEnabled && atmospherePalette ? atmospherePalette.hex : '#B7F000',
                }}
              />
              <span className="truncate">
                {!adaptiveThemeEnabled
                  ? 'Standard black & lime active'
                  : atmosphereTarget && atmospherePalette
                    ? `Active mood: ${atmosphereTarget.album.title}`
                    : 'Standard black & lime fallback'}
              </span>
            </div>
          </div>

          {!authUser ? (
            <div className="mt-5 space-y-4">
              <div className="flex items-start gap-3 rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#090909] p-4">
                <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[#A1A1AA]" />
                <div className="text-[13px] leading-relaxed">
                  <p className="type-display font-medium text-[#F5F5F2]">Local guest mode active</p>
                  <p className="mt-1 text-[#A1A1AA]">
                    Your{' '}
                    <span className="font-mono text-[#F5F5F2] tabular-nums">
                      {guestSessionCount}
                    </span>{' '}
                    {guestSessionCount === 1 ? 'visit is' : 'visits are'} stored safely on this
                    device in IndexedDB and persist across refreshes and restarts. Sign in below
                    whenever you want cloud backup and sync across phone, tablet, and desktop.
                  </p>
                </div>
              </div>

              {authError && (
                <div
                  className="rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-3.5 py-2.5 text-xs leading-relaxed text-[#F2CFC9]"
                  role="alert"
                >
                  {authError}
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={googleBusy || emailBusy || !isOnline}
                className="type-ui flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-[2px] bg-[#B7F000] px-4 py-2.5 text-sm font-semibold text-[#090909] transition-colors hover:bg-[#C8F533] disabled:opacity-60"
              >
                {googleBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Cloud className="h-4 w-4" strokeWidth={2.2} />
                )}
                <span>{googleBusy ? 'Signing in…' : 'Sign in with Google to Sync'}</span>
              </button>

              <div className="border-t border-[#F5F5F2]/[0.09] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmailForm((prev) => !prev);
                    setAuthError(null);
                  }}
                  aria-expanded={showEmailForm}
                  className="flex min-h-[44px] w-full items-center justify-between text-xs font-medium text-[#A1A1AA] transition-colors hover:text-[#F5F5F2]"
                >
                  <span>Sign in or create account with email</span>
                  {showEmailForm ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>

                {showEmailForm && (
                  <form onSubmit={(e) => void handleEmailSubmit(e)} className="mt-3 space-y-3">
                    <div className="grid grid-cols-2 overflow-hidden rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909]">
                      <button
                        type="button"
                        onClick={() => setEmailMode('signin')}
                        className={`type-ui min-h-[40px] text-xs font-medium transition-colors ${
                          emailMode === 'signin'
                            ? 'bg-[#F5F5F2] text-[#090909]'
                            : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
                        }`}
                      >
                        Sign in
                      </button>
                      <button
                        type="button"
                        onClick={() => setEmailMode('signup')}
                        className={`type-ui min-h-[40px] text-xs font-medium transition-colors ${
                          emailMode === 'signup'
                            ? 'bg-[#F5F5F2] text-[#090909]'
                            : 'text-[#A1A1AA] hover:text-[#F5F5F2]'
                        }`}
                      >
                        Create account
                      </button>
                    </div>

                    {emailMode === 'signup' && (
                      <div>
                        <label
                          htmlFor="modal-reg-name"
                          className="block font-mono text-[10px] uppercase tracking-[0.08em] text-[#A1A1AA]"
                        >
                          Name
                        </label>
                        <input
                          id="modal-reg-name"
                          type="text"
                          value={registerName}
                          onChange={(e) => setRegisterName(e.target.value)}
                          placeholder={guestDisplayName !== 'Guest' ? guestDisplayName : 'Your name'}
                          className="mt-1 min-h-[44px] w-full rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909] px-3 text-sm text-[#F5F5F2] placeholder:text-[#71717A] focus:border-[#B7F000] focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="modal-email"
                        className="block font-mono text-[10px] uppercase tracking-[0.08em] text-[#A1A1AA]"
                      >
                        Email
                      </label>
                      <input
                        id="modal-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="mt-1 min-h-[44px] w-full rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909] px-3 text-sm text-[#F5F5F2] placeholder:text-[#71717A] focus:border-[#B7F000] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="modal-password"
                        className="block font-mono text-[10px] uppercase tracking-[0.08em] text-[#A1A1AA]"
                      >
                        Password
                      </label>
                      <input
                        id="modal-password"
                        type="password"
                        required
                        minLength={6}
                        autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className="mt-1 min-h-[44px] w-full rounded-[2px] border border-[#F5F5F2]/[0.14] bg-[#090909] px-3 text-sm text-[#F5F5F2] placeholder:text-[#71717A] focus:border-[#B7F000] focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={emailBusy || googleBusy || !isOnline}
                      className="type-ui flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[2px] border border-[#F5F5F2]/[0.20] bg-[#1C1C1C] px-4 py-2 text-sm font-medium text-[#F5F5F2] transition-colors hover:border-[#B7F000] disabled:opacity-60"
                    >
                      {emailBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>{emailMode === 'signup' ? 'Create account & sync' : 'Sign in'}</span>
                    </button>
                  </form>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <div className="flex items-start gap-3 rounded-[2px] border border-[#F5F5F2]/[0.10] bg-[#090909] p-4">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#B7F000]" />
                <div className="text-[13px] leading-relaxed">
                  <p className="type-display font-medium text-[#F5F5F2]">
                    Cloud backup &amp; sync enabled
                  </p>
                  <p className="mt-1 text-[#A1A1AA]">
                    {pendingCount > 0
                      ? `${pendingCount} offline ${pendingCount === 1 ? 'change is' : 'changes are'} waiting to sync.`
                      : isOnline
                        ? 'Your archive is backed up to PostgreSQL and synced across your devices.'
                        : 'Offline right now. New changes stay queued locally until you reconnect.'}
                  </p>
                </div>
              </div>

              {pendingCount > 0 && (
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={!isOnline || isSyncing}
                  className="type-ui flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-4 text-xs font-semibold text-[#090909] transition-colors hover:bg-[#C8F533] disabled:opacity-60"
                >
                  <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{isSyncing ? 'Syncing…' : `Sync ${pendingCount} pending`}</span>
                </button>
              )}

              {guestSessionCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTriggerGuestMigration();
                  }}
                  className="type-ui flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[2px] border border-[#B7F000]/50 bg-[#B7F000]/[0.08] px-4 text-xs font-medium text-[#F5F5F2] transition-colors hover:bg-[#B7F000]/[0.16]"
                >
                  <CloudUpload className="h-4 w-4 text-[#B7F000]" />
                  <span>
                    Migrate {guestSessionCount} local guest{' '}
                    {guestSessionCount === 1 ? 'visit' : 'visits'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onClose();
                  void onSignOut();
                }}
                className="type-ui flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[2px] border border-[#F5F5F2]/[0.14] text-xs font-medium text-[#A1A1AA] transition-colors hover:border-[#F5F5F2]/35 hover:text-[#F5F5F2]"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out (return to guest mode)</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
