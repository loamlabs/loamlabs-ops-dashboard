-- books_003_bank.sql  (Books tab, job 2a: statements, vendor rules, review)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run, after books_001_core.sql and books_002_report_types.sql. Safe to run twice (IF NOT EXISTS; each seed row is added only when it is not there yet).
-- Creates the accounts, uploaded statement files (name and hash only), bank lines, and vendor rules. Uses the existing books_categories.
-- PRIVACY: a bank line keeps only the last 4 digits of the account, the posted date, a short description, the amount, the statement it came from and a hash. Never a full account or card number,
-- never a routing number, address or SSN, and never the PDF itself (statement files are read in memory and thrown away; only the file name and a hash are kept).
-- Only the dashboard server (service role key) uses these tables; row level security is ON with no policies.

create table if not exists public.books_accounts (
  id             bigserial primary key,
  last4          text not null unique check (last4 ~ '^[0-9]{4}$'),
  name           text not null,
  institution    text,
  kind           text not null check (kind in ('checking','card')),
  business_until date,                       -- lines on this account after this date are never filed as business by a rule (they go to review)
  active         boolean not null default true
);

create table if not exists public.books_statement_files (
  id            bigserial primary key,
  account_last4 text not null,
  file_name     text not null,
  file_hash     text not null unique,
  period_start  date,
  period_end    date,
  line_count    integer not null default 0,
  new_lines     integer not null default 0,
  skipped_lines integer not null default 0,
  recon_ok      boolean not null default true,
  recon_note    text,
  opening       numeric(12,2),
  closing       numeric(12,2),
  imported_at   timestamptz not null default now()
);

create table if not exists public.books_bank_lines (
  id            bigserial primary key,
  account_last4 text not null,
  posted_date   date not null,
  description   text not null,
  amount        numeric(12,2) not null,      -- money in is positive, money out is negative
  source_file_id bigint references public.books_statement_files(id) on delete set null,
  dedupe_hash   text not null unique,
  category_id   bigint references public.books_categories(id),
  vendor        text,
  flag          text not null default 'review' check (flag in ('business','cost_of_goods','personal','owner_transfer','card_payment','payout','review')),
  status        text not null default 'review' check (status in ('auto','confirmed','review')),
  rule_id       bigint,
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists books_bank_lines_date_idx on public.books_bank_lines (posted_date);
create index if not exists books_bank_lines_status_idx on public.books_bank_lines (status, flag);

create table if not exists public.books_vendor_rules (
  id            bigserial primary key,
  match_text    text not null,               -- the description contains this text (upper or lower case)
  vendor        text,
  category_id   bigint references public.books_categories(id),
  flag          text not null default 'business' check (flag in ('business','personal','owner_transfer','card_payment','payout','review')),
  cost_of_goods boolean not null default false,
  amount_min    numeric(12,2),               -- optional: only amounts between these (ignoring the sign)
  amount_max    numeric(12,2),
  account_last4 text,                        -- optional: only this account
  note          text,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

alter table public.books_accounts        enable row level security;
alter table public.books_statement_files enable row level security;
alter table public.books_bank_lines      enable row level security;
alter table public.books_vendor_rules    enable row level security;

insert into public.books_accounts (last4, name, institution, kind, business_until) values
  ('4924', 'Checking (Chase)', 'Chase', 'checking', null),
  ('3007', 'Card (Fidelity Visa)', 'Fidelity', 'card', null),
  ('3576', 'Old card (Chase Visa)', 'Chase', 'card', '2026-06-30')
on conflict (last4) do nothing;

-- starting vendor rules (what Jerry already decided; everything else goes to Review)
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'HASG LLC', 'HASG LLC (Alpina spokes)', (select id from public.books_categories where name = 'Purchases for resale / cost of goods'), 'business', true, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'HASG LLC' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'SANTA CRUZ BICYCLES', 'Santa Cruz Bicycles (Reserve)', (select id from public.books_categories where name = 'Purchases for resale / cost of goods'), 'business', true, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'SANTA CRUZ BICYCLES' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'BICYCLE TECHNOLOGIES', 'BTI (Bicycle Technologies)', (select id from public.books_categories where name = 'Purchases for resale / cost of goods'), 'business', true, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'BICYCLE TECHNOLOGIES' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'BERD LLC', 'Berd LLC (spokes)', (select id from public.books_categories where name = 'Purchases for resale / cost of goods'), 'business', true, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'BERD LLC' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'BERD LLC', 'Berd LLC (TRUDI truing machine fee)', (select id from public.books_categories where name = 'Software and web hosting'), 'business', false, 50, 50, null, 'the recurring 50.00 a month is the TRUDI fee, not cost of goods'
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'BERD LLC' and coalesce(t.amount_min, -1) = 50);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'INDUSTRY NINE', 'Industry Nine', (select id from public.books_categories where name = 'Purchases for resale / cost of goods'), 'business', true, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'INDUSTRY NINE' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'VELONIX', 'Velonix (Sapim)', (select id from public.books_categories where name = 'Purchases for resale / cost of goods'), 'business', true, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'VELONIX' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'AMAIN', 'Amain', (select id from public.books_categories where name = 'Supplies'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'AMAIN' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'BIG BLANKET', 'Big Blanket', (select id from public.books_categories where name = 'Supplies'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'BIG BLANKET' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'BIGBLANKET', 'Big Blanket', (select id from public.books_categories where name = 'Supplies'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'BIGBLANKET' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'X CORP', 'X Corp', (select id from public.books_categories where name = 'Advertising'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'X CORP' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'PUBLICRECORDS.US', 'PublicRecords.us', (select id from public.books_categories where name = 'Other expenses'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'PUBLICRECORDS.US' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'ANTHROPIC', 'Claude (Anthropic)', (select id from public.books_categories where name = 'Software and web hosting'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'ANTHROPIC' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'OUTSIDE*', 'Outside+ (Pinkbike ads)', (select id from public.books_categories where name = 'Advertising'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'OUTSIDE*' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'O+ DIGITAL MEMBERSHIP', 'Outside+ (Pinkbike ads)', (select id from public.books_categories where name = 'Advertising'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'O+ DIGITAL MEMBERSHIP' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'GOOGLE ONE', 'Google One', (select id from public.books_categories where name = 'Software and web hosting'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'GOOGLE ONE' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'GOOGLE*ONE', 'Google One', (select id from public.books_categories where name = 'Software and web hosting'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'GOOGLE*ONE' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'SIMPLY BUSINESS', 'Simply Business', (select id from public.books_categories where name = 'Insurance'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'SIMPLY BUSINESS' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'CONED', 'ConEd', (select id from public.books_categories where name = 'Utilities'), 'business', false, null, null, null, 'home share is applied at year end'
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'CONED' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'CON EDISON', 'ConEd', (select id from public.books_categories where name = 'Utilities'), 'business', false, null, null, null, 'home share is applied at year end'
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'CON EDISON' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'GARAGE DOOR', 'Garage door springs', (select id from public.books_categories where name = 'Repairs and maintenance'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'GARAGE DOOR' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'MONTHLY SERVICE FEE', 'Chase', (select id from public.books_categories where name = 'Bank fees'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'MONTHLY SERVICE FEE' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'STANDARD ACH PMNTS', 'Chase', (select id from public.books_categories where name = 'Bank fees'), 'business', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'STANDARD ACH PMNTS' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'ACE PASS', 'Google Ace Pass', (select id from public.books_categories where name = 'Personal (not business)'), 'personal', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'ACE PASS' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'YOUTUBEPREMIUM', 'YouTube Premium', (select id from public.books_categories where name = 'Personal (not business)'), 'personal', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'YOUTUBEPREMIUM' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'YOUTUBE PREMIUM', 'YouTube Premium', (select id from public.books_categories where name = 'Personal (not business)'), 'personal', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'YOUTUBE PREMIUM' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'FIDELITY INVESTMENTS', 'Fidelity fee', (select id from public.books_categories where name = 'Personal (not business)'), 'personal', false, 4.99, 4.99, null, 'the 4.99 fee'
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'FIDELITY INVESTMENTS' and coalesce(t.amount_min, -1) = 4.99);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'ONLINE TRANSFER TO CHK', 'Owner transfer', (select id from public.books_categories where name = 'Owner draw / contribution (not P&L)'), 'owner_transfer', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'ONLINE TRANSFER TO CHK' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'PAYMENT TO CHASE CARD', 'Card payment (own card)', null, 'card_payment', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'PAYMENT TO CHASE CARD' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'PAYMENT THANK YOU', 'Card payment (own card)', null, 'card_payment', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'PAYMENT THANK YOU' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'PAYMENT: THANK YOU', 'Card payment (own card)', null, 'card_payment', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'PAYMENT: THANK YOU' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'PAYMENT MADE BY ACCOUNT ENDING', 'Card payment (own card)', null, 'card_payment', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'PAYMENT MADE BY ACCOUNT ENDING' and coalesce(t.amount_min, -1) = -1);
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)
select 'SHOPIFY TRANSFER', 'Shopify payout', null, 'payout', false, null, null, null, null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'SHOPIFY TRANSFER' and coalesce(t.amount_min, -1) = -1);

-- report types: a new kind 'title' (title words, any product) and the freehub bodies row (job 2a, small extra)
alter table public.books_report_types drop constraint if exists books_report_types_match_kind_check;
alter table public.books_report_types add constraint books_report_types_match_kind_check check (match_kind in ('product_id','handle','vendor_title','title','custom_title'));
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'title', 'Freehub', null, 'Freehub bodies (included with hub)', 'freehub bodies sold at 0 with a real cost; the sale is in the hub row'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'title' and t.match_value = 'Freehub' and coalesce(t.match_vendor, '') = '');
