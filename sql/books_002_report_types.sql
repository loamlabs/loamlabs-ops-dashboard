-- books_002_report_types.sql  (Books tab, job 2)
-- NOT RUN. Jerry runs this ONCE in Supabase > SQL Editor > New query > paste > Run, after books_001_core.sql. Safe to run twice (IF NOT EXISTS; each seed row is added only when it is not there yet).
-- One small table: the mapping that gives every Books line a REPORT TYPE. It is used only in the Books reports; nothing here is sent to Shopify and the store's own product type is never changed.
-- Only the dashboard server (service role key) uses it. Row level security is ON with no policies, so the public (anon) key can read or write nothing.
-- Kinds: product_id (product number) | handle | vendor_title (vendor equals AND title contains) | custom_title (title contains; only lines typed by hand with no product).
-- Rows you edit or turn off on the Report types page are never overwritten by running this again.

create table if not exists public.books_report_types (
  id           bigserial primary key,
  match_kind   text not null check (match_kind in ('product_id','handle','vendor_title','custom_title')),
  match_value  text not null,
  match_vendor text,
  report_type  text not null,
  note         text,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists books_report_types_kind_idx on public.books_report_types (match_kind, match_value);
alter table public.books_report_types enable row level security;

-- starting mapping (from the product type audit)
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '8764684206387', null, 'Rims (multiple sizes)', 'We Are One TRIAD: comes in 29 and 27.5 inch'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '8764684206387' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9832892727603', null, 'Rims (multiple sizes)', 'We Are One DEAL: comes in 29 and 27.5 inch'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9832892727603' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '8764686106931', null, '29" Rims', 'We Are One SECTOR: 29 inch only'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '8764686106931' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9737495216435', null, 'Spoke Nipples', 'Sapim aluminum nipples'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9737495216435' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9737493905715', null, 'Spoke Nipples', 'Sapim brass nipples'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9737493905715' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '8762384023859', null, 'Tubeless Valves', 'Reserve Fillmore valve stem'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '8762384023859' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '8762385826099', null, 'Tubeless Valves', 'Reserve Fillmore cap kit'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '8762385826099' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9742230815027', null, 'Hub Parts & Accessories', 'Berd hub inserts and holding rods'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9742230815027' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9756835512627', null, 'Hub Parts & Accessories', 'Berd service kit'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9756835512627' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9920893157683', null, 'Disc Brake Rotors', 'SRAM HS2 rotor'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9920893157683' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9921074299187', null, 'Disc Brake Rotors', 'Trickstuff heavy duty rotor'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9921074299187' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9921202127155', null, 'Tires', 'Schwalbe Magic Mary 29 inch'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9921202127155' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9756252176691', null, 'Tubeless Rim Inserts', 'Rim Saver heavyweight'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9756252176691' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9803588370739', null, 'Non-product lines', 'Your Own Rim placeholder'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9803588370739' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9803678286131', null, 'Non-product lines', 'Your Own Hub placeholder'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9803678286131' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9751873782067', null, 'Non-product lines', 'LoamLabs builder line: Tubeless Tape (Installed)'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9751873782067' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9742207582515', null, 'Non-product lines', 'LoamLabs builder line: Custom Wheel Build'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9742207582515' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'product_id', '9756228583731', null, 'Non-product lines', 'LoamLabs builder line: Custom Wheel Accessories'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'product_id' and t.match_value = '9756228583731' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Tune hubs/Carbon spokes', null, 'Hand Built Wheelsets', 'hand-typed wheelset / bundle line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Tune hubs/Carbon spokes' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'SRAM XX DH Eagle AXS', null, 'Drivetrain', 'hand-typed drivetrain part'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'SRAM XX DH Eagle AXS' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'SRAM XS-797', null, 'Drivetrain', 'hand-typed drivetrain part'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'SRAM XS-797' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'POD Ultimate Controller', null, 'Drivetrain', 'hand-typed drivetrain part'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'POD Ultimate Controller' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'XX T-Type Chain', null, 'Drivetrain', 'hand-typed drivetrain part'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'XX T-Type Chain' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'SRAM Battery Charger', null, 'Drivetrain', 'hand-typed drivetrain part'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'SRAM Battery Charger' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'DT Swiss 350 6-Bolt Front Hub', null, 'Mountain Hubs', 'hand-typed hub line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'DT Swiss 350 6-Bolt Front Hub' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Hope Pro5 Front Hub', null, 'Mountain Hubs', 'hand-typed hub line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Hope Pro5 Front Hub' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Berd spoke/hub insert restock fee', null, 'Hub Parts & Accessories', 'hand-typed Berd line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Berd spoke/hub insert restock fee' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Spoke Nipple Washers', null, 'Spoke Nipples', 'hand-typed part'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Spoke Nipple Washers' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'shipping', null, 'Non-product lines', 'hand-typed shipping line (also matches "wheel build shipping" and "Shipping for items ...")'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'shipping' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'return', null, 'Non-product lines', 'hand-typed return line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'return' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'warranty', null, 'Non-product lines', 'hand-typed service line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'warranty' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Substituting', null, 'Non-product lines', 'hand-typed adjustment line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Substituting' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Wheelset repair', null, 'Non-product lines', 'hand-typed service line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Wheelset repair' and coalesce(t.match_vendor, '') = '');
insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)
select 'custom_title', 'Customer providing', null, 'Non-product lines', 'hand-typed service line'
where not exists (select 1 from public.books_report_types t where t.match_kind = 'custom_title' and t.match_value = 'Customer providing' and coalesce(t.match_vendor, '') = '');
