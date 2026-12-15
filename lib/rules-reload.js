// lib/rules-reload.js
// PURE: when the dashboard reloads the Vendor Watcher rules by itself. The whole list is large (about 12,000 rows), so:
// only while a screen that shows rules is in front, and only when the list on screen is 30 minutes old or more.
// The refresh button and every save reload it at once, as before.

const RULE_TABS = ['vendors', 'bti_sync', 'product_lab', 'insights', 'audit'];
const RELOAD_MS = 30 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;     // after a reload that did not work
const LOOK_EVERY_MS = 60 * 1000;    // how often the page asks itself (no request is made unless the answer is yes)

/** loadedAt: the last reload that worked; triedAt: the last one started */
function shouldReload({ tab, visible, now, loadedAt, triedAt }) {
    return !!visible && RULE_TABS.includes(tab) && now - loadedAt >= RELOAD_MS && now - triedAt >= RETRY_MS;
}

module.exports = { RULE_TABS, RELOAD_MS, RETRY_MS, LOOK_EVERY_MS, shouldReload };
