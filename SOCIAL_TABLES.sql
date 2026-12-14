-- SOCIAL_TABLES.sql
-- Storage for the dashboard's Social tab (scheduled Instagram posts).
-- NOT RUN. Jerry runs this once in Supabase > SQL Editor. Safe to run twice.
-- Only the server (service role key) uses the two tables; row level security is on with no policies, so the public/anon key can read or write nothing.

create table if not exists public.social_posts (
  id            uuid primary key default gen_random_uuid(),
  platform      text not null default 'instagram',
  status        text not null default 'draft',     -- draft | scheduled | publishing | posted | failed | missed
  scheduled_at  timestamptz,                       -- UTC; the page shows Eastern time
  data          jsonb not null default '{}'::jsonb, -- type, caption, first comment, media list (addresses, alt text)
  result        jsonb,                             -- what the publisher answered (ids, error text)
  published_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists social_posts_due on public.social_posts (status, scheduled_at);
alter table public.social_posts enable row level security;

create table if not exists public.social_store (
  key         text primary key,                    -- snippets | nas_folder | token_info ...
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);
alter table public.social_store enable row level security;

-- A PUBLIC file bucket for the post-ready pictures and videos: Instagram downloads each file from a public address when the post goes out.
-- Only post-ready copies go here, and they are deleted a few days after the post went out. Originals never leave the NAS.
insert into storage.buckets (id, name, public) values ('social-media', 'social-media', true) on conflict (id) do nothing;
