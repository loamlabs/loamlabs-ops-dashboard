-- books_004_cost_choice.sql  (Books tab: No cost / check, grouped by hub and spoke choice)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run, after books_001_core.sql. Safe to run twice.
-- One new column on the cost rules: the variant choice a rule applies to (the option values of a wheel without the freehub, lower case, for example "dt 350 / aero blade - black").
-- A rule with a handle and a choice covers every freehub option of that hub and spoke choice, including ones sold later. Rules without it work as before.
alter table public.books_cost_rules add column if not exists match_choice text;
