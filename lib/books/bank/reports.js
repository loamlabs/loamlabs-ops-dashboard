// lib/books/bank/reports.js  Bank line lists and the Spending by category by month table. Money is integer cents; a line's amount is negative when money went out.
const { centsToStr, monthOf, toCsv } = require('../util');
const { MOVES } = require('./rules');

const cents = (l) => Math.round(Number(l.amount) * 100);
const BUSINESS = ['business', 'cost_of_goods'];

/** business lines only. Expenses by category by month (spending shown as a positive number, a refund reduces it); cost-of-goods purchases shown apart. */
function buildSpending(lines, categories, year) {
    const name = Object.fromEntries(categories.map((c) => [c.id, c.name]));
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const table = { expenses: {}, cogs: {} };
    const add = (t, cat, month, c) => { const r = t[cat] || (t[cat] = { cells: {}, total: 0 }); r.cells[month] = (r.cells[month] || 0) + c; r.total += c; };
    for (const l of lines) {
        if (!BUSINESS.includes(l.flag)) continue;
        const m = monthOf(l.posted_date);
        if (!months.includes(m)) continue;
        const spend = -cents(l);
        add(l.flag === 'cost_of_goods' ? table.cogs : table.expenses, name[l.category_id] || '(no category)', m, spend);
    }
    const foot = (t) => { const tot = { cells: {}, total: 0 }; for (const r of Object.values(t)) { tot.total += r.total; for (const [m, c] of Object.entries(r.cells)) tot.cells[m] = (tot.cells[m] || 0) + c; } return tot; };
    const list = (t) => Object.entries(t).sort((a, b) => b[1].total - a[1].total).map(([category, r]) => ({ category, ...r }));
    return { year, months, expenses: list(table.expenses), expensesTotal: foot(table.expenses), cogs: list(table.cogs), cogsTotal: foot(table.cogs) };
}
/** owner transfers, card payments between own accounts, Shopify payouts: not expenses and not income */
function buildMoves(lines) {
    const out = lines.filter((l) => MOVES.includes(l.flag)).sort((a, b) => String(a.posted_date).localeCompare(String(b.posted_date)));
    const sum = {}; for (const l of out) sum[l.flag] = (sum[l.flag] || 0) + cents(l);
    return { lines: out, totals: sum };
}
/** checking deposits flagged as Shopify payouts per month, next to the payouts read from Shopify (when it could be read) */
function buildPayoutCompare(lines, payouts, year) {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const bank = {}, shop = {};
    for (const l of lines) if (l.flag === 'payout' && cents(l) > 0) bank[monthOf(l.posted_date)] = (bank[monthOf(l.posted_date)] || 0) + cents(l);
    for (const p of payouts || []) shop[monthOf(p.payout_date)] = (shop[monthOf(p.payout_date)] || 0) + Math.round(Number(p.amount) * 100);
    return { months, rows: months.map((m) => ({ month: m, bank: bank[m] || 0, shopify: (payouts || []).length ? shop[m] || 0 : null })), shopifyRead: (payouts || []).length > 0 };
}
const dirOfLine = (l) => (cents(l) < 0 ? 'out' : 'in');
/** money out, money in and the net of a list of lines (cents) */
function directionTotals(lines) { const t = { out: 0, outLines: 0, in: 0, inLines: 0 }; for (const l of lines) { const c = cents(l); if (c < 0) { t.out += -c; t.outLines += 1; } else { t.in += c; t.inLines += 1; } } return { ...t, net: t.in - t.out }; }
function filterLines(lines, f) {
    return lines.filter((l) => (!f.dir || f.dir === 'both' || dirOfLine(l) === f.dir) && (!f.account || l.account_last4 === f.account) && (!f.month || monthOf(l.posted_date) === f.month) && (!f.category || String(l.category_id) === String(f.category)) && (!f.flag || l.flag === f.flag) && (!f.status || l.status === f.status) && (!f.q || String(l.description).toUpperCase().includes(String(f.q).toUpperCase())));
}
const linesCsv = (lines, categories) => { const nm = Object.fromEntries(categories.map((c) => [c.id, c.name])); return toCsv(['date', 'account_last4', 'description', 'amount', 'vendor', 'category', 'flag', 'status', 'note'], lines.map((l) => [l.posted_date, l.account_last4, l.description, l.amount, l.vendor, nm[l.category_id] || '', l.flag, l.status, l.note])); };
function spendingCsv(s) {
    const rows = [];
    for (const [label, list, tot] of [['expense', s.expenses, s.expensesTotal], ['cost of goods', s.cogs, s.cogsTotal]]) {
        for (const r of list) rows.push([label, r.category, ...s.months.map((m) => centsToStr(r.cells[m] || 0)), centsToStr(r.total)]);
        rows.push([label, 'TOTAL', ...s.months.map((m) => centsToStr(tot.cells[m] || 0)), centsToStr(tot.total)]);
    }
    return toCsv(['type', 'category', ...s.months, 'year'], rows);
}
const movesCsv = (m) => toCsv(['date', 'account_last4', 'description', 'amount', 'flag'], m.lines.map((l) => [l.posted_date, l.account_last4, l.description, l.amount, l.flag]));
const reviewCsv = (r) => toCsv(['vendor_text', 'lines', 'first', 'last', 'accounts', 'net_amount', 'spent', 'example'], r.groups.map((g) => [g.key, g.lines, g.first, g.last, g.accounts.join(' '), centsToStr(g.cents), centsToStr(g.spent), g.sample]));
module.exports = { directionTotals, buildSpending, buildMoves, buildPayoutCompare, filterLines, linesCsv, spendingCsv, movesCsv, reviewCsv, cents, BUSINESS };
