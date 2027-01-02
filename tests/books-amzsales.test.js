const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseSellerCsv, parseWhen, money } = require('../lib/books/amzsales/parse');
const E = require('../lib/books/amzsales/engine');
const { createMemoryAmzSalesStore } = require('../lib/books/amzsales/memory-store');
const { amzsGet, amzsPost } = require('../lib/books/amzsales/handler');
const Rules = require('../lib/books/bank/rules');

// made-up sample (no real data): 3 lines above the header, as Seller Central prints them
const HEAD = '"date/time","settlement id","type","order id","sku","description","quantity","marketplace","fulfillment","order city","order state","order postal","tax collection model","product sales","product sales tax","shipping credits","shipping credits tax","gift wrap credits","giftwrap credits tax","Regulatory Fee","Tax On Regulatory Fee","promotional rebates","promotional rebates tax","marketplace withheld tax","selling fees","fba fees","other transaction fees","other","total"';
const sample = (extra = []) => [
  '"Includes Amazon marketplace sales"', '"All amounts in USD"', '', HEAD,
  '"Jan 3, 2026 10:05:00 AM PST","111","Order","111-0000001-0000001","SKU-A","Widget A","2","amazon.com","Seller","Town","NY","12345","MarketplaceFacilitator","40.00","3.20","5.00","0.40","0","0","0","0","-2.00","0","-3.60","-6.00","0","0","0","37.00"',
  '"Jan 9, 2026 3:00:00 PM PST","111","Order","111-0000002-0000002","SKU-B","Widget B","1","amazon.com","Amazon","City","CA","90210","MarketplaceFacilitator","20.00","1.70","0","0","0","0","0","0","0","0","-1.70","-3.00","-4.00","0","0","13.00"',
  '"Jan 20, 2026 9:00:00 AM PST","111","Refund","111-0000001-0000001","SKU-A","Widget A","1","amazon.com","Seller","Town","NY","12345","MarketplaceFacilitator","-20.00","-1.60","0","0","0","0","0","0","1.00","0","1.60","3.00","0","0","0","-16.00"',
  '"Jan 25, 2026 9:00:00 AM PST","111","Service Fee","","","Cost of Advertising","","","","","","","","0","0","0","0","0","0","0","0","0","0","0","0","0","0","0","-7.50"',
  '"Jan 31, 2026 9:00:00 AM PST","111","Transfer","","","To bank account ending 0000","","","","","","","","0","0","0","0","0","0","0","0","0","0","0","0","0","0","0","-26.50"',
  ...extra,
].join('\n');

test('parse: header found under notes, columns reported, amounts in cents, types sorted', () => {
  const p = parseSellerCsv(sample(), { fileName: 'jan.csv' });
  assert.ok(p.ok); assert.equal(p.rows.length, 5); assert.equal(p.periodStart, '2026-01-03'); assert.equal(p.periodEnd, '2026-01-31');
  assert.ok(p.columnsFound.includes('sellingFees')); assert.ok(p.check.ok);
  const a = p.rows[0]; assert.equal(a.kind, 'sale'); assert.equal(a.productSales, 4000); assert.equal(a.total, 3700); assert.equal(a.quantity, 2);
  assert.equal(p.rows[3].kind, 'advertising'); assert.equal(p.rows[4].kind, 'transfer');
});
test('parse: no buyer data is kept anywhere in a row', () => {
  const p = parseSellerCsv(sample());
  const text = JSON.stringify(p.rows);
  for (const bad of ['Town', 'City', '12345', '90210', 'NY"', 'order city']) assert.ok(!text.includes(bad), bad);
  assert.ok(!p.columnsFound.some((c) => /city|state|postal/i.test(c)));
});
test('parse: other header spellings, dates, negatives and unknown types', () => {
  const csv = ['date,Type,Order ID,SKU,Description,Quantity,Product Sales,Selling Fees,Total', '2026-02-01T10:00:00-08:00,Order,1-1,S1,Thing,1,"1,000.50",(100.00),900.50', '02/03/2026,Mystery,,,,,0,0,5.00'].join('\n');
  const p = parseSellerCsv(csv);
  assert.ok(p.ok); assert.equal(p.rows[0].productSales, 100050); assert.equal(p.rows[0].sellingFees, -10000); assert.equal(p.rows[0].total, 90050);
  assert.deepEqual(p.unknownTypes, ['Mystery']); assert.equal(p.rows[1].kind, 'other');
  assert.equal(money('(1.50)'), -150); assert.equal(money('x'), null);
  assert.equal(parseWhen('Jul 1, 2026 9:30:00 PM PDT').ny, '2026-07-02');
  assert.equal(parseWhen('Jan 1, 2026 9:30:00 PM PST').ny, '2026-01-02');   // 9:30 pm Pacific = 12:30 am New York next day
});
test('parse: a file with no header, a PDF-ish file, and a bad amount are refused clearly', () => {
  assert.equal(parseSellerCsv('a,b\n1,2').ok, false);
  assert.equal(parseSellerCsv('').ok, false);
  const bad = parseSellerCsv(['date,type,total', '2026-01-01,Order,abc'].join('\n'));
  assert.equal(bad.ok, false);
});
test('parse: rows that do not add up make the file RED and it is not saved unless chosen', async () => {
  const csv = ['date,type,order id,sku,product sales,selling fees,total', '2026-01-01,Order,1,S,10.00,-1.00,50.00'].join('\n');
  const p = parseSellerCsv(csv); assert.equal(p.check.ok, false);
  const st = createMemoryAmzSalesStore();
  const r = await E.saveFile({ store: st, parsed: p, fileHash: 'h1' }); assert.equal(r.ok, false); assert.equal(st.lines.length, 0);
  const r2 = await E.saveFile({ store: st, parsed: p, fileHash: 'h1', saveAnyway: true }); assert.ok(r2.ok); assert.equal(st.lines.length, 1);
});

test('dedupe: same file twice, and overlapping files, add nothing twice', async () => {
  const st = createMemoryAmzSalesStore();
  const p = parseSellerCsv(sample());
  const a = await E.saveFile({ store: st, parsed: p, fileHash: 'A' }); assert.equal(a.newRows, 5);
  const b = await E.saveFile({ store: st, parsed: p, fileHash: 'A' }); assert.ok(b.alreadyImported); assert.equal(st.lines.length, 5);
  const c = await E.saveFile({ store: st, parsed: p, fileHash: 'B' }); assert.equal(c.newRows, 0); assert.equal(c.skippedRows, 5); assert.equal(st.lines.length, 5);
  // two identical rows inside one file are both kept (they are two real rows), but stay stable across re-reads
  const dup = parseSellerCsv(sample([sample().split('\n')[4]]));
  const hashes = dup.rows.map((r) => r.hash); assert.equal(new Set(hashes).size, hashes.length);
});
test('stored rows hold no buyer columns', async () => {
  const st = createMemoryAmzSalesStore();
  await E.saveFile({ store: st, parsed: parseSellerCsv(sample()), fileHash: 'A' });
  const keys = Object.keys(st.lines[0]).join(',');
  assert.ok(!/city|state|postal|name|email|phone|address|buyer/i.test(keys), keys);
  assert.ok(!JSON.stringify(st.lines).match(/Town|90210/));
});

const mk = async (deposits = [], extra = []) => {
  const st = createMemoryAmzSalesStore({ deposits });
  await E.saveFile({ store: st, parsed: parseSellerCsv(sample(extra)), fileHash: 'A' });
  return st;
};
test('monthly: sales, fees, refunds, ads, tax kept apart; Amazon tax is not income', async () => {
  const st = await mk();
  const M = E.buildMonthly({ lines: await st.loadLines(), year: 2026 });
  const t = M.totals;
  assert.equal(t.gross, 6000); assert.equal(t.shipping, 500); assert.equal(t.rebates, -200);
  assert.equal(t.refunds, 1900);   // product sales refunded 20.00, less the 1.00 rebate given back
  assert.equal(t.sellingFees, 600); assert.equal(t.fbaFees, 400); assert.equal(t.advertising, 750);
  assert.equal(t.tax, 320 + 40 + 170 - 160);
  assert.equal(t.netSales, t.gross + t.rebates - t.refunds);
  assert.equal(t.revenue, t.netSales + t.shipping);   // tax is never in revenue
  assert.equal(M.months[0].source, 'reports');
});
test('no double counting: a month with reports ignores deposit estimates; a month without uses them', async () => {
  const deps = [{ id: 1, posted_date: '2026-02-05', amount: '26.50', description: 'AMAZON PAYMENTS', flag: 'amazon_payout' }, { id: 2, posted_date: '2026-03-07', amount: '400.00', description: 'AMAZON PAYMENTS', flag: 'amazon_payout' }];
  const st = await mk(deps);
  const M = E.buildMonthly({ lines: await st.loadLines(), year: 2026, bankDeposits: deps });
  const jan = M.months.find((m) => m.month === '2026-01'), mar = M.months.find((m) => m.month === '2026-03');
  assert.equal(jan.depositsEstimate, 0); assert.equal(jan.source, 'reports');
  assert.equal(mar.source, 'estimate'); assert.equal(mar.depositsEstimate, 40000); assert.equal(mar.revenue, 0);
  // a deposit for a January payout that lands in February is a February deposit with no February report: shown as estimate (it is reconciled below, so the page flags it)
  const feb = M.months.find((m) => m.month === '2026-02'); assert.equal(feb.source, 'estimate');
});
test('reconcile: matched by amount and nearby date, unmatched listed on both sides, "not in statements yet"', async () => {
  const deps = [{ id: 1, posted_date: '2026-02-03', amount: '26.50', description: 'AMAZON PAYMENTS', flag: 'amazon_payout' }, { id: 2, posted_date: '2026-02-20', amount: '99.99', description: 'AMAZON.COM REAL TIME', flag: null }];
  const extra = ['"Feb 28, 2026 9:00:00 AM PST","222","Transfer","","","To bank account","","","","","","","","0","0","0","0","0","0","0","0","0","0","0","0","0","0","0","-50.00"'];
  const st = await mk(deps, extra);
  const R = E.reconcile({ lines: await st.loadLines(), deposits: deps, year: 2026, lastBankDate: '2026-02-15' });
  assert.equal(R.matched.length, 1); assert.equal(R.matched[0].cents, 2650);
  assert.equal(R.unmatchedPayouts.length, 1); assert.equal(R.unmatchedPayouts[0].note, 'deposit not in statements yet');
  assert.equal(R.unmatchedDeposits.length, 1); assert.equal(R.unmatchedDeposits[0].cents, 9999);
});
test('cost of goods by SKU through the same engine; unmatched SKUs wait in the SKU list; typed cost freezes', async () => {
  const st = await mk();
  const skuMap = { 'SKU-A': { found: true, variantId: 1, productId: 2, handle: 'a', vendor: 'V', productType: 'T', title: 'A', costMills: 80000 }, 'SKU-B': { found: true, variantId: 3, productId: 4, handle: 'b', vendor: 'V', productType: 'T', title: 'B', costMills: null } };
  await E.recost({ store: st, skuMap, rules: [], fallbackMarginPct: 30, now: new Date('2027-01-02T12:00:00Z') });
  const a = st.lines.find((l) => l.sku === 'SKU-A' && l.kind === 'sale'), b = st.lines.find((l) => l.sku === 'SKU-B');
  assert.equal(a.cost_source, 'shopify_backfill');   // 2026 dates assert.equal(Number(a.unit_cost_at_sale), 8);
  assert.equal(b.cost_source, 'estimated_margin');
  let q = E.skuQueue(st.lines); assert.deepEqual(q.map((x) => x.sku), ['SKU-B']);
  const r = await E.setSkuCost({ store: st, input: { sku: 'SKU-B', value: '9.5' }, now: new Date() }); assert.ok(r.ok);
  assert.equal(st.lines.find((l) => l.sku === 'SKU-B').cost_source, 'rule'); assert.equal(E.skuQueue(st.lines).length, 0);
  // a frozen real cost does not move when Shopify later changes
  await E.recost({ store: st, skuMap: { ...skuMap, 'SKU-A': { ...skuMap['SKU-A'], costMills: 999999 } }, rules: [], now: new Date() });
  assert.equal(Number(st.lines.find((l) => l.sku === 'SKU-A' && l.kind === 'sale').unit_cost_at_sale), 8);
  assert.equal((await E.setSkuCost({ store: st, input: { sku: '', value: '1' } })).ok, false);
});
test('Schedule C: gross to line 1, refunds to line 2, fees + ads apart, Amazon tax excluded', async () => {
  const st = await mk();
  const M = E.buildMonthly({ lines: await st.loadLines(), year: 2026 });
  const s = E.scheduleC({ shopify: { gross: 100000, discounts: 5000, shipping: 2000, returns: 3000 }, amazon: M.totals });
  assert.equal(s.line1.shopify, 97000); assert.equal(s.line1.amazon, 6000 + 500 - 200); assert.equal(s.line1.total, 97000 + 6300);
  assert.equal(s.line2.amazon, M.totals.refunds + M.totals.refundShipping);
  assert.equal(s.commissionsAndFees.amazon, M.totals.feesTotal); assert.equal(s.advertising.amazon, 750);
  assert.equal(s.taxExcluded.amazon, M.totals.tax);
  assert.equal(s.accountant.amazonFees, M.totals.feesTotal + 750);
  const sp = E.amazonSpendingRows(M, 2026); assert.deepEqual(sp.expenses.map((r) => r.category), [E.COMMISSIONS, E.ADVERTISING]);
});
test('money-in flag: Amazon payout is a move, suggested never applied, Re-check uses only rules', () => {
  assert.ok(Rules.FLAGS.includes('amazon_payout')); assert.ok(Rules.MOVES.includes('amazon_payout')); assert.ok(Rules.FLAGS_IN.includes('amazon_payout'));
  const s = Rules.suggest({ description: 'AMAZON PAYMENTS INC  DEPOSIT', cents: 123400, account_last4: '4924' });
  assert.equal(s.flag, 'amazon_payout');
  assert.equal(Rules.suggest({ description: 'AMAZON.COM REAL TIME TRANSFER', cents: 5000 }).flag, 'amazon_payout');
  assert.equal(Rules.suggest({ description: 'AMAZON PAYMENTS', cents: -5000 }), null);   // money out is not a payout
  const seeds = require('../lib/books/bank/seed-rules');
  assert.ok(!JSON.stringify(seeds.SEED_RULES_005 || seeds.SEED_RULES || []).match(/AMAZON PAYMENTS/), 'no seed rule auto-files Amazon payouts');
});
test('SQL: new tables, RLS, flag in both checks, safe twice, no buyer columns', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_007_amazon_sales.sql'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(sql, /create table if not exists public\.books_amz_sales_lines/); assert.match(sql, /enable row level security/);
  assert.match(sql, /drop constraint if exists books_bank_lines_flag_check/); assert.match(sql, /amazon_payout/);
  assert.ok(!/buyer_|customer_|email|phone/i.test(sql.split('\n').filter((l) => !l.startsWith('--')).join('\n')));
  const s5 = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_005_review_signs.sql'), 'utf8');
  assert.match(s5, /amazon_payout/);
});
test('handler: preview then save through the API, PDF refused, csv export, nothing filed is touched', async () => {
  const deps = [{ id: 1, posted_date: '2026-02-03', amount: '26.50', description: 'AMAZON PAYMENTS', flag: 'amazon_payout' }];
  const amz = createMemoryAmzSalesStore({ deposits: deps });
  const body = { fileName: 'jan.csv', dataBase64: Buffer.from(sample()).toString('base64') };
  const pre = await amzsPost({ action: 'amzs_preview', body, amz, now: new Date() }); assert.equal(pre.status, 200); assert.equal(pre.json.newRows, 5); assert.equal(amz.lines.length, 0);
  const sv = await amzsPost({ action: 'amzs_save', body, amz, now: new Date() }); assert.equal(sv.status, 200); assert.equal(amz.lines.length, 5);
  assert.equal((await amzsPost({ action: 'amzs_save', body, amz, now: new Date() })).json.alreadyImported, true);
  assert.equal((await amzsPost({ action: 'amzs_preview', body: { dataBase64: Buffer.from('%PDF-1.4 x').toString('base64') }, amz })).status, 422);
  const g = await amzsGet({ view: 'amzs_overview', query: { year: '2026' }, amz, now: new Date() }); assert.equal(g.status, 200); assert.equal(g.json.monthly.totals.gross, 6000);
  const c = await amzsGet({ view: 'amzs_overview', query: { year: '2026', csv: 'monthly' }, amz, now: new Date() }); assert.match(c.csv, /gross_sales/);
  assert.equal(deps[0].flag, 'amazon_payout');
  assert.equal(await amzsGet({ view: 'nope', query: {}, amz, now: new Date() }), null);
});

test('Amazon margin: own setting (default follows Shopify), cost = price x (1 - margin), flagged estimated, never in No cost / check', async () => {
  const st = await mk();
  assert.equal(await st.amzMargin(), 30);
  st.settings.fallback_margin_pct = 40; assert.equal(await st.amzMargin(), 40);
  const out = await amzsPost({ action: 'amzs_set_margin', body: { value: '25' }, amz: st, now: new Date() });
  assert.equal(out.status, 200); assert.equal(st.settings.amz_fallback_margin_pct, 25);
  assert.equal((await amzsPost({ action: 'amzs_set_margin', body: { value: '120' }, amz: st })).status, 400);
  const a = st.lines.find((l) => l.sku === 'SKU-A' && l.kind === 'sale');
  assert.equal(a.cost_source, 'estimated_margin'); assert.equal(a.cost_frozen_at, null);
  assert.equal(Number(a.unit_cost_at_sale), 15);          // 2 units for $40.00: $20.00 each, 75% cost
  const M = E.buildMonthly({ lines: st.lines, year: 2026 }); assert.equal(M.totals.estLines, 2);
  const o = await amzsGet({ view: 'amzs_overview', query: { year: '2026' }, amz: st, now: new Date() });
  assert.equal(o.json.margin.pct, 25); assert.equal(o.json.skus.length, 2);
  // a real Shopify cost wins after the lookup, others stay estimated
  const map = { 'SKU-A': { found: true, variantId: 1, productId: 2, handle: 'a', vendor: 'V', productType: 'T', title: 'A', costMills: 80000 } };
  await E.recost({ store: st, skuMap: map, rules: [], fallbackMarginPct: 25, now: new Date() });
  assert.equal(st.lines.find((l) => l.sku === 'SKU-A' && l.kind === 'sale').cost_source, 'shopify_backfill');
  assert.equal(st.lines.find((l) => l.sku === 'SKU-B').cost_source, 'estimated_margin');
  // nothing here touches the Shopify cost queue: the Amazon lines live in their own table
  assert.ok(!st.lines.some((l) => l.cost_source === 'missing'));
});
