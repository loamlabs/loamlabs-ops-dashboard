// lib/books/bank/seed-rules.js
// The starting vendor rules: what Jerry already decided. Categories are names from books_categories. sql/books_003_bank.sql holds the same rows (a test keeps the two in step).
// Anything not listed here (Shopify charges, Pirate Ship, UPS, restaurants, Amazon, ...) goes to the Review queue so Jerry teaches it once.
const COGS = 'Purchases for resale / cost of goods';
const R = (match_text, vendor, category, flag, extra = {}) => ({ match_text, vendor, category, flag, cost_of_goods: flag === 'cost_of_goods', amount_min: null, amount_max: null, account_last4: null, note: null, ...extra });
const B = (t, v, c, x) => R(t, v, c, 'business', x);
const G = (t, v, x) => R(t, v, COGS, 'cost_of_goods', x);
const SEED_RULES = [
    G('HASG LLC', 'HASG LLC (Alpina spokes)'),
    G('SANTA CRUZ BICYCLES', 'Santa Cruz Bicycles (Reserve)'),
    G('BICYCLE TECHNOLOGIES', 'BTI (Bicycle Technologies)'),
    G('BERD LLC', 'Berd LLC (spokes)'),
    B('BERD LLC', 'Berd LLC (TRUDI truing machine fee)', 'Software and web hosting', { amount_min: 50, amount_max: 50, note: 'the recurring 50.00 a month is the TRUDI fee, not cost of goods' }),
    G('INDUSTRY NINE', 'Industry Nine'),
    G('VELONIX', 'Velonix (Sapim)'),
    B('AMAIN', 'Amain', 'Supplies'),
    B('BIG BLANKET', 'Big Blanket', 'Supplies'),
    B('BIGBLANKET', 'Big Blanket', 'Supplies'),
    B('X CORP', 'X Corp', 'Advertising'),
    B('PUBLICRECORDS.US', 'PublicRecords.us', 'Other expenses'),
    B('ANTHROPIC', 'Claude (Anthropic)', 'Software and web hosting'),
    B('OUTSIDE*', 'Outside+ (Pinkbike ads)', 'Advertising'),
    B('O+ DIGITAL MEMBERSHIP', 'Outside+ (Pinkbike ads)', 'Advertising'),
    B('GOOGLE ONE', 'Google One', 'Software and web hosting'),
    B('GOOGLE*ONE', 'Google One', 'Software and web hosting'),
    B('SIMPLY BUSINESS', 'Simply Business', 'Insurance'),
    B('CONED', 'ConEd', 'Utilities', { note: 'home share is applied at year end' }),
    B('CON EDISON', 'ConEd', 'Utilities', { note: 'home share is applied at year end' }),
    B('GARAGE DOOR', 'Garage door springs', 'Repairs and maintenance'),
    B('MONTHLY SERVICE FEE', 'Chase', 'Bank fees'),
    B('STANDARD ACH PMNTS', 'Chase', 'Bank fees'),
    R('ACE PASS', 'Google Ace Pass', 'Personal (not business)', 'personal'),
    R('YOUTUBEPREMIUM', 'YouTube Premium', 'Personal (not business)', 'personal'),
    R('YOUTUBE PREMIUM', 'YouTube Premium', 'Personal (not business)', 'personal'),
    R('FIDELITY INVESTMENTS', 'Fidelity fee', 'Personal (not business)', 'personal', { amount_min: 4.99, amount_max: 4.99, note: 'the 4.99 fee' }),
    R('ONLINE TRANSFER TO CHK', 'Owner transfer', 'Owner draw / contribution (not P&L)', 'owner_transfer'),
    R('PAYMENT TO CHASE CARD', 'Card payment (own card)', null, 'card_payment'),
    R('PAYMENT THANK YOU', 'Card payment (own card)', null, 'card_payment'),
    R('PAYMENT: THANK YOU', 'Card payment (own card)', null, 'card_payment'),
    R('PAYMENT MADE BY ACCOUNT ENDING', 'Card payment (own card)', null, 'card_payment'),
    R('SHOPIFY TRANSFER', 'Shopify payout', null, 'payout'),
];
const q = (s) => (s === null || s === undefined ? 'null' : "'" + String(s).replace(/'/g, "''") + "'");
const n = (v) => (v === null || v === undefined ? 'null' : String(v));
function seedSql() {
    return SEED_RULES.map((r) => `insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, amount_min, amount_max, account_last4, note)\nselect ${q(r.match_text)}, ${q(r.vendor)}, ${r.category ? `(select id from public.books_categories where name = ${q(r.category)})` : 'null'}, ${q(r.flag === 'cost_of_goods' ? 'business' : r.flag)}, ${r.cost_of_goods ? 'true' : 'false'}, ${n(r.amount_min)}, ${n(r.amount_max)}, ${q(r.account_last4)}, ${q(r.note)}\nwhere not exists (select 1 from public.books_vendor_rules t where t.match_text = ${q(r.match_text)} and coalesce(t.amount_min, -1) = ${r.amount_min === null ? '-1' : r.amount_min});`).join('\n');
}
// added with the review-signs job (books_005_review_signs.sql): sales tax department payments and refunds, told apart by the direction of the money
const SEED_RULES_005 = [
    R('NYS DTF SALES', 'NYS Department of Taxation (sales tax)', null, 'sales_tax_payment', { direction: 'out', account_last4: '4924' }),
    R('NYS DTF', 'NYS Department of Taxation (sales tax)', null, 'sales_tax_payment', { direction: 'out', account_last4: '4924' }),
    R('NYS DTF', 'NYS Department of Taxation (sales tax refund)', null, 'sales_tax_refund', { direction: 'in', account_last4: '4924' }),
];
function seedSql005() {
    return SEED_RULES_005.map((r) => `insert into public.books_vendor_rules (match_text, vendor, category_id, flag, cost_of_goods, direction, account_last4, note)\nselect ${q(r.match_text)}, ${q(r.vendor)}, null, ${q(r.flag)}, false, ${q(r.direction)}, ${q(r.account_last4)}, ${q(r.note)}\nwhere not exists (select 1 from public.books_vendor_rules t where t.match_text = ${q(r.match_text)} and t.flag = ${q(r.flag)});`).join('\n');
}
module.exports = { SEED_RULES, SEED_RULES_005, seedSql, seedSql005, COGS };
