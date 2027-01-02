// lib/books/vendorcheck/index.js
// Vendor check: for each Shopify product vendor, what was sold, what it cost (real vs estimated), and what was bought (lines filed as cost of goods).
// Purpose: find where a gap between "cost of items sold" and "cost of goods purchases" comes from. Read only; it changes no cost and no filed line.
// Vendor-specific names (which bank name is which vendor, which suppliers are distributors) come from the database (settings vendor_aliases, vendor_distributors), never from this file.
const R = require('../reports');
const { monthOf, toCents, toCsv, centsToStr, lineCostCents, toMills } = require('./../util');

const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const cents = (l) => Math.round(Number(l.amount) * 100);
const blank = () => ({ sales: 0, salesJO: 0, salesND: 0, cost: 0, costJO: 0, costND: 0, est: 0, estJO: 0, estND: 0, units: 0, purchases: 0, purchasesJO: 0, purchasesND: 0, purchaseLines: 0 });
const half = (m) => (m <= '10' ? 'JO' : 'ND');

/** text -> { kind: 'vendor'|'distributor', name } or null. aliases: { "text fragment": "Shopify vendor" }, distributors: ["text fragment", ...] */
function makeMatcher({ vendors, aliases = {}, distributors = [] }) {
    const al = Object.entries(aliases).map(([k, v]) => [compact(k), v]).filter(([k]) => k.length >= 3);
    const ds = distributors.map((d) => [compact(d), d]).filter(([k]) => k.length >= 3);
    const vs = vendors.map((v) => [compact(v), v]).filter(([k]) => k.length >= 4);
    return (text) => {
        const t = compact(text); if (!t) return null;
        for (const [k, v] of al) if (t.includes(k)) return { kind: 'vendor', name: v };
        for (const [k, d] of ds) if (t.includes(k)) return { kind: 'distributor', name: d };
        // longest vendor name found inside the text wins ("industry nine", "chris king")
        let best = null; for (const [k, v] of vs) if (t.includes(k) && (!best || k.length > best[0].length)) best = [k, v];
        return best ? { kind: 'vendor', name: best[1] } : null;
    };
}

function buildVendorCheck({ raw, year = '2026', aliases = {}, distributors = [], now = null }) {
    const okOrders = new Map((raw.orders || []).filter((o) => !R.isOut(o)).map((o) => [String(o.shopify_order_id), o]));
    const byId = new Map((raw.orders || []).map((o) => [String(o.shopify_order_id), o]));
    const V = {}; const get = (n) => V[n] || (V[n] = blank());
    const units = {}, products = {};
    const lineById = new Map();
    for (const l of raw.lines || []) {
        if (l.excluded || !okOrders.has(String(l.shopify_order_id)) || !String(l.order_date).startsWith(year)) continue;
        lineById.set(String(l.shopify_line_id), l);
        const name = l.vendor || '(no vendor)', v = get(name), h = half(monthOf(l.order_date).slice(5));
        const sales = R.lineNetCents(l), cost = R.lineCost(l), est = R.needsReview(l) ? cost : 0;
        v.sales += sales; v['sales' + h] += sales; v.cost += cost; v['cost' + h] += cost; v.est += est; v['est' + h] += est; v.units += Number(l.quantity) || 0;
        const pk = `${name}|${l.product_title}|${l.variant_title || ''}`;
        const p = products[pk] || (products[pk] = { vendor: name, product: l.product_title, variant: l.variant_title || '', units: 0, revenue: 0, cost: 0, estCost: 0, estLines: 0, jo: 0, nd: 0, sources: {}, variantId: l.variant_id });
        p.units += Number(l.quantity) || 0; p.revenue += sales; p.cost += cost; if (est) { p.estCost += est; p.estLines += 1; p['e' + h === 'eJO' ? 'jo' : 'nd'] += est; } p.sources[l.cost_source] = (p.sources[l.cost_source] || 0) + 1;
    }
    for (const f of raw.refunds || []) {
        const o = byId.get(String(f.shopify_order_id)); if (!o || R.isOut(o) || !String(f.refund_date).startsWith(year)) continue;
        const h = half(monthOf(f.refund_date).slice(5));
        for (const rl of f.restocked_lines || []) { if (!rl.restocked) continue; const l = lineById.get(String(rl.shopify_line_id)); if (!l) continue; const cost = lineCostCents(toMills(l.unit_cost_at_sale), Number(rl.quantity) || 0); const v = get(l.vendor || '(no vendor)'); v.cost -= cost; v['cost' + h] -= cost; if (R.needsReview(l)) { v.est -= cost; v['est' + h] -= cost; } }
    }
    const vendors = Object.keys(V).filter((n) => n !== '(no vendor)');
    const match = makeMatcher({ vendors, aliases, distributors });
    const catName = Object.fromEntries((raw.cats || []).map((x) => [x.id, x.name]));
    const dist = {}; const other = []; const noSales = [];
    for (const l of raw.bank || []) {
        if (!String(l.posted_date).startsWith(year)) continue;
        const text = `${l.vendor || ''} ${l.description || ''}`;
        const m = match(text);
        const h = half(monthOf(l.posted_date).slice(5)), amt = -cents(l);
        if (l.flag === 'cost_of_goods') {
            if (m && m.kind === 'vendor') { const v = get(m.name); v.purchases += amt; v['purchases' + h] += amt; v.purchaseLines += 1; }
            else if (m && m.kind === 'distributor') { const d = dist[m.name] || (dist[m.name] = blank()); d.purchases += amt; d['purchases' + h] += amt; d.purchaseLines += 1; }
            else { const k = (l.vendor || l.description || '(no text)').slice(0, 40); const d = dist['other: ' + k] || (dist['other: ' + k] = blank()); d.purchases += amt; d['purchases' + h] += amt; d.purchaseLines += 1; }
        } else if (m && cents(l) < 0) {
            other.push({ id: l.id, date: l.posted_date, account: l.account_last4, vendor: m.name, kind: m.kind, description: String(l.description).slice(0, 40), amount: cents(l), filedAs: l.flag === 'review' ? 'in Review' : `${l.flag}${l.category_id ? ' / ' + (catName[l.category_id] || '') : ''}` });
        }
    }
    const rows = Object.keys(V).map((n) => { const v = V[n]; return { vendor: n, ...v, costPct: v.sales ? Math.round(v.cost / v.sales * 1000) / 10 : null, estPct: v.cost ? Math.round(v.est / v.cost * 1000) / 10 : null, gap: v.cost - v.purchases, ratio: v.cost ? Math.round(v.purchases / v.cost * 100) / 100 : null }; }).sort((a, b) => b.gap - a.gap);
    const distributorsOut = Object.entries(dist).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.purchases - a.purchases);
    for (const d of distributorsOut) if (d.name.startsWith('other: ') || true) { /* kept */ }
    const sold = rows.filter((r) => r.sales || r.cost);
    const purchasedNoSales = rows.filter((r) => r.purchases && !r.sales && !r.cost).map((r) => r.vendor);
    const totals = rows.reduce((t, r) => { for (const f of ['sales', 'cost', 'est', 'purchases', 'gap']) t[f] = (t[f] || 0) + r[f]; return t; }, {});
    totals.distributorPurchases = distributorsOut.reduce((s, d) => s + d.purchases, 0);
    const directBought = rows.filter((r) => r.purchases !== 0);
    const noDirect = rows.filter((r) => r.cost && !r.purchases);
    const poolCost = noDirect.reduce((s, r) => s + r.cost, 0), poolEst = noDirect.reduce((s, r) => s + r.est, 0);
    return { year, rows, distributors: distributorsOut, misfiled: other.sort((a, b) => a.date.localeCompare(b.date)), purchasedNoSales, totals, pool: { vendors: noDirect.map((r) => r.vendor), cost: poolCost, est: poolEst, distributorPurchases: totals.distributorPurchases }, products: Object.values(products), directBought: directBought.length };
}
const vendorCsv = (v) => toCsv(['vendor', 'sales_after_discounts', 'cost_of_items_sold', 'estimated_part', 'estimated_pct', 'cost_pct_of_sales', 'purchases_filed_cost_of_goods', 'purchase_lines', 'purchases_over_cost', 'gap_cost_minus_purchases', 'sales_jan_oct', 'cost_jan_oct', 'est_jan_oct', 'purchases_jan_oct', 'sales_nov_dec', 'cost_nov_dec', 'est_nov_dec', 'purchases_nov_dec'], v.rows.map((r) => [r.vendor, centsToStr(r.sales), centsToStr(r.cost), centsToStr(r.est), r.estPct ?? '', r.costPct ?? '', centsToStr(r.purchases), r.purchaseLines, r.ratio ?? '', centsToStr(r.gap), centsToStr(r.salesJO), centsToStr(r.costJO), centsToStr(r.estJO), centsToStr(r.purchasesJO), centsToStr(r.salesND), centsToStr(r.costND), centsToStr(r.estND), centsToStr(r.purchasesND)]).concat(v.distributors.map((d) => ['(supplier) ' + d.name, '', '', '', '', '', centsToStr(d.purchases), d.purchaseLines, '', '', '', '', '', centsToStr(d.purchasesJO), '', '', '', centsToStr(d.purchasesND)])));
const misfiledCsv = (v) => toCsv(['date', 'account_last4', 'vendor_or_supplier', 'kind', 'description', 'amount', 'filed_as', 'line_id'], v.misfiled.map((m) => [m.date, m.account, m.vendor, m.kind, m.description, centsToStr(m.amount), m.filedAs, m.id]));
module.exports = { buildVendorCheck, makeMatcher, vendorCsv, misfiledCsv, compact };
