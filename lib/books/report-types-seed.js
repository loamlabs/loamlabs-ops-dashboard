// lib/books/report-types-seed.js
// The starting mapping, from the product type audit (every product that sold in 2026 with an empty store type, and the lines typed by hand into orders).
// sql/books_002_report_types.sql holds the same rows (a test keeps the two in step). Jerry can change every row on the Report types page.
// New type names used here: "Rims (multiple sizes)", "Non-product lines", "Drivetrain". Everything else is a name already in the store.
const P = (id, type, note) => ({ match_kind: 'product_id', match_value: String(id), match_vendor: null, report_type: type, note });
const C = (title, type, note) => ({ match_kind: 'custom_title', match_value: title, match_vendor: null, report_type: type, note });
const SEED = [
    P(8764684206387, 'Rims (multiple sizes)', 'We Are One TRIAD: comes in 29 and 27.5 inch'),
    P(9832892727603, 'Rims (multiple sizes)', 'We Are One DEAL: comes in 29 and 27.5 inch'),
    P(8764686106931, '29" Rims', 'We Are One SECTOR: 29 inch only'),
    P(9737495216435, 'Spoke Nipples', 'Sapim aluminum nipples'),
    P(9737493905715, 'Spoke Nipples', 'Sapim brass nipples'),
    P(8762384023859, 'Tubeless Valves', 'Reserve Fillmore valve stem'),
    P(8762385826099, 'Tubeless Valves', 'Reserve Fillmore cap kit'),
    P(9742230815027, 'Hub Parts & Accessories', 'Berd hub inserts and holding rods'),
    P(9756835512627, 'Hub Parts & Accessories', 'Berd service kit'),
    P(9920893157683, 'Disc Brake Rotors', 'SRAM HS2 rotor'),
    P(9921074299187, 'Disc Brake Rotors', 'Trickstuff heavy duty rotor'),
    P(9921202127155, 'Tires', 'Schwalbe Magic Mary 29 inch'),
    P(9756252176691, 'Tubeless Rim Inserts', 'Rim Saver heavyweight'),
    P(9803588370739, 'Non-product lines', 'Your Own Rim placeholder'),
    P(9803678286131, 'Non-product lines', 'Your Own Hub placeholder'),
    P(9751873782067, 'Non-product lines', 'LoamLabs builder line: Tubeless Tape (Installed)'),
    P(9742207582515, 'Non-product lines', 'LoamLabs builder line: Custom Wheel Build'),
    P(9756228583731, 'Non-product lines', 'LoamLabs builder line: Custom Wheel Accessories'),
    C('Tune hubs/Carbon spokes', 'Hand Built Wheelsets', 'hand-typed wheelset / bundle line'),
    C('SRAM XX DH Eagle AXS', 'Drivetrain', 'hand-typed drivetrain part'),
    C('SRAM XS-797', 'Drivetrain', 'hand-typed drivetrain part'),
    C('POD Ultimate Controller', 'Drivetrain', 'hand-typed drivetrain part'),
    C('XX T-Type Chain', 'Drivetrain', 'hand-typed drivetrain part'),
    C('SRAM Battery Charger', 'Drivetrain', 'hand-typed drivetrain part'),
    C('DT Swiss 350 6-Bolt Front Hub', 'Mountain Hubs', 'hand-typed hub line'),
    C('Hope Pro5 Front Hub', 'Mountain Hubs', 'hand-typed hub line'),
    C('Berd spoke/hub insert restock fee', 'Hub Parts & Accessories', 'hand-typed Berd line'),
    C('Spoke Nipple Washers', 'Spoke Nipples', 'hand-typed part'),
    C('shipping', 'Non-product lines', 'hand-typed shipping line (also matches "wheel build shipping" and "Shipping for items ...")'),
    C('return', 'Non-product lines', 'hand-typed return line'),
    C('warranty', 'Non-product lines', 'hand-typed service line'),
    C('Substituting', 'Non-product lines', 'hand-typed adjustment line'),
    C('Wheelset repair', 'Non-product lines', 'hand-typed service line'),
    C('Customer providing', 'Non-product lines', 'hand-typed service line'),
];
const NEW_TYPES = ['Rims (multiple sizes)', 'Non-product lines', 'Drivetrain'];
const q = (s) => (s === null || s === undefined ? 'null' : "'" + String(s).replace(/'/g, "''") + "'");
/** the INSERT statement for the SQL file (each row only when an identical row is not there yet, so running twice adds nothing) */
function seedSql() {
    return SEED.map((r) => `insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)\nselect ${q(r.match_kind)}, ${q(r.match_value)}, ${q(r.match_vendor)}, ${q(r.report_type)}, ${q(r.note)}\nwhere not exists (select 1 from public.books_report_types t where t.match_kind = ${q(r.match_kind)} and t.match_value = ${q(r.match_value)} and coalesce(t.match_vendor, '') = ${q(r.match_vendor || '')});`).join('\n');
}
// added after the first mapping (job 2a): free freehub bodies carry a cost but no sale, so they get their own report type and the hub row keeps its own margin
const T = (title, type, note) => ({ match_kind: 'title', match_value: title, match_vendor: null, report_type: type, note });
const SEED_LATER = [T('Freehub', 'Freehub bodies (included with hub)', 'freehub bodies sold at 0 with a real cost; the sale is in the hub row')];
const NEW_TYPES_LATER = ['Freehub bodies (included with hub)'];
function seedSqlFor(list) {
    return list.map((r) => `insert into public.books_report_types (match_kind, match_value, match_vendor, report_type, note)\nselect ${q(r.match_kind)}, ${q(r.match_value)}, ${q(r.match_vendor)}, ${q(r.report_type)}, ${q(r.note)}\nwhere not exists (select 1 from public.books_report_types t where t.match_kind = ${q(r.match_kind)} and t.match_value = ${q(r.match_value)} and coalesce(t.match_vendor, '') = ${q(r.match_vendor || '')});`).join('\n');
}
module.exports = { SEED, NEW_TYPES, seedSql, SEED_LATER, NEW_TYPES_LATER, seedSqlFor };
