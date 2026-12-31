const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/currency-pricing');
const { createMemoryStore } = require('../lib/currency-pricing-store');
const { createApprovals, approveAllButtonHtml } = require('../lib/approvals');
const { currencyAdapter, currencyIgnoreAdapter } = require('../lib/approval-adapters');
const { addProduct, saveProduct, removeProduct, runCheck, ignoreProduct, unignoreProduct, getView, ignoredLine } = require('../lib/currency-pricing-run');

// Ignore = a 30 day snooze of one product's proposals. It records in the dashboard's storage and never calls Shopify.
const SECRET = 'test-secret-not-real';
const START = Date.parse('2026-12-14T17:00:00Z');                 // 12:00 pm Eastern, outside every blocked window
const day = (n) => new Date(START + n * 86400000);
const BLOCKED = new Date('2026-12-14T19:30:00Z');                 // 2:30 pm Eastern: a blocked store-write window
const rateAt = (now) => async () => ({ ok: true, status: 200, text: async () => `<Cube><Cube time='${P.easternDate(now)}'><Cube currency='USD' rate='1.1610'/><Cube currency='GBP' rate='0.88'/></Cube></Cube>` });

function fakeShop(products) {
  const calls = [];
  const gql = async (query, variables) => {
    calls.push({ query, variables });
    const pid = String(variables.id || variables.productId).split('/').pop(); const p = products[pid];
    if (/mutation/i.test(query)) { for (const inp of variables.variants) p.variants.find((x) => x.id === inp.id.split('/').pop()).price = inp.price; return { productVariantsBulkUpdate: { productVariants: [], userErrors: [] } }; }
    return { product: { id: 'gid://shopify/Product/' + pid, title: p.title, vendor: p.vendor, status: 'ACTIVE', handle: 'h', variants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: p.variants.map((v) => ({ id: 'gid://shopify/ProductVariant/' + v.id, title: v.title, price: String(v.price), compareAtPrice: null })) } } };
  };
  gql.calls = calls;
  gql.writes = () => calls.filter((c) => /mutation|productVariantsBulkUpdate/i.test(c.query));
  return gql;
}
// prices: needed price is 168.99 (cost 55, rate 1.161). 154.99 = a raise with the margin still over 35%; 140 = a raise with the margin UNDER 35%.
async function setup(prices = { 10000001: 154.99 }) {
  const products = {};
  for (const [pid, price] of Object.entries(prices)) products[pid] = { title: 'Part ' + pid, vendor: 'V', variants: [{ id: pid.slice(-3) + '1', title: 'Black', price }, { id: pid.slice(-3) + '2', title: 'Blue', price }] };
  const gql = fakeShop(products), store = createMemoryStore();
  for (const pid of Object.keys(prices)) {
    await addProduct({ store, gql, input: pid });
    await saveProduct({ store, gql, productId: pid, patch: { costAll: 55, settings: { bufferPct: 0 } } });
    await saveProduct({ store, gql, productId: pid, patch: { active: true } });
  }
  const ap = createApprovals({ store, secret: SECRET, adapters: { currency: currencyAdapter({ store, gql }), 'currency-ignore': currencyIgnoreAdapter({ store }) } });
  const links = {}; let clock = day(0);
  const approveLink = async (items, kind = 'currency') => { const l = await ap.createLink(kind, items, clock); links[kind] = l; return l ? 'https://dash.example' + l.path : null; };
  const mails = [];
  const sendEmail = async (subject, html) => mails.push({ subject, html });
  const run = (n, extra = {}) => { clock = day(n); return runCheck({ store, gql, fetchFn: rateAt(day(n)), now: day(n), sendEmail, approveLink, ...extra }); };
  return { products, gql, store, ap, links, mails, run };
}
const tokenOf = (link) => decodeURIComponent(link.path.split('t=')[1]);
const state = (s) => s.store.get('state');

test('the email has both buttons side by side; Ignore all is different from Approve all and names what it does', async () => {
  const s = await setup();
  await s.run(0);
  assert.equal(s.mails.length, 1);
  assert.match(s.mails[0].html, /Approve all \(1\)/);
  assert.match(s.mails[0].html, /Ignore all \(1\)/);
  assert.match(s.mails[0].html, /background:#16a34a/); assert.match(s.mails[0].html, /background:#52525b/);
  assert.match(s.mails[0].html, /stops these proposals for 30 days/);
  assert.notEqual(s.links.currency.path, s.links['currency-ignore'].path, 'two different links');
  assert.doesNotMatch(s.mails[0].html, /discount|sale|save |off\b/i);
  // old callers (one-argument approveLink, no ignore link) still get the single button
  assert.doesNotMatch(approveAllButtonHtml('https://x.example/a', 2), /Ignore all/);
  assert.match(approveAllButtonHtml('https://x.example/a', 2, 'https://x.example/b'), /Ignore all \(2\)/);
});

test('Ignore all from the confirm page: opening lists the item and changes nothing; confirm records the ignore, no store write, even in a blocked window', async () => {
  const s = await setup();
  await s.run(0);
  const t = tokenOf(s.links['currency-ignore']);
  const pv = await s.ap.preview(t, BLOCKED);
  assert.equal(pv.status, 'ready'); assert.equal(pv.kind, 'currency-ignore'); assert.equal(pv.items.length, 1); assert.equal(pv.items[0].title, 'Part 10000001');
  assert.equal(pv.blocked, null, 'a blocked store-write window does not matter: nothing is written to the store');
  await s.ap.preview(t, BLOCKED);
  assert.deepEqual(Object.keys((await state(s)).ignores || {}), [], 'previewing ignored nothing');
  const out = await s.ap.confirm(t, BLOCKED);
  assert.equal(out.status, 'applied'); assert.equal(out.kind, 'currency-ignore'); assert.equal(out.applied.length, 1);   // not queued
  const st = await state(s);
  const ig = st.ignores['10000001'];
  assert.equal(ig.until, '2027-01-13'); assert.equal(ig.at, BLOCKED.toISOString()); assert.equal(ig.title, 'Part 10000001');
  assert.deepEqual(ig.items.map((i) => [i.old, i.new]), [[154.99, 168.99], [154.99, 168.99]]);   // the ignored proposed price
  assert.equal(typeof ig.items[0].marginOld, 'number'); assert.equal(typeof ig.items[0].marginNew, 'number');   // the margins at that time
  assert.equal(st.proposals['10000001'], undefined, 'the proposal is gone');
  assert.equal(st.ignoreLog[0].action, 'ignore');
  assert.equal(s.gql.writes().length, 0);
  assert.equal((await s.store.get('approvals')).log.at(-1).how, 'email ignore-all');
});

test('replay, double click, a forwarded copy and a tampered link ignore nothing a second time', async () => {
  const s = await setup();
  await s.run(0);
  const t = tokenOf(s.links['currency-ignore']);
  assert.equal((await s.ap.confirm(t, day(0))).status, 'applied');
  const first = JSON.stringify((await state(s)).ignores);
  assert.equal((await s.ap.confirm(t, day(0))).status, 'used');
  assert.equal((await s.ap.confirm(t, day(1))).status, 'used');
  assert.equal(JSON.stringify((await state(s)).ignores), first);
  assert.equal((await s.ap.preview(t, day(1))).status, 'used');
  const [p, sig] = t.split('.');
  assert.equal((await s.ap.confirm(p + '.' + sig.slice(0, -2) + 'AA', day(0))).status, 'bad');
  assert.equal((await s.ap.confirm(t, new Date(day(0).getTime() + 73 * 3600000))).status, 'expired');   // too late: still nothing happens
  // an expired link that was never used
  const s2 = await setup(); await s2.run(0);
  assert.equal((await s2.ap.confirm(tokenOf(s2.links['currency-ignore']), new Date(day(0).getTime() + 73 * 3600000))).status, 'expired');
  assert.deepEqual(Object.keys((await state(s2)).ignores || {}), []);
  assert.equal(s.gql.writes().length + s2.gql.writes().length, 0);
});

test('the ignore link is burnt before anything is recorded (a storage failure cannot be retried into a second ignore)', async () => {
  const s = await setup(); await s.run(0);
  const t = tokenOf(s.links['currency-ignore']);
  const real = s.store.set;
  s.store.set = async (k, v) => { if (k === 'state') throw new Error('boom'); return real(k, v); };
  const out = await s.ap.confirm(t, day(0));
  assert.equal(out.applied.length, 0); assert.equal(out.skipped.length, 1);
  s.store.set = real;
  assert.equal((await s.ap.confirm(t, day(0))).status, 'used');
  assert.deepEqual(Object.keys((await state(s)).ignores || {}), []);
});

test('an item that changed since the email is skipped, not ignored', async () => {
  const s = await setup({ 10000001: 154.99, 10000002: 154.99 });
  await s.run(0);
  await saveProduct({ store: s.store, gql: s.gql, productId: '10000002', patch: { costAll: 60 } });   // new cost = new proposed price
  await s.run(0, { sendEmail: null });                                          // the proposal is recomputed (new key)
  const out = await s.ap.confirm(tokenOf(s.links['currency-ignore']), day(0));
  assert.deepEqual(out.applied.map((a) => a.id), ['10000001']);
  assert.equal(out.skipped.length, 1);
  assert.deepEqual(Object.keys((await state(s)).ignores), ['10000001']);
});

test('per-product ignore keeps the other proposals; the next email leaves the ignored product out and ends with the ignored line', async () => {
  const s = await setup({ 10000001: 154.99, 10000002: 154.99 });
  await s.run(0);
  assert.equal(Object.keys((await state(s)).proposals).length, 2);
  const r = await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) });
  assert.equal(r.ok, true); assert.equal(r.until, '2027-01-13');
  assert.deepEqual(Object.keys((await state(s)).proposals), ['10000002'], 'approve-one-and-ignore-the-other');
  await saveProduct({ store: s.store, gql: s.gql, productId: '10000002', patch: { costAll: 60 } });   // a new price for the other product, so a new email goes out
  await s.run(1);
  const html = s.mails.at(-1).html;
  assert.match(html, /Part 10000002/); assert.doesNotMatch(html, /Part 10000001/);
  assert.match(html, /1 ignored until Jan 13\. See Currency Pricing to undo\./);
  assert.match(s.mails.at(-1).subject, /1 product with a price proposal/);
  assert.equal(s.gql.writes().length, 0);
});

test('the email without ignored products has no ignored line', async () => {
  const s = await setup(); await s.run(0);
  assert.doesNotMatch(s.mails[0].html, /ignored/i);
  assert.equal(ignoredLine({ ignores: {} }, '2026-12-14'), null);
});

test('everything ignored: no Currency Pricing email that day (and no email the days after, until the ignore ends)', async () => {
  const s = await setup({ 10000001: 154.99, 10000002: 154.99 });
  await s.run(0);
  assert.equal(s.mails.length, 1);
  await s.ap.confirm(tokenOf(s.links['currency-ignore']), day(0));
  for (let n = 1; n <= 5; n++) { const sum = await s.run(n); assert.equal(sum.emailed, false); assert.equal(sum.proposals, 0); }
  assert.equal(s.mails.length, 1);
});

test('30 days: still quiet on day 29, proposes again on the day the ignore ends if the price still differs', async () => {
  const s = await setup(); await s.run(0);
  await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) });
  assert.equal((await s.run(29)).proposals, 0, 'day 29: still ignored');
  assert.equal(s.mails.length, 1);
  const back = await s.run(30);
  assert.equal(back.proposals, 1, 'day 30: proposes again');
  assert.equal(back.emailed, true);
  const st = await state(s);
  assert.equal(st.ignores['10000001'], undefined, 'the old ignore is closed');
  assert.deepEqual(st.ignoreLog.map((e) => e.action), ['ignore', 'expired']);
  assert.doesNotMatch(s.mails.at(-1).html, /ignored until/);
});

test('if the price no longer differs when the ignore ends, nothing is proposed', async () => {
  const s = await setup(); await s.run(0);
  await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) });
  s.products['10000001'].variants.forEach((v) => { v.price = 168.99; });
  assert.equal((await s.run(31)).proposals, 0);
});

test('a RAISE that leaves the margin under 35% breaks through the ignore and says so; a raise over 35% does not', async () => {
  const s = await setup({ 10000001: 140, 10000002: 154.99 });
  await s.run(0);
  await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) });
  await ignoreProduct({ store: s.store, productId: '10000002', now: day(0) });
  const sum = await s.run(1);
  assert.equal(sum.proposals, 1);
  const st = await state(s);
  assert.deepEqual(Object.keys(st.proposals), ['10000001']);
  assert.equal(st.proposals['10000001'].breaksIgnore, true);
  assert.match(s.mails.at(-1).html, /Part 10000001/);
  assert.match(s.mails.at(-1).html, /breaks through the ignore: margin under 35%/);
  assert.doesNotMatch(s.mails.at(-1).html, /Part 10000002/);
  assert.match(s.mails.at(-1).html, /2 ignored until Jan 13/, 'the ignore itself stays on record');
  assert.equal(st.ignores['10000001'] && st.ignores['10000001'].until, '2027-01-13', 'breaking through does not cancel the ignore');
});

test('filterIgnored: a LOWER never breaks through, an expired ignore filters nothing', () => {
  const lower = { direction: 'lower', marginOld: 20 }, raiseLow = { direction: 'raise', marginOld: 30 }, raiseOk = { direction: 'raise', marginOld: 38 };
  const ig = { until: '2027-01-13' };
  const f = P.filterIgnored({ items: [lower, raiseLow, raiseOk], ignore: ig, today: '2026-12-20', flagMarginPct: 35 });
  assert.deepEqual(f.items, [raiseLow]); assert.equal(f.broke, true);
  assert.equal(P.filterIgnored({ items: [lower, raiseOk], ignore: ig, today: '2026-12-20', flagMarginPct: 35 }).broke, false);
  assert.equal(P.filterIgnored({ items: [lower, raiseOk], ignore: ig, today: '2027-01-13', flagMarginPct: 35 }).items.length, 2);
  assert.equal(P.filterIgnored({ items: [raiseOk], ignore: null, today: '2026-12-20', flagMarginPct: 35 }).items.length, 1);
  assert.equal(P.addDays('2026-12-14', 30), '2027-01-13');
});

test('undo ignore: the next check proposes again (and the page list shows only active ignores)', async () => {
  const s = await setup(); await s.run(0);
  await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) });
  assert.deepEqual(Object.keys((await getView({ store: s.store, now: day(1) })).ignores), ['10000001']);
  assert.equal((await getView({ store: s.store, now: day(31) })).ignores['10000001'], undefined, 'an ended ignore is not listed');
  assert.equal((await unignoreProduct({ store: s.store, productId: '10000001', now: day(1) })).ok, true);
  assert.equal((await unignoreProduct({ store: s.store, productId: '10000001', now: day(1) })).ok, false);
  assert.deepEqual(Object.keys((await getView({ store: s.store, now: day(1) })).ignores), []);
  assert.equal((await s.run(1)).proposals, 1);
  assert.deepEqual((await state(s)).ignoreLog.map((e) => e.action), ['ignore', 'undo']);
  assert.equal(s.gql.writes().length, 0);
});

test('ignore needs a pending proposal; removing a product removes its ignore', async () => {
  const s = await setup();
  assert.equal((await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) })).ok, false);
  await s.run(0);
  assert.equal((await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) })).ok, true);
  await removeProduct({ store: s.store, productId: '10000001' });
  assert.equal((await state(s)).ignores['10000001'], undefined);
});

test('the red flag of an ignored product stays quiet; with nothing else to say no email is sent', async () => {
  const s = await setup({ 10000001: 140 });
  await s.run(0);                                                       // raise + red flag, emailed
  await ignoreProduct({ store: s.store, productId: '10000001', now: day(0) });
  const st0 = await state(s);
  st0.proposals = {}; await s.store.set('state', st0);
  s.products['10000001'].variants.forEach((v) => { v.price = 168.99; });
  assert.equal((await s.run(1)).emailed, false);
});

test('no Shopify write in any ignore path (link, page button, undo, expiry), only reads', async () => {
  const s = await setup({ 10000001: 154.99, 10000002: 154.99 });
  await s.run(0);
  await s.ap.confirm(tokenOf(s.links['currency-ignore']), BLOCKED);
  await s.run(1); await s.run(29); await s.run(31);
  await unignoreProduct({ store: s.store, productId: '10000001', now: day(31) });
  assert.equal(s.gql.writes().length, 0);
  assert.ok(s.gql.calls.length > 0 && s.gql.calls.every((c) => !/mutation/i.test(c.query)));
  assert.equal(Object.values(s.products).every((p) => p.variants.every((v) => v.price === 154.99)), true, 'the store prices are exactly as they were');
});

test('Approve all still works as before (and does not touch the ignore list)', async () => {
  const s = await setup({ 10000001: 154.99, 10000002: 154.99 });
  await s.run(0);
  await ignoreProduct({ store: s.store, productId: '10000002', now: day(0) });
  const out = await s.ap.confirm(tokenOf(s.links.currency), day(0));   // the link still lists both; the ignored one is no longer proposed
  assert.deepEqual(out.applied.map((a) => a.id), ['10000001']);
  assert.equal(out.skipped.length, 1);
  assert.equal(s.gql.writes().length > 0, true);
  assert.equal(s.products['10000002'].variants[0].price, 154.99, 'the ignored product was not approved');
});
