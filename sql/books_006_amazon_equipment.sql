-- books_006_amazon_equipment.sql  (Books tab: Amazon invoices, equipment register, paid outside the business)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run, after books_001_core.sql. Safe to run twice (IF NOT EXISTS).
-- PRIVACY: from an invoice only the order number, order date, item titles, prices and quantities, shipping, discounts, tax, totals, the last 4 digits of the card and a "paid by" label are kept.
-- Never the name, street address, phone or e-mail of whoever the parcel went to, and never the PDF itself (only its file name and a hash).
-- Only the dashboard server (service role key) uses these tables; row level security is ON with no policies.

create table if not exists public.books_amazon_orders (
  id             bigserial primary key,
  order_number   text not null unique,
  source         text not null default 'amazon' check (source in ('amazon','berd','manual')),
  order_date     date not null,
  account_label  text not null check (account_label in ('jerry','family')),
  paid_by        text not null check (paid_by in ('card_3007','card_3576','checking','family_card','other')),
  card_last4     text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  items_subtotal numeric(12,2) not null default 0,
  shipping       numeric(12,2) not null default 0,
  discounts      numeric(12,2) not null default 0,   -- a negative number
  tax            numeric(12,2) not null default 0,
  tax_source     text,                               -- invoice | computed | estimated | typed | none shown
  total          numeric(12,2) not null default 0,
  total_source   text,                               -- invoice | computed | typed
  status         text not null default 'ok' check (status in ('ok','refunded','partly_refunded')),
  refund_total   numeric(12,2) not null default 0,
  recon_ok       boolean not null default true,
  recon_note     text,
  note           text,
  file_name      text,
  file_hash      text unique,
  bank_line_id   bigint,                             -- the statement line that paid for it (so it is counted once)
  refund_bank_line_id bigint,                        -- the deposit that refunded it
  created_at     timestamptz not null default now()
);
create index if not exists books_amazon_orders_date_idx on public.books_amazon_orders (order_date);

create table if not exists public.books_amazon_items (
  id             bigserial primary key,
  order_id       bigint not null references public.books_amazon_orders(id) on delete cascade,
  title          text not null,
  quantity       integer not null default 1,
  unit_price     numeric(12,2) not null default 0,
  line_total     numeric(12,2) not null default 0,
  classification text not null default 'review' check (classification in ('review','business_expense','cost_of_goods','equipment','personal')),
  category_id    bigint references public.books_categories(id),
  equipment_id   bigint,
  suggested      text,
  note           text
);
create index if not exists books_amazon_items_order_idx on public.books_amazon_items (order_id);

create table if not exists public.books_equipment (
  id                bigserial primary key,
  name              text not null,
  order_id          bigint references public.books_amazon_orders(id) on delete cascade,
  item_id           bigint,
  source            text,
  purchase_date     date not null,
  cost_before_tax   numeric(12,2) not null default 0,
  tax               numeric(12,2) not null default 0,
  total             numeric(12,2) not null default 0,
  paid_by           text check (paid_by is null or paid_by in ('card_3007','card_3576','checking','family_card','other')),
  business_use_pct  numeric(5,2) not null default 100,
  treatment         text not null default 'accountant_decides' check (treatment in ('accountant_decides','expense','depreciate')),
  placed_in_service date,
  notes             text,
  bank_line_id      bigint,
  created_at        timestamptz not null default now()
);
create index if not exists books_equipment_date_idx on public.books_equipment (purchase_date);

alter table public.books_amazon_orders enable row level security;
alter table public.books_amazon_items  enable row level security;
alter table public.books_equipment     enable row level security;
