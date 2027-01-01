// Run with: npm test
// Batch 3: the Shop Health cards' counting rules, the old tab keys, the API route, the menu, and the Own Orders tag.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../lib/shop-health');
const O = require('../lib/own-orders');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const NOW = Date.parse('2026-12-31T12:00:00Z');
const ago = (h) => new Date(NOW - h * 3600000).toISOString();
const leave = (h, o = {}) => ({ last_seen: ago(h), is_test: false, automation: false, added_to_cart: false, build_type: 'Rear', ...o });

test('abandoned counts: 24 h, 7 d and 30 d windows (last visit), the edges belong to the wider window', () => {
  const rows = [leave(1), leave(23.9), leave(24.1), leave(24 * 6.9), leave(24 * 7.1), leave(24 * 29), leave(24 * 31), leave(-5)];
  assert.deepEqual(S.abandonedCounts(rows, NOW), { h24: 2, d7: 4, d30: 6 });
});
test('abandoned counts: test, script and carted builds never count; a bad date is ignored', () => {
  const rows = [leave(1, { is_test: true }), leave(1, { automation: true }), leave(1, { added_to_cart: true }), leave(1), { ...leave(1), last_seen: 'nope' }, null];
  assert.deepEqual(S.abandonedCounts(rows, NOW), { h24: 1, d7: 1, d30: 1 });
  assert.deepEqual(S.abandonedCounts([], NOW), { h24: 0, d7: 0, d30: 0 });
  assert.deepEqual(S.abandonedCounts(undefined, NOW), { h24: 0, d7: 0, d30: 0 });
});
test('abandoned table: real leaves of 30 days, newest first; the visitor label holds no personal data', () => {
  const rows = [leave(48, { build_id: 'a' }), leave(2, { build_id: 'b', visitor_kind: 'logged_in', device: 'phone' }), leave(5, { is_test: true }), leave(24 * 40)];
  const t = S.abandonedTable(rows, NOW); assert.deepEqual(t.map((r) => r.build_id), ['b', 'a']);
  assert.equal(S.visitorLabel(t[0]), 'Logged-in customer (phone)'); assert.equal(S.visitorLabel(t[1]), 'Anonymous visitor');
});
test('vendor says out of stock: availability false AND a price; grouped by vendor, biggest first', () => {
  const R = (v, a, p, t) => ({ vendor_name: v, last_availability: a, last_price: p, title: t });
  const rules = [R('Sapim', false, 5, 'a'), R('Sapim', false, 5, 'b'), R('Sapim', true, 5, 'c'), R('Phil Wood', false, 9, 'd'), R('OneUp', false, 0, 'e'), R('e*thirteen', false, 3, 'f'), R('e*thirteen', false, 3, 'g'), R('e*thirteen', false, 3, 'h')];
  const out = S.vendorOutOfStock(rules); assert.equal(out.length, 6);
  const g = S.groupByVendor(out); assert.deepEqual(g.map((x) => [x.vendor, x.count]), [['e*thirteen', 3], ['Sapim', 2], ['Phil Wood', 1]]);
  assert.deepEqual(g[1].rows.map((r) => r.title), ['a', 'b']);
});
test('the missing-link rule: no URL AND the vendor has a link somewhere (scraped vendor); vendors with no links at all never count', () => {
  const R = (v, url, extra = {}) => ({ vendor_name: v, vendor_url: url, ...extra });
  const rules = [R('Sapim', 'https://x/1'), R('Sapim', ''), R('Sapim', null), R('Berd', 'https://b'), R('Berd', undefined), R('Alpina', ''), R('Alpina', null), R('Onyx Racing', ''), R(null, '')];
  assert.deepEqual(Array.from(S.scrapedVendors(rules)).sort(), ['Berd', 'Sapim']);
  const m = S.missingLinks(rules); assert.equal(m.length, 3); assert.ok(m.every((r) => ['Sapim', 'Berd'].includes(r.vendor_name)));
  assert.deepEqual(S.groupByVendor(m).map((x) => [x.vendor, x.count]), [['Sapim', 2], ['Berd', 1]]);
});
test('sync conflicts: needs_review rules; none is an empty list', () => {
  assert.equal(S.syncConflicts([{ needs_review: true }, { needs_review: false }, {}]).length, 1);
  assert.deepEqual(S.syncConflicts([]), []); assert.deepEqual(S.groupByVendor([]), []);
  assert.equal(S.groupByVendor([{ vendor_name: '' }])[0].vendor, '(no vendor)');
});
test('old tab keys (insights, audit) open Shop Health; other keys are unchanged', () => {
  assert.equal(S.resolveTab('insights'), 'shop_health'); assert.equal(S.resolveTab('audit'), 'shop_health'); assert.equal(S.resolveTab('shop_health'), 'shop_health');
  for (const k of ['vendors', 'bti_sync', 'own_orders', 'product_lab']) assert.equal(S.resolveTab(k), k);
});
test('page wiring: one Shop Health menu entry, the typed-in 98%, the "--" card and the Section 4.11 box are gone, Insights.js is gone', () => {
  const i = read('pages/index.js');
  assert.ok(i.includes("resolveTab(activeTab) === 'shop_health'") && !i.includes('label="Insights & Analytics"') && !i.includes('<Insights '));
  assert.ok((i.match(/label="Shop Health"/g) || []).length === 1);
  const h = read('components/tabs/ShopHealth.js');
  for (const bad of ['98%', 'Registry Coverage', 'Section 4.11', 'DATA AUDIT IN PROGRESS', 'Missing Metafields', 'Coming next']) assert.ok(!h.includes(bad), bad);
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'components/tabs/Insights.js')));
});
test('the abandoned-build route reads Supabase abandoned_builds_log (not Redis), needs the password, and sends no visitor key or email', () => {
  const a = read('pages/api/get-abandoned-builds.js');
  assert.ok(a.includes("from('abandoned_builds_log')") && !/upstash|redis/i.test(a));
  assert.ok(a.includes('DASHBOARD_PASSWORD') && !/visitor_key|email/i.test(a.replace(/No names or emails[^\n]*/, '')));
});

/* ---- Own-Component Orders: the payment tag and the summary line ---- */
test('own orders: an authorized order shows the tag; paid, partly refunded and old answers without the field show nothing', () => {
  assert.equal(O.paymentTag({ financialStatus: 'authorized' }), 'Payment authorized, not captured yet');
  for (const s of ['paid', 'partially_refunded', undefined, null, '']) assert.equal(O.paymentTag({ financialStatus: s }), '');
  assert.equal(O.paymentTag(undefined), '');
});
test('own orders: the summary becomes one quiet line; an old service (no summary) gives nothing and does not throw', () => {
  const s = { ordersLookedAt: 12, listed: 2, complete: true, skipped: { notPaidOrAuthorized: 3, cancelled: 1, fulfilled: 4, systemBuild: 0, noCustomerPart: 2, buildUnreadable: 0, overListLimit: 0 } };
  assert.equal(O.summaryLine(s), 'Looked at 12 open orders, listed 2. Skipped: 3 not paid yet, 1 cancelled, 4 already fulfilled, 2 with no customer part.');
  assert.equal(O.summaryLine({ ordersLookedAt: 1, listed: 1, complete: false, skipped: {} }), 'Looked at 1 open order, listed 1. The list stopped early.');
  assert.equal(O.summaryLine({ ordersLookedAt: 5, listed: 0, complete: true, skipped: { notPaidOrAuthorized: null, cancelled: 0 } }), 'Looked at 5 open orders, listed 0.');
  for (const bad of [undefined, null, {}, 'x', { ordersLookedAt: 'a' }]) assert.equal(O.summaryLine(bad), '');
});
test('own orders: loadView passes the summary through when the service sends it and leaves it out when it does not', async () => {
  const env = { OWN_ORDERS_URL: 'https://o', OWN_ORDERS_SECRET: 's', BENCH_ADMIN_URL: 'https://b', BENCH_ADMIN_SECRET: 's' };
  const mk = (ordersAnswer) => async (url) => ({ ok: true, status: 200, json: async () => (url === 'https://o' ? ordersAnswer : { ok: true, items: [], nextBefore: null }) });
  const withS = await O.loadView(env, mk({ ok: true, orders: [{ id: '1', name: '#1503', parts: [{ wheel: 'Rear', kind: 'rim' }], financialStatus: 'authorized' }], summary: { ordersLookedAt: 2, listed: 1, complete: true, skipped: {} } }));
  assert.equal(withS.rows[0].financialStatus, 'authorized'); assert.equal(withS.summary.listed, 1);
  const old = await O.loadView(env, mk({ ok: true, orders: [{ id: '1', name: '#1', parts: [] }] }));
  assert.equal(old.summary, undefined); assert.equal(old.rows.length, 1);
});
test('own orders page shows the tag and the line', () => {
  const s = read('components/tabs/OwnOrders.js');
  assert.ok(s.includes('O.paymentTag(r)') && s.includes('O.summaryLine(view.summary)'));
});
