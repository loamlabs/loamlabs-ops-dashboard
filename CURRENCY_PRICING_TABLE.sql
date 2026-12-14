-- CURRENCY_PRICING_TABLE.sql
-- One small table for the dashboard's Currency Pricing page (settings, vendor costs, rate history, proposals, change log).
-- NOT RUN. Jerry runs this once in Supabase > SQL Editor. Safe to run twice (IF NOT EXISTS).
-- Only the server (service role key) uses it; row level security is on with no policies, so the public/anon key can read or write nothing.

create table if not exists public.currency_pricing_store (
  key         text primary key,          -- config | rates | state | log
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

alter table public.currency_pricing_store enable row level security;
