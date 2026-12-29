// lib/pack-stock.js
// Jerry's Velonix stock rule (Dec 25 2026), PURE:
//   "Vendor out of stock means closed (DENY), unless my own stock covers that variant's pack size
//    (Pink 100 needs 100 in my stock, Pink 40 needs 40)."
// Applies only to rows read from velonixcyclesupply.com whose title ends with the pack size, "(Pink / 100)" or "(Silver / 260mm / 38 Spokes)".
// Vendor OUT of stock: want CLOSED (DENY) when my quantity is below the pack size, OPEN (CONTINUE) when it is at least the pack size.
// Vendor IN stock: this rule does nothing (the Watcher's existing rule opens a closed variant). Price is not touched here at all.
// Modes (setting VELONIX_PACK_RULE on the server): off (default, nothing changes), baseline (lists what it WOULD do, writes nothing), on (applies it, no approval needed).
const hasTag = (rule, t) => Array.isArray(rule && rule.tags) && rule.tags.includes(t);

/** pack size from the end of the title: "(Pink / 100)" -> 100, "(Silver / 260mm / 38 Spokes)" -> 38; null when not clearly there */
function packSizeOf(title) {
    const m = String(title || '').match(/\/\s*(\d{1,4})\s*(?:spokes?)?\s*\)\s*$/i);
    const n = m ? Number(m[1]) : NaN;
    return Number.isInteger(n) && n >= 1 ? n : null;
}
function isVelonixRow(rule) {
    try { return new URL(String(rule && rule.vendor_url)).hostname.replace(/^www\./, '').toLowerCase() === 'velonixcyclesupply.com'; } catch (e) { return false; }
}
function packStockMode(env) {
    const v = String((env && env.VELONIX_PACK_RULE) || '').trim().toLowerCase();
    return v === 'on' || v === 'baseline' ? v : 'off';
}

/** The line the Watcher email shows so the setting can be proven: the mode the running code READ (never the raw text). */
function packStockModeLine(env) {
    const raw = String((env && env.VELONIX_PACK_RULE) || '').trim().toLowerCase();
    const mode = packStockMode(env);
    if (raw === '') return `Velonix pack rule: ${mode} (the setting is empty or missing, so the default is used)`;
    if (raw !== mode) return `Velonix pack rule: ${mode} (the setting has a value this code does not recognise, so it is treated as off; allowed words are on, baseline, off)`;
    return `Velonix pack rule: ${mode}`;
}

/**
 * @param {{ rule, vendorInStock: boolean, shopifyQty: number, policy: string, mode: string }} p   policy = the variant's current inventory policy ('CONTINUE' | 'DENY')
 * @returns {null | { stockAction: 'deny' | 'continue', packSize: number, covered: boolean, mode: string }}  null = this rule has nothing to say (the old rules apply)
 */
function packStockDecision({ rule, vendorInStock, shopifyQty, policy, mode }) {
    if (mode !== 'on' && mode !== 'baseline') return null;
    if (vendorInStock !== false) return null;
    if (!isVelonixRow(rule) || hasTag(rule, 'watcher-ignore')) return null;
    // A spoke row ends "(Silver / 260mm / 38 Spokes)": the store sells it as ONE set and counts my stock in sets (price grows with the spoke count),
    // so "38" is spokes per set, not a pack to cover. Comparing 2 sets on hand to 38 closed variants that still have stock. Spoke sets keep the old rules (vendor out + my stock 0 = closed).
    if (/spokes?\s*\)\s*$/i.test(String((rule && rule.title) || ''))) return null;
    const packSize = packSizeOf(rule && rule.title);
    if (!packSize) return null;
    const qty = Number(shopifyQty);
    if (!Number.isFinite(qty)) return null;
    const covered = qty >= packSize;
    if (covered && policy === 'DENY') return { stockAction: 'continue', packSize, covered, mode };
    if (!covered && policy === 'CONTINUE') return { stockAction: 'deny', packSize, covered, mode };
    return null;   // already as wanted
}

module.exports = { packSizeOf, isVelonixRow, packStockMode, packStockModeLine, packStockDecision };
