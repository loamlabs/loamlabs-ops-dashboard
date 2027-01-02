const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../lib/books/yearend');
const { yearendGet, yearendPost } = require('../lib/books/yearend/handler');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');
const { createMemoryAmzSalesStore } = require('../lib/books/amzsales/memory-store');
const { parseSellerCsv } = require('../lib/books/amzsales/parse');
const AZ = require('../lib/books/amzsales/engine');

// made-up data only
const cats = [{ id: 1, name: 'Supplies', schedule_c_line: 'Line 22' }, { id: 2, name: 'Gross receipts', schedule_c_line: 'Line 1' }];
const order = (id, date, gross, disc, ship) => ({ shopify_order_id: id, order_date: date, gross_sales: gross, discounts: disc, shipping_charged: ship, tax_collected: '5', test_order: false, cancelled: false, excluded: false });
const line = (id, oid, date, qty, price, cost, src = 'shopify') => ({ shopify_line_id: id, shopify_order_id: oid, order_date: date, quantity: qty, unit_price: price, line_discount: '0', unit_cost_at_sale: cost, cost_source: src, excluded: false });
const raw = () => ({
  orders: [order(1, '2026-03-05', '200', '20', '10'), order(2, '2026-11-10', '100', '0', '5')],
  lines: [line(11, 1, '2026-03-05', 2, '100', '40'), line(12, 2, '2026-11-10', 1, '100', '70', 'estimated_margin')],
  refunds: [{ shopify_order_id: 1, refund_date: '2026-03-20', items_amount: '50', restocked_lines: [{ shopify_line_id: 11, quantity: 1, restocked: true }] }],
  payouts: [{ payout_date: '2026-03-08', amount: '180', fees: '6' }, { payout_date: '2026-11-12', amount: '90', fees: '3' }],
  bank: [
    { id: 1, posted_date: '2026-03-10', account_last4: '4924', description: 'SUPPLY CO', amount: '-30', flag: 'business', category_id: 1 },
    { id: 2, posted_date: '2026-03-11', account_last4: '4924', description: 'PARTS CO', amount: '-500', flag: 'cost_of_goods', category_id: null },
    { id: 3, posted_date: '2026-11-15', account_last4: '4924', description: 'PAYER X', amount: '40', flag: 'service_income', category_id: 2, vendor: 'Payer X' },
    { id: 4, posted_date: '2026-03-12', account_last4: '4924', description: 'OWNER MOVE', amount: '-1000', flag: 'owner_transfer', category_id: null },
    { id: 5, posted_date: '2026-03-12', account_last4: '4924', description: 'SHOPIFY DEPOSIT', amount: '180', flag: 'payout', category_id: null },
    { id: 6, posted_date: '2026-03-13', account_last4: '3007', description: 'HOME THING', amount: '-99', flag: 'personal', category_id: null }],
  cats, amzLines: [], amzOrders: [], amzItems: [], equipment: [], openingInventory: { 2026: 1000 },
});

test('monthly P&L: receipts, returns, cost (refund restock), fees, expenses, profit; service income counts; owner transfers and personal never do', () => {
  const p = Y.buildPnl({ raw: raw(), year: '2026' });
  const mar = p.months[2], nov = p.months[10];
  assert.equal(mar.shopifySales, 18000); assert.equal(mar.shopifyShipping, 1000); assert.equal(mar.shopifyReturns, 5000);
  assert.equal(mar.cogsShopify, 8000 - 4000);                      // 2 x 40, less the restocked unit
  assert.equal(mar.shopifyFees, 600); assert.equal(mar.expensesOther, 3000);
  assert.equal(mar.profit, 18000 + 1000 - 5000 - 4000 - 600 - 3000);
  assert.equal(nov.serviceIncome, 4000); assert.equal(nov.cogsEstimated, 7000); assert.equal(nov.profit, 10000 + 500 + 4000 - 7000 - 300);
  assert.equal(p.sub.year.profit, mar.profit + nov.profit); assert.equal(p.sub.janOct.profit + p.sub.novDec.profit, p.sub.year.profit);
  assert.equal(p.expenseCategories[0].category, 'Supplies');
});
test('a period (attorney) only counts records dated inside it', () => {
  const p = Y.buildPnl({ raw: raw(), year: '2026', from: '2026-11-01', to: '2026-12-31' });
  assert.equal(p.sub.year.shopifySales, 10000); assert.equal(p.sub.year.expensesOther, 0); assert.equal(p.sub.year.serviceIncome, 4000);
});
test('Amazon: only months with reports count; estimated cost is marked', async () => {
  const st = createMemoryAmzSalesStore();
  const csv = 'date/time,type,order id,sku,description,quantity,product sales,selling fees,total\n2026-11-03,Order,1-1,S1,Thing,2,100.00,-15.00,85.00\n2026-11-20,Service Fee,,,Subscription,,0,0,-4.00\n';
  await AZ.saveFile({ store: st, parsed: parseSellerCsv(csv), fileHash: 'a' });
  await AZ.recost({ store: st, skuMap: {}, rules: [], fallbackMarginPct: 25, now: new Date() });
  const r = raw(); r.amzLines = st.lines;
  const p = Y.buildPnl({ raw: r, year: '2026' });
  assert.equal(p.months[10].amazonGross, 10000); assert.equal(p.months[10].amazonFees, 1900);   // 15.00 selling + 4.00 subscription
  assert.equal(p.months[10].cogsAmazon, 7500); assert.equal(p.months[10].cogsEstimated, 7000 + 7500);
  assert.deepEqual(p.amazonMonths, ['2026-11']);
  const n = Y.notices({ pnl: p, raw: r, lastBankDate: '2026-11-30' });
  assert.ok(n.notLoaded.some((x) => /purchase invoices/.test(x))); assert.ok(n.notLoaded.some((x) => /December/.test(x))); assert.ok(n.estimated.length >= 1);
});
test('inventory roll: opening + purchases - cost sold, flags negative and big moves', () => {
  const r = raw(); r.openingInventory = { 2026: 50 };
  const p = Y.buildPnl({ raw: r, year: '2026' });
  const m = p.inventory.rows;
  assert.equal(p.inventory.opening, 5000); assert.equal(m[2].purchases, 50000); assert.equal(m[2].sold, 4000);
  assert.equal(m[2].ending, 5000 + 50000 - 4000);
  assert.equal(p.inventory.ending, 5000 + 50000 - 4000 - 7000); assert.equal(p.inventory.purchases, 50000);
  r.openingInventory = { 2026: 0 }; r.bank = r.bank.filter((l) => l.flag !== 'cost_of_goods');
  const q = Y.buildPnl({ raw: r, year: '2026' });
  assert.ok(q.inventory.rows[2].flags.includes('negative')); assert.ok(/physical count|inventory-at-cost/.test(q.inventory.confirm));
  const big = raw(); big.bank[1].amount = '-30000'; assert.ok(Y.buildPnl({ raw: big, year: '2026' }).inventory.rows[2].flags.some((f) => /20,000/.test(f)));
});
test('cash view: in and out by month; owner transfers and personal apart', () => {
  const p = Y.buildPnl({ raw: raw(), year: '2026' });
  const mar = p.cash.rows[2];
  assert.equal(mar.in, 18000); assert.equal(mar.out, 3000 + 50000); assert.equal(mar.ownerOut, 100000); assert.equal(mar.personalNet, -9900);
  assert.equal(p.cash.rows[10].service, 4000);
});
test('home memo: a percent of typed-in costs, never part of profit', () => {
  const m = Y.homeMemo({ pct: 15, costs: { 'Property tax': 1000, Utilities: '500.50' }, typed: { amount: 10 } });
  assert.equal(m.costsTotal, 150050); assert.equal(m.share, 22508); assert.ok(/not subtracted/i.test(m.note));
  const p = Y.buildPnl({ raw: raw(), year: '2026' }); assert.equal(Y.homeMemo({ pct: 15, costs: null }).share, 0); assert.ok(p.sub.year.profit !== undefined);
});
test('Schedule C pack: line 1, line 2, part III cost of goods, expenses, net profit equals the P&L', () => {
  const p = Y.buildPnl({ raw: raw(), year: '2026' });
  const k = Y.scheduleCPack({ pnl: p, cats });
  const t = p.sub.year;
  assert.equal(k.lines[0].amount, t.receipts); assert.equal(k.lines[1].amount, t.returns);
  assert.equal(k.partIII.opening, 100000); assert.equal(k.partIII.costOfGoodsSold, t.cogs);   // the roll always ends at opening + purchases - cost sold
  assert.equal(k.netProfit, t.profit); assert.equal(k.cogsMethodDiffers, false);
  const fees = k.lines.find((l) => /^Commissions/.test(l.name)); assert.equal(fees.amount, 900);
});
test('handler: views and CSVs, home costs saved, nothing else written', async () => {
  const bank = createMemoryBankStore({ seed: false });
  const writes = [];
  const store = {
    bank, amz: createMemoryAmzSalesStore(), amazon: null, filing: null,
    async loadRange() { const r = raw(); return { orders: r.orders, lines: r.lines, refunds: r.refunds }; }, async loadPayouts() { return raw().payouts; },
    async getSettings() { return { openingInventory: { 2026: 1000 }, homeSharePct: 15 }; }, async getSetting(k, d) { return k in this.s ? this.s[k] : d; }, async setSetting(k, v) { writes.push(k); this.s[k] = v; }, async audit() {}, async getSyncState() { return {}; }, s: {},
  };
  bank.loadLines = async () => raw().bank; bank.getCategories = async () => cats; bank.listFiles = async () => [];
  const pnl = await yearendGet({ view: 'ye_pnl', query: { year: '2026' }, store, filing: null, now: new Date() });
  assert.equal(pnl.status, 200); assert.equal(pnl.json.pnl.sub.year.shopifySales, 28000);
  for (const csv of ['1', 'cash', 'inventory']) assert.equal((await yearendGet({ view: 'ye_pnl', query: { year: '2026', csv }, store, filing: null, now: new Date() })).status, 200);
  const a = await yearendGet({ view: 'ye_attorney', query: {}, store, filing: null, now: new Date() });
  assert.equal(a.json.from, '2026-11-01'); assert.equal(a.json.to, '2026-12-31'); assert.equal(a.json.receipts.serviceIncome, 4000); assert.ok(a.json.notices.notLoaded.length >= 1);
  assert.equal((await yearendGet({ view: 'ye_attorney', query: { from: '2026-12-01', to: '2027-01-05' }, store, filing: null, now: new Date() })).status, 400);
  const acsv = await yearendGet({ view: 'ye_attorney', query: { csv: '1' }, store, filing: null, now: new Date() }); assert.match(acsv.csv, /NET PROFIT/); assert.match(acsv.csv, /not loaded yet/);
  const pack = await yearendGet({ view: 'ye_pack', query: { year: '2026' }, store, filing: null, now: new Date() }); assert.equal(pack.json.pack.netProfit, pnl.json.pnl.sub.year.profit); assert.equal(pack.json.personalCount, 1);
  for (const csv of ['schedulec', 'equipment', 'receipts', 'personal']) assert.equal((await yearendGet({ view: 'ye_pack', query: { year: '2026', csv }, store, filing: null, now: new Date() })).status, 200);
  assert.deepEqual(writes, []);
  const save = await yearendPost({ action: 'ye_set_home_costs', body: { year: '2026', costs: { 'Property tax': '1,200', bad: 'x' } }, store, now: new Date() });
  assert.equal(save.json.saved, 1); assert.deepEqual(writes, ['home_costs_2026']);
  assert.equal(await yearendGet({ view: 'nope', query: {}, store }), null);
});
