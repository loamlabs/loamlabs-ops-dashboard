// Shop Health: the counting rules behind the cards (PURE: no network, no React). Read only.
// One tab replaced "Insights & Analytics" and the old "Shop Health"; the old tab keys still open it.

const TAB_ALIASES = { insights: 'shop_health', audit: 'shop_health' };
/** a saved or old tab key -> the tab that exists today */
const resolveTab = (key) => TAB_ALIASES[key] || key;

const DAY = 86400000;
/** a real customer leave: not a test build, not a script, not a build that was added to the cart */
const isRealLeave = (r) => !!r && !r.is_test && !r.automation && !r.added_to_cart;
/** counts of real leaves whose last visit falls in the last 24 hours / 7 days / 30 days (last_seen) */
function abandonedCounts(rows, now = Date.now()) {
  const out = { h24: 0, d7: 0, d30: 0 };
  for (const r of rows || []) {
    if (!isRealLeave(r)) continue;
    const t = new Date(r.last_seen).getTime(); if (!Number.isFinite(t)) continue;
    const age = now - t;
    if (age < 0 || age > 30 * DAY) continue;
    out.d30++; if (age <= 7 * DAY) out.d7++; if (age <= DAY) out.h24++;
  }
  return out;
}
/** the table rows: real leaves of the last 30 days, newest first. No names or emails exist in this table (visitor kind only). */
function abandonedTable(rows, now = Date.now()) {
  return (rows || []).filter((r) => isRealLeave(r) && now - new Date(r.last_seen).getTime() <= 30 * DAY && now - new Date(r.last_seen).getTime() >= 0)
    .sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)));
}
/** "Anonymous visitor" / "Logged-in customer" (+ device) */
const visitorLabel = (r) => ((r && r.visitor_kind === 'logged_in') ? 'Logged-in customer' : 'Anonymous visitor') + (r && r.device && r.device !== 'unknown' ? ' (' + r.device + ')' : '');

/** the old "negative inventory" card: the vendor's website said not available at the last check (and the rule has a price) */
const vendorOutOfStock = (rules) => (rules || []).filter((r) => r.last_availability === false && r.last_price > 0);

/** vendors that have a link on at least one rule = the vendors the Watcher really reads */
const scrapedVendors = (rules) => new Set((rules || []).filter((r) => r.vendor_url && r.vendor_name).map((r) => r.vendor_name));
/** the 909 rule: no vendor URL AND the vendor is one of the scraped vendors */
function missingLinks(rules) {
  const v = scrapedVendors(rules);
  return (rules || []).filter((r) => !r.vendor_url && r.vendor_name && v.has(r.vendor_name));
}
const syncConflicts = (rules) => (rules || []).filter((r) => r.needs_review);

/** [{ vendor, count, rows }] biggest first, ties by name */
function groupByVendor(rows) {
  const m = new Map();
  for (const r of rows || []) { const k = r.vendor_name || '(no vendor)'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return Array.from(m, ([vendor, list]) => ({ vendor, count: list.length, rows: list })).sort((a, b) => b.count - a.count || a.vendor.localeCompare(b.vendor));
}

module.exports = { TAB_ALIASES, resolveTab, isRealLeave, abandonedCounts, abandonedTable, visitorLabel, vendorOutOfStock, scrapedVendors, missingLinks, syncConflicts, groupByVendor };
