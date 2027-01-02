const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const INC = require('../lib/books/income');
const Rules = require('../lib/books/bank/rules');
const E = require('../lib/books/amzsales/engine');
const { runChecks, fromSettings } = require('../lib/books/filing/checks');
const { filingGet, filingPost } = require('../lib/books/filing/handler');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');
const { handle } = require('../lib/books/handler');

// made-up data only
const P = (date, amount, fees, extra = {}) => ({ shopify_payout_id: Math.random(), payout_date: date, amount, fees, ...extra });
const D = (date, amount) => ({ posted_date: date, amount, flag: 'payout' });

test('fees: by PAYOUT month, from the stored fee total when no detail exists', () => {
  const f = INC.buildFees({ year: 2026, payouts: [P('2026-01-30', '97.00', '3.00'), P('2026-02-02', '48.50', '1.50'), P('2025-12-30', '10', '1')], bankPayouts: [D('2026-02-01', '97.00'), D('2026-02-04', '48.50')] });
  const jan = f.months[0], feb = f.months[1];
  assert.equal(jan.fee, 300); assert.equal(feb.fee, 150); assert.equal(f.totals.fee, 450);   // 2025 payout is not in 2026
  assert.equal(jan.hasDetail, false);
  assert.match(jan.status, /not the deposits/);          // the January payout reached checking in February: flagged, not hidden
  assert.equal(f.totals.diffNetDeposit, 0);              // but the year adds up
});
test('fees: with the detail stored, gross minus fees must equal net, and other deductions are listed', () => {
  const ok = P('2026-03-10', '96.00', '4.00', { charges_gross: '100.00', charges_fee: '4.00', refunds_gross: '0', refunds_fee: '0', adjustments_gross: '0', adjustments_fee: '0', advance_gross: '0', advance_fee: '0', reserved_gross: '0', reserved_fee: '0', retried_gross: '0', retried_fee: '0' });
  const bad = P('2026-04-10', '90.00', '4.00', { charges_gross: '100.00', charges_fee: '4.00', refunds_gross: '0', refunds_fee: '0', adjustments_gross: '-10.00', adjustments_fee: '0.50', advance_gross: '0', advance_fee: '0', reserved_gross: '0', reserved_fee: '0', retried_gross: '0', retried_fee: '0' });
  const f = INC.buildFees({ year: 2026, payouts: [ok, bad], bankPayouts: [D('2026-03-11', '96.00'), D('2026-04-11', '90.00')] });
  const mar = f.months[2], apr = f.months[3];
  assert.equal(mar.status, 'adds up'); assert.equal(mar.diffGrossNet, 0);
  assert.equal(apr.fee, 450);   // 4.00 + 0.50 dispute fee
  assert.match(apr.status, /gross minus fees/);
  assert.equal(f.otherDeductions.length, 1); assert.equal(f.otherDeductions[0].adjustments, -1000);
});
test('fees: the expense row merges into the Commissions category; deposits stay moves (payout flag is a move)', () => {
  const f = INC.buildFees({ year: 2026, payouts: [P('2026-05-01', '50', '2')], bankPayouts: [] });
  const row = INC.feeExpenseRow(f);
  assert.equal(row.category, E.COMMISSIONS); assert.equal(row.total, 200); assert.deepEqual(row.cells, { '2026-05': 200 });
  assert.ok(Rules.MOVES.includes('payout'));
});
test('service income flag: money in only, counts in the months, not a move, not offered for money out', () => {
  assert.ok(Rules.FLAGS.includes('service_income')); assert.ok(Rules.FLAGS_IN.includes('service_income'));
  assert.ok(!Rules.FLAGS_OUT.includes('service_income')); assert.ok(!Rules.MOVES.includes('service_income'));
  const s = INC.buildServiceIncome({ year: 2026, lines: [{ id: 1, posted_date: '2026-02-03', amount: '100', flag: 'service_income', vendor: 'Some Payer' }, { id: 2, posted_date: '2026-02-10', amount: '50.5', flag: 'service_income', vendor: '' }, { id: 3, posted_date: '2026-02-11', amount: '70', flag: 'personal' }, { id: 4, posted_date: '2025-12-31', amount: '9', flag: 'service_income' }] });
  assert.equal(s.months['2026-02'], 15050); assert.equal(s.total, 15050); assert.equal(s.lines.length, 2); assert.equal(s.lines[0].payer, 'Some Payer');
});
test('income summary: Shopify net, Amazon gross (report months only), service, total; fees and refunds apart', () => {
  const fees = INC.buildFees({ year: 2026, payouts: [P('2026-01-15', '97', '3')], bankPayouts: [] });
  const service = INC.buildServiceIncome({ year: 2026, lines: [{ id: 1, posted_date: '2026-01-05', amount: '100', flag: 'service_income' }] });
  const s = INC.buildIncomeSummary({ year: 2026, shopifyMonths: { '2026-01': { net: 100000, returns: 2000 } }, amazonMonths: [{ month: '2026-01', source: 'reports', gross: 50000, refunds: 1000, feesTotal: 7000, advertising: 500 }, { month: '2026-02', source: 'estimate', gross: 99999 }], service, fees });
  const jan = s.rows[0];
  assert.equal(jan.total, 100000 + 50000 + 10000); assert.equal(jan.shopifyFees, 300); assert.equal(jan.amazonFees, 7500); assert.equal(jan.shopifyReturns, 2000);
  assert.equal(s.rows[1].amazonGross, 0);   // an estimate month is not counted
  assert.match(INC.incomeCsv(s), /total_gross_receipts/);
});
test('year-end lines: service income into line 1, Shopify fees into commissions with Amazon, tax excluded', () => {
  const amazon = { gross: 1000, shipping: 0, rebates: 0, refunds: 100, refundShipping: 0, feesTotal: 150, advertising: 0, tax: 80 };
  const s = E.scheduleC({ shopify: { gross: 5000, discounts: 0, shipping: 0, returns: 200 }, amazon, service: 300, shopifyFees: 120 });
  assert.equal(s.line1.total, 5000 + 1000 + 300); assert.equal(s.line1.service, 300);
  assert.equal(s.commissionsAndFees.total, 270); assert.equal(s.accountant.shopifyFees, 120); assert.equal(s.accountant.serviceIncome, 300);
  assert.equal(s.taxExcluded.amazon, 80);
  const old = E.scheduleC({ shopify: { gross: 5000, discounts: 0, shipping: 0, returns: 200 }, amazon });
  assert.equal(old.line1.total, 6000);   // nothing changes when there is no service income
});
test('SQL: payout detail columns, new flag in both checks, safe twice', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_008_fees_service_income.sql'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(sql, /add column if not exists charges_gross/); assert.match(sql, /drop constraint if exists books_bank_lines_flag_check/); assert.match(sql, /service_income/);
  for (const f of ['books_005_review_signs.sql', 'books_007_amazon_sales.sql']) assert.match(fs.readFileSync(path.join(__dirname, '..', 'sql', f), 'utf8'), /amazon_payout','service_income','review'/);
});
test('Filing check: a line known to be income offers Apply: Service income (category Gross receipts), nothing else changes', async () => {
  const bank = createMemoryBankStore({ seed: false });
  bank.lines.push({ id: 1, posted_date: '2026-09-28', account_last4: '3007', description: 'SOME MAKER LLC', amount: '100', vendor: '', category_id: bank.categoryId('Personal (not business)'), flag: 'personal', status: 'confirmed', note: null, rule_id: null },
    { id: 2, posted_date: '2026-09-29', account_last4: '3007', description: 'OTHER THING', amount: '-5', vendor: '', category_id: bank.categoryId('Supplies'), flag: 'business', status: 'confirmed', note: null, rule_id: null });
  bank.nextLine = 3;
  const filing = { s: { filing_known: [{ pattern: 'SOME MAKER', dir: 'in', flag: 'service_income', label: 'service payment', confidence: 'ask' }] }, async getSetting(k, d) { return k in this.s ? this.s[k] : d; }, async setSetting(k, v) { this.s[k] = v; } };
  const g = await filingGet({ view: 'filing_check', query: {}, bank, filing });
  const f = g.json.findings.E.find((x) => x.ids.includes(1)); assert.equal(f.suggest.flag, 'service_income');
  const ap = await filingPost({ action: 'filing_apply', body: { key: f.key }, bank, filing, now: new Date() });
  assert.equal(ap.status, 200);
  assert.equal(bank.lines[0].flag, 'service_income'); assert.equal(bank.lines[0].category_id, bank.categoryId('Gross receipts'));
  assert.equal(bank.lines[1].flag, 'business'); assert.equal(bank.lines[1].status, 'confirmed');
});
test('rules: service income is never suggested or filed by itself', () => {
  assert.ok(!Rules.suggest({ description: 'PAYPAL TRANSFER', cents: 5000 }) || Rules.suggest({ description: 'PAYPAL TRANSFER', cents: 5000 }).flag !== 'service_income');
  const seeds = require('../lib/books/bank/seed-rules');
  assert.ok(!JSON.stringify(seeds.SEED_RULES || []).includes('service_income'));
});
