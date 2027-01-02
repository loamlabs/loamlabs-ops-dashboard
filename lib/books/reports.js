// lib/books/reports.js
// Pure report maths for the Books pages. Input = rows as stored in the books_ tables (numeric columns arrive as strings). All sums are integer cents.
//   gross sales      = items at full price (orders, by order date)
//   discounts        = discounts on those items
//   returns          = value of refunded items, counted in the month of the REFUND (Shopify's own sales report does the same)
//   net sales        = gross - discounts - returns
//   revenue          = net sales + shipping charged   (tax collected is never revenue)
//   cost of items sold = unit cost at sale x quantity (frozen), less the cost of refunded lines that were put back in stock (month of the refund)
//   gross profit     = revenue - cost of items sold;   margin % = gross profit / revenue
// Test orders and cancelled / voided orders are left out of everything (order.test_order / cancelled / excluded flags).
const { toCents, toMills, lineCostCents, centsToStr, monthOf, toCsv } = require('./util');

const isOut = (o) => !!(o.test_order || o.cancelled || o.excluded);
const needsReview = (l) => l.cost_source === 'missing' || l.cost_source === 'estimated_margin' || !!l.needs_check;
const lineGrossCents = (l) => toCents(l.unit_price) * (Number(l.quantity) || 0);
const lineNetCents = (l) => lineGrossCents(l) - toCents(l.line_discount);
const lineCost = (l) => lineCostCents(toMills(l.unit_cost_at_sale), Number(l.quantity) || 0);

const blank = () => ({ orders: 0, gross: 0, discounts: 0, returns: 0, net: 0, shipping: 0, tax: 0, revenue: 0, cogs: 0, profit: 0, marginPct: null, estLines: 0, estSales: 0, refundsTaxed: 0 });

/** @param p { orders, lines, refunds } all rows (including excluded ones; they are skipped here) */
function buildMonthly({ orders, lines, refunds }) {
    const okOrders = new Map(orders.filter((o) => !isOut(o)).map((o) => [String(o.shopify_order_id), o]));
    const byId = new Map(orders.map((o) => [String(o.shopify_order_id), o]));
    const months = {};
    const m = (k) => (months[k] || (months[k] = blank()));
    for (const o of okOrders.values()) {
        const r = m(monthOf(o.order_date));
        r.orders += 1; r.gross += toCents(o.gross_sales); r.discounts += toCents(o.discounts); r.shipping += toCents(o.shipping_charged); r.tax += toCents(o.tax_collected);
    }
    const lineById = new Map();
    for (const l of lines) {
        if (!okOrders.has(String(l.shopify_order_id)) || l.excluded) continue;
        lineById.set(String(l.shopify_line_id), l);
        const r = m(monthOf(l.order_date));
        r.cogs += lineCost(l);
        if (needsReview(l)) { r.estLines += 1; r.estSales += lineNetCents(l); }
    }
    for (const f of refunds) {
        const o = byId.get(String(f.shopify_order_id));
        if (!o || isOut(o)) continue;
        const r = m(monthOf(f.refund_date));
        r.returns += toCents(f.items_amount);
        for (const rl of f.restocked_lines || []) {
            if (!rl.restocked) continue;
            const l = lineById.get(String(rl.shopify_line_id));
            if (l) r.cogs -= lineCostCents(toMills(l.unit_cost_at_sale), Number(rl.quantity) || 0);
        }
    }
    for (const r of Object.values(months)) finish(r);
    return months;
}
function finish(r) {
    r.net = r.gross - r.discounts - r.returns;
    r.revenue = r.net + r.shipping;
    r.profit = r.revenue - r.cogs;
    r.marginPct = r.revenue ? Math.round((r.profit / r.revenue) * 1000) / 10 : null;
    return r;
}
function sumMonths(months, keys) {
    const t = blank();
    for (const k of keys) { const r = months[k]; if (!r) continue; for (const f of ['orders', 'gross', 'discounts', 'returns', 'shipping', 'tax', 'cogs', 'estLines', 'estSales']) t[f] += r[f]; }
    return finish(t);
}

/** by product type for a set of months */
function buildByType({ orders, lines, refunds }, monthKeys, typeOf = (l) => l.product_type) {
    const keep = new Set(monthKeys);
    const okOrders = new Set(orders.filter((o) => !isOut(o)).map((o) => String(o.shopify_order_id)));
    const lineById = new Map();
    const types = {};
    const t = (k) => (types[k || '(no type)'] || (types[k || '(no type)'] = { units: 0, gross: 0, discounts: 0, returns: 0, net: 0, cogs: 0, profit: 0, marginPct: null }));
    for (const l of lines) {
        if (!okOrders.has(String(l.shopify_order_id)) || l.excluded) continue;
        lineById.set(String(l.shopify_line_id), l);
        if (!keep.has(monthOf(l.order_date))) continue;
        const r = t(typeOf(l));
        r.units += Number(l.quantity) || 0; r.gross += lineGrossCents(l); r.discounts += toCents(l.line_discount); r.cogs += lineCost(l);
    }
    for (const f of refunds) {
        if (!okOrders.has(String(f.shopify_order_id)) || !keep.has(monthOf(f.refund_date))) continue;
        for (const rl of f.restocked_lines || []) {
            const l = lineById.get(String(rl.shopify_line_id));
            if (!l) continue;
            const r = t(typeOf(l));
            r.returns += toCents(rl.amount);
            if (rl.restocked) r.cogs -= lineCostCents(toMills(l.unit_cost_at_sale), Number(rl.quantity) || 0);
        }
    }
    for (const r of Object.values(types)) { r.net = r.gross - r.discounts - r.returns; r.profit = r.net - r.cogs; r.marginPct = r.net ? Math.round((r.profit / r.net) * 1000) / 10 : null; }
    return types;
}

/** "No cost / check" queue grouped by product. lines must be rows of non-excluded orders. */
function buildQueue(lines, typeOf = (l) => l.product_type) {
    const groups = {};
    for (const l of lines) {
        if (l.excluded || l.test_order || !needsReview(l)) continue;
        const key = (l.product_handle || ('title:' + (l.product_title || '(custom item)'))) + '|' + (l.vendor || '');
        const g = groups[key] || (groups[key] = { key, handle: l.product_handle || null, title: l.product_title || '(custom item)', vendor: l.vendor || null, productType: typeOf(l) || null, lines: 0, units: 0, sales: 0, estimatedCost: 0, reasons: {}, firstMonth: null, lineIds: [], isI9Spokes: false });
        g.lines += 1; g.units += Number(l.quantity) || 0; g.sales += lineNetCents(l); g.estimatedCost += lineCost(l);
        const why = l.needs_check ? 'needs a check' : l.cost_source === 'missing' ? 'no cost (not stocked)' : 'estimated';
        g.reasons[why] = (g.reasons[why] || 0) + 1;
        const mo = monthOf(l.order_date);
        if (!g.firstMonth || mo < g.firstMonth) g.firstMonth = mo;
        g.lineIds.push(l.shopify_line_id);
        if (l.needs_check) g.isI9Spokes = true;
    }
    const list = Object.values(groups).sort((a, b) => b.sales - a.sales);
    return { groups: list, totalLines: list.reduce((s, g) => s + g.lines, 0), totalSales: list.reduce((s, g) => s + g.sales, 0) };
}

/** Sales tax ledger. payments = books_sales_tax_payments rows. */
function buildTaxLedger({ orders, taxes, refunds, payments }) {
    const okOrders = new Map(orders.filter((o) => !isOut(o)).map((o) => [String(o.shopify_order_id), o]));
    const bucketOf = new Map();   // order id -> 'loamlabs' | 'marketplace_withheld' (where most of its tax sits)
    const months = {};
    const mo = (k) => (months[k] || (months[k] = { taxableSales: 0, collected: 0, withheld: 0, refundedNy: 0, refundedWithheld: 0, paid: 0, jurisdictions: {} }));
    const taxed = new Set();
    for (const t of taxes) {
        const o = okOrders.get(String(t.shopify_order_id));
        if (!o) continue;
        const amt = toCents(t.amount);
        const r = mo(monthOf(t.order_date));
        const j = r.jurisdictions[t.jurisdiction + '|' + t.collected_by] || (r.jurisdictions[t.jurisdiction + '|' + t.collected_by] = { jurisdiction: t.jurisdiction, collectedBy: t.collected_by, amount: 0 });
        j.amount += amt;
        if (t.collected_by === 'loamlabs') { r.collected += amt; if (amt > 0) taxed.add(String(t.shopify_order_id)); } else r.withheld += amt;
        if (!bucketOf.has(String(t.shopify_order_id)) || t.collected_by === 'loamlabs') bucketOf.set(String(t.shopify_order_id), t.collected_by);
    }
    for (const id of taxed) { const o = okOrders.get(id); mo(monthOf(o.order_date)).taxableSales += toCents(o.gross_sales) - toCents(o.discounts); }
    for (const f of refunds) {
        if (!okOrders.has(String(f.shopify_order_id))) continue;
        const amt = toCents(f.tax_refunded);
        if (!amt) continue;
        const r = mo(monthOf(f.refund_date));
        if (bucketOf.get(String(f.shopify_order_id)) === 'marketplace_withheld') r.refundedWithheld += amt; else r.refundedNy += amt;
    }
    for (const p of payments) mo(monthOf(p.paid_date)).paid += toCents(p.amount);
    const keys = Object.keys(months).sort();
    let running = 0;
    const rows = keys.map((k) => { const r = months[k]; running += r.collected - r.refundedNy - r.paid; return { month: k, ...r, jurisdictions: Object.values(r.jurisdictions).sort((a, b) => a.jurisdiction.localeCompare(b.jurisdiction)), owedToDate: running }; });
    const total = rows.reduce((s, r) => ({ collected: s.collected + r.collected, withheld: s.withheld + r.withheld, refundedNy: s.refundedNy + r.refundedNy, refundedWithheld: s.refundedWithheld + r.refundedWithheld, paid: s.paid + r.paid, taxableSales: s.taxableSales + r.taxableSales }), { collected: 0, withheld: 0, refundedNy: 0, refundedWithheld: 0, paid: 0, taxableSales: 0 });
    total.owedNy = total.collected - total.refundedNy - total.paid;
    return { rows, total };
}

/** quarter label for a month key "2026-03" -> "2026-Q1" */
const quarterOf = (mk) => `${mk.slice(0, 4)}-Q${Math.floor((Number(mk.slice(5, 7)) - 1) / 3) + 1}`;

// ---- CSV ----
const money = (c) => centsToStr(c);
function monthlyCsv(months, keys) {
    const head = ['month', 'orders', 'gross_sales', 'discounts', 'returns', 'net_sales', 'shipping_charged', 'revenue', 'tax_collected_not_revenue', 'cost_of_items_sold', 'gross_profit', 'margin_percent', 'estimated_cost_lines', 'estimated_cost_sales'];
    return toCsv(head, keys.map((k) => { const r = months[k] || blank(); return [k, r.orders, money(r.gross), money(r.discounts), money(r.returns), money(r.net), money(r.shipping), money(r.revenue), money(r.tax), money(r.cogs), money(r.profit), r.marginPct === null ? '' : r.marginPct, r.estLines, money(r.estSales)]; }));
}
function typeCsv(types) {
    return toCsv(['product_type', 'units', 'gross_sales', 'discounts', 'returns', 'net_sales', 'cost_of_items_sold', 'gross_profit', 'margin_percent'],
        Object.entries(types).sort((a, b) => b[1].net - a[1].net).map(([k, r]) => [k, r.units, money(r.gross), money(r.discounts), money(r.returns), money(r.net), money(r.cogs), money(r.profit), r.marginPct === null ? '' : r.marginPct]));
}
function linesCsv(lines, orders, typeOf = (l) => l.product_type) {
    const byId = new Map(orders.map((o) => [String(o.shopify_order_id), o]));
    return toCsv(['order', 'date', 'product', 'variant', 'vendor', 'product_type', 'sku', 'quantity', 'unit_price', 'line_discount', 'unit_cost_at_sale', 'cost_source', 'needs_check', 'line_cost', 'excluded'],
        lines.map((l) => [l.order_number, l.order_date, l.product_title, l.variant_title, l.vendor, typeOf(l), l.sku, l.quantity, l.unit_price, l.line_discount, l.unit_cost_at_sale, l.cost_source, l.needs_check ? 'yes' : '', centsToStr(lineCost(l)), isOut(byId.get(String(l.shopify_order_id)) || l) ? 'yes' : '']));
}
function ordersCsv(orders) {
    return toCsv(['order', 'date', 'status', 'tax_state', 'gross_sales', 'discounts', 'shipping_charged', 'tax_collected', 'total', 'refunded', 'excluded_reason'],
        orders.map((o) => [o.order_number, o.order_date, o.status, o.tax_state, o.gross_sales, o.discounts, o.shipping_charged, o.tax_collected, o.total, o.refunded_amount, o.excluded_reason || '']));
}
function queueCsv(queue) {
    return toCsv(['product', 'vendor', 'product_type', 'lines', 'units', 'sales', 'estimated_cost', 'reason'], queue.groups.map((g) => [g.title, g.vendor, g.productType, g.lines, g.units, money(g.sales), money(g.estimatedCost), Object.entries(g.reasons).map(([k, v]) => `${k} x${v}`).join('; ')]));
}
function taxCsv(ledger) {
    const rows = [];
    for (const r of ledger.rows) {
        for (const j of r.jurisdictions) rows.push([r.month, j.jurisdiction, j.collectedBy === 'loamlabs' ? 'LoamLabs (New York)' : 'Shopify handles', money(j.amount)]);
        rows.push([r.month, '(month) refunded tax', 'New York', money(r.refundedNy)]);
        rows.push([r.month, '(month) payments made', 'New York', money(r.paid)]);
        rows.push([r.month, '(month) owed to New York to date', 'New York', money(r.owedToDate)]);
    }
    return toCsv(['month', 'jurisdiction', 'who_handles', 'amount'], rows);
}
function testOrdersCsv(orders) {
    return toCsv(['order', 'date', 'total', 'why_left_out'], orders.map((o) => [o.order_number, o.order_date, o.total, o.excluded_reason]));
}

/** data for the Report types page: lines with no mapping and no store type ('Unmapped'), and for each mapping row what it matches in this year */
function buildReportTypeView({ lines, rules, resolve }) {
    const live = lines.filter((l) => !l.excluded && !l.test_order);
    const unmapped = {};
    const preview = {};
    const typesSeen = {};
    for (const l of live) {
        const res = resolve(l);
        const net = lineNetCents(l), units = Number(l.quantity) || 0;
        if (res.source === 'store') typesSeen[res.type] = (typesSeen[res.type] || 0) + 1;
        if (res.source === 'unmapped') {
            const k = l.product_id ? 'p' + l.product_id : 'c|' + (l.product_title || '');
            const g = unmapped[k] || (unmapped[k] = { key: k, productId: l.product_id || null, handle: l.product_handle || null, title: l.product_title || '(no title)', vendor: l.vendor || null, lines: 0, units: 0, sales: 0 });
            g.lines += 1; g.units += units; g.sales += net;
        }
        if (res.ruleId !== null) {
            const p = preview[res.ruleId] || (preview[res.ruleId] = { lines: 0, units: 0, sales: 0, titles: {} });
            p.lines += 1; p.units += units; p.sales += net;
            const t = l.product_title || '(no title)'; p.titles[t] = (p.titles[t] || 0) + net;
        }
    }
    const list = Object.values(unmapped).sort((a, b) => b.sales - a.sales);
    const rows = rules.map((r) => { const p = preview[r.id] || { lines: 0, units: 0, sales: 0, titles: {} }; return { ...r, matches: { lines: p.lines, units: p.units, sales: p.sales, products: Object.entries(p.titles).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t]) => t) } }; });
    const known = [...new Set([...Object.keys(typesSeen), ...rules.map((r) => r.report_type)])].sort((a, b) => a.localeCompare(b));
    return { unmapped: list, unmappedSales: list.reduce((s, g) => s + g.sales, 0), unmappedLines: list.reduce((s, g) => s + g.lines, 0), rules: rows, knownTypes: known };
}
function reportTypesCsv(view) {
    return toCsv(['kind', 'match', 'vendor', 'report_type', 'active', 'note', 'lines_this_year', 'units', 'net_sales_before_returns'], view.rules.map((r) => [r.match_kind, r.match_value, r.match_vendor, r.report_type, r.active ? 'yes' : 'no', r.note, r.matches.lines, r.matches.units, money(r.matches.sales)]));
}
function unmappedCsv(view) {
    return toCsv(['product', 'vendor', 'handle', 'product_id', 'lines', 'units', 'net_sales_before_returns'], view.unmapped.map((g) => [g.title, g.vendor, g.handle, g.productId, g.lines, g.units, money(g.sales)]));
}

module.exports = { buildReportTypeView, reportTypesCsv, unmappedCsv, buildMonthly, sumMonths, buildByType, buildQueue, buildTaxLedger, quarterOf, monthlyCsv, typeCsv, linesCsv, ordersCsv, queueCsv, taxCsv, testOrdersCsv, needsReview, isOut, lineCost, lineNetCents, blank };
