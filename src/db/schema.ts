import { relations } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const profiles = pgTable(
  'profiles',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('profiles_uid_idx').on(table.uid)],
);

export const albums = pgTable(
  'albums',
  {
    id: serial('id').primaryKey(),
    musicbrainzReleaseGroupId: text('musicbrainz_release_group_id').notNull().unique(),
    musicbrainzReleaseId: text('musicbrainz_release_id'),
    title: text('title').notNull(),
    artistName: text('artist_name').notNull(),
    releaseDate: text('release_date'),
    artworkUrl: text('artwork_url'),
    trackCount: integer('track_count'),
    primaryType: text('primary_type'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('albums_mb_rg_idx').on(table.musicbrainzReleaseGroupId),
    index('albums_artist_idx').on(table.artistName),
    index('albums_title_idx').on(table.title),
  ],
);

export const gymSessions = pgTable(
  'gym_sessions',
  {
    id: serial('id').primaryKey(),
    profileId: integer('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    sessionDate: date('session_date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('gym_sessions_profile_date_idx').on(table.profileId, table.sessionDate),
    index('gym_sessions_date_idx').on(table.sessionDate),
  ],
);

export const listeningLogs = pgTable(
  'listening_logs',
  {
    id: serial('id').primaryKey(),
    gymSessionId: integer('gym_session_id')
      .notNull()
      .references(() => gymSessions.id, { onDelete: 'cascade' }),
    albumId: integer('album_id')
      .notNull()
      .references(() => albums.id, { onDelete: 'restrict' }),
    sortOrder: integer('sort_order').notNull().default(0),
    isPartial: boolean('is_partial').notNull().default(false),
    totalTracksSnapshot: integer('total_tracks_snapshot'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('listening_logs_session_album_idx').on(table.gymSessionId, table.albumId),
    index('listening_logs_album_idx').on(table.albumId),
    index('listening_logs_session_idx').on(table.gymSessionId),
  ],
);

export const trackCompletions = pgTable(
  'track_completions',
  {
    id: serial('id').primaryKey(),
    profileId: integer('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    gymSessionId: integer('gym_session_id')
      .notNull()
      .references(() => gymSessions.id, { onDelete: 'cascade' }),
    albumId: integer('album_id')
      .notNull()
      .references(() => albums.id, { onDelete: 'restrict' }),
    trackKey: text('track_key').notNull(),
    providerTrackId: text('provider_track_id'),
    discNumber: integer('disc_number').notNull().default(1),
    trackNumber: integer('track_number').notNull(),
    trackTitle: text('track_title').notNull(),
    durationMs: integer('duration_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('track_completions_profile_session_album_key_idx').on(
      table.profileId,
      table.gymSessionId,
      table.albumId,
      table.trackKey,
    ),
    index('track_completions_profile_album_idx').on(table.profileId, table.albumId),
    index('track_completions_session_idx').on(table.gymSessionId),
  ],
);

export const albumSearchCache = pgTable('album_search_cache', {
  queryKey: text('query_key').primaryKey(),
  resultsJson: jsonb('results_json').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const profilesRelations = relations(profiles, ({ many }) => ({
  gymSessions: many(gymSessions),
  trackCompletions: many(trackCompletions),
}));

export const gymSessionsRelations = relations(gymSessions, ({ one, many }) => ({
  profile: one(profiles, {
    fields: [gymSessions.profileId],
    references: [profiles.id],
  }),
  listeningLogs: many(listeningLogs),
  trackCompletions: many(trackCompletions),
}));

export const listeningLogsRelations = relations(listeningLogs, ({ one }) => ({
  gymSession: one(gymSessions, {
    fields: [listeningLogs.gymSessionId],
    references: [gymSessions.id],
  }),
  album: one(albums, {
    fields: [listeningLogs.albumId],
    references: [albums.id],
  }),
}));

export const trackCompletionsRelations = relations(trackCompletions, ({ one }) => ({
  profile: one(profiles, {
    fields: [trackCompletions.profileId],
    references: [profiles.id],
  }),
  gymSession: one(gymSessions, {
    fields: [trackCompletions.gymSessionId],
    references: [gymSessions.id],
  }),
  album: one(albums, {
    fields: [trackCompletions.albumId],
    references: [albums.id],
  }),
}));

export const albumsRelations = relations(albums, ({ many }) => ({
  listeningLogs: many(listeningLogs),
  trackCompletions: many(trackCompletions),
}));
