-- books_001_core.sql  (Books tab, job 1)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run. Safe to run twice (IF NOT EXISTS / ON CONFLICT DO NOTHING).
-- Creates the books_ tables for the Shopify sync, the cost of goods engine, the sales tax ledger and the monthly sales page.
-- Only the dashboard server (service role key) uses them. Row level security is ON with no policies, so the public (anon) key can read or write nothing.
-- PRIVACY: no column holds a buyer name or any contact or delivery detail. Ship-to state and country are kept for sales tax only.
-- Money is numeric(12,2); a unit cost is numeric(12,4) (a small part can cost $0.6300).

create table if not exists public.books_orders (
  shopify_order_id   bigint primary key,
  order_number       text not null,                   -- e.g. #1334
  order_date         date not null,                   -- the Shopify created time converted to America/New_York
  created_at_shopify timestamptz,
  updated_at_shopify timestamptz,
  status             text,                            -- financial status, e.g. PAID, REFUNDED
  cancelled          boolean not null default false,
  tax_state          text,                            -- ship-to state (for sales tax only), e.g. NY
  tax_country        text,
  gross_sales        numeric(12,2) not null default 0, -- items at full price, before discounts
  discounts          numeric(12,2) not null default 0,
  shipping_charged   numeric(12,2) not null default 0,
  tax_collected      numeric(12,2) not null default 0,
  total              numeric(12,2) not null default 0,
  refunded_amount    numeric(12,2) not null default 0,
  test_order         boolean not null default false,
  excluded_reason    text,                            -- why it is left out of every total (test / cancelled)
  synced_at          timestamptz not null default now()
);
create index if not exists books_orders_date_idx on public.books_orders (order_date);

create table if not exists public.books_order_lines (
  shopify_line_id    bigint primary key,
  shopify_order_id   bigint not null references public.books_orders(shopify_order_id) on delete cascade,
  order_number       text not null,
  order_date         date not null,
  product_id         bigint,
  variant_id         bigint,
  product_title      text,
  variant_title      text,
  product_handle     text,
  vendor             text,
  product_type       text,
  sku                text,
  quantity           integer not null default 0,
  unit_price         numeric(12,2) not null default 0,
  line_discount      numeric(12,2) not null default 0, -- total discount on the whole line
  spoke_count        integer,                          -- only when the line details show it
  unit_cost_at_sale  numeric(12,4),                    -- null = no cost yet
  cost_source        text not null default 'missing'
                     check (cost_source in ('shopify','shopify_backfill','rule','manual','estimated_margin','missing')),
  cost_frozen_at     timestamptz,                      -- set the first time a cost is stored; later syncs never change it
  needs_check        boolean not null default false,   -- e.g. Industry Nine System spokes
  note               text,
  test_order         boolean not null default false,   -- copied from the order
  excluded           boolean not null default false,   -- the order is a test or cancelled/voided: left out of every total
  synced_at          timestamptz not null default now()
);
create index if not exists books_order_lines_order_idx on public.books_order_lines (shopify_order_id);
create index if not exists books_order_lines_date_idx on public.books_order_lines (order_date);
create index if not exists books_order_lines_source_idx on public.books_order_lines (cost_source, needs_check);
create index if not exists books_order_lines_handle_idx on public.books_order_lines (product_handle);

create table if not exists public.books_refunds (
  shopify_refund_id  bigint primary key,
  shopify_order_id   bigint not null references public.books_orders(shopify_order_id) on delete cascade,
  order_number       text not null,
  refund_date        date not null,                    -- New York date of the refund (returns count in the month they happen)
  items_amount       numeric(12,2) not null default 0, -- value of the refunded items (after discounts)
  tax_refunded       numeric(12,2) not null default 0,
  shipping_refunded  numeric(12,2) not null default 0,
  total_refunded     numeric(12,2) not null default 0,
  restocked_lines    jsonb not null default '[]'::jsonb, -- [{shopify_line_id, quantity, restocked}]
  synced_at          timestamptz not null default now()
);
create index if not exists books_refunds_date_idx on public.books_refunds (refund_date);

create table if not exists public.books_payouts (
  shopify_payout_id  bigint primary key,
  payout_date        date not null,
  status             text,
  amount             numeric(12,2) not null default 0, -- net paid to the bank
  fees               numeric(12,2),                    -- null when Shopify did not say
  synced_at          timestamptz not null default now()
);

create table if not exists public.books_sales_tax (
  id                 bigserial primary key,
  shopify_order_id   bigint not null references public.books_orders(shopify_order_id) on delete cascade,
  order_number       text not null,
  order_date         date not null,
  jurisdiction       text not null,
  rate               numeric(9,6),
  amount             numeric(12,2) not null default 0,
  collected_by       text not null default 'loamlabs' check (collected_by in ('loamlabs','marketplace_withheld')),
  unique (shopify_order_id, jurisdiction)
);
create index if not exists books_sales_tax_date_idx on public.books_sales_tax (order_date);

create table if not exists public.books_sales_tax_payments (
  id            bigserial primary key,
  paid_date     date not null,
  period        text not null,                         -- e.g. 2027-Q1 or 2027-03
  jurisdiction  text not null default 'New York',
  amount        numeric(12,2) not null,
  note          text,
  created_at    timestamptz not null default now()
);

create table if not exists public.books_cost_rules (
  id                  bigserial primary key,
  match_sku           text,
  match_variant_id    bigint,
  match_handle        text,
  match_vendor        text,
  match_product_type  text,
  rule_type           text not null check (rule_type in ('fixed_per_unit','percent_of_price','per_spoke','manual')),
  value               numeric(12,4) not null,
  note                text,
  active              boolean not null default true,
  created_at          timestamptz not null default now()
);

create table if not exists public.books_categories (
  id              bigserial primary key,
  schedule_c_line text,
  name            text not null unique,
  kind            text not null default 'expense' check (kind in ('income','cogs','expense','not_pl')),
  sort_order      integer not null default 0,
  active          boolean not null default true
);

create table if not exists public.books_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

create table if not exists public.books_audit (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  actor     text not null default 'dashboard',
  action    text not null,
  target    text,
  detail    jsonb
);

-- seeds (never overwrite what Jerry has already changed). Business numbers (opening inventory, fallback margin, home share) are NOT in this public file:
-- they are in books_001_seed_private.sql, which stays on Jerry's PC and is run once after this file.
insert into public.books_settings (key, value) values
  ('current_year', '2027'::jsonb)
on conflict (key) do nothing;

insert into public.books_categories (schedule_c_line, name, kind, sort_order) values
  ('Line 1',  'Gross receipts', 'income', 10),
  ('Line 2',  'Returns', 'income', 20),
  ('Line 4 / Part III', 'Purchases for resale / cost of goods', 'cogs', 30),
  ('Line 8',  'Advertising', 'expense', 40),
  ('Line 10', 'Commissions and fees (Shopify and card processing)', 'expense', 50),
  ('Line 15', 'Insurance', 'expense', 60),
  ('Line 17', 'Legal and professional', 'expense', 70),
  ('Line 18', 'Office expense', 'expense', 80),
  ('Line 21', 'Repairs and maintenance', 'expense', 90),
  ('Line 22', 'Supplies', 'expense', 100),
  ('Line 23', 'Taxes and licenses', 'expense', 110),
  ('Line 25', 'Utilities', 'expense', 120),
  ('Line 27a', 'Software and web hosting', 'expense', 130),
  ('Line 27a', 'Bank fees', 'expense', 140),
  ('Line 27a', 'Shipping and postage', 'expense', 150),
  ('Line 13', 'Equipment (for depreciation, accountant decides)', 'expense', 160),
  ('Line 27a', 'Other expenses', 'expense', 170),
  (null,      'Owner draw / contribution (not P&L)', 'not_pl', 180),
  (null,      'Personal (not business)', 'not_pl', 190)
on conflict (name) do nothing;

alter table public.books_orders             enable row level security;
alter table public.books_order_lines        enable row level security;
alter table public.books_refunds            enable row level security;
alter table public.books_payouts            enable row level security;
alter table public.books_sales_tax          enable row level security;
alter table public.books_sales_tax_payments enable row level security;
alter table public.books_cost_rules         enable row level security;
alter table public.books_categories         enable row level security;
alter table public.books_settings           enable row level security;
alter table public.books_audit              enable row level security;
