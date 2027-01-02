// lib/books/queue-groups.js
// The "No cost / check" queue, grouped by product + variant choice with the freehub ignored (see choice.js).
// One card = one product and one hub/spoke choice, however many freehub options were sold. A saved cost becomes a rule for that product + choice.
const { choiceOf } = require('./choice');
const { toCents, monthOf } = require('./util');
const { needsReview, lineNetCents, lineCost } = require('./reports');

const SERVICE_RE = /assembl|labou?r|\bservice\b|install|truing|lacing|\brepair\b|build fee|rebuild/i;
const productKeyOf = (l) => (l.product_id ? 'p' + l.product_id : l.product_handle ? 'h' + l.product_handle : 'c:' + (l.product_title || '(custom item)')) + '|' + (l.vendor || '');
const isService = (l) => SERVICE_RE.test(l.product_title || '');
const unit = (l) => toCents(l.unit_price);

/**
 * @param p { queueLines, costLines, optionNames {productId:[names]}, split Set(productKey), typeOf(line), vendor, type, minSales (cents) }
 */
function buildGroupedQueue({ queueLines, costLines = [], optionNames = {}, split = new Set(), typeOf = () => '', vendor = '', type = '', minSales = 0 }) {
    const keyOf = (l) => { const pk = productKeyOf(l); const c = choiceOf(l.variant_title, optionNames[l.product_id], { keepFreehub: split.has(pk) }); return { pk, c, id: pk + '||' + c.key + (split.has(pk) ? '#fh' : '') }; };
    const groups = new Map();
    for (const l of queueLines) {
        if (l.excluded || l.test_order || !needsReview(l)) continue;
        const { pk, c, id } = keyOf(l);
        let g = groups.get(id);
        if (!g) groups.set(id, g = { id, productKey: pk, productId: l.product_id || null, handle: l.product_handle || null, title: l.product_title || '(custom item)', vendor: l.vendor || null, choiceKey: c.key, label: c.label, split: split.has(pk), hadFreehub: false, lines: 0, units: 0, sales: 0, estimatedCost: 0, priceLow: null, priceHigh: null, reasons: {}, variants: {}, lineIds: [], firstMonth: null, isI9Spokes: false, isService: isService(l), reportType: typeOf(l) || '' });
        g.lines += 1; g.units += Number(l.quantity) || 0; g.sales += lineNetCents(l); g.estimatedCost += lineCost(l);
        const p = unit(l); if (p > 0) { g.priceLow = g.priceLow === null ? p : Math.min(g.priceLow, p); g.priceHigh = g.priceHigh === null ? p : Math.max(g.priceHigh, p); }
        const why = l.needs_check ? 'needs a check' : l.cost_source === 'missing' ? 'no cost (not stocked)' : 'estimated';
        g.reasons[why] = (g.reasons[why] || 0) + 1;
        if (c.hadFreehub) g.hadFreehub = true;
        const vt = l.variant_title || '(no options)'; const v = g.variants[vt] || (g.variants[vt] = { title: vt, lines: 0, units: 0 }); v.lines += 1; v.units += Number(l.quantity) || 0;
        g.lineIds.push(l.shopify_line_id); const mo = monthOf(l.order_date); if (!g.firstMonth || mo < g.firstMonth) g.firstMonth = mo;
        if (l.needs_check) g.isI9Spokes = true;
    }
    let list = [...groups.values()].map((g) => ({ ...g, variants: Object.values(g.variants).sort((a, b) => b.lines - a.lines), wide: g.priceLow > 0 && g.priceHigh - g.priceLow > 0.35 * g.priceLow, estUnit: g.units ? Math.round(g.estimatedCost / g.units) : 0 }));
    const vendors = [...new Set(list.map((g) => g.vendor).filter(Boolean))].sort();
    const types = [...new Set(list.map((g) => g.reportType).filter(Boolean))].sort();
    if (vendor) list = list.filter((g) => g.vendor === vendor);
    if (type) list = list.filter((g) => g.reportType === type);
    const hidden = minSales > 0 ? list.filter((g) => g.sales < minSales) : [];
    if (minSales > 0) list = list.filter((g) => g.sales >= minSales);
    list.sort((a, b) => b.sales - a.sales);
    // progress: groups of lines that ever needed Jerry (in the queue now, or given a cost by him), counted the same way
    const touched = new Map();
    for (const l of costLines) {
        if (l.excluded || l.test_order) continue;
        const open = needsReview(l);
        if (!open && !['manual', 'rule'].includes(l.cost_source)) continue;
        const { id } = keyOf(l);
        const x = touched.get(id) || touched.set(id, { open: false, sales: 0 }).get(id);
        if (open) { x.open = true; x.sales += lineNetCents(l); }
    }
    const total = touched.size, done = [...touched.values()].filter((x) => !x.open).length;
    return {
        groups: list.filter((g) => !g.isService), services: list.filter((g) => g.isService), vendors, types,
        progress: { total, done, stillSales: [...touched.values()].reduce((s, x) => s + x.sales, 0) },
        hiddenGroups: hidden.length, hiddenSales: hidden.reduce((s, g) => s + g.sales, 0),
        totals: { lines: list.reduce((s, g) => s + g.lines, 0), sales: list.reduce((s, g) => s + g.sales, 0) },
    };
}

/** which lines a group card covers (the ids of the queue lines, or all lines of that product + choice from a month on) */
function groupLineIds({ lines, group, optionNames, split, scope, fromMonth }) {
    const out = [];
    for (const l of lines) {
        if (l.excluded || l.test_order) continue;
        const pk = productKeyOf(l);
        if (pk !== group.productKey) continue;
        const c = choiceOf(l.variant_title, optionNames[l.product_id], { keepFreehub: !!group.split });
        if (c.key !== group.choiceKey) continue;
        if (scope === 'all_from_month') { if (fromMonth && String(l.order_date) < fromMonth + '-01') continue; } else if (!needsReview(l)) continue;
        out.push(l.shopify_line_id);
    }
    return out;
}
const groupCsvHead = ['group_id', 'product', 'vendor', 'choice', 'lines', 'units', 'sales', 'lowest_price', 'highest_price', 'guessed_unit_cost', 'unit_cost', 'percent_of_price'];
module.exports = { buildGroupedQueue, groupLineIds, productKeyOf, isService, groupCsvHead, SERVICE_RE };
