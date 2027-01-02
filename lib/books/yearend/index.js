// lib/books/yearend/index.js
// Year-end maths for 2026 (and any year): monthly P&L, cash view, inventory roll, home memo, the "For my attorney" numbers, the Schedule C pack and the completeness list.
// Pure functions on rows read from the database; integer cents; New York months. Nothing here writes. Estimated pieces are marked, never hidden.
// P&L method ("COGS method"): gross receipts - returns - cost of items sold - fees - other business expenses. Tax collected is never income.
const R = require('../reports');
const AZ = require('../amzsales/engine');
const INC = require('../income');
const BR = require('../bank/reports');
const { monthOf, toCents, toCsv, centsToStr } = require('../util');

const c = (v) => Math.round(Number(v || 0) * 100);
const monthsOf = (year) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
const COMMISSIONS = INC.COMMISSIONS;
const ADV = 'Advertising';
const SUM_FIELDS = ['shopifySales', 'shopifyShipping', 'amazonGross', 'amazonShipping', 'serviceIncome', 'receipts', 'shopifyReturns', 'amazonRefunds', 'returns', 'netReceipts', 'cogsShopify', 'cogsAmazon', 'cogs', 'cogsEstimated', 'shopifyFees', 'amazonFees', 'amazonAds', 'expensesOther', 'expensesTotal', 'profit'];
const blankMonth = (m) => Object.fromEntries([['month', m], ...SUM_FIELDS.map((f) => [f, 0])]);

/**
 * raw: { orders, lines, refunds (Shopify), payouts, bank (bank lines), cats, amzLines, amzOrders, amzItems }
 * from/to: day range inside the year (default whole year). Each record is counted by its own date (order date, refund date, payout date, posted date, Amazon transaction date).
 */
function buildPnl({ raw, year, from = null, to = null }) {
    const keys = monthsOf(year);
    const M = Object.fromEntries(keys.map((k) => [k, blankMonth(k)]));
    const cat = {};   // other business expenses: category -> {cells,total}
    const put = (k, f, v) => { if (M[k]) M[k][f] += v; };
    // ---- Shopify (same rules as Sales and margin)
    const okOrders = new Map((raw.orders || []).filter((o) => !R.isOut(o)).map((o) => [String(o.shopify_order_id), o]));
    const byId = new Map((raw.orders || []).map((o) => [String(o.shopify_order_id), o]));
    for (const o of okOrders.values()) { if (!inRange(o.order_date, from, to)) continue; const k = monthOf(o.order_date); put(k, 'shopifySales', toCents(o.gross_sales) - toCents(o.discounts)); put(k, 'shopifyShipping', toCents(o.shipping_charged)); }
    const lineById = new Map();
    for (const l of raw.lines || []) {
        if (!okOrders.has(String(l.shopify_order_id)) || l.excluded) continue;
        lineById.set(String(l.shopify_line_id), l);
        if (!inRange(l.order_date, from, to)) continue;
        const k = monthOf(l.order_date), cost = R.lineCost(l);
        put(k, 'cogsShopify', cost); if (R.needsReview(l)) put(k, 'cogsEstimated', cost);
    }
    for (const f of raw.refunds || []) {
        const o = byId.get(String(f.shopify_order_id)); if (!o || R.isOut(o) || !inRange(f.refund_date, from, to)) continue;
        const k = monthOf(f.refund_date); put(k, 'shopifyReturns', toCents(f.items_amount));
        for (const rl of f.restocked_lines || []) { if (!rl.restocked) continue; const l = lineById.get(String(rl.shopify_line_id)); if (l) { const cost = require('../util').lineCostCents(require('../util').toMills(l.unit_cost_at_sale), Number(rl.quantity) || 0); put(k, 'cogsShopify', -cost); if (R.needsReview(l)) put(k, 'cogsEstimated', -cost); } }
    }
    // ---- Shopify Payments fees, by payout date
    for (const p of raw.payouts || []) { if (!inRange(p.payout_date, from, to)) continue; const x = INC.payoutParts(p); put(monthOf(p.payout_date), 'shopifyFees', x.fee); }
    // ---- Amazon sales (only months with Seller Central reports count; other months stay 0 and are listed as "not loaded")
    const az = AZ.buildMonthly({ lines: (raw.amzLines || []).filter((l) => inRange(l.txn_date, from, to)), year });
    const amazonMonths = {};
    for (const m of az.months) {
        if (m.source !== 'reports') continue; amazonMonths[m.month] = m;
        put(m.month, 'amazonGross', m.gross); put(m.month, 'amazonShipping', m.shipping + m.rebates); put(m.month, 'amazonRefunds', m.refunds + m.refundShipping);
        put(m.month, 'amazonFees', m.feesTotal); put(m.month, 'amazonAds', m.advertising);
    }
    for (const l of raw.amzLines || []) {
        if (l.kind !== 'sale' || !inRange(l.txn_date, from, to)) continue;
        const k = monthOf(l.txn_date); const cost = Math.round(Number(l.unit_cost_at_sale || 0) * 100 * (Number(l.quantity) || 0));
        put(k, 'cogsAmazon', cost); if (l.cost_source === 'estimated_margin' || l.cost_source === 'missing') put(k, 'cogsEstimated', cost);
    }
    // ---- bank lines: service income, other business expenses, cost of goods purchases (for the inventory roll), cash view
    const catName = Object.fromEntries((raw.cats || []).map((x) => [x.id, x.name]));
    const purchases = Object.fromEntries(keys.map((k) => [k, 0]));
    const cash = Object.fromEntries(keys.map((k) => [k, { month: k, in: 0, out: 0, payouts: 0, amazonPayouts: 0, service: 0, otherIn: 0, businessOut: 0, cogsOut: 0, taxOut: 0, ownerIn: 0, ownerOut: 0, personalNet: 0, cardPaymentsNet: 0 }]));
    for (const l of raw.bank || []) {
        if (!inRange(l.posted_date, from, to)) continue;
        const k = monthOf(l.posted_date); if (!M[k]) continue; const v = c(l.amount), cc = cash[k];
        switch (l.flag) {
            case 'service_income': put(k, 'serviceIncome', v); cc.service += v; cc.in += v; break;
            case 'business': { const n = catName[l.category_id] || '(no category)'; const r = cat[n] || (cat[n] = { category: n, cells: {}, total: 0 }); r.cells[k] = (r.cells[k] || 0) - v; r.total -= v; put(k, 'expensesOther', -v); if (v > 0) { cc.otherIn += v; cc.in += v; } else { cc.businessOut -= v; cc.out -= v; } break; }
            case 'cost_of_goods': purchases[k] -= v; if (v > 0) { cc.otherIn += v; cc.in += v; } else { cc.cogsOut -= v; cc.out -= v; } break;
            case 'payout': if (v > 0) { cc.payouts += v; cc.in += v; } break;
            case 'amazon_payout': if (v > 0) { cc.amazonPayouts += v; cc.in += v; } break;
            case 'sales_tax_payment': cc.taxOut -= v; cc.out -= v; break;
            case 'sales_tax_refund': cc.otherIn += v; cc.in += v; break;
            case 'owner_transfer': if (v > 0) cc.ownerIn += v; else cc.ownerOut -= v; break;
            case 'personal': cc.personalNet += v; break;
            case 'card_payment': cc.cardPaymentsNet += v; break;
            default: break;
        }
    }
    // Amazon purchase invoices, when loaded (counted from the invoice, the linked bank line is left out elsewhere)
    let invoices = { loaded: (raw.amzOrders || []).length };
    if ((raw.amzOrders || []).length) {
        const az2 = require('../amazon/engine').buildAmazonSpending(raw.amzOrders, (raw.amzItems || []).map((i) => ({ ...i, category_name: catName[i.category_id] || null })), year);
        for (const r of az2.expenses) { const d = cat[r.category] || (cat[r.category] = { category: r.category, cells: {}, total: 0 }); for (const [k, v] of Object.entries(r.cells)) { d.cells[k] = (d.cells[k] || 0) + v; d.total += v; put(k, 'expensesOther', v); } }
        for (const r of az2.cogs) for (const [k, v] of Object.entries(r.cells)) purchases[k] += v;
        invoices.note = 'Amazon purchase invoices are included by month (not by day).';
    }
    for (const m of Object.values(M)) {
        m.receipts = m.shopifySales + m.shopifyShipping + m.amazonGross + m.amazonShipping + m.serviceIncome;
        m.returns = m.shopifyReturns + m.amazonRefunds; m.netReceipts = m.receipts - m.returns;
        m.cogs = m.cogsShopify + m.cogsAmazon;
        m.expensesTotal = m.expensesOther + m.shopifyFees + m.amazonFees + m.amazonAds;
        m.profit = m.netReceipts - m.cogs - m.expensesTotal;
    }
    const months = keys.map((k) => M[k]);
    const sum = (list) => { const t = blankMonth('total'); for (const m of list) for (const f of SUM_FIELDS) t[f] += m[f]; return t; };
    const sub = { janOct: sum(months.slice(0, 10)), novDec: sum(months.slice(10)), year: sum(months) };
    const cats = Object.values(cat).sort((a, b) => b.total - a.total);
    // ---- inventory roll: opening + purchases - cost of items sold
    const open = Number(((raw.openingInventory || {})[year]) || 0) * 100;
    let run = Math.round(open); const roll = [];
    for (const m of months) {
        const start = run; run = start + purchases[m.month] - m.cogs;
        const move = run - start, flags = [];
        if (run < 0) flags.push('negative');
        if (Math.abs(move) > 2000000) flags.push('moves by more than $20,000');
        roll.push({ month: m.month, opening: start, purchases: purchases[m.month], sold: m.cogs, ending: run, flags });
    }
    const inventory = { opening: Math.round(open), rows: roll, ending: run, purchases: Object.values(purchases).reduce((a, b) => a + b, 0), sold: sub.year.cogs, estimatedSold: sub.year.cogsEstimated, confirm: 'A physical count, or the Shopify inventory-at-cost report at year end, would confirm the ending figure. None is entered here.' };
    const cashRows = Object.values(cash).map((r) => ({ ...r, net: r.in - r.out }));
    const cashTot = cashRows.reduce((t, r) => { for (const f of Object.keys(r)) if (f !== 'month') t[f] = (t[f] || 0) + r[f]; return t; }, {});
    return { year, from, to, months, sub, expenseCategories: cats, cash: { rows: cashRows, total: cashTot }, inventory, invoices, amazonMonths: Object.keys(amazonMonths) };
}

/** home memo: a percent of the typed-in home costs; never subtracted from profit */
function homeMemo({ pct, costs, typed }) {
    const p = Number(pct) || 0;
    const total = costs && typeof costs === 'object' ? Object.values(costs).reduce((s, v) => s + c(v), 0) : 0;
    return { pct: p, costs: costs || {}, costsTotal: total, share: Math.round(total * p / 100), typed: typed || null, note: 'Memo only. Not subtracted from profit. Homeowner insurance is personal in the ledger; only this memo uses it.' };
}

/** what is estimated or not loaded yet, in plain words */
function notices({ pnl, raw, lastBankDate }) {
    const est = [], missing = [];
    const t = pnl.sub.year;
    if (t.cogsEstimated) est.push(`Cost of items sold: ${centsToStr(t.cogsEstimated)} of ${centsToStr(t.cogs)} is estimated (margin on lines with no real cost; Amazon uses the Amazon margin).`);
    if ((raw.amzLines || []).some((l) => l.kind === 'sale')) est.push('Amazon cost of items sold is an estimated margin on each sale.');
    if (!(raw.amzOrders || []).length) missing.push('Amazon purchase invoices (0 loaded; the known files are not uploaded). Purchases made on Amazon show only as bank lines until then.');
    const bankEnd = lastBankDate || '';
    if (bankEnd && bankEnd < `${pnl.year}-12-31`) missing.push(`Checking statement after ${bankEnd} (December). Payouts and Amazon payouts after that date have no matching deposit yet; cash view for those months is incomplete.`);
    const inPeriod = (m) => (!pnl.from || m >= pnl.from.slice(0, 7)) && (!pnl.to || m <= pnl.to.slice(0, 7));
    const amzMissing = monthsOf(pnl.year).filter((m) => inPeriod(m) && !pnl.amazonMonths.includes(m));
    if (amzMissing.length && (raw.amzLines || []).length) missing.push(`Amazon Seller Central reports not loaded for: ${amzMissing.join(', ')}.`);
    return { estimated: est, notLoaded: missing };
}

/** Schedule C style totals for the pack. cats: books_categories rows. Returns { lines: [{line,name,amount}], cogsPartIII, netProfit } */
function scheduleCPack({ pnl, cats }) {
    const t = pnl.sub.year;
    const line = (ln, name, amount, note = '') => ({ line: ln, name, amount, note });
    const lines = [line('Line 1', 'Gross receipts (Shopify sales + shipping, Amazon sales + shipping credits, service income)', t.receipts), line('Line 2', 'Returns and allowances (Shopify returns + Amazon refunds)', t.returns)];
    const lineOf = Object.fromEntries((cats || []).map((x) => [x.name, x.schedule_c_line]));
    const inv = pnl.inventory;
    const cogsSold = inv.opening + inv.purchases - inv.ending;   // Part III: opening + purchases - ending = cost of items sold
    const partIII = { opening: inv.opening, purchases: inv.purchases, ending: inv.ending, costOfGoodsSold: cogsSold, estimated: inv.estimatedSold };
    lines.push(line('Line 4 / Part III', 'Cost of goods sold (opening inventory + purchases - book ending inventory)', cogsSold, 'ending inventory is a BOOK figure (opening + purchases - cost of items sold), not a count'));
    const exp = {};
    for (const r of pnl.expenseCategories) exp[r.category] = (exp[r.category] || 0) + r.total;
    exp[COMMISSIONS] = (exp[COMMISSIONS] || 0) + t.shopifyFees + t.amazonFees;
    exp[ADV] = (exp[ADV] || 0) + t.amazonAds;
    for (const [name, amount] of Object.entries(exp).sort((a, b) => String(lineOf[a[0]] || 'Z').localeCompare(String(lineOf[b[0]] || 'Z'), undefined, { numeric: true }))) if (amount) lines.push(line(lineOf[name] || '(no line)', name, amount));
    const expenses = Object.values(exp).reduce((a, b) => a + b, 0);
    const netProfit = t.receipts - t.returns - cogsSold - expenses;
    return { lines, partIII, expenses, netProfit, profitByPnl: t.profit, cogsMethodDiffers: netProfit !== t.profit };
}

const pnlCsv = (p) => {
    const rows = [...p.months.map((m) => ({ ...m })), { ...p.sub.janOct, month: 'Jan to Oct' }, { ...p.sub.novDec, month: 'Nov to Dec' }, { ...p.sub.year, month: 'Year' }];
    const F = [['shopifySales', 'Shopify sales after discounts'], ['shopifyShipping', 'Shopify shipping charged'], ['amazonGross', 'Amazon gross sales'], ['amazonShipping', 'Amazon shipping credits less rebates'], ['serviceIncome', 'Service income'], ['receipts', 'Gross receipts'], ['shopifyReturns', 'Shopify returns'], ['amazonRefunds', 'Amazon refunds'], ['netReceipts', 'Receipts after returns'], ['cogsShopify', 'Cost of items sold: Shopify'], ['cogsAmazon', 'Cost of items sold: Amazon (estimated)'], ['cogsEstimated', 'of which estimated'], ['shopifyFees', 'Shopify Payments fees'], ['amazonFees', 'Amazon fees'], ['amazonAds', 'Amazon advertising'], ['expensesOther', 'Other business expenses'], ['profit', 'Net profit (COGS method)']];
    const out = F.map(([f, label]) => [label, ...rows.map((r) => centsToStr(r[f]))]);
    for (const r of p.expenseCategories) { const v = (ms) => ms.reduce((a, m) => a + (r.cells[m.month] || 0), 0); out.push(['  expense: ' + r.category, ...p.months.map((m) => centsToStr(r.cells[m.month] || 0)), centsToStr(v(p.months.slice(0, 10))), centsToStr(v(p.months.slice(10))), centsToStr(r.total)]); }
    return toCsv(['line', ...rows.map((r) => r.month)], out);
};
module.exports = { buildPnl, homeMemo, notices, scheduleCPack, pnlCsv, monthsOf, COMMISSIONS, ADV };
