-- SOCIAL_TAGS_IMPORT.sql
-- Adds two columns to the Social tab's tag book so accounts imported from Instagram's data export can be told apart and undone as one batch.
-- NOT RUN. Jerry runs this once in Supabase > SQL Editor, after SOCIAL_TAGS_TABLE.sql. Safe to run twice.
alter table public.social_tags add column if not exists imported boolean not null default false;
alter table public.social_tags add column if not exists imported_batch text not null default '';
create index if not exists social_tags_imported_batch on public.social_tags (imported_batch) where imported;
