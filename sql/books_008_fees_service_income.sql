-- books_008_fees_service_income.sql  (Books tab: Shopify processing fees as an expense + the "Service income" flag)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run. Safe to run twice, and safe to run before or after the other books SQL files.
-- 1) Payout detail: the gross and the fee of each kind inside a Shopify payout (the next sync fills them). Until then the fee total that is already stored is used.
-- 2) The new bank line flag "service_income" (money in that is income but is not a Shopify or Amazon sale). All flags are listed so the order of the SQL files does not matter.
-- No customer data. Only the dashboard server (service role key) uses these tables; row level security is already ON.

alter table public.books_payouts add column if not exists charges_gross     numeric(12,2);
alter table public.books_payouts add column if not exists charges_fee       numeric(12,2);
alter table public.books_payouts add column if not exists refunds_gross     numeric(12,2);
alter table public.books_payouts add column if not exists refunds_fee       numeric(12,2);
alter table public.books_payouts add column if not exists adjustments_gross numeric(12,2);
alter table public.books_payouts add column if not exists adjustments_fee   numeric(12,2);
alter table public.books_payouts add column if not exists advance_gross     numeric(12,2);
alter table public.books_payouts add column if not exists advance_fee       numeric(12,2);
alter table public.books_payouts add column if not exists reserved_gross    numeric(12,2);
alter table public.books_payouts add column if not exists reserved_fee      numeric(12,2);
alter table public.books_payouts add column if not exists retried_gross     numeric(12,2);
alter table public.books_payouts add column if not exists retried_fee       numeric(12,2);

alter table public.books_bank_lines drop constraint if exists books_bank_lines_flag_check;
alter table public.books_bank_lines add constraint books_bank_lines_flag_check check (flag in ('business','cost_of_goods','personal','owner_transfer','card_payment','payout','sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'));
alter table public.books_vendor_rules drop constraint if exists books_vendor_rules_flag_check;
alter table public.books_vendor_rules add constraint books_vendor_rules_flag_check check (flag in ('business','personal','owner_transfer','card_payment','payout','sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'));
