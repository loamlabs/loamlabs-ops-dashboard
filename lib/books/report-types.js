// lib/books/report-types.js
// Report types: the product-type grouping used ONLY in the Books reports. The store's own product type is never written or changed.
// The report type of a line = the first matching row of books_report_types (most specific wins), else the store's product type, else "Unmapped".
// It is worked out whenever a report is built (never stored on the line), so editing the mapping regroups all history at once.
//   kinds: product_id (the product number) > handle > vendor_title (vendor equals AND title contains) > title (title contains, any product) > custom_title (title contains; only lines typed by hand, with no product)
const KINDS = ['product_id', 'handle', 'vendor_title', 'title', 'custom_title'];
const SCORE = { product_id: 5, handle: 4, vendor_title: 3, title: 2, custom_title: 1 };
const UNMAPPED = 'Unmapped';
const lc = (s) => String(s || '').toLowerCase().trim();

function ruleMatches(rule, line) {
    if (rule.active === false) return false;
    const v = String(rule.match_value || '').trim();
    if (!v) return false;
    if (rule.match_kind === 'product_id') return !!line.product_id && String(line.product_id) === v;
    if (rule.match_kind === 'handle') return !!line.product_handle && lc(line.product_handle) === lc(v);
    if (rule.match_kind === 'vendor_title') return !!rule.match_vendor && lc(line.vendor) === lc(rule.match_vendor) && lc(line.product_title).includes(lc(v));
    if (rule.match_kind === 'title') return lc(line.product_title).includes(lc(v));
    if (rule.match_kind === 'custom_title') return !line.product_id && lc(line.product_title).includes(lc(v));
    return false;
}
/** the winning rule for a line, or null. Ties: the longer pattern, then the newer row. */
function bestRule(rules, line) {
    let best = null;
    for (const r of rules || []) {
        if (!ruleMatches(r, line)) continue;
        if (!best) { best = r; continue; }
        const a = SCORE[r.match_kind] - SCORE[best.match_kind] || String(r.match_value).length - String(best.match_value).length || Number(r.id) - Number(best.id);
        if (a > 0) best = r;
    }
    return best;
}
/** @returns { type, source: 'mapping' | 'store' | 'unmapped', ruleId } */
function resolveReportType(line, rules) {
    const r = bestRule(rules, line);
    if (r) return { type: r.report_type, source: 'mapping', ruleId: r.id };
    const t = String(line.product_type || '').trim();
    if (t) return { type: t, source: 'store', ruleId: null };
    return { type: UNMAPPED, source: 'unmapped', ruleId: null };
}
/** a function line -> report type string, for the report builders */
const makeTypeOf = (rules) => (line) => resolveReportType(line, rules).type;

/** check and clean a row typed on the page. Returns { ok, row } or { ok:false, error } */
function cleanRule(input) {
    const kind = String(input.match_kind || '');
    if (!KINDS.includes(kind)) return { ok: false, error: 'Pick what the row matches: a product number, a handle, a vendor plus title words, title words, or a hand-typed line title.' };
    const value = String(input.match_value || '').trim().slice(0, 200);
    if (!value) return { ok: false, error: 'Type what to match.' };
    if (kind === 'product_id' && !/^\d{5,}$/.test(value)) return { ok: false, error: 'A product number is digits only (for example 9737495216435).' };
    const vendor = String(input.match_vendor || '').trim().slice(0, 100);
    if (kind === 'vendor_title' && !vendor) return { ok: false, error: 'Type the vendor for a vendor + title row.' };
    const type = String(input.report_type || '').trim().slice(0, 80);
    if (!type) return { ok: false, error: 'Type the report type.' };
    if (lc(type) === lc(UNMAPPED)) return { ok: false, error: '"Unmapped" is what is left when nothing matches; pick a real type.' };
    return { ok: true, row: { match_kind: kind, match_value: value, match_vendor: kind === 'vendor_title' ? vendor : null, report_type: type, note: String(input.note || '').trim().slice(0, 200) || null, active: input.active !== false } };
}

module.exports = { KINDS, UNMAPPED, ruleMatches, bestRule, resolveReportType, makeTypeOf, cleanRule };
