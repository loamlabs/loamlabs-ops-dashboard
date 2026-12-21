-- SOCIAL_TAGS_TABLE.sql
-- The Social tab's tag book (saved @ shortcuts for Instagram and Facebook).
-- NOT RUN. Jerry runs this once in Supabase > SQL Editor. Safe to run twice.
-- Tiny table (a few dozen rows). Only the server (service role key) uses it; row level security is on with no policies.

create table if not exists public.social_tags (
  id                uuid primary key default gen_random_uuid(),
  display           text not null,                       -- how Jerry knows it, e.g. DT Swiss
  aliases           text[] not null default '{}',        -- extra words that also find it, e.g. DT, dt swiss bikes
  instagram         text not null default '',            -- handle without @
  facebook_name     text not null default '',            -- the Facebook Page's name (plain text in the Facebook post)
  facebook_page_id  text not null default '',            -- optional; kept for later
  note              text not null default '',
  times_used        integer not null default 0,
  last_used         timestamptz,
  created_at        timestamptz not null default now()
);
create unique index if not exists social_tags_display on public.social_tags (lower(display));
alter table public.social_tags enable row level security;
