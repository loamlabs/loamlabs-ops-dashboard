// lib/books/check-2026.js
// Compares the 2026 numbers the Books tool computed (from the synced orders) with Agent C's answer-key files. READ ONLY.
//   node lib/books/check-2026.js "<folder with SALES_BY_MONTH_2026.csv ...>" [--env <file>] [--out <report.md>]
// It prints differences over $1 and never changes anything. Keys are read from the environment (or the --env file) and never printed.
const fs = require('fs');
const path = require('path');
const R = require('./reports');
const { toCents, centsToStr } = require('./util');


function readCsv(file) {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    const lines = text.split(/\r?\n/);
    const head = lines[0].split(',');
    return lines.slice(1).map((l) => { const c = l.split(','); return Object.fromEntries(head.map((h, i) => [h, c[i]])); });
}
function loadKey(dir) {
    const sales = readCsv(path.join(dir, 'SALES_BY_MONTH_2026.csv'));
    const months = {};
    for (const r of sales) months[r.month] = { orders: Number(r.orders), gross: toCents(r.gross_sales), discounts: Math.abs(toCents(r.discounts)), returns: Math.abs(toCents(r.returns_sales_reversals)), net: toCents(r.net_sales), shipping: toCents(r.shipping_charged), tax: toCents(r.taxes) };
    let nyTax = null;
    const nyFile = path.join(dir, 'SALES_TAX_NEW_YORK_BY_MONTH_AND_JURISDICTION_2026.csv');
    if (fs.existsSync(nyFile)) nyTax = readCsv(nyFile).reduce((s, r) => s + toCents(r.tax_collected), 0);
    return { months, nyTax };
}

/** months = R.buildMonthly(...) for 2026; ledger = R.buildTaxLedger(...). Returns { rows: [{what, key, tool, diff, flag}], bad } */
function compare(key, months, ledger) {
    const keyMonths = key.months;
    const rows = [];
    const add = (what, k, tool, money = true) => { const diff = tool - k; rows.push({ what, key: k, tool, diff, money, flag: Math.abs(diff) > (money ? 100 : 0) }); };
    const keys = Object.keys(keyMonths).sort();
    const sumKey = (f) => keys.reduce((s, k) => s + keyMonths[k][f], 0);
    const sumTool = (f) => keys.reduce((s, k) => s + ((months[k] && months[k][f]) || 0), 0);
    add('orders (year)', sumKey('orders'), sumTool('orders'), false);
    add('gross sales (year)', sumKey('gross'), sumTool('gross'));
    add('discounts (year)', sumKey('discounts'), sumTool('discounts'));
    add('returns (year)', sumKey('returns'), sumTool('returns'));
    add('net sales (year)', sumKey('net'), sumTool('net'));
    add('shipping charged (year)', sumKey('shipping'), sumTool('shipping'));
    add('tax collected (year)', sumKey('tax'), sumTool('tax'));
    if (ledger && key.nyTax !== null) add('New York tax (year)', key.nyTax, ledger.total.collected);
    for (const k of keys) add(`net sales ${k}`, keyMonths[k].net, (months[k] && months[k].net) || 0);
    return { rows, bad: rows.filter((r) => r.flag) };
}
const fmt = (c, money) => (money ? centsToStr(c) : String(c));
function toMarkdown(result) {
    const out = ['| Item | Answer key | Books tool | Difference |', '|---|---|---|---|'];
    for (const r of result.rows) out.push(`| ${r.what} | ${fmt(r.key, r.money)} | ${fmt(r.tool, r.money)} | ${fmt(r.diff, r.money)}${r.flag ? ' **over $1**' : ''} |`);
    return out.join('\n');
}

async function main(argv) {
    const dir = argv[2];
    const opt = (n) => { const i = argv.indexOf(n); return i > 0 ? argv[i + 1] : null; };
    if (!dir) { process.stdout.write('Usage: node lib/books/check-2026.js <answer key folder> [--env file] [--out report.md]\n'); return 2; }
    const envFile = opt('--env');
    if (envFile) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
    const { createBooksStoreFromEnv } = require('./store');
    const store = createBooksStoreFromEnv(process.env);
    const data = await store.loadRange('2026-01-01', '2026-12-31');
    const months = R.buildMonthly(data);
    const payments = await store.loadPayments();
    const ledger = R.buildTaxLedger({ ...data, payments });
    const result = compare(loadKey(dir), months, ledger);
    const md = toMarkdown(result);
    process.stdout.write(md + '\n' + (result.bad.length ? `\n${result.bad.length} difference(s) over $1: explain each, do not bend the tool.\n` : '\nEvery number matches within $1.\n'));
    if (opt('--out')) fs.writeFileSync(opt('--out'), md + '\n');
    return result.bad.length ? 1 : 0;
}
if (require.main === module) main(process.argv).then((c) => process.exit(c), (e) => { process.stdout.write('Could not run the check: ' + String(e.message).slice(0, 200) + '\n'); process.exit(3); });

module.exports = { compare, loadKey, toMarkdown };
