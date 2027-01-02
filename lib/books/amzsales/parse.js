// lib/books/amzsales/parse.js
// Reads an Amazon Seller Central "Transaction" / "Date Range" report CSV (Reports > Payments > Date Range Reports). Jerry downloads it himself; nothing here signs in to Amazon.
// Tolerant: the report has a few text lines above the header row and Amazon renames columns now and then, so columns are found by name (with aliases) and the page shows which were found.
// PRIVACY: only order number, date, SKU, title, quantity and the amount columns are kept. The city / state / postal columns and anything else about the buyer are never read into a row.
const { toCents, nyDate } = require('../util');
const { parseCsv } = require('../util');
const crypto = require('crypto');

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// column name (normalised) -> our field. The first alias found wins.
const ALIASES = {
    date: ['date time', 'date', 'posted date', 'posted date time', 'transaction date'],
    settlementId: ['settlement id', 'settlement'],
    type: ['type', 'transaction type'],
    orderNumber: ['order id', 'order number', 'amazon order id'],
    sku: ['sku', 'seller sku', 'merchant sku'],
    title: ['description', 'product name', 'item description', 'title'],
    quantity: ['quantity', 'qty', 'quantity purchased'],
    productSales: ['product sales', 'principal', 'item price', 'sales'],
    productSalesTax: ['product sales tax', 'item tax'],
    shippingCredits: ['shipping credits', 'shipping price', 'shipping'],
    shippingCreditsTax: ['shipping credits tax', 'shipping tax'],
    giftWrap: ['gift wrap credits', 'giftwrap credits', 'gift wrap'],
    giftWrapTax: ['giftwrap credits tax', 'gift wrap credits tax', 'gift wrap tax'],
    regulatoryFee: ['regulatory fee'],
    regulatoryFeeTax: ['tax on regulatory fee'],
    promoRebates: ['promotional rebates', 'promotional rebate', 'promotion amount', 'promotions'],
    promoRebatesTax: ['promotional rebates tax', 'promotion tax'],
    marketplaceTax: ['marketplace withheld tax', 'marketplace facilitator tax', 'marketplace tax withheld'],
    sellingFees: ['selling fees', 'referral fee', 'commission'],
    fbaFees: ['fba fees', 'fulfillment fees', 'fulfilment fees'],
    otherFees: ['other transaction fees', 'other fees'],
    other: ['other'],
    total: ['total', 'amount', 'net amount', 'total amount'],
};
const AMOUNT_FIELDS = ['productSales', 'productSalesTax', 'shippingCredits', 'shippingCreditsTax', 'giftWrap', 'giftWrapTax', 'regulatoryFee', 'regulatoryFeeTax', 'promoRebates', 'promoRebatesTax', 'marketplaceTax', 'sellingFees', 'fbaFees', 'otherFees', 'other'];
const TAX_FIELDS = ['productSalesTax', 'shippingCreditsTax', 'giftWrapTax', 'regulatoryFeeTax', 'promoRebatesTax'];
const REQUIRED = ['date', 'type', 'total'];

const TZ = { PST: -8, PDT: -7, MST: -7, MDT: -6, CST: -6, CDT: -5, EST: -5, EDT: -4, UTC: 0, GMT: 0 };
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** "Jan 1, 2026 1:23:45 PM PST" | "2026-01-01T13:23:45-08:00" | "01/02/2026 13:23:45 PST" | "1/2/2026" -> { iso instant, nyDate } or null. Without a time zone the report time zone is taken as Pacific (what Seller Central prints). */
function parseWhen(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/);
    let y, mo, d, h = 12, mi = 0, se = 0, offMin = null, tzs = null;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; se = +(m[6] || 0); } if (m[7]) offMin = m[7] === 'Z' ? 0 : (m[7][0] === '-' ? -1 : 1) * (Number(m[7].replace(':', '').slice(1, 3)) * 60 + Number(m[7].replace(':', '').slice(3, 5))); }
    else if ((m = s.match(/^([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?\s*([A-Z]{3,4})?)?$/))) {
        mo = MONTHS[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; if (!mo) return null;
        if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; se = +(m[6] || 0); if (m[7]) { if (m[7] === 'PM' && h < 12) h += 12; if (m[7] === 'AM' && h === 12) h = 0; } }
        tzs = m[8] || null;
    } else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?\s*([A-Z]{3,4})?)?$/))) {
        mo = +m[1]; d = +m[2]; y = +m[3];
        if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; se = +(m[6] || 0); if (m[7]) { if (m[7] === 'PM' && h < 12) h += 12; if (m[7] === 'AM' && h === 12) h = 0; } }
        tzs = m[8] || null;
    } else return null;
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
    let off = offMin !== null ? offMin : (tzs && tzs in TZ ? TZ[tzs] * 60 : null);
    if (off === null) {
        // no zone printed: Pacific. Work out whether Pacific daylight time applies by asking the zone database.
        const probe = new Date(Date.UTC(y, mo - 1, d, 12));
        const part = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' }).formatToParts(probe).find((p) => p.type === 'timeZoneName').value;
        off = part === 'PDT' ? -420 : -480;
    }
    const instant = new Date(Date.UTC(y, mo - 1, d, h, mi, se) - off * 60000);
    if (Number.isNaN(instant.getTime())) return null;
    return { at: instant.toISOString(), ny: nyDate(instant.toISOString()) };
}
/** "1,234.56" | "-12.30" | "(12.30)" | "" -> integer cents (0 when empty) */
function money(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (!s) return 0;
    const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
    const n = s.replace(/[()$,\s-]/g, '');
    if (!/^\d*\.?\d+$/.test(n)) return null;
    const c = toCents(n);
    return neg ? -c : c;
}

/** what kind of row it is, from the Type (and the description for service fees). Unknown types stay 'other' and are listed, never guessed into sales. */
function kindOf(type, description) {
    const t = norm(type), d = norm(description);
    if (t === 'order' || t === 'shipment') return 'sale';
    if (t === 'refund' || t === 'refunded') return 'refund';
    if (t === 'transfer' || t === 'disbursement') return 'transfer';
    if (t.includes('service fee') || t.includes('fba') || t.includes('fulfillment fee') || t.includes('fulfilment fee') || t.includes('shipping services') || t === 'fee') return /advertis|sponsored|cost of advertising|ppc/.test(d) ? 'advertising' : 'fee';
    if (/advertis|sponsored/.test(t) || /advertis|sponsored/.test(d)) return 'advertising';
    if (t.includes('adjustment') || t.includes('a to z') || t.includes('chargeback') || t.includes('guarantee') || t.includes('reimbursement')) return 'adjustment';
    return 'other';
}

function parseSellerCsv(text, { fileName = '' } = {}) {
    const rows = parseCsv(text);
    if (!rows.length) return { ok: false, error: 'The file is empty.' };
    // the header row is the first row that has a date column and a type column (the lines above it are Amazon's notes)
    let hi = -1, map = null;
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
        const names = rows[i].map(norm);
        const m = {};
        for (const [field, aliases] of Object.entries(ALIASES)) { const idx = aliases.map((a) => names.indexOf(a)).find((x) => x >= 0); if (idx !== undefined) m[field] = idx; }
        if (m.date !== undefined && m.type !== undefined && (m.total !== undefined || m.productSales !== undefined)) { hi = i; map = m; break; }
    }
    if (hi < 0) return { ok: false, error: 'I could not find the header row. The file should have columns like "date/time", "type", "order id", "sku", "product sales", "total". Download the Transaction view of Reports > Payments > Date Range Reports as CSV, or tell me which columns your file has.' };
    const missing = REQUIRED.filter((f) => map[f] === undefined);
    if (missing.length) return { ok: false, error: `The file has no "${missing.join('", "')}" column, so the amounts cannot be read safely. Columns found: ${Object.keys(map).join(', ')}.` };
    const found = Object.keys(map);
    const notFound = Object.keys(ALIASES).filter((f) => map[f] === undefined && !['giftWrap', 'giftWrapTax', 'regulatoryFee', 'regulatoryFeeTax'].includes(f));
    const out = []; const bad = [];
    const seen = {};
    for (let r = hi + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row.some((c) => String(c).trim() !== '')) continue;
        const cell = (f) => (map[f] === undefined ? '' : row[map[f]]);
        const when = parseWhen(cell('date'));
        if (!when) { bad.push(`row ${r + 1}: the date "${String(cell('date')).slice(0, 30)}" is not a date I know`); continue; }
        const amounts = {};
        let ok = true;
        for (const f of AMOUNT_FIELDS) { if (map[f] === undefined) { amounts[f] = 0; continue; } const c = money(cell(f)); if (c === null) { bad.push(`row ${r + 1}: "${String(cell(f)).slice(0, 20)}" in ${f} is not a number`); ok = false; break; } amounts[f] = c; }
        if (!ok) continue;
        const total = map.total !== undefined ? money(cell('total')) : null;
        if (map.total !== undefined && total === null) { bad.push(`row ${r + 1}: the total "${String(cell('total')).slice(0, 20)}" is not a number`); continue; }
        const sum = AMOUNT_FIELDS.reduce((s, f) => s + amounts[f], 0);
        const type = String(cell('type')).trim(), title = String(cell('title')).trim().slice(0, 300);
        const o = {
            at: when.at, date: when.ny, settlementId: String(cell('settlementId')).trim() || null, type, kind: kindOf(type, title), orderNumber: String(cell('orderNumber')).trim() || null, sku: String(cell('sku')).trim() || null, title: title || null,
            quantity: Math.max(0, Math.floor(Number(String(cell('quantity')).replace(/[^\d.-]/g, '')) || 0)), ...amounts, total: total === null ? sum : total, rowSumOk: total === null || sum === 0 ? true : Math.abs(total - sum) <= 1,   // fee and payout rows often carry only a total
        };
        const k = `${o.settlementId}|${o.at}|${o.type}|${o.orderNumber}|${o.sku}|${o.quantity}|${o.total}|${(o.title || '').slice(0, 40)}`;
        seen[k] = (seen[k] || 0) + 1;
        o.hash = crypto.createHash('sha256').update(`${k}|${seen[k]}`).digest('hex').slice(0, 40);
        out.push(o);
    }
    if (!out.length) return { ok: false, error: bad.length ? `No row could be read. First problem: ${bad[0]}.` : 'The file has a header but no rows.' };
    const dates = out.map((o) => o.date).sort();
    const types = {}; for (const o of out) types[o.type || '(blank)'] = (types[o.type || '(blank)'] || 0) + 1;
    const rowSumBad = out.filter((o) => !o.rowSumOk).length;
    return {
        ok: true, fileName, periodStart: dates[0], periodEnd: dates[dates.length - 1], rows: out, columnsFound: found, columnsNotFound: notFound, problems: bad.slice(0, 10), problemCount: bad.length, types,
        unknownTypes: Object.keys(types).filter((t) => kindOf(t, '') === 'other'), rowSumOff: rowSumBad,
        check: { ok: bad.length === 0 && rowSumBad === 0, note: bad.length ? `${bad.length} row${bad.length === 1 ? '' : 's'} could not be read` : rowSumBad ? `${rowSumBad} row${rowSumBad === 1 ? '' : 's'} where the amounts do not add up to the row total` : 'every row added up to its total' },
    };
}
module.exports = { parseSellerCsv, parseWhen, money, kindOf, ALIASES, AMOUNT_FIELDS, TAX_FIELDS };
