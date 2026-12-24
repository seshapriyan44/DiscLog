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
import { isNativePlatform } from '../lib/native.ts';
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
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function friendlyAuthError(error: unknown): string {
  const code =
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in was canceled before completion.';
    case 'auth/popup-blocked':
      return 'Browser blocked the sign-in popup. Please allow popups for this site and try again.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email or password is incorrect.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters.';
    case 'auth/operation-not-allowed':
      return 'Email/password sign-in is not enabled on this Firebase project. Use Google Sign-In above, or enable Email/Password in Firebase Console.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    default:
      return error instanceof Error ? error.message : 'Unable to sign in right now.';
  }
}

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
}) => {
  const committedName = authUser
    ? profile?.displayName || authUser.displayName || ''
    : guestDisplayName;

  const [nameDraft, setNameDraft] = useState(committedName);
  const [savingName, setSavingName] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const nativeApp = isNativePlatform();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(() => nativeApp);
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

  // Lock background scrolling and manage focus capture/restore while open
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
        className="settings-panel-in flex max-h-full w-full max-w-md flex-col overflow-hidden border border-[#F0EDE6]/[0.2] bg-[#121210] shadow-[0_24px_80px_rgba(0,0,0,0.75)] sm:max-h-[min(88dvh,760px)]"
      >
        {/* Fixed Accessible Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#F0EDE6]/[0.12] bg-[#121210] px-5 pb-4 pt-5 sm:px-6">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="type-display text-2xl font-extrabold text-[#F0EDE6]"
            >
              Settings &amp; Account
            </h2>
            <p className="mt-1 truncate font-mono text-[11px] text-[#9B9991]">
              {authUser ? authUser.email : 'Local guest archive'}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center border border-[#F0EDE6]/[0.16] text-[#9B9991] transition-colors hover:border-[#F0EDE6]/45 hover:text-[#F0EDE6] disabled:opacity-50"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Independently Scrollable Content Area */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-5 sm:px-6">
          {backdropHint && (
            <div
              role="status"
              className="mb-4 border border-amber-400/40 bg-amber-950/30 px-3.5 py-2 font-mono text-[11px] text-amber-200"
            >
              You have unsaved edits. Save them or press Close / Escape to dismiss.
            </div>
          )}

          {/* Display Name */}
          <form
            onSubmit={(e) => void handleSaveName(e)}
            className="space-y-2.5 border-b border-[#F0EDE6]/[0.12] pb-5"
          >
            <label
              htmlFor="settings-display-name"
              className="type-condensed block text-xs font-semibold text-[#9B9991]"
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
                className="min-h-[44px] min-w-0 flex-1 border border-[#F0EDE6]/[0.16] bg-[#0B0B0A] px-3 text-sm text-[#F0EDE6] placeholder:text-[#6C6B64] focus:border-[#C9F23D] focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingName || (Boolean(authUser) && !isOnline)}
                className="type-condensed inline-flex min-h-[44px] min-w-[80px] shrink-0 items-center justify-center gap-1.5 border border-[#F0EDE6]/[0.2] bg-[#1A1A17] px-3.5 text-xs font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] disabled:opacity-50"
              >
                {savingName ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : savedNotice ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#C9F23D]" />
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
                className="border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200"
              >
                {nameError}
              </p>
            )}
          </form>

          {/* Storage & Account Section */}
          {!authUser ? (
            <div className="mt-5 space-y-4">
              <div className="flex items-start gap-3 border border-[#F0EDE6]/[0.12] bg-[#0B0B0A] p-4">
                <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[#9B9991]" />
                <div className="text-[13px] leading-relaxed">
                  <p className="font-display font-bold text-[#F0EDE6]">Local guest mode active</p>
                  <p className="mt-1 text-[#9B9991]">
                    Your{' '}
                    <span className="font-mono text-[#F0EDE6] tabular-nums">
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
                  className="border border-red-500/40 bg-red-950/30 px-3.5 py-2.5 text-xs leading-relaxed text-red-200"
                  role="alert"
                >
                  {authError}
                </div>
              )}

              {nativeApp ? (
                <div className="border border-[#F0EDE6]/[0.14] bg-[#0B0B0A] px-3.5 py-2.5 text-xs leading-relaxed text-[#9B9991]">
                  Sign in with email and password below to sync your cloud archive. Native Google
                  Sign-In will be added in a future Android update.
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={googleBusy || emailBusy || !isOnline}
                  className="type-condensed flex min-h-[48px] w-full items-center justify-center gap-2.5 bg-[#C9F23D] px-4 py-2.5 text-sm font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] disabled:opacity-60"
                >
                  {googleBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Cloud className="h-4 w-4" strokeWidth={2.2} />
                  )}
                  <span>{googleBusy ? 'Signing in…' : 'Sign in with Google to Sync'}</span>
                </button>
              )}

              <div className="border-t border-[#F0EDE6]/[0.1] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmailForm((prev) => !prev);
                    setAuthError(null);
                  }}
                  aria-expanded={showEmailForm}
                  className="flex min-h-[44px] w-full items-center justify-between text-xs font-medium text-[#9B9991] transition-colors hover:text-[#F0EDE6]"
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
                    <div className="grid grid-cols-2 border border-[#F0EDE6]/[0.14] bg-[#0B0B0A]">
                      <button
                        type="button"
                        onClick={() => setEmailMode('signin')}
                        className={`type-condensed min-h-[40px] text-xs font-bold transition-colors ${
                          emailMode === 'signin'
                            ? 'bg-[#F0EDE6] text-[#0B0B0A]'
                            : 'text-[#9B9991] hover:text-[#F0EDE6]'
                        }`}
                      >
                        Sign in
                      </button>
                      <button
                        type="button"
                        onClick={() => setEmailMode('signup')}
                        className={`type-condensed min-h-[40px] text-xs font-bold transition-colors ${
                          emailMode === 'signup'
                            ? 'bg-[#F0EDE6] text-[#0B0B0A]'
                            : 'text-[#9B9991] hover:text-[#F0EDE6]'
                        }`}
                      >
                        Create account
                      </button>
                    </div>

                    {emailMode === 'signup' && (
                      <div>
                        <label
                          htmlFor="modal-reg-name"
                          className="type-condensed block text-[11px] font-semibold text-[#9B9991]"
                        >
                          Name
                        </label>
                        <input
                          id="modal-reg-name"
                          type="text"
                          value={registerName}
                          onChange={(e) => setRegisterName(e.target.value)}
                          placeholder={guestDisplayName !== 'Guest' ? guestDisplayName : 'Your name'}
                          className="mt-1 min-h-[44px] w-full border border-[#F0EDE6]/[0.16] bg-[#0B0B0A] px-3 text-sm text-[#F0EDE6] placeholder:text-[#6C6B64] focus:border-[#C9F23D] focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="modal-email"
                        className="type-condensed block text-[11px] font-semibold text-[#9B9991]"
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
                        className="mt-1 min-h-[44px] w-full border border-[#F0EDE6]/[0.16] bg-[#0B0B0A] px-3 text-sm text-[#F0EDE6] placeholder:text-[#6C6B64] focus:border-[#C9F23D] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="modal-password"
                        className="type-condensed block text-[11px] font-semibold text-[#9B9991]"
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
                        className="mt-1 min-h-[44px] w-full border border-[#F0EDE6]/[0.16] bg-[#0B0B0A] px-3 text-sm text-[#F0EDE6] placeholder:text-[#6C6B64] focus:border-[#C9F23D] focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={emailBusy || googleBusy || !isOnline}
                      className="type-condensed flex min-h-[46px] w-full items-center justify-center gap-2 border border-[#F0EDE6]/[0.25] bg-[#1A1A17] px-4 py-2 text-sm font-bold text-[#F0EDE6] transition-colors hover:border-[#C9F23D] disabled:opacity-60"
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
              <div className="flex items-start gap-3 border border-[#F0EDE6]/[0.12] bg-[#0B0B0A] p-4">
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[#C9F23D]" />
                <div className="text-[13px] leading-relaxed">
                  <p className="font-display font-bold text-[#F0EDE6]">
                    Cloud backup &amp; sync enabled
                  </p>
                  <p className="mt-1 text-[#9B9991]">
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
                  className="type-condensed flex min-h-[46px] w-full items-center justify-center gap-2 bg-[#C9F23D] px-4 text-xs font-bold text-[#0B0B0A] transition-colors hover:bg-[#D8FA5E] disabled:opacity-60"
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
                  className="type-condensed flex min-h-[46px] w-full items-center justify-center gap-2 border border-[#C9F23D]/50 bg-[#C9F23D]/[0.08] px-4 text-xs font-bold text-[#F0EDE6] transition-colors hover:bg-[#C9F23D]/[0.16]"
                >
                  <CloudUpload className="h-4 w-4 text-[#C9F23D]" />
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
                className="type-condensed flex min-h-[46px] w-full items-center justify-center gap-2 border border-[#F0EDE6]/[0.14] text-xs font-bold text-[#9B9991] transition-colors hover:border-[#F0EDE6]/40 hover:text-[#F0EDE6]"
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
