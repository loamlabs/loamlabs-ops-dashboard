// lib/currency-pricing.js
// Currency Pricing: PURE pricing math and proposal rules. No network, no storage, no vendor names.
// A product bought in a foreign currency gets a dollar price from: vendor cost x exchange rate x buffer x import multiplier,
// then a target net margin measured on the amount the customer is actually charged (after the build discount and the card fee).
//
// Rules are named so another one can be added later without touching the callers. Only "target_margin" exists today.

const DEFAULT_SETTINGS = {
    rule: 'target_margin',
    currency: 'EUR',
    multiplier: 1.35,        // import-cost multiplier (duty, freight, handling)
    bufferPct: 1,            // rate buffer in percent: the card's spread over the official rate
    marginPct: 40,           // target net margin in percent of the amount charged
    discountPct: 10,         // build discount in percent
    feePct: 2.9,             // payment fee in percent of the amount charged
    feeFixed: 0.30,          // payment fee per order, dollars
    minStep: 3,              // smallest price change worth proposing, dollars
    holdDays: 7,             // daily checks in a row before a LOWER price is proposed
    flagMarginPct: 35,       // red flag when the margin at the current store price is below this
};
const MAX_RATE_AGE_DAYS = 3;

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const cents = (n) => Math.round(n * 100) / 100;

/** settings object with every field present and sane; unknown fields are dropped */
function normalizeSettings(s) {
    const o = s && typeof s === 'object' ? s : {};
    const out = {};
    for (const [k, d] of Object.entries(DEFAULT_SETTINGS)) out[k] = typeof d === 'number' ? num(o[k], d) : (typeof o[k] === 'string' && o[k].trim() ? o[k].trim() : d);
    out.currency = String(out.currency).toUpperCase().slice(0, 3);
    if (!RULES[out.rule]) out.rule = DEFAULT_SETTINGS.rule;
    return out;
}

/** round UP to a .99 ending: ceil(list + 0.01) - 0.01 (the tiny epsilon only absorbs floating-point noise at an exact .99) */
const roundUp99 = (list) => cents(Math.ceil(list + 0.01 - 1e-9) - 0.01);

const landedCost = (cost, rate, s) => cost * rate * (1 + s.bufferPct / 100) * s.multiplier;

const RULES = {
    // landed = cost x rate x (1 + buffer) x multiplier ; charged = (landed + fixed fee) / (1 - fee% - margin%) ; list = charged / (1 - discount%)
    target_margin: {
        label: 'Target net margin',
        price(cost, rate, s) {
            const denom = 1 - s.feePct / 100 - s.marginPct / 100;
            if (!(denom > 0) || !(s.discountPct < 100)) return null;
            const charged = (landedCost(cost, rate, s) + s.feeFixed) / denom;
            return roundUp99(charged / (1 - s.discountPct / 100));
        },
    },
};

/** needed store price in dollars, or null when it cannot be worked out (no cost, no rate, impossible settings) */
function neededPrice(cost, rate, settings) {
    const s = normalizeSettings(settings);
    const c = Number(cost), r = Number(rate);
    if (!(c > 0) || !(r > 0)) return null;
    return RULES[s.rule].price(c, r, s);
}

/** net margin (percent of the amount charged) when the store price is `price`; null when it cannot be worked out */
function marginAt(price, cost, rate, settings) {
    const s = normalizeSettings(settings);
    const p = Number(price), c = Number(cost), r = Number(rate);
    if (!(p > 0) || !(c > 0) || !(r > 0)) return null;
    const charged = p * (1 - s.discountPct / 100);
    if (!(charged > 0)) return null;
    const net = charged - charged * s.feePct / 100 - s.feeFixed - landedCost(c, r, s);
    return Math.round((net / charged) * 1000) / 10;
}

/** accepts 123, "123", "gid://shopify/Product/123", or an admin URL ending in /products/123 ; returns the digits or null */
function parseProductId(input) {
    const t = String(input === undefined || input === null ? '' : input).trim();
    if (/^\d{5,20}$/.test(t)) return t;
    let m = t.match(/^gid:\/\/shopify\/Product\/(\d{5,20})$/i);
    if (m) return m[1];
    m = t.match(/\/products\/(\d{5,20})(?:[/?#].*)?$/);
    return m ? m[1] : null;
}

/** whole days between two YYYY-MM-DD dates (b - a) */
function daysBetween(a, b) {
    const ta = Date.parse(a + 'T00:00:00Z'), tb = Date.parse(b + 'T00:00:00Z');
    return Number.isFinite(ta) && Number.isFinite(tb) ? Math.round((tb - ta) / 86400000) : NaN;
}
/** a rate is usable when it is at most MAX_RATE_AGE_DAYS old */
function rateIsFresh(rateDate, today) {
    const d = daysBetween(rateDate, today);
    return Number.isFinite(d) && d >= 0 && d <= MAX_RATE_AGE_DAYS;
}

/**
 * Decide what to propose for ONE product on ONE check.
 * @param {object} p
 *   settings   the product's settings
 *   costs      { variantId: cost in the product's currency }
 *   variants   [{ id, title, price }] as read from the store now
 *   rate       dollars per one unit of the product's currency
 *   today      YYYY-MM-DD of this check
 *   lowDays    { variantId: [YYYY-MM-DD, ...] } checks in a row on which the needed price was lower by at least the step (carried between checks)
 * @returns {{ items: object[], flags: object[], lowDays: object, rows: object[] }}
 *   rows   every variant with its numbers (for the page); items = the variants to change; flags = variants under the red-flag margin
 */
function decideProduct({ settings, costs, variants, rate, today, lowDays }) {
    const s = normalizeSettings(settings);
    const nextLow = {}, items = [], flags = [], rows = [];
    for (const v of variants || []) {
        const cost = Number((costs || {})[v.id]);
        const current = Number(v.price);
        const needed = neededPrice(cost, rate, s);
        const marginNow = marginAt(current, cost, rate, s);
        const row = { variantId: String(v.id), title: v.title, cost: Number.isFinite(cost) && cost > 0 ? cost : null, current: Number.isFinite(current) ? current : null, needed, marginNow, marginNew: needed === null ? null : marginAt(needed, cost, rate, s), action: 'none', lowCount: 0 };
        if (needed !== null && row.current !== null) {
            const diff = cents(needed - current);
            if (diff >= s.minStep) row.action = 'raise';
            else if (-diff >= s.minStep) {
                const prev = Array.isArray((lowDays || {})[v.id]) ? (lowDays || {})[v.id] : [];
                const days = prev[prev.length - 1] === today ? prev : [...prev, today];   // a second check on the same day does not count twice
                nextLow[v.id] = days.slice(-60);
                row.lowCount = days.length;
                row.action = days.length >= s.holdDays ? 'lower' : 'waiting';
            }
            if (row.action === 'raise' || row.action === 'lower') items.push({ variantId: row.variantId, title: v.title, old: current, new: needed, direction: row.action, marginOld: marginNow, marginNew: row.marginNew });
            if (marginNow !== null && marginNow < s.flagMarginPct) flags.push({ variantId: row.variantId, title: v.title, price: current, margin: marginNow });
        }
        rows.push(row);
    }
    return { items, flags, lowDays: nextLow, rows };
}

/** same set of variants at the same new prices = the same proposal (then it is not "changed") */
const proposalKey = (items) => (items || []).map((i) => `${i.variantId}:${Number(i.new).toFixed(2)}`).sort().join('|');

// ---- store-write windows (America/New_York). Approve and Undo refuse inside them. ----
const BLOCKED_WINDOWS = [
    { from: 8 * 60 + 50, to: 9 * 60 + 20, label: 'the 9:00 am Vendor Watcher run (8:50 to 9:20 am)' },
    { from: 14 * 60, to: 15 * 60, label: '2:00 to 3:00 pm' },
    { from: 15 * 60 + 15, to: 16 * 60 + 30, label: '3:15 to 4:30 pm' },
    { from: 19 * 60, to: 19 * 60 + 45, label: '7:00 to 7:45 pm' },
];
function easternMinutes(date) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date);
    const h = Number(parts.find((p) => p.type === 'hour').value), m = Number(parts.find((p) => p.type === 'minute').value);
    return (h % 24) * 60 + m;
}
/** { blocked: boolean, label } for a Date */
function blockedWindow(date) {
    const t = easternMinutes(date);
    const w = BLOCKED_WINDOWS.find((x) => t >= x.from && t < x.to);
    return w ? { blocked: true, label: w.label } : { blocked: false, label: '' };
}
/** "Dec 13, 7:42 pm" in Eastern time (12-hour) */
function easternStamp(date) {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(date).replace(' AM', ' am').replace(' PM', ' pm');
}
const easternDate = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

module.exports = { DEFAULT_SETTINGS, MAX_RATE_AGE_DAYS, RULES, normalizeSettings, roundUp99, neededPrice, marginAt, parseProductId, daysBetween, rateIsFresh, decideProduct, proposalKey, blockedWindow, BLOCKED_WINDOWS, easternStamp, easternDate };
