const test = require('node:test');
const assert = require('node:assert/strict');
const { runChecks, COGS, PERSONAL, fromSettings } = require('../lib/books/filing/checks');
// made-up private answers (the real ones live in the database, not in the code)
const KNOWN = fromSettings([{ pattern: 'ACME WIDGETS', dir: 'out', flag: 'cost_of_goods', label: 'Acme' }, { pattern: 'FAKE INSURER', flag: 'personal', label: 'insurer' }, { pattern: 'GAMEPASS', flag: 'personal', label: 'game pass' }, { pattern: 'SPOKE CO', dir: 'out', amount: -50, flag: 'business', category: 'Software and web hosting', label: 'monthly fee' }]);
const { filingGet, filingPost } = require('../lib/books/filing/handler');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');

// made-up lines; no real data
let n = 0;
const L = (o) => ({ id: ++n, date: '2026-05-01', account: '4924', description: 'X', amount: -10, vendor: '', category: '', flag: 'business', status: 'auto', ...o });
const find = (r, c, id) => r.findings[c].find((f) => f.ids.includes(id));

test('A: money in filed as an expense in checking, money out filed as a payout; a card refund is left alone', () => {
  const a = L({ description: 'ODD DEPOSIT', amount: 100, flag: 'business', category: 'Supplies' });
  const b = L({ description: 'SOMETHING', amount: -50, flag: 'payout' });
  const refund = L({ account: '3576', description: 'VELONIX REFUND', amount: 70, flag: 'cost_of_goods', category: COGS });
  const r = runChecks({ lines: [a, b, refund], known: KNOWN });
  assert.ok(find(r, 'A', a.id)); assert.ok(find(r, 'A', b.id)); assert.ok(!find(r, 'A', refund.id));
  assert.equal(find(r, 'A', a.id).direction, 'in');
});
test('C: business flag with a cost-of-goods category is flagged, suggests cost of goods; a fitting category is quiet', () => {
  const a = L({ description: 'ACME WIDGETS 503', amount: -638, flag: 'business', category: COGS, status: 'confirmed' });
  const ok = L({ description: 'GOOGLE CLOUD', flag: 'business', category: 'Software and web hosting' });
  const none = L({ description: 'NO CAT', flag: 'business', category: '' });
  const r = runChecks({ lines: [a, ok, none], known: KNOWN });
  assert.ok(find(r, 'E', a.id), 'a known answer (Acme) is shown once, in E');
  assert.ok(!find(r, 'C', a.id));
  assert.equal(find(r, 'E', a.id).suggest.flag, 'cost_of_goods');
  assert.ok(!find(r, 'C', ok.id)); assert.ok(find(r, 'C', none.id));
  const b = L({ description: 'RANDOM PARTS SHOP', amount: -20, flag: 'business', category: COGS, status: 'confirmed' });
  const r2 = runChecks({ lines: [b], known: KNOWN }); assert.equal(find(r2, 'C', b.id).suggest.flag, 'cost_of_goods'); assert.equal(find(r2, 'C', b.id).confidence, 'sure');
});
test('D: card payments pair by amount and date across accounts; unpaired ones are listed', () => {
  const out = L({ description: 'PAYMENT TO CHASE CARD 3576', amount: -500, flag: 'card_payment' });
  const inn = L({ account: '3576', description: 'PAYMENT THANK YOU', amount: 500, flag: 'card_payment', date: '2026-05-03' });
  const lone = L({ account: '3007', description: 'PAYMENT: THANK YOU', amount: 123.45, flag: 'card_payment' });
  const r = runChecks({ lines: [out, inn, lone], known: KNOWN });
  assert.ok(!find(r, 'D', out.id)); assert.ok(!find(r, 'D', inn.id)); assert.ok(find(r, 'D', lone.id));
  const purchase = L({ description: 'BEST BUY STORE', amount: -900, flag: 'owner_transfer' });
  assert.ok(find(runChecks({ lines: [purchase], known: KNOWN }), 'D', purchase.id));
});
test('E: known answers (personal, cost of goods, payout, sales tax)', () => {
  const ls = [
    L({ description: 'GAMEPASS PLUS', flag: 'business', category: 'Software and web hosting' }),
    L({ description: 'FAKE INSURER HOME', amount: -3000, flag: 'business', category: 'Insurance' }),
    L({ description: 'AMAZON PAYMENTS INC', amount: 400, flag: 'review', status: 'review' }),
    L({ description: 'AMAZON PAYMENTS INC', amount: 400, flag: 'payout' }),
    L({ description: 'NYS DTF SALES TAX', amount: -900, flag: 'business', category: 'Taxes and licenses' }),
    L({ description: 'SPOKE CO ONLINE', amount: -50, flag: 'business', category: COGS }),
    L({ description: 'SPOKE CO ONLINE', amount: -300, flag: 'business', category: COGS }),
  ];
  const r = runChecks({ lines: ls, known: KNOWN });
  assert.equal(find(r, 'E', ls[0].id).suggest.flag, 'personal'); assert.equal(find(r, 'E', ls[1].id).suggest.flag, 'personal');
  assert.equal(find(r, 'E', ls[3].id).suggest.flag, 'amazon_payout'); assert.equal(find(r, 'E', ls[4].id).suggest.flag, 'sales_tax_payment');
  assert.equal(find(r, 'E', ls[5].id).suggest.category, 'Software and web hosting'); assert.ok(!find(r, 'E', ls[6].id));
  assert.equal(find(r, 'B', ls[5].id), undefined, 'Berd is not a B finding: two rules on purpose');
});
test('F, G: duplicates, big lines, generic text', () => {
  const a = L({ description: 'SAME CHARGE', amount: -24 }), b = L({ description: 'SAME CHARGE', amount: -24 });
  const big = L({ description: 'BIG ONE', amount: -900, flag: 'business', category: 'Other expenses', status: 'confirmed' });
  const z = L({ description: 'Zelle Payment To Someone', amount: -80, flag: 'business', category: 'Supplies' });
  const r = runChecks({ lines: [a, b, big, z], known: KNOWN });
  assert.equal(r.findings.F.length, 1); assert.ok(find(r, 'G', big.id)); assert.ok(find(r, 'G', z.id));
});
test('H and I: Review grouped by vendor with sure / ask; totals before and after only move "sure" lines', () => {
  const rv = [L({ description: 'TST*THE TACO PROJECT', flag: 'review', status: 'review' }), L({ description: 'TST*THE TACO PROJECT', flag: 'review', status: 'review' }), L({ description: 'MYSTERY SHOP', flag: 'review', status: 'review' })];
  const r = runChecks({ lines: rv, known: KNOWN });
  const taco = r.findings.H.find((f) => f.description.startsWith('TST*THE TACO'));
  assert.equal(taco.ids.length, 2); assert.equal(taco.confidence, 'sure'); assert.equal(taco.suggest.flag, 'personal');
  const m = r.findings.H.find((f) => f.description.startsWith('MYSTERY')); assert.equal(m.confidence, 'ask'); assert.equal(m.suggest, null);
  assert.equal(r.totals.before.review, 3000); assert.equal(r.totals.after.review, 1000); assert.equal(r.totals.after.personal, 2000); assert.equal(r.totals.diff.personal, 2000);
});
test('dismissed findings disappear', () => {
  const a = L({ description: 'NO CAT', flag: 'business', category: '' });
  const r1 = runChecks({ lines: [a], known: KNOWN }); const key = r1.findings.C[0].key;
  assert.equal(runChecks({ lines: [a], dismissed: [key] }).findings.C.length, 0);
});

async function seeded() {
  const bank = createMemoryBankStore({ seed: false });
  const cat = (name) => bank.categoryId(name);
  bank.lines.push(
    { id: 1, posted_date: '2026-05-01', account_last4: '3007', description: 'GAMEPASS PLUS', amount: '-9.99', vendor: 'x', category_id: cat('Software and web hosting'), flag: 'business', status: 'auto', note: null, rule_id: null },
    { id: 2, posted_date: '2026-05-02', account_last4: '3007', description: 'NOTHING WRONG HERE', amount: '-5', vendor: 'y', category_id: cat('Supplies'), flag: 'business', status: 'confirmed', note: null, rule_id: null });
  bank.nextLine = 3;
  const filing = { s: { filing_known: [{ pattern: 'GAMEPASS', flag: 'personal', label: 'game pass' }] }, async getSetting(k, d) { return k in this.s ? this.s[k] : d; }, async setSetting(k, v) { this.s[k] = v; } };
  return { bank, filing };
}
test('handler: page data, Apply changes only that line through the edit path and writes audit, Not a problem hides', async () => {
  const { bank, filing } = await seeded();
  const g = await filingGet({ view: 'filing_check', query: {}, bank, filing });
  assert.equal(g.status, 200); assert.equal(g.json.counts.E.n, 1);
  const f = g.json.findings.E[0];
  const bad = await filingPost({ action: 'filing_apply', body: { key: 'E:999' }, bank, filing, now: new Date() }); assert.equal(bad.status, 404);
  const ap = await filingPost({ action: 'filing_apply', body: { key: f.key }, bank, filing, now: new Date() });
  assert.equal(ap.status, 200);
  assert.equal(bank.lines[0].flag, 'personal'); assert.equal(bank.lines[1].flag, 'business'); assert.equal(bank.lines[1].status, 'confirmed');
  assert.ok(bank.auditRows.some((a) => a.action === 'filing_apply')); assert.ok(bank.auditRows.some((a) => a.action === 'edit_bank_line'));
  const again = await filingGet({ view: 'filing_check', query: {}, bank, filing }); assert.equal(again.json.counts.E.n, 0);
  // not a problem
  bank.lines.push({ id: 3, posted_date: '2026-05-03', account_last4: '3007', description: 'NO CAT SHOP', amount: '-7', vendor: '', category_id: null, flag: 'business', status: 'auto', note: null, rule_id: null });
  const g2 = await filingGet({ view: 'filing_check', query: {}, bank, filing }); const c = g2.json.findings.C[0];
  await filingPost({ action: 'filing_dismiss', body: { key: c.key }, bank, filing });
  assert.equal((await filingGet({ view: 'filing_check', query: {}, bank, filing })).json.counts.C.n, 0);
  assert.equal(bank.lines[2].flag, 'business');   // hiding changes no data
  const csv = await filingGet({ view: 'filing_check', query: { csv: '1' }, bank, filing }); assert.match(csv.csv, /check_name/);
  assert.equal(await filingGet({ view: 'nope', query: {}, bank, filing }), null);
});

test('D: payments on a card paid from an outside account are not listed as unpaired', () => {
  const lone = L({ account: '3007', description: 'PAYMENT: THANK YOU', amount: 200, flag: 'card_payment' });
  assert.ok(find(runChecks({ lines: [lone] }), 'D', lone.id));
  assert.ok(!find(runChecks({ lines: [lone], outsideCards: ['3007'] }), 'D', lone.id));
});
