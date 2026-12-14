const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/currency-pricing');
const R = require('../lib/currency-rates');
const { createMemoryStore } = require('../lib/currency-pricing-store');
const { addProduct, saveProduct, removeProduct, runCheck, approve, undo, getView, currentRate } = require('../lib/currency-pricing-run');
const { isScheduledFullRun } = require('../lib/currency-pricing-daily');

// ---------- the price formula (reference values: multiplier 1.35, buffer 0, margin 40%, discount 10%, fee 2.9% + $0.30) ----------
const REF = { bufferPct: 0 };
test('reference prices: cost 55 and 135 at rate 1.161 and 1.099', () => {
  assert.equal(P.neededPrice(55, 1.161, REF), 168.99);
  assert.equal(P.neededPrice(135, 1.161, REF), 412.99);
  assert.equal(P.neededPrice(55, 1.099, REF), 159.99);
  assert.equal(P.neededPrice(135, 1.099, REF), 390.99);
});
test('rounding is always UP to a .99 ending', () => {
  assert.equal(P.roundUp99(168.99), 168.99);
  assert.equal(P.roundUp99(168.991), 169.99);
  assert.equal(P.roundUp99(168.01), 168.99);
  assert.equal(P.roundUp99(169), 169.99);
});
test('the 1% rate buffer raises the price; defaults are the ones on the page', () => {
  assert.equal(P.DEFAULT_SETTINGS.multiplier, 1.35);
  assert.equal(P.DEFAULT_SETTINGS.bufferPct, 1);
  assert.equal(P.DEFAULT_SETTINGS.marginPct, 40);
  assert.equal(P.DEFAULT_SETTINGS.discountPct, 10);
  assert.equal(P.DEFAULT_SETTINGS.feePct, 2.9);
  assert.equal(P.DEFAULT_SETTINGS.feeFixed, 0.30);
  assert.equal(P.DEFAULT_SETTINGS.minStep, 3);
  assert.equal(P.DEFAULT_SETTINGS.holdDays, 7);
  assert.ok(P.neededPrice(55, 1.161, {}) > P.neededPrice(55, 1.161, REF));
  assert.equal(P.neededPrice(55, 1.161, {}), 170.99);
});
test('net margin is measured on the amount charged: the needed price gives at least the target', () => {
  assert.ok(P.marginAt(168.99, 55, 1.161, REF) >= 40);
  assert.ok(P.marginAt(167.99, 55, 1.161, REF) < 40);
  assert.ok(P.marginAt(412.99, 135, 1.161, REF) >= 40);
  assert.ok(P.marginAt(140, 55, 1.161, REF) < 35);
});
test('no cost, no rate or impossible settings give no price (never a guess)', () => {
  assert.equal(P.neededPrice(0, 1.1, REF), null);
  assert.equal(P.neededPrice(55, 0, REF), null);
  assert.equal(P.neededPrice(55, 1.1, { marginPct: 98 }), null);
  assert.equal(P.marginAt(0, 55, 1.1, REF), null);
  assert.equal(P.normalizeSettings({ rule: 'something_else' }).rule, 'target_margin');
});
test('product ID: number, gid or admin link', () => {
  assert.equal(P.parseProductId('10110062199091'), '10110062199091');
  assert.equal(P.parseProductId(10110062199091), '10110062199091');
  assert.equal(P.parseProductId('gid://shopify/Product/10110062199091'), '10110062199091');
  assert.equal(P.parseProductId('https://admin.shopify.com/store/some-shop/products/10110062199091'), '10110062199091');
  assert.equal(P.parseProductId('https://admin.shopify.com/store/some-shop/products/10110062199091?x=1'), '10110062199091');
  assert.equal(P.parseProductId('hello'), null);
  assert.equal(P.parseProductId('https://admin.shopify.com/store/some-shop/products/10110062199091/variants/5'), '10110062199091');
});

// ---------- rates ----------
const XML = `<gesmes:Envelope><Cube>
<Cube time='2026-12-11'><Cube currency='USD' rate='1.1000'/><Cube currency='GBP' rate='0.8800'/><Cube currency='CAD' rate='1.5400'/></Cube>
<Cube time="2026-12-10"><Cube currency="USD" rate="1.0900"/><Cube currency="GBP" rate="0.8700"/></Cube>
</Cube></gesmes:Envelope>`;
test('rate file: days, dollars per unit of each currency, currency list comes from the file', () => {
  const h = R.parseEcbXml(XML);
  assert.deepEqual(Object.keys(h).sort(), ['2026-12-10', '2026-12-11']);
  assert.equal(R.latestDate(h), '2026-12-11');
  assert.equal(R.usdPer('EUR', h['2026-12-11']), 1.1);
  assert.equal(R.usdPer('USD', h['2026-12-11']), 1);
  assert.equal(Math.round(R.usdPer('GBP', h['2026-12-11']) * 1000) / 1000, 1.25);
  assert.equal(R.usdPer('XYZ', h['2026-12-11']), null);
  assert.deepEqual(R.currenciesOf(h), ['EUR', 'CAD', 'GBP']);
  assert.deepEqual(R.parseEcbXml('<html>blocked</html>'), {});
});
test('a rate older than 3 days is not used', () => {
  assert.equal(P.rateIsFresh('2026-12-11', '2026-12-14'), true);     // Friday rate on Monday morning
  assert.equal(P.rateIsFresh('2026-12-11', '2026-12-15'), false);
  assert.equal(P.rateIsFresh('2026-12-11', '2026-12-10'), false);
  const h = R.parseEcbXml(XML);
  assert.equal(currentRate(h, 'EUR', '2026-12-12').ok, true);
  assert.equal(currentRate(h, 'EUR', '2026-12-16').ok, false);
  assert.equal(currentRate({}, 'EUR', '2026-12-12').ok, false);
  assert.equal(currentRate(h, 'XYZ', '2026-12-12').ok, false);
});
test('rate source down: the stored history is kept, nothing throws', async () => {
  const r = await R.refreshRates(async () => ({ ok: false, status: 503, text: async () => '' }), { '2026-12-11': { USD: 1.1 } });
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.history), ['2026-12-11']);
  const r2 = await R.refreshRates(async () => { throw new Error('offline'); }, {});
  assert.equal(r2.ok, false);
});

// ---------- proposals ----------
const V = (id, price) => ({ id, title: 'v' + id, price });
test('raise: proposed when the store price is below the needed price by at least the step', () => {
  const base = { settings: REF, costs: { 1: 55, 2: 55, 3: 55 }, rate: 1.161, today: '2026-12-14', lowDays: {} };   // needed 168.99
  const d = P.decideProduct({ ...base, variants: [V('1', 154.99), V('2', 165.99), V('3', 166.99)] });
  assert.deepEqual(d.items.map((i) => [i.variantId, i.old, i.new, i.direction]), [['1', 154.99, 168.99, 'raise'], ['2', 165.99, 168.99, 'raise']]);
  assert.equal(d.rows.find((r) => r.variantId === '3').action, 'none');   // $2 short: under the $3 step
});
test('lower: only after the hold days of checks in a row; a second check on the same day does not count twice', () => {
  let low = {};
  const run = (today, price = 174.99) => { const d = P.decideProduct({ settings: REF, costs: { 1: 55 }, variants: [V('1', price)], rate: 1.099, today, lowDays: low }); low = d.lowDays; return d; };   // needed 159.99
  for (let day = 1; day <= 6; day++) { const d = run(`2026-12-0${day}`); assert.equal(d.items.length, 0); assert.equal(d.rows[0].action, 'waiting'); assert.equal(d.rows[0].lowCount, day); }
  assert.equal(run('2026-12-06').rows[0].lowCount, 6);                    // same day again
  const d7 = run('2026-12-07');
  assert.deepEqual(d7.items.map((i) => [i.old, i.new, i.direction]), [[174.99, 159.99, 'lower']]);
  // the streak breaks when the gap closes
  const back = P.decideProduct({ settings: REF, costs: { 1: 55 }, variants: [V('1', 160.99)], rate: 1.099, today: '2026-12-08', lowDays: low });
  assert.deepEqual(back.lowDays, {});
  assert.equal(back.items.length, 0);
});
test('red flag when the margin at the store price is under 35%; a variant without a cost is never priced', () => {
  const d = P.decideProduct({ settings: REF, costs: { 1: 55 }, variants: [V('1', 140), V('2', 140)], rate: 1.161, today: '2026-12-14', lowDays: {} });
  assert.deepEqual(d.flags.map((f) => f.variantId), ['1']);
  assert.equal(d.rows.find((r) => r.variantId === '2').needed, null);
  assert.equal(d.items.length, 1);
});

// ---------- the whole flow with a fake Shopify and a fake rate source ----------
function fakeShop(products) {
  const calls = [];
  const gql = async (query, variables) => {
    calls.push({ query, variables });
    const pid = String(variables.id || variables.productId).split('/').pop();
    const p = products[pid];
    if (/productVariantsBulkUpdate/.test(query)) {
      for (const inp of variables.variants) {
        assert.deepEqual(Object.keys(inp).sort(), ['id', 'price']);       // price only: compare-at is never sent
        const v = p.variants.find((x) => x.id === inp.id.split('/').pop());
        if (p.refuse) return { productVariantsBulkUpdate: { productVariants: [], userErrors: [{ field: ['price'], message: 'refused' }] } };
        v.price = inp.price;
      }
      return { productVariantsBulkUpdate: { productVariants: [], userErrors: [] } };
    }
    if (!p) return { product: null };
    return { product: { id: 'gid://shopify/Product/' + pid, title: p.title, vendor: p.vendor, status: 'ACTIVE', handle: 'h', variants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: p.variants.map((v) => ({ id: 'gid://shopify/ProductVariant/' + v.id, title: v.title, price: String(v.price), compareAtPrice: v.compareAt === undefined ? null : v.compareAt })) } } };
  };
  gql.calls = calls;
  gql.writes = () => calls.filter((c) => /productVariantsBulkUpdate/.test(c.query));
  return gql;
}
const rateSource = (usd, date) => async () => ({ ok: true, status: 200, text: async () => `<Cube><Cube time='${date}'><Cube currency='USD' rate='${usd}'/><Cube currency='GBP' rate='0.88'/></Cube></Cube>` });
const AT = (iso) => new Date(iso);
const NOON = '2026-12-14T17:00:00Z';   // 12:00 pm Eastern, outside every blocked window

async function setup({ price = 154.99, compareAt, active = true } = {}) {
  const products = { 10000001: { title: 'Front part', vendor: 'Any Vendor', variants: [{ id: '501', title: 'Black', price, compareAt }, { id: '502', title: 'Blue', price, compareAt }] } };
  const gql = fakeShop(products), store = createMemoryStore();
  assert.equal((await addProduct({ store, gql, input: 'gid://shopify/Product/10000001' })).ok, true);
  assert.equal((await saveProduct({ store, gql, productId: '10000001', patch: { costAll: 55, settings: { bufferPct: 0 } } })).ok, true);
  if (active) assert.equal((await saveProduct({ store, gql, productId: '10000001', patch: { active: true } })).ok, true);
  return { products, gql, store };
}

test('add: a new product starts paused with the default settings; it cannot be activated without a cost; a wrong ID is refused', async () => {
  const gql = fakeShop({ 10000001: { title: 'Front part', vendor: 'Any Vendor', variants: [{ id: '501', title: 'Black', price: 100 }] } });
  const store = createMemoryStore();
  assert.equal((await addProduct({ store, gql, input: 'nonsense' })).ok, false);
  assert.equal((await addProduct({ store, gql, input: '99999999' })).ok, false);
  assert.equal((await addProduct({ store, gql, input: '10000001' })).ok, true);
  assert.equal((await addProduct({ store, gql, input: '10000001' })).ok, false);
  const p = (await store.get('config')).products['10000001'];
  assert.equal(p.active, false);
  assert.equal(p.settings.currency, 'EUR');
  assert.equal(p.settings.rule, 'target_margin');
  assert.equal((await saveProduct({ store, gql, productId: '10000001', patch: { active: true } })).ok, false);
  assert.equal((await saveProduct({ store, gql, productId: '10000001', patch: { costs: { 501: 55 }, settings: { currency: 'gbp', marginPct: 45 } } })).ok, true);
  const p2 = (await store.get('config')).products['10000001'];
  assert.equal(p2.settings.currency, 'GBP');
  assert.equal(p2.settings.marginPct, 45);
  assert.equal((await removeProduct({ store, productId: '10000001' })).ok, true);
  assert.equal(gql.writes().length, 0);
});

test('check: proposal for an active product, one email, and a second check the same day sends no second email', async () => {
  const { gql, store } = await setup();
  const mails = [];
  const mail = async (subject, html) => mails.push({ subject, html });
  const s1 = await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON), sendEmail: mail });
  assert.equal(s1.proposals, 1);
  assert.equal(s1.emailed, true);
  assert.match(mails[0].subject, /^Currency Pricing:/);
  assert.doesNotMatch(mails[0].html, /55/);                                   // the vendor cost is never in the email
  const pr = (await store.get('state')).proposals['10000001'];
  assert.deepEqual(pr.items.map((i) => [i.old, i.new]), [[154.99, 168.99], [154.99, 168.99]]);
  assert.equal(pr.rate, 1.161);
  assert.equal(pr.rateDate, '2026-12-11');
  const s2 = await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT('2026-12-14T18:00:00Z'), sendEmail: mail });
  assert.equal(s2.emailed, false);
  assert.equal(mails.length, 1);
  assert.equal(gql.writes().length, 0);                                        // a check never writes to the store
});

test('the rate moves: the pending proposal is refreshed, not stacked', async () => {
  const { gql, store } = await setup();
  await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON) });
  const first = (await store.get('state')).proposals['10000001'];
  await runCheck({ store, gql, fetchFn: rateSource('1.2000', '2026-12-14'), now: AT('2026-12-15T17:00:00Z') });
  const state = await store.get('state');
  assert.equal(Object.keys(state.proposals).length, 1);
  assert.notEqual(state.proposals['10000001'].key, first.key);
  assert.equal(state.proposals['10000001'].items[0].new, P.neededPrice(55, 1.2, REF));
  assert.equal(state.proposals['10000001'].rateDate, '2026-12-14');
});

test('a paused product is shown with its numbers but never gets a proposal or an email', async () => {
  const { gql, store } = await setup({ active: false });
  const mails = [];
  const s = await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON), sendEmail: async (a, b) => mails.push(a) });
  assert.equal(s.proposals, 0);
  assert.equal(mails.length, 0);
  const st = await store.get('state');
  assert.equal(st.rows['10000001'].wouldPropose, 2);
  assert.equal(st.rows['10000001'].rows[0].needed, 168.99);
});

test('old rate: red banner text, no new proposals, nothing emailed', async () => {
  const { gql, store } = await setup();
  const mails = [];
  const s = await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-01'), now: AT(NOON), sendEmail: async (a) => mails.push(a) });
  assert.match(s.rateProblem, /more than 3 days old/);
  assert.equal(s.proposals, 0);
  assert.equal(mails.length, 0);
  const view = await getView({ store, now: AT(NOON) });
  assert.equal(view.rate.fresh, false);
  assert.match(view.rateProblem, /more than 3 days old/);
});

test('approve: writes the price only, reads back, logs, clears the proposal; undo puts the old price back', async () => {
  const { gql, store, products } = await setup();
  await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON) });
  const dry = await approve({ store, gql, productId: '10000001', now: AT(NOON), dryRun: true });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.changes.length, 2);
  assert.equal(gql.writes().length, 0);                                        // a dry run writes nothing
  assert.equal(products['10000001'].variants[0].price, 154.99);
  assert.equal((await store.get('log')).length, 0);

  const a = await approve({ store, gql, productId: '10000001', now: AT(NOON) });
  assert.equal(a.ok, true);
  assert.equal(a.written, 2);
  assert.equal(Number(products['10000001'].variants[0].price), 168.99);
  assert.equal(gql.writes().length, 1);
  const log = await store.get('log');
  assert.deepEqual(log.map((l) => [l.action, l.old, l.new, l.rate]), [['approve', 154.99, 168.99, 1.161], ['approve', 154.99, 168.99, 1.161]]);
  assert.ok(log[0].marginOld < log[0].marginNew);
  assert.equal(Object.keys((await store.get('state')).proposals).length, 0);
  assert.equal((await approve({ store, gql, productId: '10000001', now: AT(NOON) })).ok, false);   // nothing pending any more

  const view = await getView({ store, now: AT(NOON) });
  assert.equal(view.undoable['10000001'].count, 2);
  const u = await undo({ store, gql, productId: '10000001', now: AT(NOON) });
  assert.equal(u.ok, true);
  assert.equal(u.restored, 2);
  assert.equal(Number(products['10000001'].variants[0].price), 154.99);
  assert.equal((await store.get('log')).filter((l) => l.action === 'undo').length, 2);
  assert.equal((await undo({ store, gql, productId: '10000001', now: AT(NOON) })).ok, false);      // already undone
});

test('approve and undo refuse inside every blocked store-write window, and say so', async () => {
  const { gql, store, products } = await setup();
  await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON) });
  // Eastern = UTC-5 in December: 9:00 am, 2:30 pm, 3:20 pm, 4:29 pm, 7:10 pm
  for (const iso of ['2026-12-14T14:00:00Z', '2026-12-14T19:30:00Z', '2026-12-14T20:20:00Z', '2026-12-14T21:29:00Z', '2026-12-15T00:10:00Z']) {
    const r = await approve({ store, gql, productId: '10000001', now: AT(iso) });
    assert.equal(r.ok, false, iso);
    assert.equal(r.blocked, true, iso);
    assert.match(r.error, /blocked right now/);
    assert.equal((await undo({ store, gql, productId: '10000001', now: AT(iso) })).blocked, true);
  }
  assert.equal(gql.writes().length, 0);
  assert.equal(products['10000001'].variants[0].price, 154.99);
  // allowed: 1:59 pm, 3:05 pm, 4:30 pm, 7:45 pm, 9:20 am
  for (const iso of ['2026-12-14T18:59:00Z', '2026-12-14T20:05:00Z', '2026-12-14T21:30:00Z', '2026-12-15T00:45:00Z', '2026-12-14T14:20:00Z']) assert.equal(P.blockedWindow(AT(iso)).blocked, false, iso);
  // summer time (UTC-4): 2:30 pm Eastern is 18:30 UTC
  assert.equal(P.blockedWindow(AT('2026-07-01T18:30:00Z')).blocked, true);
  assert.equal(P.blockedWindow(AT('2026-07-01T19:30:00Z')).blocked, true);    // 3:30 pm
  assert.equal(P.blockedWindow(AT('2026-07-01T17:30:00Z')).blocked, false);   // 1:30 pm
});

test('approve refuses when the store price changed since the proposal; a filled compare-at is reported and left alone', async () => {
  const { gql, store, products } = await setup({ compareAt: '199.99' });
  await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON) });
  assert.equal((await store.get('state')).rows['10000001'].compareAt.length, 2);
  products['10000001'].variants[1].price = 160;
  const r = await approve({ store, gql, productId: '10000001', now: AT(NOON) });
  assert.equal(r.ok, false);
  assert.match(r.error, /changed since this proposal/);
  assert.equal(gql.writes().length, 0);
  products['10000001'].variants[1].price = 154.99;
  const ok = await approve({ store, gql, productId: '10000001', now: AT(NOON) });
  assert.equal(ok.ok, true);
  assert.equal(ok.compareAtLeftAlone, 2);
  assert.equal(products['10000001'].variants[0].compareAt, '199.99');
});

test('Shopify refuses the write: reported as a failure, nothing logged, the proposal stays', async () => {
  const { gql, store, products } = await setup();
  await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON) });
  products['10000001'].refuse = true;
  const r = await approve({ store, gql, productId: '10000001', now: AT(NOON) });
  assert.equal(r.ok, false);
  assert.equal(r.written, 0);
  assert.equal((await store.get('log')).length, 0);
  assert.equal(Object.keys((await store.get('state')).proposals).length, 1);
});

test('undo skips a variant whose price was changed by hand after the approve', async () => {
  const { gql, store, products } = await setup();
  await runCheck({ store, gql, fetchFn: rateSource('1.1610', '2026-12-11'), now: AT(NOON) });
  await approve({ store, gql, productId: '10000001', now: AT(NOON) });
  products['10000001'].variants[1].price = 180;
  const u = await undo({ store, gql, productId: '10000001', now: AT(NOON) });
  assert.equal(u.restored, 1);
  assert.equal(u.skipped, 1);
  assert.equal(Number(products['10000001'].variants[0].price), 154.99);
  assert.equal(products['10000001'].variants[1].price, 180);
});

test('the daily check rides only on the scheduled full Watcher run', () => {
  const env = { CRON_SECRET: 'secret' };
  assert.equal(isScheduledFullRun({ headers: { 'x-loam-secret': 'secret' }, query: {} }, env, 120000), true);
  assert.equal(isScheduledFullRun({ headers: { 'x-loam-secret': 'secret' }, query: { vendor: 'One Vendor' } }, env, 1000), false);
  assert.equal(isScheduledFullRun({ headers: { 'x-loam-secret': 'secret' }, query: {}, body: { ruleIds: ['a'] } }, env, 1000), false);
  assert.equal(isScheduledFullRun({ headers: { 'x-dashboard-auth': 'secret' }, query: {} }, env, 1000), false);   // a dashboard click
  assert.equal(isScheduledFullRun({ headers: { 'x-loam-secret': 'secret' }, query: {} }, env, 290000), false);   // no time left
  assert.equal(isScheduledFullRun({ headers: {}, query: {} }, {}, 1000), false);
});

test('no vendor name is written into the logic', () => {
  const fs = require('fs'), path = require('path');
  for (const f of ['currency-pricing.js', 'currency-rates.js', 'currency-pricing-run.js', 'currency-pricing-store.js', 'currency-pricing-shopify.js', 'currency-pricing-daily.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8'), /erase|extralite/i, f);
  }
});
