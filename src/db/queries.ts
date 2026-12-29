import { and, asc, desc, eq, gt, inArray, notInArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  albumSearchCache,
  albums,
  gymSessions,
  listeningLogs,
  profiles,
  trackCompletions,
} from './schema.ts';
import type {
  AlbumInput,
  AlbumRecord,
  GymSessionRecord,
  ListeningLogRecord,
  MusicBrainzSearchResult,
  ProfileRecord,
  TrackCompletionInput,
  TrackCompletionRecord,
} from '../types.ts';
import { buildCoverArtUrl, isCustomArtworkDataUrl, isMusicBrainzUuid, upgradeCoverArtUrl } from '../lib/artwork.ts';
import { deduplicateTrackCompletions, isValidTrackKey, makeTrackKey } from '../lib/progress.ts';

function toIsoString(val: Date | string | null | undefined): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapProfile(row: typeof profiles.$inferSelect): ProfileRecord {
  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    displayName: row.displayName,
    createdAt: toIsoString(row.createdAt),
  };
}

function mapAlbum(row: typeof albums.$inferSelect): AlbumRecord {
  return {
    id: row.id,
    musicbrainzReleaseGroupId: row.musicbrainzReleaseGroupId,
    musicbrainzReleaseId: row.musicbrainzReleaseId ?? null,
    title: row.title,
    artistName: row.artistName,
    releaseDate: row.releaseDate ?? null,
    artworkUrl: row.artworkUrl ? upgradeCoverArtUrl(row.artworkUrl, '1200') : null,
    trackCount: row.trackCount ?? null,
    primaryType: row.primaryType ?? null,
    createdAt: toIsoString(row.createdAt),
  };
}

function sanitizeDbError(context: string, error: unknown): Error {
  console.error(`Database error (${context}):`, error);
  return new Error('Database request failed. Please try again.', { cause: error });
}

export async function getOrCreateProfile(
  uid: string,
  email: string,
  fallbackDisplayName?: string,
): Promise<ProfileRecord> {
  try {
    const existing = await db.select().from(profiles).where(eq(profiles.uid, uid)).limit(1);
    if (existing[0]) {
      if (email && existing[0].email !== email) {
        const updated = await db
          .update(profiles)
          .set({ email })
          .where(eq(profiles.id, existing[0].id))
          .returning();
        return mapProfile(updated[0] ?? existing[0]);
      }
      return mapProfile(existing[0]);
    }

    const displayName =
      fallbackDisplayName?.trim() || (email ? email.split('@')[0] : 'Listener');

    const inserted = await db
      .insert(profiles)
      .values({ uid, email, displayName })
      .onConflictDoUpdate({
        target: profiles.uid,
        set: { email },
      })
      .returning();

    return mapProfile(inserted[0]);
  } catch (error) {
    throw sanitizeDbError('getOrCreateProfile', error);
  }
}

export async function updateProfileDisplayName(
  uid: string,
  displayName: string,
): Promise<ProfileRecord> {
  try {
    const rows = await db
      .update(profiles)
      .set({ displayName: displayName.trim() })
      .where(eq(profiles.uid, uid))
      .returning();
    if (!rows[0]) {
      throw new Error('Profile not found.');
    }
    return mapProfile(rows[0]);
  } catch (error) {
    throw sanitizeDbError('updateProfileDisplayName', error);
  }
}

function mapTrackCompletion(
  row: typeof trackCompletions.$inferSelect,
): TrackCompletionRecord {
  return {
    id: row.id,
    profileId: row.profileId,
    gymSessionId: row.gymSessionId,
    albumId: row.albumId,
    trackKey: row.trackKey,
    providerTrackId: row.providerTrackId ?? null,
    discNumber: row.discNumber,
    trackNumber: row.trackNumber,
    trackTitle: row.trackTitle,
    durationMs: row.durationMs ?? null,
    createdAt: toIsoString(row.createdAt),
  };
}

async function hydrateSessions(sessionRows: Array<typeof gymSessions.$inferSelect>): Promise<GymSessionRecord[]> {
  if (sessionRows.length === 0) return [];

  const sessionIds = sessionRows.map((s) => s.id);
  const [logRows, completionRows] = await Promise.all([
    db
      .select({
        log: listeningLogs,
        album: albums,
      })
      .from(listeningLogs)
      .innerJoin(albums, eq(listeningLogs.albumId, albums.id))
      .where(inArray(listeningLogs.gymSessionId, sessionIds))
      .orderBy(asc(listeningLogs.sortOrder), asc(listeningLogs.id)),
    db
      .select()
      .from(trackCompletions)
      .where(inArray(trackCompletions.gymSessionId, sessionIds))
      .orderBy(asc(trackCompletions.discNumber), asc(trackCompletions.trackNumber), asc(trackCompletions.id)),
  ]);

  const completionsBySessionAlbum = new Map<string, TrackCompletionRecord[]>();
  for (const row of completionRows) {
    const key = `${row.gymSessionId}:${row.albumId}`;
    const list = completionsBySessionAlbum.get(key) ?? [];
    list.push(mapTrackCompletion(row));
    completionsBySessionAlbum.set(key, list);
  }

  const logsBySession = new Map<number, ListeningLogRecord[]>();
  for (const row of logRows) {
    const list = logsBySession.get(row.log.gymSessionId) ?? [];
    const compKey = `${row.log.gymSessionId}:${row.log.albumId}`;
    list.push({
      id: row.log.id,
      gymSessionId: row.log.gymSessionId,
      albumId: row.log.albumId,
      sortOrder: row.log.sortOrder,
      isPartial: row.log.isPartial,
      totalTracksSnapshot: row.log.totalTracksSnapshot ?? null,
      trackCompletions: completionsBySessionAlbum.get(compKey) ?? [],
      createdAt: toIsoString(row.log.createdAt),
      album: mapAlbum(row.album),
    });
    logsBySession.set(row.log.gymSessionId, list);
  }

  return sessionRows.map((s) => ({
    id: s.id,
    profileId: s.profileId,
    sessionDate: String(s.sessionDate),
    createdAt: toIsoString(s.createdAt),
    updatedAt: toIsoString(s.updatedAt),
    logs: logsBySession.get(s.id) ?? [],
  }));
}

export async function getSessionsForProfile(profileId: number): Promise<GymSessionRecord[]> {
  try {
    const sessionRows = await db
      .select()
      .from(gymSessions)
      .where(eq(gymSessions.profileId, profileId))
      .orderBy(desc(gymSessions.sessionDate));
    return await hydrateSessions(sessionRows);
  } catch (error) {
    throw sanitizeDbError('getSessionsForProfile', error);
  }
}

export async function getSessionByDate(
  profileId: number,
  sessionDate: string,
): Promise<GymSessionRecord | null> {
  try {
    const sessionRows = await db
      .select()
      .from(gymSessions)
      .where(and(eq(gymSessions.profileId, profileId), eq(gymSessions.sessionDate, sessionDate)))
      .limit(1);
    if (!sessionRows[0]) return null;
    const hydrated = await hydrateSessions(sessionRows);
    return hydrated[0] ?? null;
  } catch (error) {
    throw sanitizeDbError('getSessionByDate', error);
  }
}

async function upsertAlbumInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: AlbumInput,
): Promise<typeof albums.$inferSelect> {
  const incomingArtwork = input.artworkUrl?.trim()
    ? upgradeCoverArtUrl(input.artworkUrl.trim(), '1200')
    : buildCoverArtUrl('release-group', input.musicbrainzReleaseGroupId, '1200');

  const existing = await tx
    .select()
    .from(albums)
    .where(eq(albums.musicbrainzReleaseGroupId, input.musicbrainzReleaseGroupId))
    .limit(1);

  if (existing[0]) {
    const existingIsCustom = isCustomArtworkDataUrl(existing[0].artworkUrl);
    const incomingIsCustom = isCustomArtworkDataUrl(incomingArtwork);
    const upgradedExisting = existing[0].artworkUrl
      ? upgradeCoverArtUrl(existing[0].artworkUrl, '1200')
      : null;

    // Never overwrite user's custom artwork with automatic archive artwork
    const nextArtwork = existingIsCustom
      ? existing[0].artworkUrl
      : incomingIsCustom
        ? incomingArtwork
        : upgradedExisting ?? incomingArtwork;

    const needsUpdate =
      (!existing[0].musicbrainzReleaseId && input.musicbrainzReleaseId) ||
      (!existing[0].trackCount && input.trackCount) ||
      (!existing[0].releaseDate && input.releaseDate) ||
      (!existing[0].primaryType && input.primaryType) ||
      nextArtwork !== existing[0].artworkUrl;

    if (needsUpdate) {
      const [updated] = await tx
        .update(albums)
        .set({
          musicbrainzReleaseId: existing[0].musicbrainzReleaseId ?? input.musicbrainzReleaseId ?? null,
          trackCount: existing[0].trackCount ?? input.trackCount ?? null,
          releaseDate: existing[0].releaseDate ?? input.releaseDate ?? null,
          primaryType: existing[0].primaryType ?? input.primaryType ?? null,
          artworkUrl: nextArtwork,
        })
        .where(eq(albums.id, existing[0].id))
        .returning();
      return updated;
    }
    return existing[0];
  }

  const artworkUrl = incomingArtwork;

  const [inserted] = await tx
    .insert(albums)
    .values({
      musicbrainzReleaseGroupId: input.musicbrainzReleaseGroupId,
      musicbrainzReleaseId: input.musicbrainzReleaseId ?? null,
      title: input.title.trim(),
      artistName: input.artistName.trim(),
      releaseDate: input.releaseDate ?? null,
      artworkUrl,
      trackCount: input.trackCount ?? null,
      primaryType: input.primaryType ?? null,
    })
    .onConflictDoUpdate({
      target: albums.musicbrainzReleaseGroupId,
      set: { title: input.title.trim() },
    })
    .returning();

  return inserted;
}

export async function upsertGymSession(
  profileId: number,
  sessionDate: string,
  mode: 'music' | 'none',
  albumInputs: AlbumInput[],
): Promise<GymSessionRecord> {
  try {
    // Deduplicate by release group ID to prevent duplicate album rows inside one session
    const seen = new Set<string>();
    const dedupedAlbums =
      mode === 'none'
        ? []
        : albumInputs.filter((a) => {
            if (seen.has(a.musicbrainzReleaseGroupId)) return false;
            seen.add(a.musicbrainzReleaseGroupId);
            return true;
          });

    const sessionId = await db.transaction(async (tx) => {
      const [session] = await tx
        .insert(gymSessions)
        .values({
          profileId,
          sessionDate,
        })
        .onConflictDoUpdate({
          target: [gymSessions.profileId, gymSessions.sessionDate],
          set: { updatedAt: new Date() },
        })
        .returning();

      // Snapshot existing partial metadata so saving a session does not wipe track progress
      const existingLogs = await tx
        .select()
        .from(listeningLogs)
        .where(eq(listeningLogs.gymSessionId, session.id));
      const existingLogByAlbumId = new Map<number, typeof listeningLogs.$inferSelect>();
      for (const row of existingLogs) {
        existingLogByAlbumId.set(row.albumId, row);
      }

      // Replace listening logs atomically
      await tx.delete(listeningLogs).where(eq(listeningLogs.gymSessionId, session.id));

      const retainedAlbumIds: number[] = [];

      for (let i = 0; i < dedupedAlbums.length; i++) {
        const input = dedupedAlbums[i];
        const albumRow = await upsertAlbumInTx(tx, input);
        retainedAlbumIds.push(albumRow.id);

        const prevLog = existingLogByAlbumId.get(albumRow.id);
        const hasExplicitPartial = typeof input.isPartial === 'boolean';
        const hasExplicitTracks = Array.isArray(input.trackCompletions);

        const isPartial = hasExplicitPartial ? Boolean(input.isPartial) : (prevLog?.isPartial ?? false);
        const totalTracksSnapshot =
          typeof input.totalTracksSnapshot === 'number' && input.totalTracksSnapshot > 0
            ? input.totalTracksSnapshot
            : input.totalTracksSnapshot === null
              ? null
              : (prevLog?.totalTracksSnapshot ?? albumRow.trackCount ?? null);

        await tx
          .insert(listeningLogs)
          .values({
            gymSessionId: session.id,
            albumId: albumRow.id,
            sortOrder: i,
            isPartial,
            totalTracksSnapshot,
          })
          .onConflictDoNothing({
            target: [listeningLogs.gymSessionId, listeningLogs.albumId],
          });

        if (hasExplicitTracks) {
          await tx
            .delete(trackCompletions)
            .where(
              and(
                eq(trackCompletions.profileId, profileId),
                eq(trackCompletions.gymSessionId, session.id),
                eq(trackCompletions.albumId, albumRow.id),
              ),
            );

          const dedupedTracks = deduplicateTrackCompletions(
            (input.trackCompletions ?? []).map((t) => ({
              ...t,
              trackKey: isValidTrackKey(t.trackKey)
                ? t.trackKey.trim()
                : makeTrackKey(t.discNumber, t.trackNumber),
            })),
          );

          if (dedupedTracks.length > 0) {
            await tx
              .insert(trackCompletions)
              .values(
                dedupedTracks.map((t) => ({
                  profileId,
                  gymSessionId: session.id,
                  albumId: albumRow.id,
                  trackKey: t.trackKey,
                  providerTrackId: t.providerTrackId ?? null,
                  discNumber: t.discNumber,
                  trackNumber: t.trackNumber,
                  trackTitle: t.trackTitle.trim() || `Track ${t.trackNumber}`,
                  durationMs:
                    typeof t.durationMs === 'number' && t.durationMs > 0
                      ? Math.round(t.durationMs)
                      : null,
                })),
              )
              .onConflictDoNothing({
                target: [
                  trackCompletions.profileId,
                  trackCompletions.gymSessionId,
                  trackCompletions.albumId,
                  trackCompletions.trackKey,
                ],
              });
          }
        }
      }

      // Remove track completions only for albums removed from this session date
      if (retainedAlbumIds.length === 0) {
        await tx
          .delete(trackCompletions)
          .where(
            and(
              eq(trackCompletions.profileId, profileId),
              eq(trackCompletions.gymSessionId, session.id),
            ),
          );
      } else {
        await tx
          .delete(trackCompletions)
          .where(
            and(
              eq(trackCompletions.profileId, profileId),
              eq(trackCompletions.gymSessionId, session.id),
              notInArray(trackCompletions.albumId, retainedAlbumIds),
            ),
          );
      }

      return session.id;
    });

    const sessionRows = await db
      .select()
      .from(gymSessions)
      .where(eq(gymSessions.id, sessionId))
      .limit(1);
    const hydrated = await hydrateSessions(sessionRows);
    return hydrated[0];
  } catch (error) {
    throw sanitizeDbError('upsertGymSession', error);
  }
}

export async function savePartialAlbumProgress(
  profileId: number,
  sessionDate: string,
  albumInput: AlbumInput,
  payload: {
    isPartial: boolean;
    totalTracksSnapshot?: number | null;
    tracks: TrackCompletionInput[];
  },
): Promise<GymSessionRecord> {
  try {
    const dedupedTracks = deduplicateTrackCompletions(
      payload.tracks.map((t) => ({
        ...t,
        trackKey: isValidTrackKey(t.trackKey)
          ? t.trackKey.trim()
          : makeTrackKey(t.discNumber, t.trackNumber),
      })),
    );

    const sessionId = await db.transaction(async (tx) => {
      const [session] = await tx
        .insert(gymSessions)
        .values({ profileId, sessionDate })
        .onConflictDoUpdate({
          target: [gymSessions.profileId, gymSessions.sessionDate],
          set: { updatedAt: new Date() },
        })
        .returning();

      const albumRow = await upsertAlbumInTx(tx, {
        ...albumInput,
        trackCount:
          albumInput.trackCount ??
          (typeof payload.totalTracksSnapshot === 'number' && payload.totalTracksSnapshot > 0
            ? payload.totalTracksSnapshot
            : null),
      });

      // Always clear prior completions for this exact (profile, session, album) so edits replace cleanly
      await tx
        .delete(trackCompletions)
        .where(
          and(
            eq(trackCompletions.profileId, profileId),
            eq(trackCompletions.gymSessionId, session.id),
            eq(trackCompletions.albumId, albumRow.id),
          ),
        );

      // Clearing all tracks on a partial session removes this album's log from that date without touching other albums
      if (payload.isPartial && dedupedTracks.length === 0) {
        await tx
          .delete(listeningLogs)
          .where(
            and(
              eq(listeningLogs.gymSessionId, session.id),
              eq(listeningLogs.albumId, albumRow.id),
            ),
          );
        return session.id;
      }

      const existingLogs = await tx
        .select({
          albumId: listeningLogs.albumId,
          sortOrder: listeningLogs.sortOrder,
        })
        .from(listeningLogs)
        .where(eq(listeningLogs.gymSessionId, session.id));

      const existingForAlbum = existingLogs.find((l) => l.albumId === albumRow.id);
      const nextOrder = existingForAlbum
        ? existingForAlbum.sortOrder
        : existingLogs.length > 0
          ? Math.max(...existingLogs.map((l) => l.sortOrder)) + 1
          : 0;

      const snapshotCount =
        typeof payload.totalTracksSnapshot === 'number' && payload.totalTracksSnapshot > 0
          ? payload.totalTracksSnapshot
          : albumRow.trackCount ?? null;

      await tx
        .insert(listeningLogs)
        .values({
          gymSessionId: session.id,
          albumId: albumRow.id,
          sortOrder: nextOrder,
          isPartial: payload.isPartial,
          totalTracksSnapshot: snapshotCount,
        })
        .onConflictDoUpdate({
          target: [listeningLogs.gymSessionId, listeningLogs.albumId],
          set: {
            isPartial: payload.isPartial,
            totalTracksSnapshot: snapshotCount,
          },
        });

      if (dedupedTracks.length > 0) {
        await tx
          .insert(trackCompletions)
          .values(
            dedupedTracks.map((t) => ({
              profileId,
              gymSessionId: session.id,
              albumId: albumRow.id,
              trackKey: t.trackKey,
              providerTrackId: t.providerTrackId ?? null,
              discNumber: t.discNumber,
              trackNumber: t.trackNumber,
              trackTitle: t.trackTitle.trim() || `Track ${t.trackNumber}`,
              durationMs:
                typeof t.durationMs === 'number' && t.durationMs > 0
                  ? Math.round(t.durationMs)
                  : null,
            })),
          )
          .onConflictDoNothing({
            target: [
              trackCompletions.profileId,
              trackCompletions.gymSessionId,
              trackCompletions.albumId,
              trackCompletions.trackKey,
            ],
          });
      }

      return session.id;
    });

    const sessionRows = await db
      .select()
      .from(gymSessions)
      .where(eq(gymSessions.id, sessionId))
      .limit(1);
    const hydrated = await hydrateSessions(sessionRows);
    return hydrated[0];
  } catch (error) {
    throw sanitizeDbError('savePartialAlbumProgress', error);
  }
}

export async function addAlbumToSession(
  profileId: number,
  sessionDate: string,
  albumInput: AlbumInput,
): Promise<GymSessionRecord> {
  try {
    const sessionId = await db.transaction(async (tx) => {
      const [session] = await tx
        .insert(gymSessions)
        .values({ profileId, sessionDate })
        .onConflictDoUpdate({
          target: [gymSessions.profileId, gymSessions.sessionDate],
          set: { updatedAt: new Date() },
        })
        .returning();

      const albumRow = await upsertAlbumInTx(tx, albumInput);
      const existingLogs = await tx
        .select({ sortOrder: listeningLogs.sortOrder })
        .from(listeningLogs)
        .where(eq(listeningLogs.gymSessionId, session.id));

      const nextOrder =
        existingLogs.length > 0 ? Math.max(...existingLogs.map((l) => l.sortOrder)) + 1 : 0;

      await tx
        .insert(listeningLogs)
        .values({
          gymSessionId: session.id,
          albumId: albumRow.id,
          sortOrder: nextOrder,
        })
        .onConflictDoNothing({
          target: [listeningLogs.gymSessionId, listeningLogs.albumId],
        });

      return session.id;
    });

    const sessionRows = await db
      .select()
      .from(gymSessions)
      .where(eq(gymSessions.id, sessionId))
      .limit(1);
    const hydrated = await hydrateSessions(sessionRows);
    return hydrated[0];
  } catch (error) {
    throw sanitizeDbError('addAlbumToSession', error);
  }
}

export async function removeAlbumFromSession(
  profileId: number,
  sessionDate: string,
  albumId: number,
): Promise<GymSessionRecord | null> {
  try {
    const sessionRows = await db
      .select()
      .from(gymSessions)
      .where(and(eq(gymSessions.profileId, profileId), eq(gymSessions.sessionDate, sessionDate)))
      .limit(1);

    const session = sessionRows[0];
    if (!session) return null;

    await db.transaction(async (tx) => {
      await tx
        .delete(trackCompletions)
        .where(
          and(
            eq(trackCompletions.profileId, profileId),
            eq(trackCompletions.gymSessionId, session.id),
            eq(trackCompletions.albumId, albumId),
          ),
        );
      await tx
        .delete(listeningLogs)
        .where(and(eq(listeningLogs.gymSessionId, session.id), eq(listeningLogs.albumId, albumId)));
      await tx
        .update(gymSessions)
        .set({ updatedAt: new Date() })
        .where(eq(gymSessions.id, session.id));
    });

    return await getSessionByDate(profileId, sessionDate);
  } catch (error) {
    throw sanitizeDbError('removeAlbumFromSession', error);
  }
}

export async function deleteGymSession(profileId: number, sessionDate: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(gymSessions)
      .where(and(eq(gymSessions.profileId, profileId), eq(gymSessions.sessionDate, sessionDate)))
      .returning({ id: gymSessions.id });
    return deleted.length > 0;
  } catch (error) {
    throw sanitizeDbError('deleteGymSession', error);
  }
}

export async function getAlbumDetailForProfile(
  profileId: number,
  albumId: number,
): Promise<{
  album: AlbumRecord;
  dates: string[];
  sessions: Array<{
    sessionDate: string;
    isPartial: boolean;
    totalTracksSnapshot: number | null;
    trackCompletions: TrackCompletionRecord[];
  }>;
} | null> {
  try {
    const albumRows = await db.select().from(albums).where(eq(albums.id, albumId)).limit(1);
    if (!albumRows[0]) return null;

    const historyRows = await db
      .select({
        gymSessionId: gymSessions.id,
        sessionDate: gymSessions.sessionDate,
        isPartial: listeningLogs.isPartial,
        totalTracksSnapshot: listeningLogs.totalTracksSnapshot,
      })
      .from(listeningLogs)
      .innerJoin(gymSessions, eq(listeningLogs.gymSessionId, gymSessions.id))
      .where(and(eq(gymSessions.profileId, profileId), eq(listeningLogs.albumId, albumId)))
      .orderBy(desc(gymSessions.sessionDate));

    const completionRows = await db
      .select()
      .from(trackCompletions)
      .where(
        and(eq(trackCompletions.profileId, profileId), eq(trackCompletions.albumId, albumId)),
      )
      .orderBy(
        asc(trackCompletions.discNumber),
        asc(trackCompletions.trackNumber),
        asc(trackCompletions.id),
      );

    const bySessionId = new Map<number, TrackCompletionRecord[]>();
    for (const row of completionRows) {
      const list = bySessionId.get(row.gymSessionId) ?? [];
      list.push(mapTrackCompletion(row));
      bySessionId.set(row.gymSessionId, list);
    }

    return {
      album: mapAlbum(albumRows[0]),
      dates: historyRows.map((r) => String(r.sessionDate)),
      sessions: historyRows.map((r) => ({
        sessionDate: String(r.sessionDate),
        isPartial: r.isPartial,
        totalTracksSnapshot: r.totalTracksSnapshot ?? null,
        trackCompletions: bySessionId.get(r.gymSessionId) ?? [],
      })),
    };
  } catch (error) {
    throw sanitizeDbError('getAlbumDetailForProfile', error);
  }
}

export async function updateAlbumMetadataByRgId(
  rgId: string,
  details: {
    musicbrainzReleaseId?: string | null;
    trackCount?: number | null;
    releaseDate?: string | null;
    artworkUrl?: string | null;
  },
): Promise<AlbumRecord | null> {
  try {
    const existing = await db
      .select()
      .from(albums)
      .where(eq(albums.musicbrainzReleaseGroupId, rgId))
      .limit(1);
    if (!existing[0]) return null;

    // Never overwrite user-supplied custom artwork during automatic metadata refreshes
    const existingIsCustom = isCustomArtworkDataUrl(existing[0].artworkUrl);
    const nextArtwork = existingIsCustom
      ? existing[0].artworkUrl
      : details.artworkUrl && !isCustomArtworkDataUrl(details.artworkUrl)
        ? upgradeCoverArtUrl(details.artworkUrl, '1200')
        : existing[0].artworkUrl
          ? upgradeCoverArtUrl(existing[0].artworkUrl, '1200')
          : null;

    const [updated] = await db
      .update(albums)
      .set({
        musicbrainzReleaseId: details.musicbrainzReleaseId ?? existing[0].musicbrainzReleaseId,
        trackCount: details.trackCount ?? existing[0].trackCount,
        releaseDate: details.releaseDate ?? existing[0].releaseDate,
        artworkUrl: nextArtwork,
      })
      .where(eq(albums.id, existing[0].id))
      .returning();

    return mapAlbum(updated);
  } catch (error) {
    console.error('Failed to enrich album metadata:', error);
    return null;
  }
}

export async function setAlbumCustomArtworkForProfile(
  profileId: number,
  rgId: string,
  artworkUrl: string | null,
): Promise<{ status: 'ok'; album: AlbumRecord } | { status: 'not_found' } | { status: 'forbidden' }> {
  try {
    const albumRows = await db
      .select()
      .from(albums)
      .where(eq(albums.musicbrainzReleaseGroupId, rgId))
      .limit(1);
    const album = albumRows[0];
    if (!album) return { status: 'not_found' };

    const ownership = await db
      .select({ id: listeningLogs.id })
      .from(listeningLogs)
      .innerJoin(gymSessions, eq(listeningLogs.gymSessionId, gymSessions.id))
      .where(and(eq(gymSessions.profileId, profileId), eq(listeningLogs.albumId, album.id)))
      .limit(1);
    if (!ownership[0]) return { status: 'forbidden' };

    const nextArtwork =
      artworkUrl ?? (isMusicBrainzUuid(rgId) ? buildCoverArtUrl('release-group', rgId, '1200') : null);
    const [updated] = await db
      .update(albums)
      .set({ artworkUrl: nextArtwork })
      .where(eq(albums.id, album.id))
      .returning();

    return { status: 'ok', album: mapAlbum(updated) };
  } catch (error) {
    throw sanitizeDbError('setAlbumCustomArtworkForProfile', error);
  }
}

export async function getCachedSearch(queryKey: string): Promise<MusicBrainzSearchResult[] | null> {
  try {
    const rows = await db
      .select()
      .from(albumSearchCache)
      .where(and(eq(albumSearchCache.queryKey, queryKey), gt(albumSearchCache.expiresAt, new Date())))
      .limit(1);
    if (!rows[0]) return null;
    return rows[0].resultsJson as MusicBrainzSearchResult[];
  } catch {
    return null;
  }
}

export async function getStaleCachedSearch(
  queryKey: string,
): Promise<MusicBrainzSearchResult[] | null> {
  try {
    const rows = await db
      .select()
      .from(albumSearchCache)
      .where(eq(albumSearchCache.queryKey, queryKey))
      .limit(1);
    if (!rows[0]) return null;
    const data = rows[0].resultsJson as MusicBrainzSearchResult[];
    return Array.isArray(data) && data.length > 0 ? data : null;
  } catch {
    return null;
  }
}

export async function setCachedSearch(
  queryKey: string,
  results: MusicBrainzSearchResult[],
  ttlHours = 24,
): Promise<void> {
  try {
    const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
    await db
      .insert(albumSearchCache)
      .values({ queryKey, resultsJson: results, expiresAt })
      .onConflictDoUpdate({
        target: albumSearchCache.queryKey,
        set: { resultsJson: results, expiresAt },
      });
  } catch (error) {
    console.error('Failed to write search cache:', error);
  }
}
