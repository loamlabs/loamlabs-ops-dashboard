// lib/books/costs.js
// Cost of goods engine: picks the unit cost of ONE order line, and says where it came from.
// Order of choice (first that applies wins):
//   1. a cost rule in books_cost_rules (most specific wins: variant id / sku, then product handle, then vendor + product type)
//   2. the Shopify inventory item cost, if greater than 0   -> 'shopify' (or 'shopify_backfill' for the 2026 history loaded on day one)
//   3. otherwise an estimate: selling price x (1 - fallback margin)   -> 'estimated_margin' (or 'missing' when Shopify does not stock the product)
// Estimates are flagged and never frozen. Real costs (shopify, shopify_backfill, rule, manual) are frozen by the sync (lib/books/sync.js).
// Unit costs are integers of 1/10000 dollar ("mills"); prices are integer cents.
const { toMills } = require('./util');

/** 2026 orders (and anything before 2027) are the history loaded on day one with the cost Shopify has TODAY. */
const BACKFILL_BEFORE = '2027-01-01';
/** A spoke bundle with no way to read the spoke count is never guessed. */
const FROZEN_SOURCES = ['shopify', 'shopify_backfill', 'rule', 'manual'];

const lc = (s) => String(s || '').toLowerCase().trim();

/** Industry Nine System spoke products: the cost depends on the hub's hole count. */
function isI9SystemSpokes(line) {
    const title = lc(line.product_title);
    return /spoke/.test(title) && /system/.test(title) && (/industry\s*nine|i9/.test(lc(line.vendor)) || /industry\s*nine/.test(title));
}
/** the per-wheel "-" builder line, priced on 32 spokes: variant title like "Orange / -" */
function isBuilderDashLine(line) {
    return /(^|\/)\s*-\s*$/.test(String(line.variant_title || '').trim());
}
/** spoke count only when the line details SHOW it: "(60 spokes)" in the variant title, or a line property named spoke / hole */
function spokeCountFromLine({ variantTitle, customAttributes } = {}) {
    const m = String(variantTitle || '').match(/(\d{2,3})\s*spokes?\b/i);
    if (m) return Number(m[1]);
    for (const a of customAttributes || []) {
        if (/spoke|hole/i.test(String(a.key || a.name || ''))) {
            const n = Number(String(a.value || '').match(/\d{2,3}/));
            if (n >= 12 && n <= 72) return n;
        }
    }
    return null;
}

/** 0 = rule does not match; higher = more specific */
function ruleScore(rule, line) {
    if (rule.active === false) return 0;
    let score = 0;
    const has = (k) => rule[k] !== null && rule[k] !== undefined && rule[k] !== '';
    if (has('match_variant_id')) { if (Number(rule.match_variant_id) !== Number(line.variant_id)) return 0; score = Math.max(score, 5); }
    if (has('match_sku')) { if (!line.sku || lc(rule.match_sku) !== lc(line.sku)) return 0; score = Math.max(score, 5); }
    if (has('match_handle')) { if (lc(rule.match_handle) !== lc(line.product_handle)) return 0; score = Math.max(score, 3); }
    // a product + variant choice rule (freehub ignored): the handle must match too, and it is more specific than the handle alone
    if (has('match_choice')) { if (!has('match_handle')) return 0; const ck = lc(line.choice_key), cf = lc(line.choice_full); if (lc(rule.match_choice) !== ck && lc(rule.match_choice) !== cf) return 0; score = Math.max(score, 4); }
    const hasV = has('match_vendor'), hasT = has('match_product_type');
    if (hasV) { if (lc(rule.match_vendor) !== lc(line.vendor)) return 0; }
    if (hasT) { if (lc(rule.match_product_type) !== lc(line.product_type)) return 0; }
    if (hasV && hasT) score = Math.max(score, 2);
    else if (hasV || hasT) score = Math.max(score, 1);
    return score;
}
function bestRule(rules, line) {
    let best = null, bestScore = 0;
    for (const r of rules || []) {
        const s = ruleScore(r, line);
        if (s > bestScore || (s === bestScore && s > 0 && best && Number(r.id) > Number(best.id))) { best = r; bestScore = s; }
    }
    return best;
}
/** rule -> unit cost in mills, or null when it cannot be worked out (per_spoke with no spoke count) */
function ruleUnitMills(rule, line) {
    const v = toMills(rule.value);
    if (v === null) return null;
    if (rule.rule_type === 'fixed_per_unit' || rule.rule_type === 'manual') return v;
    if (rule.rule_type === 'percent_of_price') return Math.round((Number(line.unit_price_cents) || 0) * 100 * (v / 10000) / 100);   // cents x 100 = mills; v mills = percent x 100
    if (rule.rule_type === 'per_spoke') return line.spoke_count ? v * line.spoke_count : null;
    return null;
}

/**
 * @param line { variant_id, sku, product_handle, vendor, product_type, product_title, variant_title, unit_price_cents, quantity, spoke_count,
 *               shopify_cost_mills (null|0 when unknown), tracked (Shopify keeps stock of it), order_date }
 * @returns { unit_cost_mills, cost_source, needs_check, note }
 */
function chooseCost(line, { rules = [], fallbackMarginPct = 30 } = {}) {
    const i9 = isI9SystemSpokes(line) && !isBuilderDashLine(line);
    let note = null;
    const rule = bestRule(rules, line);
    if (rule) {
        const m = ruleUnitMills(rule, line);
        if (m !== null) return { unit_cost_mills: m, cost_source: rule.rule_type === 'manual' ? 'manual' : 'rule', needs_check: false, note: rule.note || null };
        note = 'A per-spoke rule needs the spoke count, and this line does not show it.';
    }
    const sc = Number(line.shopify_cost_mills) || 0;
    if (sc > 0) {
        const backfill = String(line.order_date || '') < BACKFILL_BEFORE;
        return { unit_cost_mills: sc, cost_source: backfill ? 'shopify_backfill' : 'shopify', needs_check: i9, note: i9 ? (note || 'Industry Nine System spokes: check the cost against the hub hole count.') : note };
    }
    const price = Number(line.unit_price_cents) || 0;
    const est = Math.round(price * 100 * (1 - (Number(fallbackMarginPct) || 0) / 100));   // cents x 100 = mills
    return {
        unit_cost_mills: est,
        cost_source: line.tracked === false ? 'missing' : 'estimated_margin',
        needs_check: i9,
        note: (note ? note + ' ' : '') + (line.tracked === false ? 'Shopify does not stock this product and has no cost: type one cost.' : 'No cost in Shopify: estimated from the selling price.'),
    };
}

/** true when a cost like this must be kept as it is by every later sync */
const isFrozenSource = (s) => FROZEN_SOURCES.includes(s);

module.exports = { chooseCost, bestRule, ruleScore, ruleUnitMills, isI9SystemSpokes, isBuilderDashLine, spokeCountFromLine, isFrozenSource, BACKFILL_BEFORE, FROZEN_SOURCES };
