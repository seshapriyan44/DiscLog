import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { App as CapApp } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { CloudUpload, Loader2 } from 'lucide-react';
import { auth, logOut } from './lib/firebase.ts';
import { configureNativeChrome, isNativePlatform } from './lib/native.ts';
import {
  ApiError,
  deleteSessionApi,
  fetchProfile,
  fetchSessions,
  removeAlbumFromSessionApi,
  replayMutation,
  resetAlbumArtworkApi,
  saveAlbumArtworkApi,
  savePartialProgressApi,
  saveSession,
  updateDisplayName,
} from './lib/api.ts';
import {
  applyPendingQueue,
  enqueueMutation,
  isLikelyNetworkError,
  loadCachedSessions,
  loadPendingQueue,
  saveCachedSessions,
  savePendingQueue,
} from './lib/offline.ts';
import {
  deleteGuestSession,
  deleteGuestSessionsByDates,
  enrichGuestAlbumMetadata,
  loadGuestDisplayName,
  loadGuestSessions,
  removeAlbumFromGuestSession,
  saveGuestDisplayName,
  setGuestAlbumArtwork,
  upsertGuestPartialAlbumProgress,
  upsertGuestSession,
} from './lib/guestDb.ts';
import { buildCoverArtUrl, isCustomArtworkDataUrl } from './lib/artwork.ts';
import { planGuestMigration, type MigrationPlan } from './lib/migration.ts';
import { buildDiaryAlbums, calculateStats } from './lib/stats.ts';
import { formatDisplayDate, getTodayLocalDateStr } from './lib/date.ts';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { useAlbumAtmosphere } from './hooks/useAlbumAtmosphere.ts';
import type {
  AlbumInput,
  AlbumRecord,
  AppView,
  GymSessionRecord,
  PendingMutation,
  ProfileRecord,
  TrackCompletionInput,
} from './types.ts';
import { AppShell } from './components/AppShell.tsx';
import { HomeView } from './components/HomeView.tsx';
import { AlbumDiaryView } from './components/AlbumDiaryView.tsx';
import { AlbumDetailView } from './components/AlbumDetailView.tsx';
import { LogSessionView } from './components/LogSessionView.tsx';
import { CalendarView } from './components/CalendarView.tsx';
import { StatisticsView } from './components/StatisticsView.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { VinylLoader } from './components/VinylAlbum.tsx';

function makeMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Guest (IndexedDB) state - immediately usable without signing in
  const [guestSessions, setGuestSessions] = useState<GymSessionRecord[]>([]);
  const [guestDisplayName, setGuestDisplayName] = useState<string>('Guest');
  const [guestLoaded, setGuestLoaded] = useState(false);

  // Authenticated cloud state
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [cloudBaseSessions, setCloudBaseSessions] = useState<GymSessionRecord[]>([]);
  const [pendingQueue, setPendingQueue] = useState<PendingMutation[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Guest-to-account migration prompt state
  const [migrationPrompt, setMigrationPrompt] = useState<{
    plan: MigrationPlan;
    guestDates: string[];
  } | null>(null);
  const [migrating, setMigrating] = useState(false);

  const [activeView, setActiveView] = useState<AppView>('home');
  const [logTargetDate, setLogTargetDate] = useState<string>(() => getTodayLocalDateStr());
  const [calendarDate, setCalendarDate] = useState<string>(() => getTodayLocalDateStr());
  const [selectedAlbum, setSelectedAlbum] = useState<AlbumRecord | null>(null);
  const [prefillAlbum, setPrefillAlbum] = useState<AlbumInput | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'neutral' | 'success' | 'error' } | null>(
    null,
  );
  const toastTimerRef = useRef<number | null>(null);
  const syncLockRef = useRef(false);
  const migrationOfferedForUidRef = useRef<string | null>(null);

  const isGuest = !authUser;

  const showToast = useCallback(
    (message: string, tone: 'neutral' | 'success' | 'error' = 'neutral') => {
      setToast({ message, tone });
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3800);
    },
    [],
  );

  // Load persistent local guest data immediately on startup
  useEffect(() => {
    let active = true;
    Promise.all([loadGuestSessions(), loadGuestDisplayName()])
      .then(([loadedSessions, loadedName]) => {
        if (!active) return;
        setGuestSessions(loadedSessions);
        setGuestDisplayName(loadedName);
      })
      .finally(() => {
        if (active) setGuestLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Observe Firebase Auth state (non-blocking - app works immediately in guest mode)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setCloudBaseSessions([]);
        setPendingQueue([]);
        setLoadError(null);
        setMigrationPrompt(null);
        migrationOfferedForUidRef.current = null;
      }
    });
    return () => unsubscribe();
  }, []);

  const cloudSessions = useMemo(
    () => applyPendingQueue(cloudBaseSessions, pendingQueue),
    [cloudBaseSessions, pendingQueue],
  );

  // Active dataset depends on whether user is signed in or in guest mode
  const sessions = isGuest ? guestSessions : cloudSessions;
  const diaryAlbums = useMemo(() => buildDiaryAlbums(sessions), [sessions]);
  const [todayStr, setTodayStr] = useState<string>(() => getTodayLocalDateStr());
  useEffect(() => {
    let timerId: number | null = null;
    const scheduleMidnightRefresh = () => {
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1,
        0,
      );
      const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());
      timerId = window.setTimeout(() => {
        setTodayStr(getTodayLocalDateStr());
        scheduleMidnightRefresh();
      }, delay);
    };
    scheduleMidnightRefresh();
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);
  const stats = useMemo(() => calculateStats(sessions, todayStr), [sessions, todayStr]);
  const atmosphere = useAlbumAtmosphere(sessions);

  const checkAndOfferMigration = useCallback(
    async (uid: string, latestCloud: GymSessionRecord[]) => {
      const localGuest = await loadGuestSessions();
      setGuestSessions(localGuest);
      if (localGuest.length === 0) return;
      const plan = planGuestMigration(localGuest, latestCloud);
      setMigrationPrompt({
        plan,
        guestDates: localGuest.map((s) => s.sessionDate),
      });
      migrationOfferedForUidRef.current = uid;
    },
    [],
  );

  const refreshFromServer = useCallback(
    async (uid: string, offerMigrationIfGuestData = false) => {
      setLoadingCloud(true);
      setLoadError(null);
      try {
        const [prof, fetchedSessions] = await Promise.all([fetchProfile(), fetchSessions()]);
        setProfile(prof);
        setCloudBaseSessions(fetchedSessions);
        saveCachedSessions(uid, fetchedSessions);
        if (offerMigrationIfGuestData && migrationOfferedForUidRef.current !== uid) {
          await checkAndOfferMigration(uid, fetchedSessions);
        }
      } catch (error) {
        if (!isLikelyNetworkError(error)) {
          setLoadError(error instanceof Error ? error.message : 'Unable to load your cloud diary.');
        }
      } finally {
        setLoadingCloud(false);
      }
    },
    [checkAndOfferMigration],
  );

  const syncPendingQueue = useCallback(
    async (uid: string) => {
      if (syncLockRef.current || !navigator.onLine) return;
      const queue = loadPendingQueue(uid);
      if (queue.length === 0) return;

      syncLockRef.current = true;
      setIsSyncing(true);
      const remaining: PendingMutation[] = [];
      let syncedCount = 0;

      try {
        for (let i = 0; i < queue.length; i++) {
          const item = queue[i];
          try {
            await replayMutation(item);
            syncedCount += 1;
          } catch (error) {
            // Skip permanently invalid/missing client mutations (400/404) so they
            // cannot deadlock valid offline edits queued behind them.
            if (
              error instanceof ApiError &&
              (error.status === 400 || error.status === 404)
            ) {
              showToast(
                `Skipped an outdated offline change (${error.message}).`,
                'neutral',
              );
              continue;
            }
            remaining.push(...queue.slice(i));
            if (!isLikelyNetworkError(error)) {
              showToast(
                error instanceof Error
                  ? `Sync paused: ${error.message}`
                  : 'Could not sync one pending change.',
                'error',
              );
            }
            break;
          }
        }

        savePendingQueue(uid, remaining);
        setPendingQueue(remaining);

        if (syncedCount > 0) {
          const fetchedSessions = await fetchSessions();
          setCloudBaseSessions(fetchedSessions);
          saveCachedSessions(uid, fetchedSessions);
          showToast(
            `Synced ${syncedCount} pending ${syncedCount === 1 ? 'change' : 'changes'}.`,
            'success',
          );
        }
      } catch {
        // Keep queue intact so user data is never lost
      } finally {
        setIsSyncing(false);
        syncLockRef.current = false;
      }
    },
    [showToast],
  );

  // Hydrate authenticated cloud cache and pull from PostgreSQL when signed in
  useEffect(() => {
    if (!authUser) return;
    const uid = authUser.uid;
    const cached = loadCachedSessions(uid);
    const queued = loadPendingQueue(uid);
    if (cached.length > 0) {
      setCloudBaseSessions(cached);
    }
    setPendingQueue(queued);

    if (navigator.onLine) {
      if (queued.length > 0) {
        void syncPendingQueue(uid).then(() => refreshFromServer(uid, true));
      } else {
        void refreshFromServer(uid, true);
      }
    }
  }, [authUser, refreshFromServer, syncPendingQueue]);

  // Auto-sync pending cloud mutations when connectivity returns
  useEffect(() => {
    if (!authUser || !isOnline) return;
    if (pendingQueue.length > 0) {
      void syncPendingQueue(authUser.uid);
    }
  }, [authUser, isOnline, pendingQueue.length, syncPendingQueue]);

  // Run safe guest-to-account migration
  const handleConfirmMigration = useCallback(async () => {
    if (!authUser || !migrationPrompt || migrating) return;
    setMigrating(true);
    const uid = authUser.uid;
    const uploadedDates: string[] = [];

    try {
      for (const action of migrationPrompt.plan.actions) {
        if (action.kind === 'skip_identical') {
          uploadedDates.push(action.sessionDate);
          continue;
        }
        await saveSession(action.sessionDate, action.mode, action.albums);
        uploadedDates.push(action.sessionDate);
      }

      // Only remove guest records from IndexedDB after every server write succeeded
      await deleteGuestSessionsByDates(uploadedDates);
      const remainingGuest = await loadGuestSessions();
      setGuestSessions(remainingGuest);

      const refreshedCloud = await fetchSessions();
      setCloudBaseSessions(refreshedCloud);
      saveCachedSessions(uid, refreshedCloud);
      setMigrationPrompt(null);
      showToast(
        migrationPrompt.plan.toUploadCount > 0
          ? `Migrated ${migrationPrompt.plan.toUploadCount} local ${migrationPrompt.plan.toUploadCount === 1 ? 'visit' : 'visits'} to your account.`
          : 'Your local visits were already backed up in your account.',
        'success',
      );
    } catch (error) {
      // Remove only dates that succeeded; keep remaining dates safely in IndexedDB
      if (uploadedDates.length > 0) {
        await deleteGuestSessionsByDates(uploadedDates);
        setGuestSessions(await loadGuestSessions());
      }
      showToast(
        error instanceof Error
          ? `Migration paused: ${error.message}. Remaining local visits were kept safely.`
          : 'Migration paused. Remaining local visits were kept safely on this device.',
        'error',
      );
    } finally {
      setMigrating(false);
    }
  }, [authUser, migrationPrompt, migrating, showToast]);

  const activeAlbumSummary = useMemo(() => {
    if (!selectedAlbum) return null;
    return (
      diaryAlbums.find(
        (d) => d.album.musicbrainzReleaseGroupId === selectedAlbum.musicbrainzReleaseGroupId,
      ) ?? null
    );
  }, [diaryAlbums, selectedAlbum]);

  const handleNavigate = useCallback((view: AppView) => {
    setActiveView(view);
    if (view === 'log') {
      setLogTargetDate(getTodayLocalDateStr());
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleLogDate = useCallback((dateStr: string) => {
    setLogTargetDate(dateStr);
    setActiveView('log');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenCalendarDate = useCallback((dateStr: string) => {
    setCalendarDate(dateStr);
    setActiveView('calendar');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenAlbum = useCallback((album: AlbumRecord) => {
    setSelectedAlbum(album);
    setActiveView('album');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleLogAgain = useCallback((album: AlbumInput) => {
    setPrefillAlbum(album);
    setLogTargetDate(getTodayLocalDateStr());
    setActiveView('log');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleSaveSession = useCallback(
    async (sessionDate: string, mode: 'music' | 'none', albums: AlbumInput[]) => {
      // Guest mode: persist directly to IndexedDB
      if (!authUser) {
        const saved = await upsertGuestSession(sessionDate, mode, albums);
        setGuestSessions((prev) =>
          [saved, ...prev.filter((s) => s.sessionDate !== saved.sessionDate)].sort((a, b) =>
            a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
          ),
        );
        setCalendarDate(sessionDate);
        setActiveView('calendar');
        showToast(
          mode === 'none'
            ? `Logged None session for ${formatDisplayDate(sessionDate, { includeYear: false })}.`
            : `Saved ${saved.logs.length} ${saved.logs.length === 1 ? 'album' : 'albums'} on this device.`,
          'success',
        );
        return;
      }

      // Signed-in mode: cloud save with offline queue fallback
      const uid = authUser.uid;
      if (!navigator.onLine) {
        const queued = enqueueMutation(uid, {
          id: makeMutationId(),
          type: 'upsert_session',
          sessionDate,
          createdAt: new Date().toISOString(),
          payload: { mode, albums },
        });
        setPendingQueue(queued);
        setCalendarDate(sessionDate);
        setActiveView('calendar');
        showToast('Saved offline. Will sync automatically when reconnected.', 'neutral');
        return;
      }

      try {
        const saved = await saveSession(sessionDate, mode, albums);
        setCloudBaseSessions((prev) => {
          const next = [saved, ...prev.filter((s) => s.sessionDate !== saved.sessionDate)].sort(
            (a, b) => (a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0),
          );
          saveCachedSessions(uid, next);
          return next;
        });
        setCalendarDate(sessionDate);
        setActiveView('calendar');
        showToast(
          mode === 'none'
            ? `Logged None session for ${formatDisplayDate(sessionDate, { includeYear: false })}.`
            : `Saved ${saved.logs.length} ${saved.logs.length === 1 ? 'album' : 'albums'} for ${formatDisplayDate(sessionDate, { includeYear: false })}.`,
          'success',
        );
      } catch (error) {
        if (isLikelyNetworkError(error)) {
          const queued = enqueueMutation(uid, {
            id: makeMutationId(),
            type: 'upsert_session',
            sessionDate,
            createdAt: new Date().toISOString(),
            payload: { mode, albums },
          });
          setPendingQueue(queued);
          setCalendarDate(sessionDate);
          setActiveView('calendar');
          showToast('Connection lost. Saved locally and queued to sync.', 'neutral');
          return;
        }
        throw error;
      }
    },
    [authUser, showToast],
  );

  const handleSavePartialProgress = useCallback(
    async (
      sessionDate: string,
      album: AlbumInput,
      payload: {
        isPartial: boolean;
        totalTracksSnapshot?: number | null;
        tracks: TrackCompletionInput[];
        completedAlbumNow?: boolean;
      },
    ) => {
      const dateLabel = formatDisplayDate(sessionDate, { includeYear: false });
      const count = payload.tracks.length;
      const successMsg = payload.completedAlbumNow
        ? `Completed ${album.title} on ${dateLabel}.`
        : payload.isPartial && count === 0
          ? `Cleared track progress for ${dateLabel}.`
          : `Saved ${count} ${count === 1 ? 'track' : 'tracks'} for ${dateLabel}.`;

      if (!authUser) {
        const saved = await upsertGuestPartialAlbumProgress(sessionDate, album, payload);
        setGuestSessions((prev) =>
          [saved, ...prev.filter((s) => s.sessionDate !== saved.sessionDate)].sort((a, b) =>
            a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
          ),
        );
        showToast(successMsg, 'success');
        return;
      }

      const uid = authUser.uid;
      if (!navigator.onLine) {
        const queued = enqueueMutation(uid, {
          id: makeMutationId(),
          type: 'save_partial_progress',
          sessionDate,
          createdAt: new Date().toISOString(),
          payload: {
            album,
            isPartial: payload.isPartial,
            totalTracksSnapshot: payload.totalTracksSnapshot ?? null,
            tracks: payload.tracks,
          },
        });
        setPendingQueue(queued);
        showToast('Progress saved offline. Will sync automatically when reconnected.', 'neutral');
        return;
      }

      try {
        const saved = await savePartialProgressApi(sessionDate, album, payload);
        setCloudBaseSessions((prev) => {
          const next = [saved, ...prev.filter((s) => s.sessionDate !== saved.sessionDate)].sort(
            (a, b) => (a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0),
          );
          saveCachedSessions(uid, next);
          return next;
        });
        showToast(successMsg, 'success');
      } catch (error) {
        if (isLikelyNetworkError(error)) {
          const queued = enqueueMutation(uid, {
            id: makeMutationId(),
            type: 'save_partial_progress',
            sessionDate,
            createdAt: new Date().toISOString(),
            payload: {
              album,
              isPartial: payload.isPartial,
              totalTracksSnapshot: payload.totalTracksSnapshot ?? null,
              tracks: payload.tracks,
            },
          });
          setPendingQueue(queued);
          showToast('Connection lost. Progress saved locally and queued to sync.', 'neutral');
          return;
        }
        throw error;
      }
    },
    [authUser, showToast],
  );

  const handleDeleteSession = useCallback(
    async (sessionDate: string) => {
      if (!authUser) {
        await deleteGuestSession(sessionDate);
        setGuestSessions((prev) => prev.filter((s) => s.sessionDate !== sessionDate));
        if (activeView === 'log') setActiveView('home');
        showToast(
          `Deleted gym session on ${formatDisplayDate(sessionDate, { includeYear: false })}.`,
          'success',
        );
        return;
      }

      const uid = authUser.uid;
      if (!navigator.onLine) {
        const queued = enqueueMutation(uid, {
          id: makeMutationId(),
          type: 'delete_session',
          sessionDate,
          createdAt: new Date().toISOString(),
        });
        setPendingQueue(queued);
        if (activeView === 'log') setActiveView('home');
        showToast('Deletion queued offline. Will sync when reconnected.', 'neutral');
        return;
      }

      try {
        await deleteSessionApi(sessionDate);
        setCloudBaseSessions((prev) => {
          const next = prev.filter((s) => s.sessionDate !== sessionDate);
          saveCachedSessions(uid, next);
          return next;
        });
        if (activeView === 'log') setActiveView('home');
        showToast(
          `Deleted gym session on ${formatDisplayDate(sessionDate, { includeYear: false })}.`,
          'success',
        );
      } catch (error) {
        if (isLikelyNetworkError(error)) {
          const queued = enqueueMutation(uid, {
            id: makeMutationId(),
            type: 'delete_session',
            sessionDate,
            createdAt: new Date().toISOString(),
          });
          setPendingQueue(queued);
          if (activeView === 'log') setActiveView('home');
          showToast('Connection lost. Deletion queued to sync.', 'neutral');
          return;
        }
        showToast(error instanceof Error ? error.message : 'Failed to delete session.', 'error');
      }
    },
    [authUser, activeView, showToast],
  );

  const handleRemoveAlbum = useCallback(
    async (sessionDate: string, albumId: number, rgId: string) => {
      if (!authUser) {
        const updated = await removeAlbumFromGuestSession(sessionDate, albumId, rgId);
        if (updated) {
          setGuestSessions((prev) =>
            [updated, ...prev.filter((s) => s.sessionDate !== sessionDate)].sort((a, b) =>
              a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
            ),
          );
          showToast(
            updated.logs.length === 0
              ? 'Album removed. Session kept as None attendance.'
              : 'Album removed from session.',
            'success',
          );
        }
        return;
      }

      const uid = authUser.uid;
      if (!navigator.onLine || albumId < 0) {
        const queued = enqueueMutation(uid, {
          id: makeMutationId(),
          type: 'remove_album',
          sessionDate,
          createdAt: new Date().toISOString(),
          payload: { albumId, musicbrainzReleaseGroupId: rgId },
        });
        setPendingQueue(queued);
        showToast('Album removed offline. Queued to sync.', 'neutral');
        return;
      }

      try {
        const updated = await removeAlbumFromSessionApi(sessionDate, albumId);
        setCloudBaseSessions((prev) => {
          const next = updated
            ? [updated, ...prev.filter((s) => s.sessionDate !== sessionDate)].sort((a, b) =>
                a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
              )
            : prev.filter((s) => s.sessionDate !== sessionDate);
          saveCachedSessions(uid, next);
          return next;
        });
        showToast(
          updated && updated.logs.length === 0
            ? 'Album removed. Session kept as None attendance.'
            : 'Album removed from session.',
          'success',
        );
      } catch (error) {
        if (isLikelyNetworkError(error)) {
          const queued = enqueueMutation(uid, {
            id: makeMutationId(),
            type: 'remove_album',
            sessionDate,
            createdAt: new Date().toISOString(),
            payload: { albumId, musicbrainzReleaseGroupId: rgId },
          });
          setPendingQueue(queued);
          showToast('Connection lost. Change queued to sync.', 'neutral');
          return;
        }
        showToast(error instanceof Error ? error.message : 'Could not remove album.', 'error');
      }
    },
    [authUser, showToast],
  );

  const handleAlbumEnriched = useCallback(
    (updated: Partial<AlbumRecord> & { musicbrainzReleaseGroupId: string }) => {
      const patch = (list: GymSessionRecord[]) =>
        list.map((session) => ({
          ...session,
          logs: session.logs.map((log) => {
            if (log.album.musicbrainzReleaseGroupId !== updated.musicbrainzReleaseGroupId) {
              return log;
            }
            const keepCustom = isCustomArtworkDataUrl(log.album.artworkUrl);
            return {
              ...log,
              album: {
                ...log.album,
                ...updated,
                artworkUrl: keepCustom
                  ? log.album.artworkUrl
                  : updated.artworkUrl ?? log.album.artworkUrl,
              },
            };
          }),
        }));

      if (!authUser) {
        setGuestSessions(patch);
        void enrichGuestAlbumMetadata(updated.musicbrainzReleaseGroupId, {
          musicbrainzReleaseId: updated.musicbrainzReleaseId,
          trackCount: updated.trackCount,
          releaseDate: updated.releaseDate,
          artworkUrl: updated.artworkUrl,
        });
      } else {
        setCloudBaseSessions(patch);
      }

      setSelectedAlbum((prev) => {
        if (!prev || prev.musicbrainzReleaseGroupId !== updated.musicbrainzReleaseGroupId) {
          return prev;
        }
        const keepCustom = isCustomArtworkDataUrl(prev.artworkUrl);
        return {
          ...prev,
          ...updated,
          artworkUrl: keepCustom ? prev.artworkUrl : updated.artworkUrl ?? prev.artworkUrl,
        };
      });
    },
    [authUser],
  );

  const patchAlbumArtworkLocal = useCallback((rgId: string, artworkUrl: string) => {
    const patch = (list: GymSessionRecord[]) =>
      list.map((session) => ({
        ...session,
        logs: session.logs.map((log) =>
          log.album.musicbrainzReleaseGroupId === rgId
            ? { ...log, album: { ...log.album, artworkUrl } }
            : log,
        ),
      }));
    setSelectedAlbum((prev) =>
      prev && prev.musicbrainzReleaseGroupId === rgId ? { ...prev, artworkUrl } : prev,
    );
    return patch;
  }, []);

  const handleSaveAlbumArtwork = useCallback(
    async (rgId: string, dataUrl: string) => {
      if (!authUser) {
        const savedUrl = await setGuestAlbumArtwork(rgId, dataUrl);
        setGuestSessions(patchAlbumArtworkLocal(rgId, savedUrl));
        showToast('Custom album cover saved locally.', 'success');
        return;
      }

      const uid = authUser.uid;
      if (!navigator.onLine) {
        const queued = enqueueMutation(uid, {
          id: makeMutationId(),
          type: 'set_artwork',
          sessionDate: getTodayLocalDateStr(),
          createdAt: new Date().toISOString(),
          payload: { musicbrainzReleaseGroupId: rgId, artworkDataUrl: dataUrl },
        });
        setPendingQueue(queued);
        patchAlbumArtworkLocal(rgId, dataUrl);
        showToast('Cover saved offline. Will sync when reconnected.', 'neutral');
        return;
      }

      try {
        const updated = await saveAlbumArtworkApi(rgId, dataUrl);
        const nextUrl = updated.artworkUrl ?? dataUrl;
        const patch = patchAlbumArtworkLocal(rgId, nextUrl);
        setCloudBaseSessions((prev) => {
          const next = patch(prev);
          saveCachedSessions(uid, next);
          return next;
        });
        showToast('Custom album cover saved.', 'success');
      } catch (error) {
        if (isLikelyNetworkError(error)) {
          const queued = enqueueMutation(uid, {
            id: makeMutationId(),
            type: 'set_artwork',
            sessionDate: getTodayLocalDateStr(),
            createdAt: new Date().toISOString(),
            payload: { musicbrainzReleaseGroupId: rgId, artworkDataUrl: dataUrl },
          });
          setPendingQueue(queued);
          patchAlbumArtworkLocal(rgId, dataUrl);
          showToast('Connection lost. Cover queued to sync.', 'neutral');
          return;
        }
        throw error;
      }
    },
    [authUser, patchAlbumArtworkLocal, showToast],
  );

  const handleResetAlbumArtwork = useCallback(
    async (rgId: string) => {
      const fallbackUrl = buildCoverArtUrl('release-group', rgId, '1200');
      if (!authUser) {
        const resetUrl = await setGuestAlbumArtwork(rgId, null);
        setGuestSessions(patchAlbumArtworkLocal(rgId, resetUrl));
        showToast('Reset to Cover Art Archive artwork.', 'success');
        return;
      }

      const uid = authUser.uid;
      if (!navigator.onLine) {
        const queued = enqueueMutation(uid, {
          id: makeMutationId(),
          type: 'set_artwork',
          sessionDate: getTodayLocalDateStr(),
          createdAt: new Date().toISOString(),
          payload: { musicbrainzReleaseGroupId: rgId, artworkDataUrl: null },
        });
        setPendingQueue(queued);
        patchAlbumArtworkLocal(rgId, fallbackUrl);
        showToast('Artwork reset queued offline.', 'neutral');
        return;
      }

      try {
        const updated = await resetAlbumArtworkApi(rgId);
        const nextUrl = updated.artworkUrl ?? fallbackUrl;
        const patch = patchAlbumArtworkLocal(rgId, nextUrl);
        setCloudBaseSessions((prev) => {
          const next = patch(prev);
          saveCachedSessions(uid, next);
          return next;
        });
        showToast('Reset to Cover Art Archive artwork.', 'success');
      } catch (error) {
        if (isLikelyNetworkError(error)) {
          const queued = enqueueMutation(uid, {
            id: makeMutationId(),
            type: 'set_artwork',
            sessionDate: getTodayLocalDateStr(),
            createdAt: new Date().toISOString(),
            payload: { musicbrainzReleaseGroupId: rgId, artworkDataUrl: null },
          });
          setPendingQueue(queued);
          patchAlbumArtworkLocal(rgId, fallbackUrl);
          showToast('Connection lost. Artwork reset queued to sync.', 'neutral');
          return;
        }
        throw error;
      }
    },
    [authUser, patchAlbumArtworkLocal, showToast],
  );

  const handleSaveGuestName = useCallback(
    async (name: string) => {
      const saved = await saveGuestDisplayName(name);
      setGuestDisplayName(saved);
      showToast('Display name saved locally.', 'success');
    },
    [showToast],
  );

  const handleSaveCloudName = useCallback(
    async (name: string) => {
      const updated = await updateDisplayName(name);
      setProfile(updated);
      showToast('Display name updated.', 'success');
    },
    [showToast],
  );

  const handleSignOut = useCallback(async () => {
    try {
      await logOut();
      showToast('Signed out. You are now in local guest mode.', 'neutral');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Sign-out failed.', 'error');
    }
  }, [showToast]);

  // Keyboard shortcut: press 'l' outside inputs to jump straight to Log
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        handleLogDate(getTodayLocalDateStr());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleLogDate]);

  // Configure Android status bar and hide splash screen once initial boot resolves
  useEffect(() => {
    if (guestLoaded || authReady) {
      void configureNativeChrome();
    }
  }, [guestLoaded, authReady]);

  // Android hardware / gesture back-button handling via Capacitor App plugin
  useEffect(() => {
    if (!isNativePlatform()) return;
    let active = true;
    let handle: PluginListenerHandle | null = null;

    void CapApp.addListener('backButton', () => {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (activeView === 'album') {
        setActiveView('diary');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (activeView !== 'home') {
        setActiveView('home');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      void CapApp.exitApp();
    })
      .then((listener) => {
        if (!active) {
          void listener.remove();
        } else {
          handle = listener;
        }
      })
      .catch(() => {
        // Non-fatal
      });

    return () => {
      active = false;
      if (handle) {
        void handle.remove();
      }
    };
  }, [settingsOpen, activeView]);

  // Brief non-blocking boot only until IndexedDB & initial auth check resolve
  if (!guestLoaded && !authReady) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-[#090909] text-[#A1A1AA]">
        <svg
          width="64"
          height="64"
          viewBox="0 0 512 512"
          role="img"
          aria-label="DiscLog"
          className="h-16 w-16"
        >
          <circle cx="256" cy="256" r="248" fill="#121210" />
          <circle cx="256" cy="256" r="245.5" fill="none" stroke="#2D2C28" strokeWidth="5" />
          <circle cx="256" cy="256" r="209" fill="none" stroke="#262521" strokeWidth="12.4" />
          <circle cx="256" cy="256" r="164.5" fill="none" stroke="#36352F" strokeWidth="6.2" />
          <circle cx="256" cy="256" r="114.5" fill="none" stroke="#C9F23D" strokeWidth="17.8" />
          <circle cx="256" cy="256" r="43.6" fill="#C9F23D" />
          <circle cx="256" cy="256" r="13.7" fill="#0B0B0A" />
        </svg>
        <VinylLoader size="md" label="Loading DiscLog" />
      </div>
    );
  }

  const activeDisplayName = isGuest
    ? guestDisplayName
    : profile?.displayName || authUser?.displayName || authUser?.email?.split('@')[0] || 'Account';

  return (
    <AppShell
      activeView={activeView}
      onNavigate={handleNavigate}
      isGuest={isGuest}
      profile={profile}
      guestDisplayName={guestDisplayName}
      userEmail={authUser?.email ?? ''}
      isOnline={isOnline}
      pendingCount={pendingQueue.length}
      isSyncing={isSyncing}
      onSyncNow={() => {
        if (authUser) void syncPendingQueue(authUser.uid);
      }}
      onOpenSettings={() => setSettingsOpen(true)}
    >
      {/* Safe Guest-to-Account Migration Prompt */}
      {authUser && migrationPrompt && (
        <div
          className="mb-8 flex flex-col gap-4 rounded-[2px] border border-[#B7F000]/45 bg-[#141414] p-5 sm:flex-row sm:items-center sm:justify-between"
          role="region"
          aria-label="Local guest data migration"
        >
          <div className="flex items-start gap-3">
            <CloudUpload className="mt-0.5 h-5 w-5 shrink-0 text-[#B7F000]" />
            <div className="text-[13px] leading-relaxed">
              <p className="type-display font-medium text-[#F5F5F2]">
                Back up your local guest visits to your account?
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                Found {migrationPrompt.guestDates.length} local{' '}
                {migrationPrompt.guestDates.length === 1 ? 'visit' : 'visits'} (
                {migrationPrompt.plan.newDatesCount} new
                {migrationPrompt.plan.mergedDatesCount > 0
                  ? `, ${migrationPrompt.plan.mergedDatesCount} merged safely`
                  : ''}
                {migrationPrompt.plan.skippedIdenticalCount > 0
                  ? `, ${migrationPrompt.plan.skippedIdenticalCount} already synced`
                  : ''}
                ). Duplicate albums and track completions are merged safely.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConfirmMigration()}
              disabled={migrating || !isOnline}
              className="type-ui inline-flex min-h-[40px] items-center justify-center gap-2 rounded-[2px] bg-[#B7F000] px-4 text-xs font-semibold text-[#090909] whitespace-nowrap transition-colors hover:bg-[#C8F533] disabled:opacity-60"
            >
              {migrating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{migrating ? 'Migrating…' : 'Merge & Back Up'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMigrationPrompt(null)}
              disabled={migrating}
              className="type-ui inline-flex min-h-[40px] items-center justify-center rounded-[2px] border border-[#F5F5F2]/[0.16] px-3.5 text-xs font-medium text-[#A1A1AA] whitespace-nowrap transition-colors hover:text-[#F5F5F2]"
            >
              Keep Local
            </button>
          </div>
        </div>
      )}

      {loadError && !isGuest && (
        <div
          className="mb-8 flex items-center justify-between gap-4 rounded-[2px] border border-[#E07A6B]/40 bg-[#2B1917] px-4 py-3 text-[13px] text-[#F2CFC9]"
          role="alert"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => authUser && void refreshFromServer(authUser.uid)}
            className="shrink-0 font-mono text-xs underline whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {!isGuest && loadingCloud && sessions.length === 0 ? (
        <div className="flex min-h-[320px] items-center justify-center gap-3 text-sm text-[#A1A1AA]">
          <VinylLoader size="md" label="Loading archive" />
          <span>Loading your archive…</span>
        </div>
      ) : (
        <>
          {activeView === 'home' && (
            <HomeView
              sessions={sessions}
              diaryAlbums={diaryAlbums}
              stats={stats}
              displayName={activeDisplayName}
              isGuest={isGuest}
              onOpenSettings={() => setSettingsOpen(true)}
              onLogDate={handleLogDate}
              onOpenCalendarDate={handleOpenCalendarDate}
              onOpenAlbum={handleOpenAlbum}
              onNavigateView={(view) => handleNavigate(view)}
            />
          )}

          {activeView === 'diary' && (
            <AlbumDiaryView
              diaryAlbums={diaryAlbums}
              onOpenAlbum={handleOpenAlbum}
              onStartLog={() => handleLogDate(todayStr)}
            />
          )}

          {activeView === 'album' && selectedAlbum && (
            <AlbumDetailView
              album={selectedAlbum}
              summary={activeAlbumSummary}
              sessions={sessions}
              isOnline={isOnline}
              onBack={() => handleNavigate('diary')}
              onLogAgain={handleLogAgain}
              onSavePartialProgress={handleSavePartialProgress}
              onOpenCalendarDate={handleOpenCalendarDate}
              onAlbumEnriched={handleAlbumEnriched}
              onSaveAlbumArtwork={handleSaveAlbumArtwork}
              onResetAlbumArtwork={handleResetAlbumArtwork}
            />
          )}

          {activeView === 'log' && (
            <LogSessionView
              initialDate={logTargetDate}
              prefillAlbum={prefillAlbum}
              sessions={sessions}
              diaryAlbums={diaryAlbums}
              isOnline={isOnline}
              onSaveSession={handleSaveSession}
              onSavePartialProgress={handleSavePartialProgress}
              onOpenCalendarDate={handleOpenCalendarDate}
              onDeleteSession={handleDeleteSession}
              onConsumePrefill={() => setPrefillAlbum(null)}
              onCancel={() => handleNavigate('home')}
            />
          )}

          {activeView === 'calendar' && (
            <CalendarView
              sessions={sessions}
              selectedDate={calendarDate}
              onSelectDate={setCalendarDate}
              onEditDate={handleLogDate}
              onRemoveAlbum={handleRemoveAlbum}
              onDeleteSession={handleDeleteSession}
              onOpenAlbum={handleOpenAlbum}
            />
          )}

          {activeView === 'stats' && (
            <StatisticsView stats={stats} onOpenAlbum={handleOpenAlbum} />
          )}
        </>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        authUser={authUser}
        profile={profile}
        guestDisplayName={guestDisplayName}
        guestSessionCount={guestSessions.length}
        isOnline={isOnline}
        pendingCount={pendingQueue.length}
        isSyncing={isSyncing}
        onSaveGuestName={handleSaveGuestName}
        onSaveCloudName={handleSaveCloudName}
        onSyncNow={() => {
          if (authUser) void syncPendingQueue(authUser.uid);
        }}
        onTriggerGuestMigration={() => {
          if (authUser) {
            void checkAndOfferMigration(authUser.uid, cloudBaseSessions);
          }
        }}
        onSignOut={handleSignOut}
        adaptiveThemeEnabled={atmosphere.enabled}
        onToggleAdaptiveTheme={atmosphere.setEnabled}
        atmosphereTarget={atmosphere.target}
        atmospherePalette={atmosphere.palette}
      />

      {toast &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className={`settings-panel-in fixed bottom-[calc(68px+env(safe-area-inset-bottom,0px))] left-4 right-4 z-[110] mx-auto max-w-md rounded-[2px] border px-4 py-3 text-[13px] font-medium shadow-[0_12px_32px_rgba(0,0,0,0.68)] lg:bottom-6 lg:left-auto lg:right-6 ${
              toast.tone === 'error'
                ? 'border-[#E07A6B]/50 bg-[#261614] text-[#F2CFC9]'
                : toast.tone === 'success'
                  ? 'border-[#B7F000]/60 bg-[#141414] text-[#F5F5F2]'
                  : 'border-[#F5F5F2]/20 bg-[#141414] text-[#F5F5F2]'
            }`}
          >
            {toast.message}
          </div>,
          document.body,
        )}
    </AppShell>
  );
}
