-- Recordly reference PostgreSQL schema migration
-- Compatible with PostgreSQL 15+ and Supabase (with Row Level Security).
-- Note: The live AI Studio deployment manages schema pushes via Drizzle ORM
-- (`src/db/schema.ts`) against Cloud SQL for PostgreSQL.

create table if not exists public.profiles (
  id serial primary key,
  uid text not null unique,
  email text not null,
  display_name text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists profiles_uid_idx on public.profiles (uid);

create table if not exists public.albums (
  id serial primary key,
  musicbrainz_release_group_id text not null unique,
  musicbrainz_release_id text,
  title text not null,
  artist_name text not null,
  release_date text,
  artwork_url text,
  track_count integer,
  primary_type text,
  created_at timestamptz not null default now()
);

create unique index if not exists albums_mb_rg_idx on public.albums (musicbrainz_release_group_id);
create index if not exists albums_artist_idx on public.albums (artist_name);
create index if not exists albums_title_idx on public.albums (title);

create table if not exists public.gym_sessions (
  id serial primary key,
  profile_id integer not null references public.profiles (id) on delete cascade,
  session_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists gym_sessions_profile_date_idx
  on public.gym_sessions (profile_id, session_date);
create index if not exists gym_sessions_date_idx
  on public.gym_sessions (session_date);

create table if not exists public.listening_logs (
  id serial primary key,
  gym_session_id integer not null references public.gym_sessions (id) on delete cascade,
  album_id integer not null references public.albums (id) on delete restrict,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create unique index if not exists listening_logs_session_album_idx
  on public.listening_logs (gym_session_id, album_id);
create index if not exists listening_logs_album_idx
  on public.listening_logs (album_id);
create index if not exists listening_logs_session_idx
  on public.listening_logs (gym_session_id);

create table if not exists public.album_search_cache (
  query_key text primary key,
  results_json jsonb not null,
  expires_at timestamptz not null
);

-- Optional Supabase Row Level Security policies (if deploying directly to Supabase):
-- alter table public.profiles enable row level security;
-- alter table public.gym_sessions enable row level security;
-- alter table public.listening_logs enable row level security;
-- alter table public.albums enable row level security;
--
-- create policy "Users manage own profile" on public.profiles
--   for all using (auth.uid()::text = uid) with check (auth.uid()::text = uid);
-- create policy "Users manage own gym sessions" on public.gym_sessions
--   for all using (profile_id in (select id from public.profiles where uid = auth.uid()::text))
--   with check (profile_id in (select id from public.profiles where uid = auth.uid()::text));
-- create policy "Users manage own listening logs" on public.listening_logs
--   for all using (gym_session_id in (
--     select gs.id from public.gym_sessions gs
--     join public.profiles p on p.id = gs.profile_id
--     where p.uid = auth.uid()::text
--   ));
-- create policy "Authenticated users read albums" on public.albums
--   for select using (auth.role() = 'authenticated');
