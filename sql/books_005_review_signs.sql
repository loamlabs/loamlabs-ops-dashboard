-- books_005_review_signs.sql  (Books tab: Review by money out / money in, sales tax payment flags, edit filed lines)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run, after books_003_bank.sql. Safe to run twice.
-- 1. two new flags on bank lines and vendor rules: sales_tax_payment (money out to the tax department) and sales_tax_refund (money in from it)
-- 2. a link from a bank line to the sales tax payment row it created
-- 3. rules can be limited to money out or money in
-- 4. starting rules for the New York sales tax department (checking account, money out = payment, money in = refund)
alter table public.books_bank_lines drop constraint if exists books_bank_lines_flag_check;
alter table public.books_bank_lines add constraint books_bank_lines_flag_check check (flag in ('business','cost_of_goods','personal','owner_transfer','card_payment','payout','sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'));
alter table public.books_vendor_rules drop constraint if exists books_vendor_rules_flag_check;
alter table public.books_vendor_rules add constraint books_vendor_rules_flag_check check (flag in ('business','personal','owner_transfer','card_payment','payout','sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'));
alter table public.books_bank_lines add column if not exists tax_payment_id bigint;
alter table public.books_vendor_rules add column if not exists direction text;
alter table public.books_vendor_rules drop constraint if exists books_vendor_rules_direction_check;
alter table public.books_vendor_rules add constraint books_vendor_rules_direction_check check (direction is null or direction in ('out','in'));

insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, direction, account_last4, note)
select 'NYS DTF SALES', 'NYS Department of Taxation (sales tax)', null, 'sales_tax_payment', false, 'out', '4924', null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'NYS DTF SALES' and t.flag = 'sales_tax_payment');
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, direction, account_last4, note)
select 'NYS DTF', 'NYS Department of Taxation (sales tax)', null, 'sales_tax_payment', false, 'out', '4924', null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'NYS DTF' and t.flag = 'sales_tax_payment');
insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, direction, account_last4, note)
select 'NYS DTF', 'NYS Department of Taxation (sales tax refund)', null, 'sales_tax_refund', false, 'in', '4924', null
where not exists (select 1 from public.books_vendor_rules t where t.match_text = 'NYS DTF' and t.flag = 'sales_tax_refund');
