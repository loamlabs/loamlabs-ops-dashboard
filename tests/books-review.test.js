const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../lib/books/bank/engine');
const Rules = require('../lib/books/bank/rules');
const BR = require('../lib/books/bank/reports');
const { SEED_RULES_005, seedSql005 } = require('../lib/books/bank/seed-rules');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');
const { createBankStore } = require('../lib/books/bank/store');
const { handle } = require('../lib/books/handler');
const { parseCardCsv } = require('../lib/books/bank/card-csv');

const NOW = new Date('2027-01-05T12:00:00Z');
const csv = (lines) => parseCardCsv('"Date","Transaction","Name","Memo","Amount"\n' + lines.map((l) => `"${l[0]}","D","${l[1]}","m","${l[2]}"`).join('\n'), '3007');
let h = 0;
async function load(store, lines, account = '3007') {
    const p = csv(lines); p.accountLast4 = account; p.lines = p.lines.map((l) => ({ ...l, hash: 'h' + (h++) })); p.fileHash = 'f' + h; p.fileName = 'x.csv';
    return E.saveStatement({ store, parsed: p, now: NOW });
}
const review = async (store) => E.buildReview(await store.loadLines({ status: 'review' }));

test('one vendor with money out AND money in makes two cards, each with its own figures and direction', async () => {
    const store = createMemoryBankStore({ seed: false });
    await load(store, [['2026-03-01', 'AMAZON MKTPLACE PMTS WA', '-100.00'], ['2026-03-02', 'AMAZON MKTPLACE PMTS WA', '-50.00'], ['2026-03-05', 'AMAZON MKTPLACE PMTS WA', '30.00']]);
    const r = await review(store);
    assert.equal(r.groups.length, 2);
    const out = r.groups.find((g) => g.direction === 'out'), inn = r.groups.find((g) => g.direction === 'in');
    assert.equal(out.key, 'AMAZON MKTPLACE PMTS'); assert.equal(inn.key, out.key);
    assert.deepEqual([out.lines, out.out, out.outLines, out.in, out.inLines], [2, 15000, 2, 0, 0]);
    assert.deepEqual([inn.lines, inn.in, inn.inLines, inn.out, inn.outLines], [1, 3000, 1, 0, 0]);
    assert.equal(r.out, 15000); assert.equal(r.in, 3000); assert.equal(r.outLines, 2); assert.equal(r.inLines, 1); assert.equal(r.cents, -12000);
});
test('a card of money in cannot be filed with a money-out choice and vice versa; "Business expense" is never forced on money in', async () => {
    const store = createMemoryBankStore({ seed: false });
    await load(store, [['2026-03-01', 'ACME SHOP', '-10.00'], ['2026-03-02', 'ACME SHOP', '4.00']]);
    assert.equal(Rules.FLAGS_IN[0], 'review'); assert.ok(!Rules.FLAGS_IN.includes('sales_tax_payment')); assert.ok(Rules.FLAGS_OUT.includes('sales_tax_payment')); assert.ok(!Rules.FLAGS_OUT.includes('payout'));
    assert.match((await E.resolveReview({ store, input: { key: 'ACME SHOP', direction: 'in', flag: 'sales_tax_payment' }, now: NOW })).error, /money going out/);
    assert.match((await E.resolveReview({ store, input: { key: 'ACME SHOP', direction: 'out', flag: 'payout' }, now: NOW })).error, /money coming in/);
    assert.match((await E.resolveReview({ store, input: { key: 'ACME SHOP', direction: 'in', flag: 'business' }, now: NOW })).error, /reduces that category/);
    const sup = store.categoryId('Supplies');
    const ok = await E.resolveReview({ store, input: { key: 'ACME SHOP', direction: 'in', flag: 'business', category_id: sup, vendor: 'Acme' }, now: NOW });
    assert.equal(ok.ok, true); assert.equal(ok.updated, 1);
    assert.equal(store.lines.find((l) => Number(l.amount) < 0).status, 'review');   // the money-out line is still waiting
    // a refund of a business purchase reduces the category in Spending
    await E.resolveReview({ store, input: { key: 'ACME SHOP', direction: 'out', flag: 'business', category_id: sup }, now: NOW });
    const s = BR.buildSpending(store.lines, await store.getCategories(), '2026');
    assert.equal(s.expensesTotal.total, 600);
});
test('an "always" rule made from a money-in card applies to money in only', async () => {
    const store = createMemoryBankStore({ seed: false });
    await load(store, [['2026-03-01', 'PAYPAL TRANSFER', '100.00'], ['2026-03-02', 'PAYPAL TRANSFER', '-20.00']]);
    const r = await E.resolveReview({ store, input: { key: 'PAYPAL TRANSFER', direction: 'in', flag: 'payout', always: true }, now: NOW });
    assert.equal(r.ok, true); assert.equal(store.rules.at(-1).direction, 'in');
    await load(store, [['2026-04-01', 'PAYPAL TRANSFER', '55.00'], ['2026-04-02', 'PAYPAL TRANSFER', '-9.00']]);
    const byAmt = (a) => store.lines.find((l) => Number(l.amount) === a);
    assert.equal(byAmt(55).flag, 'payout'); assert.equal(byAmt(55).status, 'auto'); assert.equal(byAmt(-9).status, 'review'); assert.equal(byAmt(-20).status, 'review');
});
test('suggestions are only hints: shown on the card, never applied', async () => {
    const store = createMemoryBankStore({ seed: false });
    await load(store, [['2026-03-01', 'CREDIT BALANCE REFUND', '-19.65'], ['2026-03-02', 'STATEMENT CREDIT', '4.91'], ['2026-03-03', 'Zelle Payment To Erik', '-7.87'], ['2026-03-04', 'Paypal Transfer', '14.72'], ['2026-03-05', 'Nys Dtf Sales Tax', '-5.64'], ['2026-03-06', 'PLAIN SHOP', '-3.00']]);
    const r = await review(store);
    const by = (k) => r.groups.find((g) => g.key === k);
    assert.match(by('CREDIT BALANCE REFUND').suggestion.text, /card move or credit/); assert.equal(by('CREDIT BALANCE REFUND').suggestion.flag, 'card_payment');
    assert.match(by('STATEMENT CREDIT').suggestion.text, /card credit/);
    assert.equal(by('ZELLE PAYMENT TO').suggestion.flag, null); assert.match(by('ZELLE PAYMENT TO').suggestion.text, /needs your decision/);
    assert.equal(by('PAYPAL TRANSFER').suggestion.flag, 'payout'); assert.match(by('PAYPAL TRANSFER').suggestion.text, /Shopify PayPal payout/);
    assert.equal(by('NYS DTF SALES').suggestion.flag, 'sales_tax_payment');
    assert.equal(by('PLAIN SHOP').suggestion, null);
    assert.ok(store.lines.every((l) => l.status === 'review' && l.flag === 'review'), 'nothing was filed by a suggestion');
    assert.equal(Rules.suggest({ description: 'Paypal Transfer', cents: -100 }).flag, null);   // money out by PayPal: a person decides
});

// ---------- sales tax payment flag ----------
test('sales tax payment: the seed rule files "NYS DTF SALES" (money out, checking) and makes a payment row; money in is a refund', async () => {
    const store = createMemoryBankStore();
    await load(store, [['2026-03-04', 'Nys Dtf Sales Tax', '-564.90'], ['2026-06-04', 'Nys Dtf Sales Tax Refund', '20.00']], '4924');
    const pay = store.lines.find((l) => Number(l.amount) < 0), ref = store.lines.find((l) => Number(l.amount) > 0);
    assert.equal(pay.flag, 'sales_tax_payment'); assert.equal(pay.status, 'auto'); assert.equal(pay.category_id, null); assert.ok(pay.tax_payment_id);
    assert.equal(ref.flag, 'sales_tax_refund');
    const row = store.taxPayments.find((p) => p.id === pay.tax_payment_id);
    assert.deepEqual([row.paid_date, row.amount, row.period, row.jurisdiction, row.note], ['2026-03-04', '564.90', 'to set', 'New York', 'Nys Dtf Sales Tax']);
    assert.equal(store.taxPayments.find((p) => p.id === ref.tax_payment_id).amount, '-20.00');   // a refund raises what is owed
    // not on a card account: the seed rules are for the checking account only
    const other = createMemoryBankStore();
    await load(other, [['2026-03-04', 'NYS DTF SALES TAX', '-10.00']], '3007');
    assert.equal(other.lines[0].status, 'review');
    // the payments feed the sales tax balance
    const SR = require('../lib/books/reports');
    const led = SR.buildTaxLedger({ orders: [{ shopify_order_id: 1, order_date: '2026-03-02', test_order: false, cancelled: false, gross_sales: '100', discounts: '0' }], taxes: [{ shopify_order_id: 1, order_date: '2026-03-02', jurisdiction: 'New York State Tax', amount: '700.00', collected_by: 'loamlabs' }], refunds: [], payments: store.taxPayments.map((p) => ({ paid_date: p.paid_date, amount: p.amount })) });
    assert.equal(led.total.owedNy, 70000 - 56490 + 2000);
});
test('filing a line as a sales tax payment by hand creates the row; changing it away needs a confirmation and removes the row; the line stays', async () => {
    const store = createMemoryBankStore({ seed: false });
    await load(store, [['2026-03-04', 'NYS DTF SALES TAX', '-564.90']], '4924');
    const r = await E.resolveReview({ store, input: { key: 'NYS DTF SALES', direction: 'out', flag: 'sales_tax_payment' }, now: NOW });
    assert.equal(r.ok, true); assert.equal(r.taxPayments, 1); assert.equal(store.taxPayments.length, 1);
    const id = store.lines[0].id;
    const refused = await E.editLines({ store, input: { ids: [id], flag: 'business', category_id: store.categoryId('Other expenses') }, now: NOW });
    assert.equal(refused.ok, false); assert.equal(refused.needsConfirm, true); assert.equal(store.taxPayments.length, 1); assert.equal(store.lines[0].flag, 'sales_tax_payment');
    const done = await E.editLines({ store, input: { ids: [id], flag: 'business', category_id: store.categoryId('Other expenses'), confirmLinked: true }, now: NOW });
    assert.equal(done.ok, true); assert.equal(done.taxRemoved, 1); assert.equal(store.taxPayments.length, 0); assert.equal(store.lines.length, 1); assert.equal(store.lines[0].tax_payment_id, null);
    await E.editLines({ store, input: { ids: [id], flag: 'sales_tax_payment' }, now: NOW });   // and back: a new row, no confirmation needed
    assert.equal(store.taxPayments.length, 1);
    const sent = await E.editLines({ store, input: { ids: [id], sendBack: true, confirmLinked: true }, now: NOW });
    assert.equal(sent.ok, true); assert.equal(store.taxPayments.length, 0);
});
test('the period of an auto-made tax payment is set by Jerry on the Sales tax page (action), with an audit row', async () => {
    const bank = createMemoryBankStore();
    await load(bank, [['2026-03-04', 'Nys Dtf Sales Tax', '-5.00']], '4924');
    const store = { bank };
    const env = { DASHBOARD_PASSWORD: 'dash-pass', CRON_SECRET: 'cron-pass' }, H = { 'x-dashboard-auth': 'dash-pass' };
    const pid = bank.taxPayments[0].id;
    assert.equal((await handle({ method: 'POST', body: { action: 'tax_payment_period', id: pid, period: '' }, headers: H, env, store, now: NOW })).status, 400);
    assert.equal((await handle({ method: 'POST', body: { action: 'tax_payment_period', id: pid, period: '2026-Q1' }, headers: H, env, store, now: NOW })).status, 200);
    assert.equal(bank.taxPayments[0].period, '2026-Q1'); assert.ok(bank.auditRows.some((a) => a.action === 'set_tax_payment_period'));
});

// ---------- nothing already filed changes ----------
test('adding rules later never changes a line Jerry already filed or confirmed', async () => {
    const store = createMemoryBankStore({ seed: false });
    await load(store, [['2026-03-01', 'ACME SHOP', '-10.00'], ['2026-03-02', 'OTHER SHOP', '-11.00']]);
    await E.resolveReview({ store, input: { key: 'ACME SHOP', direction: 'out', flag: 'personal' }, now: NOW });
    const before = JSON.stringify(store.lines.find((l) => l.description === 'ACME SHOP'));
    await store.insertRule({ match_text: 'ACME', vendor: 'Acme', category_id: store.categoryId('Supplies'), flag: 'business', cost_of_goods: false, direction: null });
    await store.insertRule({ match_text: 'OTHER', vendor: 'Other', category_id: store.categoryId('Supplies'), flag: 'business', cost_of_goods: false, direction: null });
    await E.reapplyRules({ store, now: NOW });
    assert.equal(JSON.stringify(store.lines.find((l) => l.description === 'ACME SHOP')), before);   // confirmed: untouched
    assert.equal(store.lines.find((l) => l.description === 'OTHER SHOP').flag, 'business');         // unfiled: follows the rule
});

// ---------- all filed lines ----------
async function filedStore() {
    const store = createMemoryBankStore();
    await load(store, [['2026-03-01', 'SANTA CRUZ BICYCLES LL', '-500.00'], ['2026-03-05', 'SANTA CRUZ BICYCLES LL', '100.00'], ['2026-04-01', 'GOOGLE ONE', '-2.17'], ['2026-04-09', 'SOME ODD SHOP', '-9.00'], ['2026-05-02', 'Payment Thank You - Web', '300.00']]);
    await E.resolveReview({ store, input: { key: 'SOME ODD SHOP', direction: 'out', flag: 'personal', vendor: 'Odd' }, now: NOW });
    return store;
}
test('all filed lines: newest first, filters (text, vendor, amount, flag, month, direction, by rule / by hand) and totals of the filtered list', async () => {
    const store = await filedStore();
    const all = await store.loadLines({});
    const a = E.filterFiled(all, {});
    assert.equal(a.list.length, 5); assert.deepEqual(a.list.map((l) => l.posted_date), ['2026-05-02', '2026-04-09', '2026-04-01', '2026-03-05', '2026-03-01']);
    assert.equal(a.totals.out, 50000 + 217 + 900); assert.equal(a.totals.in, 10000 + 30000); assert.equal(a.totals.net, a.totals.in - a.totals.out);
    assert.equal(E.filterFiled(all, { dir: 'in' }).list.length, 2); assert.equal(E.filterFiled(all, { dir: 'out' }).totals.in, 0);
    assert.equal(E.filterFiled(all, { by: 'hand' }).list.length, 1); assert.equal(E.filterFiled(all, { by: 'rule' }).list.length, 4);
    assert.equal(E.filterFiled(all, { q: 'odd' }).list.length, 1);            // text or vendor
    assert.equal(E.filterFiled(all, { q: '2.17' }).list.length, 1);           // amount
    assert.equal(E.filterFiled(all, { flag: 'cost_of_goods' }).list.length, 2); assert.equal(E.filterFiled(all, { month: '2026-04' }).list.length, 2);
    assert.equal(E.filterFiled(all, { category: store.categoryId('Software and web hosting') }).list.length, 1);
    assert.ok(E.filterFiled(all, {}).list.every((l) => l.status !== 'review'));
});
test('editing a filed line: flag, category, vendor and note change, an audit row keeps old and new, the line is never deleted', async () => {
    const store = await filedStore();
    const g = store.lines.find((l) => l.description === 'GOOGLE ONE');
    const out = await E.editLines({ store, input: { ids: [g.id], flag: 'personal', vendor: 'Google (personal)', note: 'my own' }, now: NOW });
    assert.equal(out.ok, true); assert.equal(store.lines.length, 5);
    const after = store.lines.find((l) => l.id === g.id);
    assert.deepEqual([after.flag, after.vendor, after.note, after.status, after.category_id], ['personal', 'Google (personal)', 'my own', 'confirmed', store.categoryId('Personal (not business)')]);
    const a = store.auditRows.filter((x) => x.action === 'edit_bank_line');
    assert.equal(a.length, 1); assert.equal(a[0].target, String(g.id)); assert.equal(a[0].detail.old.flag, 'business'); assert.equal(a[0].detail.new.flag, 'personal'); assert.equal(a[0].detail.old.vendor, 'Google One');
    const hist = await store.lineHistory(g.id); assert.equal(hist.length, 1);
    assert.equal((await E.editLines({ store, input: { ids: [g.id], flag: 'nonsense' }, now: NOW })).ok, false);
    assert.match((await E.editLines({ store, input: { ids: [g.id], flag: 'business', category_id: null }, now: NOW })).error, /needs a Schedule C category/);
    assert.equal((await E.editLines({ store, input: { ids: [] } })).ok, false);
    const cat = await E.editLines({ store, input: { ids: [g.id], flag: 'business', category_id: store.categoryId('Supplies') }, now: NOW });
    assert.equal(cat.ok, true); assert.equal(store.lines.find((l) => l.id === g.id).category_id, store.categoryId('Supplies'));
});
test('bulk change: many lines at once, each with its own audit row; "also every line from this vendor" is off unless asked', async () => {
    const store = await filedStore();
    const sc = store.lines.filter((l) => l.description.startsWith('SANTA CRUZ') && Number(l.amount) < 0);
    const more = await load(store, [['2026-06-01', 'SANTA CRUZ BICYCLES LL', '-70.00'], ['2026-06-02', 'SANTA CRUZ BICYCLES LL', '40.00']]);
    assert.equal(more.ok, true);
    const ids = store.lines.filter((l) => l.description.startsWith('SANTA CRUZ') && Number(l.amount) < 0).map((l) => l.id);
    assert.equal(ids.length, 2);
    const r1 = await E.editLines({ store, input: { ids: [ids[0]], flag: 'personal' }, now: NOW });
    assert.equal(r1.changed, 1); assert.equal(store.lines.find((l) => l.id === ids[1]).flag, 'cost_of_goods');   // the other one is untouched
    const r2 = await E.editLines({ store, input: { ids: [ids[0]], flag: 'business', category_id: store.categoryId('Supplies'), alsoVendor: true }, now: NOW });
    assert.equal(r2.changed, 2); assert.equal(r2.alsoVendor, 1);
    assert.ok(store.lines.filter((l) => l.description.startsWith('SANTA CRUZ') && Number(l.amount) < 0).every((l) => l.flag === 'business'));
    assert.ok(store.lines.filter((l) => l.description.startsWith('SANTA CRUZ') && Number(l.amount) > 0).every((l) => l.flag === 'cost_of_goods'));   // money in from the same vendor is a different card: untouched
    const bulk = await E.editLines({ store, input: { ids: store.lines.slice(0, 3).map((l) => l.id), note: 'checked' }, now: NOW });
    assert.equal(bulk.changed, 3); assert.equal(store.auditRows.filter((a) => a.action === 'edit_bank_line').length, 1 + 2 + 3); assert.equal(sc.length, 1);
});
test('"update the rule for future lines" changes the rule that filed the line (or makes one), only when asked', async () => {
    const store = await filedStore();
    const g = store.lines.find((l) => l.description === 'GOOGLE ONE');
    const ruleId = g.rule_id; assert.ok(ruleId);
    await E.editLines({ store, input: { ids: [g.id], flag: 'personal', category_id: store.categoryId('Personal (not business)') }, now: NOW });
    assert.equal(store.rules.find((r) => r.id === ruleId).flag, 'business');   // default off: the rule is not touched
    const n = store.rules.length;
    await E.editLines({ store, input: { ids: [g.id], flag: 'business', category_id: store.categoryId('Supplies'), updateRule: true }, now: NOW });
    assert.equal(store.rules.length, n + 1);   // g was filed by hand (rule link cleared), so a rule is made for its vendor text and direction
    assert.equal(store.rules.at(-1).match_text, 'GOOGLE ONE'); assert.equal(store.rules.at(-1).direction, 'out');
    const odd = store.lines.find((l) => l.description === 'SOME ODD SHOP');
    await E.editLines({ store, input: { ids: [odd.id], flag: 'business', category_id: store.categoryId('Supplies'), updateRule: true }, now: NOW });
    const made = store.rules.find((r) => r.match_text === 'SOME ODD SHOP');
    assert.ok(made); assert.equal(made.flag, 'business'); assert.equal(made.direction, 'out');
    await load(store, [['2026-07-01', 'SOME ODD SHOP', '-3.00']]);
    assert.equal(store.lines.find((l) => Number(l.amount) === -3).flag, 'business');
    assert.ok(store.auditRows.some((a) => a.action === 'edit_rule_from_line'));
});
test('"send back to Review" puts a filed line back in the queue (flag, status), keeps the line, and writes an audit row', async () => {
    const store = await filedStore();
    const g = store.lines.find((l) => l.description === 'GOOGLE ONE');
    const r = await E.editLines({ store, input: { ids: [g.id], sendBack: true }, now: NOW });
    assert.equal(r.ok, true); assert.equal(store.lines.length, 5);
    const l = store.lines.find((x) => x.id === g.id);
    assert.deepEqual([l.flag, l.status, l.category_id, l.rule_id], ['review', 'review', null, null]);
    assert.equal((await review(store)).groups.some((x) => x.key === 'GOOGLE ONE'), true);
    const audit = store.auditRows.find((a) => a.action === 'edit_bank_line');
    assert.equal(audit.detail.sendBack, true); assert.equal(audit.detail.new.flag, 'review');
    await E.reapplyRules({ store, now: NOW });   // the rule files it again (it is unfiled now, so rules apply)
    assert.equal(store.lines.find((x) => x.id === g.id).flag, 'business');
});

// ---------- lists with money out / money in ----------
test('bank lines and moves: separate totals for money out and money in, filter out / in / both', async () => {
    const bank = createMemoryBankStore();
    await load(bank, [['2026-03-01', 'SANTA CRUZ BICYCLES LL', '-500.00'], ['2026-03-05', 'SANTA CRUZ BICYCLES LL', '100.00'], ['2026-03-06', 'Payment Thank You - Web', '300.00']]);
    const store = { bank };
    const env = { DASHBOARD_PASSWORD: 'dash-pass' }, H = { 'x-dashboard-auth': 'dash-pass' };
    const get = (q) => handle({ method: 'GET', query: q, headers: H, env, store, now: NOW });
    const all = (await get({ view: 'bank_lines', year: '2026' })).json;
    assert.deepEqual([all.totals.out, all.totals.in, all.totals.net, all.totals.outLines, all.totals.inLines], [50000, 40000, -10000, 1, 2]);
    const out = (await get({ view: 'bank_lines', year: '2026', dir: 'out' })).json; assert.equal(out.count, 1); assert.equal(out.totals.in, 0);
    const inn = (await get({ view: 'bank_lines', year: '2026', dir: 'in' })).json; assert.equal(inn.count, 2); assert.equal(inn.totals.out, 0);
    assert.equal((await get({ view: 'bank_lines', year: '2026', dir: 'both' })).json.count, 3);
    const mv = (await get({ view: 'moves', year: '2026' })).json; assert.equal(mv.directionTotals.in, 30000); assert.equal(mv.lines.length, 1);
    const f = (await get({ view: 'filed', year: '2026', dir: 'in' })).json; assert.equal(f.totals.lines, 2); assert.equal(f.totals.in, 40000);
    assert.ok((await get({ view: 'filed', csv: '1' })).csv.startsWith('date,account_last4'));
    const rv = (await get({ view: 'review' })).json; assert.deepEqual(rv.flagsIn.slice(0, 2), ['review', 'business']); assert.ok(rv.flagsOut.includes('sales_tax_payment'));
});
test('handler: edit one line, bulk, history, confirmation for linked rows, re-check rules; the cron may not edit', async () => {
    const bank = createMemoryBankStore();
    await load(bank, [['2026-03-04', 'Nys Dtf Sales Tax', '-5.00']], '4924');
    const store = { bank };
    const env = { DASHBOARD_PASSWORD: 'dash-pass', CRON_SECRET: 'cron-pass' }, H = { 'x-dashboard-auth': 'dash-pass' };
    const post = (b, hd = H) => handle({ method: 'POST', body: b, headers: hd, env, store, now: NOW });
    const id = bank.lines[0].id;
    assert.equal((await post({ action: 'line_edit', ids: [id], flag: 'personal' }, { authorization: 'Bearer cron-pass' })).status, 403);
    assert.equal((await post({ action: 'line_edit', ids: [id], flag: 'personal' })).status, 409);                       // needs confirmation
    assert.equal((await post({ action: 'line_edit', ids: [id], flag: 'personal', confirmLinked: true })).status, 200);
    const hist = (await handle({ method: 'GET', query: { view: 'line_history', id }, headers: H, env, store })).json.history;
    assert.equal(hist.length, 1); assert.equal(hist[0].detail.old.flag, 'sales_tax_payment');
    assert.equal((await post({ action: 'reapply_rules' })).status, 200);
    assert.equal(bank.lines[0].flag, 'personal');   // confirmed by hand: the re-check did not move it
});

// ---------- SQL + missing SQL ----------
test('SQL file: the two flags, the link column, the direction column and the seed rules, safe to run twice', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_005_review_signs.sql'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(sql, /sales_tax_payment','sales_tax_refund','amazon_payout','service_income','review'/); assert.match(sql, /add column if not exists tax_payment_id bigint/); assert.match(sql, /add column if not exists direction text/);
    assert.ok(sql.includes(seedSql005())); assert.equal((sql.match(/insert into public\.books_vendor_rules/g) || []).length, SEED_RULES_005.length);
    assert.ok(!/drop\s+table/i.test(sql)); assert.equal((sql.match(/drop constraint if exists/g) || []).length, 3);
    assert.ok(SEED_RULES_005.every((r) => r.account_last4 === '4924' && ['out', 'in'].includes(r.direction)));
});
test('if sql/books_005 has not been run the page gets one plain message and nothing changes', async () => {
    const supa = { from: () => ({ update: () => ({ in: async () => ({ error: { message: 'column "tax_payment_id" of relation "books_bank_lines" does not exist' } }), eq: async () => ({ error: { message: 'x' } }) }) }) };
    const bank = createBankStore(supa);
    await assert.rejects(() => bank.updateLines([1], { tax_payment_id: 5 }), (e) => e.code === 'NEEDS_SQL' && /books_005_review_signs\.sql/.test(e.message));
    const mem = createMemoryBankStore(); await load(mem, [['2026-03-01', 'ACME SHOP', '-5.00']]);
    const store = { bank: Object.assign(mem, { updateLines: async () => { const e = new Error('Run books_005'); e.code = 'NEEDS_SQL'; throw e; } }) };
    const out = await handle({ method: 'POST', body: { action: 'line_edit', ids: [mem.lines[0].id], flag: 'personal' }, headers: { 'x-dashboard-auth': 'p' }, env: { DASHBOARD_PASSWORD: 'p' }, store, now: NOW });
    assert.equal(out.status, 409);
});
test('page code: badges OUT / IN, money out and money in figures, suggestions, All filed lines with Edit and Change selected', () => {
    const ui = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'BooksBank.js'), 'utf8');
    for (const s of ['Money out (debits)', 'Money in (credits)', 'Suggested:', 'Change selected', 'Send back to Review', 'also change every line from this vendor', 'update the rule for future lines', 'Sales tax payment', 'Money out', 'Money in', 'All filed lines']) assert.ok(ui.includes(s), s);
    assert.ok(/'IN' : 'OUT'/.test(ui));
});
