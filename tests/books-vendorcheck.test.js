const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../lib/books/vendorcheck');
const { vendorGet } = require('../lib/books/vendorcheck/handler');
const { completeness } = require('../lib/books/yearend/handler');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');

// made-up data only
const order = (id, date) => ({ shopify_order_id: id, order_date: date, gross_sales: '0', discounts: '0', shipping_charged: '0', test_order: false, cancelled: false, excluded: false });
const line = (id, oid, date, vendor, qty, price, cost, src) => ({ shopify_line_id: id, shopify_order_id: oid, order_date: date, vendor, product_title: vendor + ' thing', variant_title: 'A', quantity: qty, unit_price: price, line_discount: '0', unit_cost_at_sale: cost, cost_source: src, excluded: false });
const raw = () => ({
  orders: [order(1, '2026-03-01'), order(2, '2026-11-05'), order(3, '2026-11-06')],
  lines: [line(1, 1, '2026-03-01', 'Acme Rims', 2, '100', '60', 'shopify'), line(2, 2, '2026-11-05', 'Acme Rims', 1, '100', '70', 'estimated_margin'), line(3, 3, '2026-11-06', 'Zed Hubs', 1, '50', '30', 'rule')],
  refunds: [],
  bank: [
    { id: 1, posted_date: '2026-03-02', account_last4: '3007', description: 'ACME RIMS ORDER', vendor: 'Acme Rims (supplier)', amount: '-100', flag: 'cost_of_goods', category_id: 1 },
    { id: 2, posted_date: '2026-11-08', account_last4: '3007', description: 'ACME RIMS REFUND', vendor: '', amount: '20', flag: 'cost_of_goods', category_id: 1 },
    { id: 3, posted_date: '2026-04-01', account_last4: '3007', description: 'ACME RIMS FEE', vendor: '', amount: '-9', flag: 'business', category_id: 2 },
    { id: 4, posted_date: '2026-05-01', account_last4: '3576', description: 'BIGSHOP DIST ORDER', vendor: '', amount: '-500', flag: 'cost_of_goods', category_id: 1 },
    { id: 5, posted_date: '2026-06-01', account_last4: '3576', description: 'ZED HUBS STORE', vendor: '', amount: '-15', flag: 'personal', category_id: 3 },
    { id: 6, posted_date: '2026-06-02', account_last4: '3576', description: 'MYSTERY SUPPLIER', vendor: '', amount: '-40', flag: 'cost_of_goods', category_id: 1 }],
  cats: [{ id: 1, name: 'Purchases for resale / cost of goods' }, { id: 2, name: 'Supplies' }, { id: 3, name: 'Personal (not business)' }],
});

test('vendor table: sales, real vs estimated cost, purchases net of refunds, gap, halves', () => {
  const o = V.buildVendorCheck({ raw: raw(), year: '2026', aliases: {}, distributors: ['bigshop'] });
  const a = o.rows.find((r) => r.vendor === 'Acme Rims');
  assert.equal(a.sales, 30000); assert.equal(a.cost, 19000); assert.equal(a.est, 7000); assert.equal(a.estPct, 36.8);
  assert.equal(a.purchases, 8000); assert.equal(a.gap, 11000); assert.equal(a.purchasesJO, 10000); assert.equal(a.purchasesND, -2000);
  assert.equal(a.costJO, 12000); assert.equal(a.costND, 7000); assert.equal(a.estND, 7000);
  assert.equal(o.rows[0].vendor, 'Acme Rims');                         // sorted by gap, largest first
  const z = o.rows.find((r) => r.vendor === 'Zed Hubs'); assert.equal(z.purchases, 0); assert.equal(z.est, 0);
});
test('distributors are kept apart; unknown suppliers listed; other-flag lines for a vendor show up; changes nothing', () => {
  const r = raw(); const before = JSON.stringify(r);
  const o = V.buildVendorCheck({ raw: r, year: '2026', aliases: {}, distributors: ['bigshop'] });
  assert.equal(o.distributors.find((d) => d.name === 'bigshop').purchases, 50000);
  assert.ok(o.distributors.some((d) => d.name.startsWith('other: MYSTERY')));
  assert.deepEqual(o.misfiled.map((m) => [m.id, m.vendor]).sort(), [[3, 'Acme Rims'], [5, 'Zed Hubs']]);
  assert.ok(o.pool.vendors.includes('Zed Hubs')); assert.equal(JSON.stringify(r), before);
});
test('aliases map a bank name to a Shopify vendor (private answers come from the database)', () => {
  const r = raw(); r.bank.push({ id: 7, posted_date: '2026-07-01', account_last4: '3007', description: 'WIDGETCO INC', vendor: '', amount: '-77', flag: 'cost_of_goods', category_id: 1 });
  const o = V.buildVendorCheck({ raw: r, year: '2026', aliases: { widgetco: 'Zed Hubs' }, distributors: [] });
  assert.equal(o.rows.find((x) => x.vendor === 'Zed Hubs').purchases, 7700);
  assert.ok(/vendor,sales/.test(V.vendorCsv(o).replace(/"/g, '').replace(/_/g, ',').slice(0, 20)) || V.vendorCsv(o).includes('gap_cost_minus_purchases'));
  assert.match(V.misfiledCsv(o), /filed_as/);
});
test('view: reads aliases from settings, CSVs work', async () => {
  const bank = createMemoryBankStore({ seed: false });
  bank.loadLines = async () => raw().bank; bank.getCategories = async () => raw().cats;
  const store = { bank, amz: null, amazon: null, async loadRange() { const r = raw(); return { orders: r.orders, lines: r.lines, refunds: r.refunds }; }, async loadPayouts() { return []; }, async getSettings() { return { openingInventory: {}, homeSharePct: 0 }; }, async getSetting(k, d) { return k in this.s ? this.s[k] : d; }, s: { vendor_distributors: ['bigshop'] } };
  const g = await vendorGet({ view: 'vendor_check', query: {}, store }); assert.equal(g.status, 200); assert.equal(g.json.rows[0].vendor, 'Acme Rims'); assert.equal(g.json.distributorsLoaded, 1);
  assert.equal((await vendorGet({ view: 'vendor_check', query: { csv: '1' }, store })).status, 200); assert.equal((await vendorGet({ view: 'vendor_check', query: { csv: 'misfiled' }, store })).status, 200);
  assert.equal(await vendorGet({ view: 'nope', query: {}, store }), null);
});
test('completeness: months marked not needed stop being listed; a wanted statement is named when missing', async () => {
  const bank = createMemoryBankStore({ seed: false });
  bank.loadLines = async () => []; bank.listFiles = async () => [{ account_last4: '3007', period_start: '2026-05-01', period_end: '2026-12-31', recon_ok: true }, { account_last4: '3576', period_start: '2026-01-01', period_end: '2026-12-31', recon_ok: true }, { account_last4: '4924', period_start: '2026-01-01', period_end: '2026-11-30', recon_ok: true }];
  const mk = (s) => ({ bank, amz: null, amazon: null, async getSetting(k, d) { return k in s ? s[k] : d; }, async getSyncState() { return {}; } });
  const a = await completeness({ store: mk({}), filing: null, year: '2026', now: new Date() });
  assert.match(a.items.find((i) => i.key === 'statements').detail, /3007 2026-01/);
  const b = await completeness({ store: mk({ statements_not_needed: ['3007 2026-01', '3007 2026-02', '3007 2026-03', '3007 2026-04'], statements_wanted: ['3576 2025-12'] }), filing: null, year: '2026', now: new Date() });
  const d = b.items.find((i) => i.key === 'statements').detail;
  assert.ok(!/3007 2026-0[1-4]/.test(d)); assert.match(d, /3576 2025-12/); assert.match(d, /4924 2026-12/);
});
