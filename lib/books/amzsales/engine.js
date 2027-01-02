// lib/books/amzsales/engine.js
// Jerry's own Amazon seller sales (not in Shopify). Rows come from the Seller Central Transaction report he downloads himself.
//   gross sales (before Amazon's fees) are sales; shipping credits are shipping charged; promotional rebates reduce sales; refunds reduce sales in the month of the refund;
//   Amazon's fees are expenses (selling + fulfilment + other fees = "Commissions and fees", advertising = "Advertising"); tax Amazon collected is NEVER income.
//   Once the reports cover a month the deposit lines for that month only reconcile; until then a deposit filed "Amazon sales payout" is shown as a net-of-fees ESTIMATE, never both.
const { centsToStr, monthOf, toMills, millsToStr } = require('../util');
const { chooseCost, isFrozenSource, BACKFILL_BEFORE } = require('../costs');
const { TAX_FIELDS } = require('./parse');

const COMMISSIONS = 'Commissions and fees (Shopify and card processing)';
const ADVERTISING = 'Advertising';
const blankMonth = () => ({ lines: 0, units: 0, gross: 0, shipping: 0, rebates: 0, refunds: 0, refundShipping: 0, sellingFees: 0, fbaFees: 0, serviceFees: 0, otherFees: 0, advertising: 0, tax: 0, adjustments: 0, activity: 0, cogs: 0, estLines: 0, estSales: 0, transfers: 0, transferCount: 0 });

// ---------- rows <-> database ----------
const toDb = (r, fileId) => ({
    line_hash: r.hash, file_id: fileId, txn_date: r.date, txn_at: r.at, settlement_id: r.settlementId, txn_type: r.type, kind: r.kind, order_number: r.orderNumber, sku: r.sku, title: r.title, quantity: r.quantity,
    product_sales: centsToStr(r.productSales), product_sales_tax: centsToStr(r.productSalesTax), shipping_credits: centsToStr(r.shippingCredits), shipping_credits_tax: centsToStr(r.shippingCreditsTax), gift_wrap: centsToStr(r.giftWrap), gift_wrap_tax: centsToStr(r.giftWrapTax),
    regulatory_fee: centsToStr(r.regulatoryFee), regulatory_fee_tax: centsToStr(r.regulatoryFeeTax), promo_rebates: centsToStr(r.promoRebates), promo_rebates_tax: centsToStr(r.promoRebatesTax), marketplace_tax: centsToStr(r.marketplaceTax),
    selling_fees: centsToStr(r.sellingFees), fba_fees: centsToStr(r.fbaFees), other_fees: centsToStr(r.otherFees), other: centsToStr(r.other), total: centsToStr(r.total),
    unit_cost_at_sale: null, cost_source: r.kind === 'sale' ? 'missing' : 'none', cost_frozen_at: null,
});
const c = (x) => Math.round(Number(x || 0) * 100);

async function previewFile({ store, parsed, fileHash }) {
    const dup = fileHash ? await store.fileByHash(fileHash) : null;
    const have = await store.existingHashes(parsed.rows.map((r) => r.hash));
    const fresh = parsed.rows.filter((r) => !have.has(r.hash));
    const sum = (f) => parsed.rows.filter(f).reduce((s, r) => s + r.total, 0);
    return {
        ok: true, fileName: parsed.fileName, periodStart: parsed.periodStart, periodEnd: parsed.periodEnd, rows: parsed.rows.length, newRows: dup ? 0 : fresh.length, skippedRows: dup ? parsed.rows.length : parsed.rows.length - fresh.length, alreadyImported: !!dup,
        columnsFound: parsed.columnsFound, columnsNotFound: parsed.columnsNotFound, types: parsed.types, unknownTypes: parsed.unknownTypes, problems: parsed.problems, problemCount: parsed.problemCount, check: parsed.check,
        sales: parsed.rows.filter((r) => r.kind === 'sale').length, refunds: parsed.rows.filter((r) => r.kind === 'refund').length, fees: parsed.rows.filter((r) => r.kind === 'fee' || r.kind === 'advertising').length, transfers: parsed.rows.filter((r) => r.kind === 'transfer').length,
        activityCents: sum((r) => r.kind !== 'transfer'), transferCents: -sum((r) => r.kind === 'transfer'),
    };
}

/** save the rows of one file. A problem row makes the file RED: it is refused unless saveAnyway. */
async function saveFile({ store, parsed, fileHash, saveAnyway = false, now = new Date() }) {
    if (fileHash && await store.fileByHash(fileHash)) return { ok: true, alreadyImported: true, newRows: 0, skippedRows: parsed.rows.length, message: 'This exact file was imported before. Nothing was added.' };
    if (!parsed.check.ok && !saveAnyway) return { ok: false, red: true, error: `The file does not add up (${parsed.check.note}), so nothing was saved. Choose "save anyway" only if you know why.` };
    const have = await store.existingHashes(parsed.rows.map((r) => r.hash));
    const fresh = parsed.rows.filter((r) => !have.has(r.hash));
    const fileId = await store.insertFile({ file_name: String(parsed.fileName || '').slice(0, 200), file_hash: fileHash || null, period_start: parsed.periodStart, period_end: parsed.periodEnd, row_count: parsed.rows.length, new_rows: fresh.length, skipped_rows: parsed.rows.length - fresh.length, columns_found: parsed.columnsFound.join(','), check_ok: !!parsed.check.ok, check_note: parsed.check.ok ? null : String(parsed.check.note).slice(0, 300) });
    await store.insertLines(fresh.map((r) => toDb(r, fileId)));
    await store.audit({ action: 'import_amazon_sales', target: parsed.fileName, detail: { rows: parsed.rows.length, new: fresh.length, skipped: parsed.rows.length - fresh.length, period: [parsed.periodStart, parsed.periodEnd], green: !!parsed.check.ok } });
    return { ok: true, fileId, newRows: fresh.length, skippedRows: parsed.rows.length - fresh.length, savedAnyway: !parsed.check.ok };
}

// ---------- cost of goods (same engine as Shopify orders) ----------
/** skuMap: { [sku]: { found, productId, handle, vendor, productType, title, variantId, costMills } } */
async function recost({ store, skuMap = {}, rules = [], fallbackMarginPct = 30, now = new Date() }) {
    const lines = await store.loadLines({ kind: 'sale' });
    const updates = [];
    for (const l of lines) {
        if (isFrozenSource(l.cost_source) && l.cost_frozen_at) continue;
        const m = l.sku ? skuMap[l.sku] : null;
        const qty = Number(l.quantity) || 1;
        const unit = Math.round(c(l.product_sales) / qty);
        const res = chooseCost({ sku: l.sku, variant_id: m && m.variantId, product_handle: m && m.handle, vendor: m && m.vendor, product_type: m && m.productType, product_title: (m && m.title) || l.title, variant_title: null, unit_price_cents: unit, quantity: qty, shopify_cost_mills: m ? m.costMills : null, tracked: true, order_date: l.txn_date }, { rules, fallbackMarginPct });
        const src = res.cost_source;
        const f = { unit_cost_at_sale: millsToStr(res.unit_cost_mills), cost_source: src, cost_frozen_at: isFrozenSource(src) ? now.toISOString() : null };
        if (f.unit_cost_at_sale !== l.unit_cost_at_sale || f.cost_source !== l.cost_source) updates.push([l.id, f]);
    }
    for (const [id, f] of updates) await store.updateLine(id, f);
    return { changed: updates.length };
}
/** one query to Shopify (read only) for a SKU: the variant's product and its cost */
async function lookupSku(gql, sku) {
    const q = `sku:"${String(sku).replace(/"/g, '')}"`;
    const d = await gql('query($q:String!){ productVariants(first: 1, query: $q) { nodes { id sku product { id handle vendor productType title } inventoryItem { unitCost { amount } } } } }', { q });
    const n = d.productVariants && d.productVariants.nodes && d.productVariants.nodes[0];
    if (!n || String(n.sku).toLowerCase() !== String(sku).toLowerCase()) return { found: false };
    const gid = (x) => Number(String(x).split('/').pop());
    return { found: true, variantId: gid(n.id), productId: gid(n.product.id), handle: n.product.handle, vendor: n.product.vendor, productType: n.product.productType || '', title: n.product.title, costMills: n.inventoryItem && n.inventoryItem.unitCost ? toMills(n.inventoryItem.unitCost.amount) : null };
}
async function matchSkus({ store, gql, limit = 60 }) {
    const map = (await store.getSetting('amz_sku_map', {})) || {};
    const lines = await store.loadLines({ kind: 'sale' });
    const need = [...new Set(lines.map((l) => l.sku).filter((s) => s && !(s in map)))].slice(0, limit);
    let looked = 0;
    for (const sku of need) { try { map[sku] = await lookupSku(gql, sku); looked += 1; } catch (e) { break; } }
    if (looked) await store.setSetting('amz_sku_map', map);
    return { map, looked, remaining: Math.max(0, lines.map((l) => l.sku).filter((s) => s && !(s in map)).length) };
}

/** Amazon sales use an ESTIMATED margin for cost (Jerry's decision). A rule or a real Shopify cost (after 'Look up SKUs') wins; everything else stays estimated and is listed here, on the Amazon page only, never in No cost / check. */
function skuQueue(lines) {
    const g = {};
    for (const l of lines) {
        if (l.kind !== 'sale' || !(l.cost_source === 'missing' || l.cost_source === 'estimated_margin')) continue;
        const k = l.sku || '(no SKU) ' + (l.title || '').slice(0, 40);
        const x = g[k] || (g[k] = { sku: l.sku || null, title: l.title || '', lines: 0, units: 0, sales: 0, estimatedCost: 0, reason: 'estimated from the margin' });
        x.lines += 1; x.units += Number(l.quantity) || 0; x.sales += c(l.product_sales); x.estimatedCost += Math.round(Number(l.unit_cost_at_sale || 0) * 100 * (Number(l.quantity) || 0));
    }
    return Object.values(g).sort((a, b) => b.sales - a.sales);
}
/** Jerry types a cost for a SKU: a rule (books_cost_rules, match on SKU) and the lines follow; frozen from then on */
async function setSkuCost({ store, input, now = new Date() }) {
    const sku = String(input.sku || '').trim();
    if (!sku) return { ok: false, error: 'This group has no SKU, so a rule cannot be saved for it. Type the SKU on the order in Seller Central, or set the cost per order line.' };
    const method = input.method === 'percent' ? 'percent' : 'per_unit';
    const v = toMills(input.value);
    if (v === null || v < 0) return { ok: false, error: 'Type the cost as a number, for example 12.50.' };
    if (method === 'percent' && v > 1000000) return { ok: false, error: 'A percent above 100 is not a cost.' };
    const lines = (await store.loadLines({ kind: 'sale' })).filter((l) => l.sku === sku);
    if (!lines.length) return { ok: false, error: 'No lines with that SKU. Nothing was changed.' };
    let ruleId = null;
    if (input.saveRule !== false) ruleId = (await store.insertRule({ match_sku: sku, rule_type: method === 'percent' ? 'percent_of_price' : 'fixed_per_unit', value: millsToStr(v), note: 'Amazon sales SKU', active: true })).id;
    let n = 0;
    for (const l of lines) {
        if (isFrozenSource(l.cost_source) && l.cost_frozen_at && input.overwrite !== true) continue;
        const qty = Number(l.quantity) || 1;
        const mills = method === 'percent' ? Math.round((c(l.product_sales) / qty) * 100 * (v / 10000) / 100) : v;
        await store.updateLine(l.id, { unit_cost_at_sale: millsToStr(mills), cost_source: ruleId ? 'rule' : 'manual', cost_frozen_at: now.toISOString() });
        n += 1;
    }
    await store.audit({ action: 'set_amazon_sku_cost', target: sku, detail: { method, value: millsToStr(v), updated: n, ruleId } });
    return { ok: true, updated: n, ruleId };
}

// ---------- the monthly figures ----------
/** @param p { lines (books_amz_sales_lines rows), bankDeposits (bank lines flagged amazon_payout), year } */
function buildMonthly({ lines, bankDeposits = [], year }) {
    const months = {};
    const m = (k) => months[k] || (months[k] = blankMonth());
    const covered = new Set();
    for (const l of lines) {
        const mk = monthOf(l.txn_date);
        if (!mk.startsWith(String(year))) continue;
        const r = m(mk); r.lines += 1;
        if (l.kind !== 'transfer') covered.add(mk);
        const tax = ['product_sales_tax', 'shipping_credits_tax', 'gift_wrap_tax', 'regulatory_fee_tax', 'promo_rebates_tax'].reduce((s, f) => s + c(l[f]), 0);
        if (l.kind === 'sale') {
            r.units += Number(l.quantity) || 0; r.gross += c(l.product_sales) + c(l.gift_wrap); r.shipping += c(l.shipping_credits); r.rebates += c(l.promo_rebates);
            r.sellingFees += -c(l.selling_fees); r.fbaFees += -c(l.fba_fees); r.otherFees += -(c(l.other_fees) + c(l.regulatory_fee)); r.tax += tax; r.activity += c(l.total);
            const qty = Number(l.quantity) || 0; r.cogs += Math.round(Number(l.unit_cost_at_sale || 0) * 100 * qty);
            if (l.cost_source === 'missing' || l.cost_source === 'estimated_margin') { r.estLines += 1; r.estSales += c(l.product_sales); }
        } else if (l.kind === 'refund') {
            r.refunds += -(c(l.product_sales) + c(l.gift_wrap) + c(l.promo_rebates)); r.refundShipping += -c(l.shipping_credits);
            r.sellingFees += -c(l.selling_fees); r.fbaFees += -c(l.fba_fees); r.otherFees += -(c(l.other_fees) + c(l.regulatory_fee)); r.tax += tax; r.activity += c(l.total);
        } else if (l.kind === 'fee') { r.serviceFees += -c(l.total); r.activity += c(l.total); }
        else if (l.kind === 'advertising') { r.advertising += -c(l.total); r.activity += c(l.total); }
        else if (l.kind === 'transfer') { r.transfers += -c(l.total); r.transferCount += 1; }
        else { r.adjustments += c(l.total); r.activity += c(l.total); }
    }
    const est = {};
    for (const d of bankDeposits) { const mk = monthOf(d.posted_date); if (!mk.startsWith(String(year))) continue; if (!est[mk]) est[mk] = { cents: 0, lines: 0 }; est[mk].cents += Math.round(Number(d.amount) * 100); est[mk].lines += 1; }
    const keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const out = keys.filter((k) => months[k] || est[k]).map((k) => {
        const r = months[k] || blankMonth();
        const fromReports = covered.has(k);
        const itemsNet = r.gross + r.rebates - r.refunds;
        const row = { month: k, source: fromReports ? 'reports' : 'estimate', ...r, netSales: fromReports ? itemsNet : 0, revenue: fromReports ? itemsNet + r.shipping - r.refundShipping : 0, feesTotal: r.sellingFees + r.fbaFees + r.serviceFees + r.otherFees, depositsEstimate: !fromReports && est[k] ? est[k].cents : 0, depositLines: est[k] ? est[k].lines : 0 };
        row.commissionsAndFees = row.feesTotal; row.profit = fromReports ? row.revenue - row.cogs : 0; row.marginPct = fromReports && row.revenue ? Math.round((row.profit / row.revenue) * 1000) / 10 : null;
        return row;
    });
    const tot = out.reduce((s, r) => { for (const f of ['units', 'gross', 'shipping', 'rebates', 'refunds', 'refundShipping', 'netSales', 'revenue', 'sellingFees', 'fbaFees', 'serviceFees', 'otherFees', 'feesTotal', 'advertising', 'tax', 'adjustments', 'activity', 'cogs', 'estLines', 'estSales', 'transfers', 'depositsEstimate']) s[f] = (s[f] || 0) + r[f]; return s; }, {});
    tot.profit = tot.revenue - tot.cogs; tot.marginPct = tot.revenue ? Math.round((tot.profit / tot.revenue) * 1000) / 10 : null;
    return { months: out, totals: tot, coveredMonths: [...covered].sort() };
}

// ---------- reconciliation with the deposits in checking ----------
/** payouts in the reports (transfer rows) against Amazon deposits in the checking statements: same amount, deposit 0 to 10 days after the transfer date */
function reconcile({ lines, deposits, year, lastBankDate = null }) {
    const payouts = lines.filter((l) => l.kind === 'transfer' && monthOf(l.txn_date).startsWith(String(year))).map((l) => ({ date: l.txn_date, cents: -c(l.total), settlement: l.settlement_id, used: false })).filter((p) => p.cents > 0);
    const deps = deposits.map((d) => ({ id: d.id, date: d.posted_date, cents: Math.round(Number(d.amount) * 100), description: d.description, flag: d.flag, used: false })).filter((d) => d.cents > 0 && String(d.date).startsWith(String(year)));
    const day = (s) => new Date(s + 'T00:00:00Z').getTime() / 864e5;
    const matched = [];
    for (const p of payouts.sort((a, b) => a.date.localeCompare(b.date))) {
        const d = deps.find((x) => !x.used && x.cents === p.cents && day(x.date) - day(p.date) >= -1 && day(x.date) - day(p.date) <= 10);
        if (d) { d.used = true; p.used = true; matched.push({ payoutDate: p.date, depositDate: d.date, cents: p.cents, depositId: d.id, flag: d.flag }); }
    }
    const unmatchedPayouts = payouts.filter((p) => !p.used).map((p) => ({ date: p.date, cents: p.cents, settlement: p.settlement, note: lastBankDate && p.date > lastBankDate ? 'deposit not in statements yet' : 'no deposit with this amount in checking' }));
    const unmatchedDeposits = deps.filter((d) => !d.used).map((d) => ({ id: d.id, date: d.date, cents: d.cents, description: d.description, flag: d.flag }));
    const byMonth = {};
    for (const p of payouts) { const k = monthOf(p.date); (byMonth[k] || (byMonth[k] = { reports: 0, deposits: 0 })).reports += p.cents; }
    for (const d of deps) { const k = monthOf(d.date); (byMonth[k] || (byMonth[k] = { reports: 0, deposits: 0 })).deposits += d.cents; }
    return { matched, unmatchedPayouts, unmatchedDeposits, byMonth: Object.keys(byMonth).sort().map((k) => ({ month: k, ...byMonth[k] })), totals: { payouts: payouts.reduce((s, p) => s + p.cents, 0), deposits: deps.reduce((s, d) => s + d.cents, 0), matched: matched.reduce((s, x) => s + x.cents, 0) } };
}

// ---------- Schedule C lines and the year's Amazon spending ----------
/** shopify = { gross, discounts, shipping, returns } in cents for the year (from the Shopify monthly figures); amazon = buildMonthly(...).totals */
function scheduleC({ shopify, amazon, service = 0, shopifyFees = 0 }) {
    const sGross = shopify.gross - shopify.discounts + shopify.shipping;
    const aGross = amazon.gross + amazon.shipping + amazon.rebates;   // rebates are negative
    const aRefunds = amazon.refunds + amazon.refundShipping;
    return {
        line1: { shopify: sGross, amazon: aGross, service, total: sGross + aGross + service },
        line2: { shopify: shopify.returns, amazon: aRefunds, total: shopify.returns + aRefunds },
        commissionsAndFees: { shopify: shopifyFees, amazon: amazon.feesTotal, total: shopifyFees + amazon.feesTotal }, advertising: { amazon: amazon.advertising }, taxExcluded: { amazon: amazon.tax },
        accountant: { serviceIncome: service, shopifyFees, amazonGrossReceipts: aGross, amazonFees: amazon.feesTotal + amazon.advertising, amazonRefunds: aRefunds },
    };
}
/** Amazon's fees as expense rows for the Spending page */
function amazonSpendingRows(monthly, year) {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const row = (category, pick) => { const cells = {}; let total = 0; for (const r of monthly.months) { if (r.source !== 'reports') continue; const v = pick(r); if (v) { cells[r.month] = v; total += v; } } return { category, cells, total }; };
    const rows = [row(COMMISSIONS, (r) => r.feesTotal), row(ADVERTISING, (r) => r.advertising)].filter((r) => r.total !== 0);
    const foot = rows.reduce((s, r) => { s.total += r.total; for (const [k, v] of Object.entries(r.cells)) s.cells[k] = (s.cells[k] || 0) + v; return s; }, { cells: {}, total: 0 });
    return { months, expenses: rows, expensesTotal: foot };
}
module.exports = { previewFile, saveFile, recost, lookupSku, matchSkus, skuQueue, setSkuCost, buildMonthly, reconcile, scheduleC, amazonSpendingRows, toDb, COMMISSIONS, ADVERTISING, blankMonth };
