import type {
  AlbumInput,
  AlbumProgressSummary,
  AlbumSessionHistoryEntry,
  AlbumTrack,
  GymSessionRecord,
  ListeningLogRecord,
  TrackCompletionInput,
  TrackCompletionRecord,
} from '../types.ts';

const TRACK_KEY_RE = /^d([1-9]\d*):t([1-9]\d*)$/;

/**
 * Produces a stable, collision-free track identifier using disc and track number.
 * Never depends on track titles, so duplicate names or multi-disc albums never collide.
 */
export function makeTrackKey(discNumber: number, trackNumber: number): string {
  const disc = Math.max(1, Math.floor(discNumber));
  const track = Math.max(1, Math.floor(trackNumber));
  return `d${disc}:t${track}`;
}

export function parseTrackKey(
  trackKey: string,
): { discNumber: number; trackNumber: number } | null {
  const match = TRACK_KEY_RE.exec(trackKey.trim());
  if (!match) return null;
  return {
    discNumber: Number(match[1]),
    trackNumber: Number(match[2]),
  };
}

export function isValidTrackKey(trackKey: string): boolean {
  return TRACK_KEY_RE.test(trackKey.trim());
}

/**
 * Deduplicates track completion inputs by stable trackKey (normalizing disc/track key)
 * and sorts them in deterministic disc + track order.
 */
export function deduplicateTrackCompletions<
  T extends Pick<TrackCompletionInput, 'trackKey' | 'discNumber' | 'trackNumber'>,
>(tracks: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const track of tracks) {
    const disc = Math.max(1, Math.floor(track.discNumber || 1));
    const num = Math.max(1, Math.floor(track.trackNumber || 1));
    const key = isValidTrackKey(track.trackKey) ? track.trackKey.trim() : makeTrackKey(disc, num);
    if (!byKey.has(key)) {
      byKey.set(key, {
        ...track,
        trackKey: key,
        discNumber: disc,
        trackNumber: num,
      });
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.discNumber !== b.discNumber) return a.discNumber - b.discNumber;
    return a.trackNumber - b.trackNumber;
  });
}

/**
 * Formats a compact list of track numbers into human ranges, e.g.:
 * - [1,2,3,4,5,6,7,8] -> "Tracks 1–8"
 * - [1,2,3,5,9,10] -> "Tracks 1–3, 5, 9–10"
 * - multi-disc -> "D1 1–8 · D2 1–4"
 */
export function formatTrackRangeLabel(
  tracks: Array<Pick<TrackCompletionInput, 'discNumber' | 'trackNumber'>>,
): string {
  if (tracks.length === 0) return 'No tracks logged';
  const sorted = [...tracks].sort((a, b) =>
    a.discNumber !== b.discNumber ? a.discNumber - b.discNumber : a.trackNumber - b.trackNumber,
  );
  const byDisc = new Map<number, number[]>();
  for (const t of sorted) {
    const disc = Math.max(1, t.discNumber || 1);
    const list = byDisc.get(disc) ?? [];
    if (!list.includes(t.trackNumber)) {
      list.push(t.trackNumber);
    }
    byDisc.set(disc, list);
  }

  const formatRanges = (nums: number[]): string => {
    const sortedNums = [...nums].sort((a, b) => a - b);
    const parts: string[] = [];
    let start = sortedNums[0];
    let prev = sortedNums[0];
    for (let i = 1; i < sortedNums.length; i++) {
      const curr = sortedNums[i];
      if (curr === prev + 1) {
        prev = curr;
      } else {
        parts.push(start === prev ? `${start}` : `${start}–${prev}`);
        start = curr;
        prev = curr;
      }
    }
    parts.push(start === prev ? `${start}` : `${start}–${prev}`);
    return parts.join(', ');
  };

  if (byDisc.size === 1 && byDisc.has(1)) {
    const nums = byDisc.get(1)!;
    const range = formatRanges(nums);
    return nums.length === 1 ? `Track ${range}` : `Tracks ${range}`;
  }

  const discLabels: string[] = [];
  for (const disc of Array.from(byDisc.keys()).sort((a, b) => a - b)) {
    discLabels.push(`D${disc} ${formatRanges(byDisc.get(disc)!)}`);
  }
  return discLabels.join(' · ');
}

export function formatTrackDuration(durationMs: number | null | undefined): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return '';
  }
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatAlbumStatusLabel(status: AlbumProgressSummary['status']): string {
  switch (status) {
    case 'in_progress':
      return 'In progress';
    case 'completed':
      return 'Completed';
    default:
      return 'Not started';
  }
}

interface RawAlbumSessionLog {
  sessionDate: string;
  log: ListeningLogRecord;
}

/**
 * Pure, deterministic progress calculator for a single album across all gym sessions.
 *
 * Rules:
 * - Legacy / full-album logs (isPartial !== true) each count as 1 completed album listen.
 * - Partial logs (isPartial === true) accumulate unique track completions across dates.
 * - Once the active partial run covers all known tracks, the album transitions to Completed
 *   (+1 completed listen on that completion date) and the active run resets so a future
 *   re-listen can start cleanly without duplicating records.
 * - An unfinished partial run does NOT count toward completed album listens.
 */
export function computeAlbumProgress(
  rgId: string,
  sessions: GymSessionRecord[],
  options?: {
    knownTrackCount?: number | null;
    tracklist?: AlbumTrack[];
  },
): AlbumProgressSummary {
  const albumLogs: RawAlbumSessionLog[] = [];
  let maxSnapshot: number | null = null;
  let fallbackTrackCount: number | null = null;

  for (const session of sessions) {
    for (const log of session.logs) {
      if (log.album.musicbrainzReleaseGroupId !== rgId) continue;
      albumLogs.push({ sessionDate: session.sessionDate, log });
      if (typeof log.totalTracksSnapshot === 'number' && log.totalTracksSnapshot > 0) {
        maxSnapshot =
          maxSnapshot === null
            ? log.totalTracksSnapshot
            : Math.max(maxSnapshot, log.totalTracksSnapshot);
      }
      if (typeof log.album.trackCount === 'number' && log.album.trackCount > 0) {
        fallbackTrackCount =
          fallbackTrackCount === null
            ? log.album.trackCount
            : Math.max(fallbackTrackCount, log.album.trackCount);
      }
    }
  }

  // Chronological order (date ASC, then log creation order) so multi-day runs roll up deterministically
  albumLogs.sort((a, b) => {
    if (a.sessionDate !== b.sessionDate) return a.sessionDate < b.sessionDate ? -1 : 1;
    if (a.log.createdAt !== b.log.createdAt) return a.log.createdAt < b.log.createdAt ? -1 : 1;
    return a.log.id - b.log.id;
  });

  const tracklist = options?.tracklist;
  const totalTracks =
    tracklist && tracklist.length > 0
      ? tracklist.length
      : typeof options?.knownTrackCount === 'number' && options.knownTrackCount > 0
        ? options.knownTrackCount
        : fallbackTrackCount ?? maxSnapshot;

  const validTrackKeySet =
    tracklist && tracklist.length > 0 ? new Set(tracklist.map((t) => t.trackKey)) : null;

  let completedListenCount = 0;
  let partialSessionCount = 0;
  let totalDistinctTracksLogged = 0;

  let activeTrackMap = new Map<string, string>(); // trackKey -> sessionDate
  let activeRunDates: string[] = [];
  let lastCompletedTrackMap = new Map<string, string>();

  const historyEntries: AlbumSessionHistoryEntry[] = [];

  for (const { sessionDate, log } of albumLogs) {
    const isPartial = Boolean(log.isPartial);
    const dedupedTracks: TrackCompletionRecord[] = deduplicateTrackCompletions(
      (log.trackCompletions ?? []).map((t) => ({
        ...t,
        trackKey: isValidTrackKey(t.trackKey) ? t.trackKey : makeTrackKey(t.discNumber, t.trackNumber),
      })),
    );

    if (!isPartial) {
      completedListenCount += 1;
      historyEntries.push({
        sessionDate,
        isPartial: false,
        tracks: dedupedTracks,
        trackCount: dedupedTracks.length,
        trackRangeLabel:
          dedupedTracks.length > 0 ? formatTrackRangeLabel(dedupedTracks) : 'Full album',
        completedRunOnDate: true,
      });
      continue;
    }

    partialSessionCount += 1;
    totalDistinctTracksLogged += dedupedTracks.length;

    for (const track of dedupedTracks) {
      if (!activeTrackMap.has(track.trackKey)) {
        activeTrackMap.set(track.trackKey, sessionDate);
      }
    }
    if (dedupedTracks.length > 0 && !activeRunDates.includes(sessionDate)) {
      activeRunDates.push(sessionDate);
    }

    // Count tracks toward completion using valid tracklist keys when available
    const activeMatchedCount = validTrackKeySet
      ? Array.from(activeTrackMap.keys()).filter((k) => validTrackKeySet.has(k)).length
      : activeTrackMap.size;

    const completedThisRun =
      totalTracks !== null && totalTracks > 0 && activeMatchedCount >= totalTracks;

    if (completedThisRun) {
      completedListenCount += 1;
      lastCompletedTrackMap = new Map(activeTrackMap);
      activeTrackMap = new Map();
      activeRunDates = [];
    }

    historyEntries.push({
      sessionDate,
      isPartial: true,
      tracks: dedupedTracks,
      trackCount: dedupedTracks.length,
      trackRangeLabel: formatTrackRangeLabel(dedupedTracks),
      completedRunOnDate: completedThisRun,
    });
  }

  const hasActivePartial = activeTrackMap.size > 0;
  const status: AlbumProgressSummary['status'] = hasActivePartial
    ? 'in_progress'
    : completedListenCount > 0
      ? 'completed'
      : 'not_started';

  const displayTrackMap = hasActivePartial
    ? activeTrackMap
    : status === 'completed'
      ? lastCompletedTrackMap
      : new Map<string, string>();

  const completedTrackKeys = Array.from(displayTrackMap.keys()).sort((a, b) => {
    const pa = parseTrackKey(a);
    const pb = parseTrackKey(b);
    if (!pa || !pb) return a.localeCompare(b);
    if (pa.discNumber !== pb.discNumber) return pa.discNumber - pb.discNumber;
    return pa.trackNumber - pb.trackNumber;
  });

  const trackSessionDateMap: Record<string, string> = {};
  for (const [k, d] of displayTrackMap.entries()) {
    trackSessionDateMap[k] = d;
  }

  const completedCount = hasActivePartial
    ? validTrackKeySet
      ? completedTrackKeys.filter((k) => validTrackKeySet.has(k)).length
      : completedTrackKeys.length
    : status === 'completed'
      ? totalTracks !== null
        ? totalTracks
        : completedTrackKeys.length
      : 0;

  const remainingCount =
    totalTracks !== null ? Math.max(0, totalTracks - completedCount) : null;
  const percentComplete =
    totalTracks !== null && totalTracks > 0
      ? Math.min(100, Math.round((completedCount / totalTracks) * 100))
      : null;

  let nextTrack: AlbumProgressSummary['nextTrack'] = null;
  if (hasActivePartial) {
    if (tracklist && tracklist.length > 0) {
      const sortedList = [...tracklist].sort((a, b) =>
        a.discNumber !== b.discNumber ? a.discNumber - b.discNumber : a.trackNumber - b.trackNumber,
      );
      const firstUncompleted = sortedList.find((t) => !activeTrackMap.has(t.trackKey));
      if (firstUncompleted) {
        nextTrack = {
          trackKey: firstUncompleted.trackKey,
          discNumber: firstUncompleted.discNumber,
          trackNumber: firstUncompleted.trackNumber,
          title: firstUncompleted.title,
        };
      }
    } else if (totalTracks !== null && totalTracks > 0) {
      for (let t = 1; t <= totalTracks; t++) {
        const key = makeTrackKey(1, t);
        if (!activeTrackMap.has(key)) {
          nextTrack = { trackKey: key, discNumber: 1, trackNumber: t };
          break;
        }
      }
    }
  }

  // Newest sessions first for UI ledger display
  historyEntries.sort((a, b) =>
    a.sessionDate < b.sessionDate ? 1 : a.sessionDate > b.sessionDate ? -1 : 0,
  );

  return {
    status,
    completedCount,
    totalTracks,
    remainingCount,
    percentComplete,
    completedTrackKeys,
    trackSessionDateMap,
    nextTrack,
    completedListenCount,
    partialSessionCount,
    totalDistinctTracksLogged,
    inProgressSessionDates: [...activeRunDates].sort(),
    sessions: historyEntries,
  };
}

/**
 * Returns the list of session dates on which a multi-day partial run completed an album,
 * plus full-album listen dates, so statistics/monthly/yearly totals count each completed
 * album listen exactly once on its completion date.
 */
export function collectCompletedListenEvents(
  sessions: GymSessionRecord[],
): Array<{
  sessionDate: string;
  rgId: string;
  artistName: string;
  album: ListeningLogRecord['album'];
  wasPartialRun: boolean;
}> {
  const byAlbum = new Map<string, RawAlbumSessionLog[]>();
  for (const session of sessions) {
    for (const log of session.logs) {
      const rgId = log.album.musicbrainzReleaseGroupId;
      const list = byAlbum.get(rgId) ?? [];
      list.push({ sessionDate: session.sessionDate, log });
      byAlbum.set(rgId, list);
    }
  }

  const events: Array<{
    sessionDate: string;
    rgId: string;
    artistName: string;
    album: ListeningLogRecord['album'];
    wasPartialRun: boolean;
  }> = [];

  for (const [rgId, logs] of byAlbum.entries()) {
    logs.sort((a, b) => {
      if (a.sessionDate !== b.sessionDate) return a.sessionDate < b.sessionDate ? -1 : 1;
      if (a.log.createdAt !== b.log.createdAt) return a.log.createdAt < b.log.createdAt ? -1 : 1;
      return a.log.id - b.log.id;
    });

    let knownTotal: number | null = null;
    for (const { log } of logs) {
      if (typeof log.album.trackCount === 'number' && log.album.trackCount > 0) {
        knownTotal = knownTotal === null ? log.album.trackCount : Math.max(knownTotal, log.album.trackCount);
      }
      if (typeof log.totalTracksSnapshot === 'number' && log.totalTracksSnapshot > 0) {
        knownTotal = knownTotal === null ? log.totalTracksSnapshot : Math.max(knownTotal, log.totalTracksSnapshot);
      }
    }

    let activeKeys = new Set<string>();
    for (const { sessionDate, log } of logs) {
      if (!log.isPartial) {
        events.push({
          sessionDate,
          rgId,
          artistName: log.album.artistName,
          album: log.album,
          wasPartialRun: false,
        });
        continue;
      }
      for (const track of log.trackCompletions ?? []) {
        const key = isValidTrackKey(track.trackKey)
          ? track.trackKey
          : makeTrackKey(track.discNumber, track.trackNumber);
        activeKeys.add(key);
      }
      const total = knownTotal ?? log.totalTracksSnapshot ?? null;
      if (total !== null && total > 0 && activeKeys.size >= total) {
        events.push({
          sessionDate,
          rgId,
          artistName: log.album.artistName,
          album: log.album,
          wasPartialRun: true,
        });
        activeKeys = new Set();
      }
    }
  }

  return events;
}

/**
 * Conservative text normalizer for matching the same album across providers
 * (e.g. when a user logged via MusicBrainz or Spotify and later searches iTunes).
 */
export function normalizeMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Finds an existing diary album matching a search result so progress is restored
 * and duplicate album rows are avoided across searches and providers.
 * Prefers exact release-group ID match, then unambiguous normalized title + artist match.
 */
export function findMatchingDiaryAlbum<
  T extends {
    album: {
      musicbrainzReleaseGroupId: string;
      title: string;
      artistName: string;
    };
    lastLoggedDate: string;
    progress?: AlbumProgressSummary;
  },
>(
  candidate: {
    musicbrainzReleaseGroupId: string;
    title: string;
    artistName: string;
  },
  diaryAlbums: T[],
): T | null {
  const exact = diaryAlbums.find(
    (d) => d.album.musicbrainzReleaseGroupId === candidate.musicbrainzReleaseGroupId,
  );
  if (exact) return exact;

  const targetTitle = normalizeMatchText(candidate.title);
  const targetArtist = normalizeMatchText(candidate.artistName);
  if (!targetTitle || !targetArtist) return null;

  const matches = diaryAlbums.filter(
    (d) =>
      normalizeMatchText(d.album.title) === targetTitle &&
      normalizeMatchText(d.album.artistName) === targetArtist,
  );
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  const inProgress = matches.find((m) => m.progress?.status === 'in_progress');
  if (inProgress) return inProgress;

  return [...matches].sort((a, b) =>
    a.lastLoggedDate < b.lastLoggedDate ? 1 : a.lastLoggedDate > b.lastLoggedDate ? -1 : 0,
  )[0];
}

export interface SessionTrackPartition {
  /** Tracks already completed in the active partial run on OTHER dates (locked, never re-logged). */
  previousTrackDateMap: Record<string, string>;
  /** Keys completed in the active partial run on other dates. */
  previousTrackKeys: Set<string>;
  /** Tracks already logged on the currently selected visit date (editable when editing that date). */
  currentDateTrackKeys: Set<string>;
  /** True when the album currently has an unfinished multi-day run. */
  hasActivePartialRun: boolean;
  /** True when the album has completed listen(s) and no active unfinished run. */
  isCompletedIdle: boolean;
}

/**
 * Splits an album's progress into previously completed tracks (other dates),
 * current-date logged tracks, and active-run status for a target sessionDate.
 * Ensures previously completed tracks are displayed checked & locked without
 * being re-submitted when logging a new session date.
 */
export function partitionTrackKeysForSessionDate(
  progress: AlbumProgressSummary,
  sessionDate: string,
  sessions: GymSessionRecord[],
  rgId: string,
): SessionTrackPartition {
  const existingSession = sessions.find((s) => s.sessionDate === sessionDate) ?? null;
  const existingLogOnDate = existingSession?.logs.find(
    (l) => l.album.musicbrainzReleaseGroupId === rgId,
  );
  const currentDateTrackKeys = new Set<string>(
    existingLogOnDate?.isPartial
      ? (existingLogOnDate.trackCompletions ?? []).map((t) =>
          isValidTrackKey(t.trackKey) ? t.trackKey : makeTrackKey(t.discNumber, t.trackNumber),
        )
      : [],
  );

  // If the album is in progress, lock all active-run tracks completed on OTHER dates.
  // If editing the exact partial session that completed a run, also lock the earlier dates from that run.
  const previousTrackDateMap: Record<string, string> = {};
  const previousTrackKeys = new Set<string>();

  if (progress.status === 'in_progress') {
    for (const [key, date] of Object.entries(progress.trackSessionDateMap)) {
      if (date !== sessionDate) {
        previousTrackDateMap[key] = date;
        previousTrackKeys.add(key);
      }
    }
  } else if (existingLogOnDate?.isPartial && progress.status === 'completed') {
    for (const [key, date] of Object.entries(progress.trackSessionDateMap)) {
      if (date !== sessionDate) {
        previousTrackDateMap[key] = date;
        previousTrackKeys.add(key);
      }
    }
  }

  return {
    previousTrackDateMap,
    previousTrackKeys,
    currentDateTrackKeys,
    hasActivePartialRun: progress.status === 'in_progress',
    isCompletedIdle: progress.status === 'completed' && !existingLogOnDate?.isPartial,
  };
}

export interface SelectionPreview {
  previousCount: number;
  selectedNewCount: number;
  projectedCompleted: number;
  totalTracks: number | null;
  remainingAfter: number | null;
  percentAfter: number | null;
  willCompleteAlbum: boolean;
}

export function computeSelectionPreview(params: {
  previousKeys: Set<string>;
  selectedKeys: Set<string>;
  validTrackKeys?: Set<string> | null;
  totalTracks: number | null;
}): SelectionPreview {
  const { previousKeys, selectedKeys, validTrackKeys, totalTracks } = params;

  const isValid = (key: string) => (!validTrackKeys ? true : validTrackKeys.has(key));

  let previousCount = 0;
  for (const key of previousKeys) {
    if (isValid(key)) previousCount += 1;
  }

  let selectedNewCount = 0;
  for (const key of selectedKeys) {
    if (!previousKeys.has(key) && isValid(key)) {
      selectedNewCount += 1;
    }
  }

  const projectedCompleted = previousCount + selectedNewCount;
  const remainingAfter =
    totalTracks !== null ? Math.max(0, totalTracks - projectedCompleted) : null;
  const percentAfter =
    totalTracks !== null && totalTracks > 0
      ? Math.min(100, Math.round((projectedCompleted / totalTracks) * 100))
      : null;
  const willCompleteAlbum =
    totalTracks !== null &&
    totalTracks > 0 &&
    projectedCompleted >= totalTracks &&
    selectedNewCount > 0;

  return {
    previousCount,
    selectedNewCount,
    projectedCompleted,
    totalTracks,
    remainingAfter,
    percentAfter,
    willCompleteAlbum,
  };
}

export interface TrackPanelSubmitReconciliation {
  /** Whether to run an additive single-album save or an authoritative full-visit replacement. */
  strategy: 'save_partial_progress' | 'upsert_session';
  /** Deduplicated authoritative album queue for the visit after applying the submitted album. */
  nextAlbums: AlbumInput[];
  /** Release-group IDs that existed on the saved visit previously and were removed from the queue. */
  removedRgIds: string[];
}

/**
 * Reconciles a direct Log Listening / Log Full Album submission from TrackSelectionPanel
 * against the authoritative Visit Queue and the previously saved session logs for that date.
 *
 * If any previously saved album was removed from the Visit Queue (or multiple albums are queued),
 * the caller MUST replace the entire session (`upsert_session`) so removed albums are never
 * left behind by the additive single-album partial progress endpoint.
 */
export function reconcileTrackPanelSubmit(params: {
  existingSessionLogs: Array<{ album: { musicbrainzReleaseGroupId: string } }>;
  queuedAlbums: AlbumInput[];
  submittedAlbum: AlbumInput;
}): TrackPanelSubmitReconciliation {
  const { existingSessionLogs, queuedAlbums, submittedAlbum } = params;
  const rgId = submittedAlbum.musicbrainzReleaseGroupId;

  const seen = new Set<string>();
  const nextAlbums: AlbumInput[] = [];
  let replacedInQueue = false;

  for (const album of queuedAlbums) {
    const id = album.musicbrainzReleaseGroupId;
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === rgId) {
      nextAlbums.push(submittedAlbum);
      replacedInQueue = true;
    } else {
      nextAlbums.push(album);
    }
  }

  if (!replacedInQueue && !seen.has(rgId)) {
    nextAlbums.push(submittedAlbum);
    seen.add(rgId);
  }

  const otherQueuedCount = nextAlbums.filter((a) => a.musicbrainzReleaseGroupId !== rgId).length;
  const removedRgIds = Array.from(
    new Set(
      existingSessionLogs
        .map((log) => log.album.musicbrainzReleaseGroupId)
        .filter((id) => !seen.has(id)),
    ),
  );

  return {
    strategy: otherQueuedCount === 0 && removedRgIds.length === 0 ? 'save_partial_progress' : 'upsert_session',
    nextAlbums,
    removedRgIds,
  };
}

