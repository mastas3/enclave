-- Postgres 15+. Idempotent: safe to run repeatedly.
create extension if not exists pgcrypto;

create table if not exists channels (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  is_private boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists channels_name_uq on channels (lower(name));

create table if not exists members (
  id           uuid primary key default gen_random_uuid(),
  display_name text not null,
  age          integer not null check (age >= 0),
  avatar_url   text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);
-- display_name is unique (case-insensitive) among active members only
create unique index if not exists members_display_name_active_uq
  on members (lower(display_name)) where is_active;

create table if not exists messages (
  id         uuid primary key default gen_random_uuid(),
  channel_id uuid references channels (id) on delete cascade,
  direct_key text,
  sender_id  uuid not null references members (id),
  body       text not null,
  kind       text not null default 'text',
  created_at timestamptz not null default now(),
  constraint messages_target_ck check ((channel_id is null) <> (direct_key is null))
);
create index if not exists messages_channel_created_idx on messages (channel_id, created_at desc);
create index if not exists messages_direct_created_idx  on messages (direct_key, created_at desc);

create table if not exists member_blocks (
  blocker_id uuid not null references members (id) on delete cascade,
  blocked_id uuid not null references members (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint member_blocks_self_ck check (blocker_id <> blocked_id)
);
