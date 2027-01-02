-- books_007_amazon_sales.sql  (Books tab: Jerry's own Amazon seller sales)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run. Safe to run twice, and safe to run before or after the other books SQL files.
-- PRIVACY: a sales line keeps only the order number, date, SKU, product title, quantity and the amounts by type. Never a buyer name, e-mail, phone or address
-- (the report's city / state / postal columns are not even read), and never the report file itself (only its name and a hash).
-- Only the dashboard server (service role key) uses these tables; row level security is ON with no policies.

create table if not exists public.books_amz_sales_files (
  id            bigserial primary key,
  file_name     text not null,
  file_hash     text unique,
  period_start  date,
  period_end    date,
  row_count     integer not null default 0,
  new_rows      integer not null default 0,
  skipped_rows  integer not null default 0,
  columns_found text,
  check_ok      boolean not null default true,
  check_note    text,
  imported_at   timestamptz not null default now()
);

create table if not exists public.books_amz_sales_lines (
  id                   bigserial primary key,
  line_hash            text not null unique,
  file_id              bigint references public.books_amz_sales_files(id) on delete set null,
  txn_date             date not null,                 -- New York date
  txn_at               timestamptz,
  settlement_id        text,
  txn_type             text,
  kind                 text not null check (kind in ('sale','refund','fee','advertising','transfer','adjustment','other')),
  order_number         text,
  sku                  text,
  title                text,
  quantity             integer not null default 0,
  product_sales        numeric(12,2) not null default 0,
  product_sales_tax    numeric(12,2) not null default 0,
  shipping_credits     numeric(12,2) not null default 0,
  shipping_credits_tax numeric(12,2) not null default 0,
  gift_wrap            numeric(12,2) not null default 0,
  gift_wrap_tax        numeric(12,2) not null default 0,
  regulatory_fee       numeric(12,2) not null default 0,
  regulatory_fee_tax   numeric(12,2) not null default 0,
  promo_rebates        numeric(12,2) not null default 0,
  promo_rebates_tax    numeric(12,2) not null default 0,
  marketplace_tax      numeric(12,2) not null default 0,  -- tax Amazon withheld and pays itself: never income
  selling_fees         numeric(12,2) not null default 0,
  fba_fees             numeric(12,2) not null default 0,
  other_fees           numeric(12,2) not null default 0,
  other                numeric(12,2) not null default 0,
  total                numeric(12,2) not null default 0,
  unit_cost_at_sale    numeric(12,4),
  cost_source          text not null default 'none' check (cost_source in ('none','shopify','shopify_backfill','rule','manual','estimated_margin','missing')),
  cost_frozen_at       timestamptz
);
create index if not exists books_amz_sales_lines_date_idx on public.books_amz_sales_lines (txn_date);
create index if not exists books_amz_sales_lines_kind_idx on public.books_amz_sales_lines (kind, sku);

alter table public.books_amz_sales_files enable row level security;
alter table public.books_amz_sales_lines enable row level security;

-- the new flag "Amazon sales payout" on bank lines and vendor rules (all flags listed, so this works whatever order the SQL files are run in)
alter table public.books_bank_lines drop constraint if exists books_bank_lines_flag_check;
alter table public.books_bank_lines add constraint books_bank_lines_flag_check check (flag in ('business','cost_of_goods','personal','owner_transfer','card_payment','payout','sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'));
alter table public.books_vendor_rules drop constraint if exists books_vendor_rules_flag_check;
alter table public.books_vendor_rules add constraint books_vendor_rules_flag_check check (flag in ('business','personal','owner_transfer','card_payment','payout','sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'));
